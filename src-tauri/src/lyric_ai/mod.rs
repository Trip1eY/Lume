mod align;
mod runtime;
mod store;

use align::Line;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::{Mutex, MutexGuard};
use tempfile::NamedTempFile;

const CANCELLED: &str = "歌词分析已取消";
const FAILED: &str = "模型运行失败，请检查模型文件或重新安装";
const MAX_ZIP: usize = 64 * 1024 * 1024;
const APPLE_SILICON: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));
const SUPPORTED: bool = APPLE_SILICON || cfg!(all(windows, target_arch = "x86_64"));
const ENGINE: &str = if APPLE_SILICON { "tifa" } else { "tifa.exe" };

struct Paths {
    model: PathBuf,
    cache: PathBuf,
}

fn paths(dev: bool) -> Result<Paths, String> {
    let base = if dev && cfg!(debug_assertions) {
        std::env::var_os("LUME_LYRIC_AI_DEV_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("lume-lyric-ai-dev"))
    } else {
        PathBuf::from(
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .ok_or("无法定位本地模型目录")?,
        )
        .join(".lume-player")
    };
    Ok(Paths {
        model: base.join("models").join(if APPLE_SILICON {
            "lyric-tifa-q4-v1-macos-arm64"
        } else {
            "lyric-tifa-q4-v1"
        }),
        cache: base.join("analysis-cache").join("lyrics"),
    })
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Request {
    Status,
    Model {
        action: String,
    },
    ImportPath {
        path: PathBuf,
    },
    ImportZip {
        id: String,
        size: usize,
    },
    Start {
        id: String,
        track: String,
        duration: f64,
        lines: Vec<Line>,
    },
    Append {
        id: String,
        chunk: String,
    },
    Finish {
        id: String,
    },
    Cancel {
        id: String,
    },
}

struct Audio {
    cache: PathBuf,
    duration: f64,
    lines: Vec<Line>,
    pcm: Vec<u8>,
}

enum Job {
    Zip(NamedTempFile, usize, usize),
    Audio(Audio),
    Running(Arc<runtime::Task>),
}

static ACTIVE: Mutex<Option<(String, Job)>> = Mutex::new(None);

fn active() -> MutexGuard<'static, Option<(String, Job)>> {
    ACTIVE.lock().unwrap_or_else(|e| e.into_inner())
}

fn clear(slot: &mut Option<(String, Job)>) {
    if let Some((_, Job::Running(task))) = slot.take() {
        task.cancel();
    }
}

fn cache_key(track: &str, duration: f64, lines: &[Line]) -> String {
    let mut digest = Sha256::new();
    digest.update(b"lume-lyrics-tifa-1\0");
    digest.update(store::version().as_bytes());
    digest.update(track.as_bytes());
    digest.update(((duration * 100.).round() as u64).to_le_bytes());
    for line in lines {
        digest.update(line.start.to_le_bytes());
        digest.update(line.end.to_le_bytes());
        digest.update(line.text.as_bytes());
        digest.update([0]);
    }
    let hex: String = digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("{hex}.json")
}

type Timings = Vec<Vec<(usize, f64, f64)>>;

fn run_job(
    paths: &Paths,
    id: &str,
    mut slot: MutexGuard<Option<(String, Job)>>,
) -> Result<Value, String> {
    if !slot.as_ref().is_some_and(|(current, _)| current == id) {
        return Err(CANCELLED.into());
    }
    let audio = match slot.take().unwrap().1 {
        Job::Zip(mut file, size, written) => {
            if size != written {
                return Err("模型包不完整".into());
            }
            file.flush().map_err(|_| "无法保存模型包")?;
            store::import(&paths.model, file.path())?;
            return Ok(store::status(&paths.model));
        }
        Job::Audio(audio) => audio,
        running => {
            *slot = Some((id.to_owned(), running));
            return Err("模型正在分析".into());
        }
    };
    let seconds = audio.pcm.len() as f64 / (2 * runtime::RATE) as f64;
    if (seconds - audio.duration).abs() > 1.0 || audio.pcm.len() % 2 != 0 {
        return Err("音频时长不匹配，保留原歌词".into());
    }
    let task = Arc::new(runtime::Task::default());
    *slot = Some((id.to_owned(), Job::Running(task.clone())));
    drop(slot);
    let result = task.run(&paths.model, &audio.lines, &audio.pcm);
    drop(audio.pcm);
    let mut slot = active();
    // A cancelled run may finish after a second request has reused the same id.
    if !matches!(slot.as_ref(), Some((_, Job::Running(active))) if Arc::ptr_eq(active, &task)) {
        return Err(CANCELLED.into());
    }
    slot.take();
    let timings = result?;
    // Never cache lyrics, audio, phonemes or playback URLs.
    if timings.iter().any(|line| !line.is_empty()) && std::fs::create_dir_all(&paths.cache).is_ok()
    {
        if let Ok(mut tmp) = NamedTempFile::new_in(&paths.cache) {
            if serde_json::to_writer(&mut tmp, &timings).is_ok() {
                let _ = tmp.persist(audio.cache);
            }
        }
    }
    Ok(json!({ "timings": timings }))
}

const MISSING_LOADER: &str = if APPLE_SILICON {
    "歌词补全需要 macOS 14 或更高版本。仍可使用原有歌词。"
} else {
    "缺少 Vulkan 运行库。请先安装或更新显卡驱动，再重新打开微调工坊。"
};

fn model_status(root: &std::path::Path, loader_present: bool) -> Value {
    let mut status = store::status(root);
    if !loader_present {
        status["canUninstall"] = json!(status["state"] == "ready");
        status["state"] = json!("unsupported");
        status["error"] = json!(MISSING_LOADER);
    }
    status
}

fn handle(request: Value, dev: bool) -> Result<Value, String> {
    let request = serde_json::from_value::<Request>(request).map_err(|_| "模型请求无效")?;
    if !SUPPORTED {
        let message = "歌词补全仅支持 Windows x64 和 macOS 14 以上的 Apple 芯片 Mac。仍可使用原有歌词。";
        return match request {
            Request::Status => Ok(json!({"state":"unsupported","error":message})),
            _ => Err(message.into()),
        };
    }
    let paths = paths(dev)?;
    let root = &paths.model;
    // The published Windows engine links ggml-vulkan.dll at process startup,
    // even when the chosen inference backend is CPU. Avoid a loader error dialog.
    let loader_present = runtime::loader_present();
    match request {
        Request::Status => return Ok(model_status(root, loader_present)),
        Request::Model { ref action }
            if !loader_present && !matches!(action.as_str(), "uninstall" | "cancel") =>
        {
            return Err(MISSING_LOADER.into())
        }
        Request::Start { .. } | Request::ImportPath { .. } | Request::ImportZip { .. }
            if !loader_present =>
        {
            return Err(MISSING_LOADER.into())
        }
        Request::Model { action } => {
            let mut slot = active();
            if action == "uninstall" || action == "cancel" {
                clear(&mut slot);
            }
            store::action(root, &action)?;
            return Ok(model_status(root, loader_present));
        }
        Request::ImportPath { path } => {
            if dev
                || !path.is_absolute()
                || !path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
            {
                return Err("请选择本地 ZIP 模型包".into());
            }
            clear(&mut active());
            store::import(root, &path)?;
            return Ok(store::status(root));
        }
        Request::ImportZip { id, size } => {
            if !(1..=MAX_ZIP).contains(&size) {
                return Err("模型包大小异常".into());
            }
            let mut slot = active();
            clear(&mut slot);
            *slot = Some((
                id,
                Job::Zip(NamedTempFile::new().map_err(|_| "无法暂存模型包")?, size, 0),
            ));
        }
        Request::Cancel { id } => {
            let mut slot = active();
            if slot.as_ref().is_some_and(|(current, _)| current == &id) {
                clear(&mut slot);
            }
        }
        Request::Start {
            id,
            track,
            duration,
            lines,
        } => {
            if track.is_empty()
                || track.len() > 2048
                || !(45.0..=720.0).contains(&duration)
                || lines.is_empty()
                || lines.len() > 1500
                || lines
                    .iter()
                    .any(|l| l.text.len() > 4096 || !l.start.is_finite() || !l.end.is_finite())
            {
                return Err("该歌曲暂不支持补全".into());
            }
            let mut slot = active();
            if store::status(root)["state"] != "ready" {
                return Err("尚未安装歌词模型".into());
            }
            clear(&mut slot);
            let cache = paths.cache.join(cache_key(&track, duration, &lines));
            if let Ok(file) = std::fs::File::open(&cache) {
                if let Ok(timings) = serde_json::from_reader::<_, Timings>(file.take(2_000_000)) {
                    if timings.len() == lines.len() {
                        return Ok(json!({ "timings":timings }));
                    }
                }
            }
            *slot = Some((
                id,
                Job::Audio(Audio {
                    cache,
                    lines,
                    duration,
                    pcm: Vec::new(),
                }),
            ));
        }
        Request::Append { id, chunk } => {
            let mut slot = active();
            let (_, job) = slot
                .as_mut()
                .filter(|(current, _)| current == &id)
                .ok_or(CANCELLED)?;
            if chunk.len() > 1_500_000 {
                return Err("数据块过大".into());
            }
            let bytes = STANDARD.decode(chunk).map_err(|_| "数据格式错误")?;
            match job {
                Job::Audio(audio) if audio.pcm.len() + bytes.len() <= runtime::MAX_PCM => {
                    audio.pcm.extend_from_slice(&bytes);
                }
                Job::Zip(file, size, written) if *written + bytes.len() <= *size => {
                    file.write_all(&bytes).map_err(|_| "无法写入模型包")?;
                    *written += bytes.len();
                }
                _ => return Err("模型数据超出预期".into()),
            }
        }
        Request::Finish { id } => return run_job(&paths, &id, active()),
    }
    Ok(json!({}))
}

#[tauri::command]
pub async fn lyric_ai_request(request: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || handle(request, false))
        .await
        .map_err(|_| "本地模型任务中断")?
}

#[cfg(debug_assertions)]
pub fn lyric_ai_dev(request: Value) -> Result<Value, String> {
    handle(request, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_follows_lyrics_timeline_and_song() {
        let mut lines = [Line {
            start: 1.,
            end: 4.,
            text: "天亮".into(),
        }];
        let key = cache_key("n:1", 210., &lines);
        assert_ne!(key, cache_key("n:2", 210., &lines));
        assert_ne!(key, cache_key("n:1", 211., &lines));
        lines[0].text.push('了');
        assert_ne!(key, cache_key("n:1", 210., &lines));
        lines[0].text.pop();
        lines[0].end = 3.;
        assert_ne!(key, cache_key("n:1", 210., &lines));
    }

    #[test]
    fn missing_loader_does_not_install_or_advertise_a_download() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("no-install");
        let status = model_status(&root, false);
        assert_eq!(status["state"], "unsupported");
        assert_eq!(status["canUninstall"], false);
        assert!(!root.exists());
    }

    #[test]
    fn browser_rejects_paths_and_unmatched_jobs() {
        assert!(handle(json!({"op":"importPath","path":"bad.zip"}), true).is_err());
        assert!(handle(json!({"op":"finish","id":"stale"}), true).is_err());
    }
}
