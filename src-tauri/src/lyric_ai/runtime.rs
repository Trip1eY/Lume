//! TIFA 1.0 ST Q4. All input names are generated locally, never taken from song metadata.
use super::{
    align::{Lexicon, Line, Unit},
    store, Timings, APPLE_SILICON, CANCELLED, ENGINE, FAILED,
};
use std::{
    fs::{self, File},
    io::{self, BufWriter, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

pub(super) const RATE: usize = 48_000;
pub(super) const MAX_PCM: usize = 12 * 60 * RATE * 2;
const MIN_CONFIDENCE: f64 = 0.50;
const MAX_START_DRIFT: f64 = 0.200;
const TEMP_FAILED: &str = "无法暂存歌词分析片段，请检查磁盘空间";

// The upstream macOS archive links Metal but omits its shader library.
// Do not attempt to load a shader from the user's system or working directory.
const BACKENDS: &[&str] = if APPLE_SILICON {
    &["cpu"]
} else {
    &["vulkan", "cpu"]
};

#[cfg(target_os = "macos")]
pub(super) fn loader_present() -> bool {
    static COMPATIBLE: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| {
        Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .ok()
            .filter(|v| v.status.success())
            .and_then(|v| String::from_utf8(v.stdout).ok())
            .and_then(|v| v.trim().split('.').next()?.parse::<u32>().ok())
            .is_some_and(|major| major >= 14)
    });
    *COMPATIBLE
}

#[cfg(not(target_os = "macos"))]
pub(super) fn loader_present() -> bool {
    std::env::var_os("SystemRoot")
        .is_some_and(|base| Path::new(&base).join("System32/vulkan-1.dll").is_file())
}

pub(super) fn engine(root: &Path) -> Result<Command, String> {
    let mut cmd = Command::new(root.join(ENGINE));
    #[cfg(target_os = "macos")]
    {
        // The release's LC_RPATH points at the upstream build runner. Scope
        // lookup to our verified libraries for this child only. Reject ':'.
        let library_path = std::env::join_paths([root]).map_err(|_| "模型路径不能包含冒号")?;
        cmd.env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("DYLD_LIBRARY_PATH", library_path)
            .env("VECLIB_MAXIMUM_THREADS", "2");
    }
    cmd.env("TIFA_GGML_THREADS", "2")
        .env("OMP_NUM_THREADS", "2")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(cmd)
}

#[derive(Default)]
pub(super) struct Task {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}

struct Clip {
    index: usize,
    start: f64,
    end: f64,
    units: Vec<Unit>,
}

impl Task {
    pub(super) fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }

    pub(super) fn run(&self, root: &Path, lines: &[Line], pcm: &[u8]) -> Result<Timings, String> {
        self.check()?;
        store::verify_installed(root)?;
        let root = fs::canonicalize(root).map_err(|_| FAILED)?;
        let lexicon = Lexicon::load(&root)?;
        // The Windows CLI accepts narrow paths. Use relative ASCII names even for
        // Chinese profile names. The temporary directory also scopes all retries.
        let work = tempfile::Builder::new()
            .prefix(".align-")
            .tempdir_in(&root)
            .map_err(|_| TEMP_FAILED)?;
        let mut timings = vec![vec![]; lines.len()];
        let clips = self.prepare(work.path(), lines, pcm, &lexicon)?;
        drop(lexicon);
        if clips.is_empty() {
            return Ok(timings);
        }
        for &backend in BACKENDS {
            self.check()?;
            let out = work.path().join(backend);
            fs::create_dir(&out).map_err(|_| TEMP_FAILED)?;
            let status = self.execute(&root, work.path(), backend)?;
            self.check()?;
            let mut complete = 0;
            for clip in &clips {
                let stem = format!("s{:04}", clip.index);
                let Some(diagnosis) = read_small(&out.join(format!("{stem}.diagnosis.json")))
                else {
                    continue;
                };
                let Some(grid) = read_small(&out.join(format!("{stem}.TextGrid"))) else {
                    continue;
                };
                let Some(confidence) = serde_json::from_str::<serde_json::Value>(&diagnosis)
                    .ok()
                    .and_then(|v| v["confidence"].as_f64())
                else {
                    continue;
                };
                complete += 1;
                if let Some(row) = decode(clip, &grid, confidence) {
                    timings[clip.index] = row;
                }
            }
            // The CLI returns 1 even for a single skipped line. Keep valid lines.
            // Retry a failed GPU backend on CPU, never retry low confidence.
            if complete > 0 && matches!(status, Some(0 | 1)) {
                return Ok(timings);
            }
            timings.iter_mut().for_each(Vec::clear);
        }
        Err(FAILED.into())
    }

    fn prepare(
        &self,
        dir: &Path,
        lines: &[Line],
        pcm: &[u8],
        lexicon: &Lexicon,
    ) -> Result<Vec<Clip>, String> {
        let input = dir.join("input");
        fs::create_dir(&input).map_err(|_| TEMP_FAILED)?;
        let mut csv =
            BufWriter::new(File::create(dir.join("labels.csv")).map_err(|_| TEMP_FAILED)?);
        writeln!(csv, "name,ph_seq").map_err(|_| TEMP_FAILED)?;
        let mut clips = vec![];
        let mut used = 0;
        for (index, line) in lines.iter().enumerate() {
            self.check()?;
            let Some((lo, hi)) = bounds(lines, index, pcm.len() / 2) else {
                continue;
            };
            let Some(units) = lexicon.encode(&line.text) else {
                continue;
            };
            // Do not let overlapping or malicious timestamps multiply staging work.
            used += (hi - lo) * 2;
            if used > MAX_PCM * 2 {
                return Err("歌词时间范围异常".into());
            }
            let name = format!("s{index:04}");
            write_wave(&input.join(format!("{name}.wav")), &pcm[lo * 2..hi * 2])
                .map_err(|_| TEMP_FAILED)?;
            let phones = units
                .iter()
                .flat_map(|u| &u.phones)
                .map(String::as_str)
                .collect::<Vec<_>>()
                .join(" ");
            writeln!(csv, "{name},{phones}").map_err(|_| TEMP_FAILED)?;
            clips.push(Clip {
                index,
                start: line.start,
                end: line.end.min(hi as f64 / RATE as f64),
                units,
            });
        }
        csv.flush().map_err(|_| TEMP_FAILED)?;
        Ok(clips)
    }

    fn execute(&self, root: &Path, cwd: &Path, backend: &str) -> Result<Option<i32>, String> {
        let mut cmd = engine(root)?;
        cmd.current_dir(cwd).args([
            "align",
            "input",
            "-m",
            "../tifa.gguf",
            "--transcriptions-csv",
            "labels.csv",
            "--skip-handling",
            "preserve",
            "--backend",
            backend,
            "-o",
            backend,
        ]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000 | 0x00004000); // no window, below normal
        }
        let mut slot = self.child.lock().unwrap_or_else(|e| e.into_inner());
        self.check()?;
        let child = cmd.spawn().map_err(|_| FAILED)?;
        #[cfg(windows)]
        let _lifetime = constrain(&child);
        *slot = Some(child);
        drop(slot);
        let started = Instant::now();
        loop {
            let mut slot = self.child.lock().unwrap_or_else(|e| e.into_inner());
            let child = slot.as_mut().ok_or(CANCELLED)?;
            match child.try_wait() {
                Ok(Some(status)) => {
                    slot.take();
                    return Ok(status.code());
                }
                Ok(None)
                    if started.elapsed().as_secs() < if backend == "cpu" { 360 } else { 150 } => {}
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    slot.take();
                    return Ok(None);
                }
            }
            drop(slot);
            std::thread::sleep(Duration::from_millis(40));
        }
    }
}

#[cfg(windows)]
fn constrain(child: &Child) -> Option<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        System::{JobObjects::*, Threading::*},
    };
    // The handle is borrowed for the lifetime of child. Closing our job handle
    // terminates an outstanding engine even if the player exits unexpectedly.
    unsafe {
        let process = HANDLE(child.as_raw_handle());
        let (mut available, mut system) = (0, 0);
        if GetProcessAffinityMask(process, &mut available, &mut system).is_ok() && available != 0 {
            let first = available & available.wrapping_neg();
            let others = available & !first;
            let separate = others & !(first << 1);
            let other = if separate != 0 { separate } else { others };
            let _ = SetProcessAffinityMask(process, first | (other & other.wrapping_neg()));
        }
        let job = CreateJobObjectW(None, None).ok()?;
        let owner = OwnedHandle::from_raw_handle(job.0);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&info) as u32,
        )
        .ok()?;
        AssignProcessToJobObject(job, process).ok()?;
        Some(owner)
    }
}

fn bounds(lines: &[Line], index: usize, frames: usize) -> Option<(usize, usize)> {
    let line = lines.get(index)?;
    if !line.start.is_finite()
        || !line.end.is_finite()
        || line.start < 0.0
        || line.end <= line.start
    {
        return None;
    }
    let cap = (line.text.chars().count() as f64 * 0.65 + 2.8).clamp(5.5, 12.0);
    let next = lines.get(index + 1).map_or(line.end, |l| l.start);
    let end = line.end.min(next).min(line.start + cap);
    let lo = (line.start * RATE as f64).round() as usize;
    let hi = ((end * RATE as f64).round() as usize).min(frames);
    (hi.saturating_sub(lo) >= RATE * 2 / 5).then_some((lo, hi))
}

fn write_wave(path: &Path, pcm: &[u8]) -> io::Result<()> {
    let mut f = BufWriter::new(File::create(path)?);
    let len = pcm.len() as u32;
    f.write_all(b"RIFF")?;
    f.write_all(&(len + 36).to_le_bytes())?;
    f.write_all(b"WAVEfmt \x10\0\0\0\x01\0\x01\0")?;
    f.write_all(&(RATE as u32).to_le_bytes())?;
    f.write_all(&(RATE as u32 * 2).to_le_bytes())?;
    f.write_all(b"\x02\0\x10\0data")?;
    f.write_all(&len.to_le_bytes())?;
    f.write_all(pcm)?;
    f.flush()
}

fn read_small(path: &Path) -> Option<String> {
    let file = File::open(path).ok()?;
    let mut buf = String::new();
    file.take(512 * 1024).read_to_string(&mut buf).ok()?;
    Some(buf)
}

// Only consume the phones tier of the pinned CLI's long TextGrid format.
// Gaps are SP/empty. A preserved skipped phone occupies a 1 ms placeholder.
fn decode(clip: &Clip, grid: &str, confidence: f64) -> Option<Vec<(usize, f64, f64)>> {
    if !(MIN_CONFIDENCE..=1.0).contains(&confidence) {
        return None;
    }
    let (_, tier) = grid.split_once("name = \"phones\"")?;
    let mut intervals = Vec::new();
    let (mut start, mut end) = (None, None);
    for raw in tier.lines() {
        let s = raw.trim();
        if s.starts_with("item [") {
            break;
        }
        if let Some(v) = s.strip_prefix("xmin = ") {
            start = Some(v.parse::<f64>().ok()?);
        }
        if let Some(v) = s.strip_prefix("xmax = ") {
            end = Some(v.parse::<f64>().ok()?);
        }
        if let Some(v) = s.strip_prefix("text = ") {
            let name = v.strip_prefix('"')?.strip_suffix('"')?;
            let (a, b) = (start.take()?, end.take()?);
            if name.is_empty() || name == "SP" {
                continue;
            }
            if !a.is_finite()
                || !b.is_finite()
                || a < 0.0
                || b <= a
                || b > clip.end - clip.start + 0.025
            {
                return None;
            }
            intervals.push((name, a, b));
        }
    }
    let mut alignment = intervals.into_iter();
    let mut result = Vec::with_capacity(clip.units.len());
    let mut last = clip.start;
    for unit in &clip.units {
        let mut onset = None;
        let mut stop = 0.;
        for expected in &unit.phones {
            let (name, a, b) = alignment.next()?;
            if name != expected || a + 0.001 < stop {
                return None;
            }
            if onset.is_none() {
                if b - a <= 0.0011 {
                    return None;
                }
                onset = Some(a);
            }
            stop = b;
        }
        let t = onset?;
        if result.is_empty() && t > MAX_START_DRIFT {
            return None;
        }
        let start = t + clip.start;
        let end = (stop + clip.start).min(clip.end);
        if start + 0.001 < last || end <= start {
            return None;
        }
        result.push((unit.length, start, end));
        last = end;
    }
    (alignment.next().is_none() && result.len() >= 2).then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn clip() -> Clip {
        Clip {
            index: 0,
            start: 3.0,
            end: 4.0,
            units: vec![
                Unit {
                    length: 2,
                    phones: vec!["zh/n".into(), "zh/i".into()],
                },
                Unit {
                    length: 2,
                    phones: vec!["en/iy".into()],
                },
            ],
        }
    }
    const GRID:&str = "name = \"phones\"\nxmin = 0\nxmax = 0.1\ntext = \"SP\"\nxmin = 0.1\nxmax = 0.2\ntext = \"zh/n\"\nxmin = 0.2\nxmax = 0.3\ntext = \"zh/i\"\nxmin = 0.45\nxmax = 0.9\ntext = \"en/iy\"";
    #[test]
    fn reconstructs_original_offsets_and_preserves_gaps() {
        assert_eq!(
            decode(&clip(), GRID, 0.5).unwrap(),
            vec![(2, 3.1, 3.3), (2, 3.45, 3.9)]
        );
    }
    #[test]
    fn falls_back_for_unreliable_or_malformed_lines() {
        assert!(decode(&clip(), GRID, 0.49).is_none());
        assert!(decode(&clip(), GRID, f64::NAN).is_none());
        for grid in [
            GRID.replace("zh/n", "zh/f"),
            GRID.replace("xmax = 0.2", "xmax = 0.101"),
            GRID.replace("0.45", "0.15"),
            GRID.replace("0.9", "NaN"),
            GRID.replace("0.9", "7.0"),
            GRID.replace("0.1\nxmax = 0.2", "0.21\nxmax = 0.25")
                .replace("0.2\nxmax = 0.3", "0.25\nxmax = 0.3"),
        ] {
            assert!(decode(&clip(), &grid, 0.8).is_none());
        }
    }
    #[test]
    fn clips_stop_at_next_line_and_at_end_of_audio() {
        let lines = [
            Line {
                start: 1.,
                end: 6.,
                text: "你好".into(),
            },
            Line {
                start: 3.,
                end: 7.,
                text: "再见".into(),
            },
        ];
        assert_eq!(bounds(&lines, 0, RATE * 5), Some((RATE, RATE * 3)));
        assert_eq!(bounds(&lines, 1, RATE * 5), Some((RATE * 3, RATE * 5)));
        assert_eq!(bounds(&lines, 1, RATE * 3), None);
    }
    #[test]
    fn wave_is_little_endian_mono_48khz() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("in.wav");
        write_wave(&path, &[0, 128, 255, 127]).unwrap();
        let wav = fs::read(path).unwrap();
        assert_eq!(&wav[24..28], &48000u32.to_le_bytes());
        assert_eq!(&wav[40..], &[4, 0, 0, 0, 0, 128, 255, 127]);
    }
}
