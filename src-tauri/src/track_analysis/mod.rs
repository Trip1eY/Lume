mod decoder;
mod rules;
mod scratch;
#[cfg(test)]
mod tests;

use bytes::{Bytes, BytesMut};
use rules::Features;
pub use rules::TrackIntelligence;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{
    mpsc::{self, SyncSender},
    Arc, Mutex, OnceLock,
};
use tempfile::{NamedTempFile, TempPath};
use url::Url;

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct AnalysisRequest {
    track_id: String,
    duration: f64,
    is_trial: bool,
    #[serde(default)]
    register_only: bool,
    capture_id: Option<String>,
    proxy_url: Option<String>,
    local_path: Option<String>,
    #[serde(default)]
    chorus_ranges: Vec<[f64; 2]>,
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum AnalysisReply {
    Ready(TrackIntelligence),
    Progress { status: &'static str, bytes: u64 },
    Status(&'static str),
}
fn unavailable() -> Option<AnalysisReply> {
    Some(AnalysisReply::Status("unavailable"))
}

#[derive(PartialEq)]
enum Source { Local(PathBuf, u64, u128), Proxy(String), }
fn local_source(raw: &str) -> Option<Source> {
    let path = Path::new(raw);
    let allowed =
        |p: &Path|
            super::is_audio_file(p) &&
                !p.components().any(|part|
                            part.as_os_str().to_string_lossy().eq_ignore_ascii_case(".lume-player"));
    if !path.is_absolute() || !allowed(path) { return None }
    let path = path.canonicalize().ok()?;
    if !allowed(&path) { return None }
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() { return None }
    let stamp =
        meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
    Some(Source::Local(path, meta.len(), stamp))
}
fn proxy_source(raw: &str, proxy: &str) -> Option<Source> {
    let u = Url::parse(raw).ok()?;
    if u.origin() != Url::parse(proxy).ok()?.origin() || u.path() != "/media"
        {
        return None
    }
    let target = u.query_pairs().find(|(k, _)| k == "url")?.1;
    super::media_proxy::is_allowed_host(&target).then(||
            Source::Proxy(target.into_owned()))
}
fn cache_key(id: &str, duration: f64, source: &Source) -> String {
    let mut hash = Sha256::new();
    hash.update(b"lume-structure-1\0");
    hash.update(id.as_bytes());
    hash.update([0]);
    hash.update((duration.round() as u32).to_le_bytes());
    if let Source::Local(_, size, stamp) = source {
        hash.update(size.to_le_bytes());
        hash.update(stamp.to_le_bytes());
    }
    hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}
const MAX_BYTES: u64 = 256 * 1024 * 1024;
const MAX_SOURCES: usize = 5;
static SERVICE: OnceLock<Service> = OnceLock::new();
static RESPONSE: AtomicU64 = AtomicU64::new(1);
type Job = Option<Arc<Entry>>;
struct Entry {
    id: String,
    source: Source,
    catalog_duration: f64,
    confirmed: OnceLock<f64>,
    features: OnceLock<Features>,
    cache_checked: OnceLock<()>,
    cancelled: AtomicBool,
    capture_failed: AtomicBool,
    sealed: AtomicBool,
    scheduled: AtomicBool,
    finished: AtomicBool,
    // Only the most recently registered selection may read ahead of the player.
    read_ahead: AtomicBool,
    reader_claimed: AtomicBool,
    owners: Mutex<HashSet<String>>,
    covered: AtomicU64,
    edges: Mutex<Option<CapturedEdges>>,
    spool: Mutex<Option<Spool>>,
    staged: Mutex<Option<TempPath>>,
}

impl Entry {
    fn discard_capture(&self) {
        self.read_ahead.store(false, Ordering::Release);
        self.spool.lock().unwrap().take();
        self.staged.lock().unwrap().take();
    }
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.discard_capture();
    }

    fn schedule(self: &Arc<Self>, work: &SyncSender<Job>) {
        if self.cache_checked.get().is_none() || self.features.get().is_some() ||
            self.cancelled.load(Ordering::Acquire) || self.finished.load(Ordering::Acquire) {
            return;
        }
        if matches!(self.source, Source::Proxy(_)) && !self.sealed.load(Ordering::Acquire) {
            return;
        }
        if self.scheduled.swap(true, Ordering::AcqRel) { return; }
        // Keep queued files on the entry so cancellation can drop them immediately.
        if let Err(error) = work.try_send(Some(self.clone())) {
            use mpsc::TrySendError;
            match error {
                TrySendError::Full(_) => {
                    self.scheduled.store(false, Ordering::Release);
                }
                TrySendError::Disconnected(_) => self.finished.store(true, Ordering::Release),
            }
        }
    }
}
struct Finish<'a>(&'a AtomicBool);
impl Drop for Finish<'_> {
    fn drop(&mut self) { self.0.store(true, Ordering::Release); }
}
struct Service {
    root: PathBuf,
    entries: Mutex<VecDeque<Arc<Entry>>>,
    work: SyncSender<Job>,
    writes: SyncSender<Option<Packet>>,
    stopped: AtomicBool,
    workers: Mutex<Option<(std::thread::JoinHandle<()>, std::thread::JoinHandle<()>)>>,
}

fn decode_job(root: &Path, entry: &Entry, staged: Option<TempPath>) {
    let _finish = Finish(&entry.finished);
    if entry.cancelled.load(Ordering::Acquire) || entry.features.get().is_some() { return; }
    let Some(&duration) = entry.confirmed.get() else { return };
    let path = match (&entry.source, staged.as_ref()) {
        (Source::Local(path, ..), None) => path.as_path(),
        (Source::Proxy(_), Some(file)) => file.as_ref(),
        _ => return,
    };
    let Some(data) = decoder::decode(path, || entry.cancelled.load(Ordering::Relaxed)) else { return };
    if (data.seconds - duration).abs() > 1.0 || entry.cancelled.load(Ordering::Acquire) { return; }
    if matches!(entry.source, Source::Local(..)) &&
        local_source(path.to_string_lossy().as_ref()).as_ref() != Some(&entry.source) { return; }
    if data.eligible() {
        let key = cache_key(&entry.id, duration, &entry.source);
        let _ = save(root, &key, &data);
        let decoded_key = cache_key(&entry.id, data.seconds, &entry.source);
        if key != decoded_key { let _ = save(root, &decoded_key, &data); }
    }
    let _ = entry.features.set(data);
}

fn spool_packet(packet: Packet, work: &SyncSender<Job>, scratch: Option<&scratch::Scratch>) {
    let entry = &packet.entry;
    if entry.cancelled.load(Ordering::Acquire) || entry.sealed.load(Ordering::Acquire) ||
        entry.capture_failed.load(Ordering::Acquire) { return; }
    let mut spool = entry.spool.lock().unwrap();
    // Recheck after taking the lock so late packets cannot recreate a file.
    if entry.cancelled.load(Ordering::Acquire) || entry.sealed.load(Ordering::Acquire) { return; }
    if spool.as_ref().is_none_or(|s| s.object != packet.object) {
        *spool = scratch.and_then(|dir| Spool::new(dir.path(), &packet.object, packet.suffix));
    }
    let complete = spool.as_mut().and_then(|s| s.write(packet.offset, &packet.bytes).ok());
    match complete {
        Some(true) => {
            // Close the writer before Media Foundation reopens the complete object.
            *entry.staged.lock().unwrap() = Some(spool.take().unwrap().file.into_temp_path());
            entry.sealed.store(true, Ordering::Release);
            drop(spool);
            entry.schedule(work);
        }
        Some(false) => {
            let covered = spool.as_ref().unwrap().ranges.iter().map(|(start, end)| end - start).sum();
            entry.covered.store(covered, Ordering::Release);
        }
        None => {
            *spool = None;
            entry.capture_failed.store(true, Ordering::Release);
        }
    }
}

impl Service {
    fn new(root: PathBuf) -> Self {
        let (work, rx) = mpsc::sync_channel::<Job>(8);
        let (writes, chunks) = mpsc::sync_channel::<Option<Packet>>(96);
        let cache = root.clone();
        let decoder = std::thread::spawn(move || {
            decoder::lower_priority();
            while let Ok(Some(entry)) = rx.recv() {
                let staged = entry.staged.lock().unwrap().take();
                decode_job(&cache, &entry, staged);
            }
        });
        let jobs = work.clone();
        #[cfg(not(test))]
        let temp = std::env::temp_dir().join("lume-player-captures");
        #[cfg(test)]
        let temp = root.parent().unwrap().join("test-captures");
        let writer = std::thread::spawn(move || {
            decoder::lower_priority();
            let scratch = scratch::Scratch::open(&temp).ok();
            while let Ok(Some(packet)) = chunks.recv() {
                spool_packet(packet, &jobs, scratch.as_ref());
            }
        });
        Self { root, entries: Mutex::new(VecDeque::new()), work, writes,
            stopped: AtomicBool::new(false), workers: Mutex::new(Some((decoder, writer))) }
    }

    fn shutdown(&self) {
        if self.stopped.swap(true, Ordering::AcqRel) { return; }
        let entries = std::mem::take(&mut *self.entries.lock().unwrap());
        for entry in entries { entry.cancel(); }
        // Stop decoding before the writer drops its private directory.
        if let Some((decoder, writer)) = self.workers.lock().unwrap().take() {
            let _ = self.work.send(None);
            let _ = decoder.join();
            let _ = self.writes.send(None);
            let _ = writer.join();
        }
    }

    fn release(&self, id: &str, source: &Source, token: &str) {
        let mut entries = self.entries.lock().unwrap();
        let unowned = entries.iter().position(|entry| {
            if entry.id != id || entry.source != *source { return false; }
            let mut owners = entry.owners.lock().unwrap();
            owners.remove(token) && owners.is_empty()
        });
        if let Some(index) = unowned {
            let entry = entries.remove(index).unwrap();
            drop(entries);
            entry.cancel();
        }
    }

    fn request(&self, r: AnalysisRequest, proxy_base: Option<String>) -> Option<AnalysisReply> {
        if r.track_id.is_empty() || r.track_id.len() > 8192 || r.is_trial { return unavailable(); }
        let source = match (r.local_path.as_deref(), r.proxy_url.as_deref()) {
            (Some(path), _) => local_source(path),
            (_, Some(url)) => proxy_base.as_deref().and_then(|base| proxy_source(url, base)),
            _ => None,
        };
        let Some(source) = source else { return unavailable() };
        let pending_duration = r.register_only && r.duration == 0.0 && matches!(source, Source::Proxy(_));
        if !(45.0..=720.0).contains(&r.duration) && !pending_duration { return unavailable(); }
        let mut entries = self.entries.lock().ok()?;
        if self.stopped.load(Ordering::Acquire) { return unavailable(); }
        if r.capture_id.as_ref().is_some_and(|t| t.is_empty() || t.len() > 128) { return unavailable(); }
        let existing = entries.iter().position(|e| {
            let known = e.confirmed.get().copied().unwrap_or(e.catalog_duration);
            e.id == r.track_id && e.source == source &&
                (r.register_only || r.capture_id.as_ref().is_none_or(|t| e.owners.lock().unwrap().contains(t))) &&
                (known == 0.0 || pending_duration || (known - r.duration).abs() <= 1.0)
        });
        let existing = existing.and_then(|index| {
            let old = &entries[index];
            if r.register_only && old.capture_failed.load(Ordering::Acquire) &&
                r.capture_id.as_ref().is_some_and(|t| !old.owners.lock().unwrap().contains(t)) {
                old.cancel();
                entries.remove(index);
                None
            } else { Some(index) }
        });
        // A late reply from a released deck must not recreate its capture.
        if !r.register_only && r.capture_id.is_some() && existing.is_none() { return unavailable(); }
        let entry = if let Some(index) = existing {
            entries.remove(index)?
        } else {
            Arc::new(Entry {
                id: r.track_id, source, catalog_duration: r.duration,
                confirmed: OnceLock::new(), features: OnceLock::new(), cache_checked: OnceLock::new(),
                cancelled: AtomicBool::new(false), capture_failed: AtomicBool::new(false),
                sealed: AtomicBool::new(false), scheduled: AtomicBool::new(false), finished: AtomicBool::new(false),
                read_ahead: AtomicBool::new(false), reader_claimed: AtomicBool::new(false),
                owners: Mutex::new(HashSet::new()), covered: AtomicU64::new(0),
                edges: Mutex::new(None), spool: Mutex::new(None), staged: Mutex::new(None),
            })
        };
        if r.register_only {
            for other in entries.iter() { other.read_ahead.store(false, Ordering::Release); }
            if let Some(token) = &r.capture_id {
                entry.owners.lock().unwrap().insert(token.clone());
                entry.read_ahead.store(true, Ordering::Release);
            }
        }
        entries.push_front(entry.clone());
        if entries.len() > MAX_SOURCES {
            let old = entries.pop_back().unwrap();
            old.cancel();
        }
        drop(entries);
        if r.register_only { return Some(AnalysisReply::Status("waiting")); }
        let duration = *entry.confirmed.get_or_init(|| r.duration);
        entry.cache_checked.get_or_init(|| {
            let key = cache_key(&entry.id, duration, &entry.source);
            if let Some(data) = load(&self.root, &key, duration) {
                let _ = entry.features.set(data);
                entry.sealed.store(true, Ordering::Release);
                entry.discard_capture();
            }
        });
        entry.schedule(&self.work);
        let finished = entry.finished.load(Ordering::Acquire);
        if let Some(data) = entry.features.get() {
            if (data.seconds - r.duration).abs() > 1.0 { return unavailable(); }
            let ranges: Vec<_> = r.chorus_ranges.into_iter().filter(|r|
                r[0] >= 0.0 && r[1].is_finite() && r[1] > r[0]).take(256).collect();
            return Some(AnalysisReply::Ready(data.evaluate(&ranges)));
        }
        if finished || entry.capture_failed.load(Ordering::Acquire) { return unavailable(); }
        let status = if entry.sealed.load(Ordering::Acquire) || matches!(entry.source, Source::Local(..)) {
            "analyzing"
        } else { "waiting" };
        if status == "waiting" && r.capture_id.is_some() {
            return Some(AnalysisReply::Progress { status, bytes: entry.covered.load(Ordering::Acquire) });
        }
        Some(AnalysisReply::Status(status))
    }
}
impl Drop for Service {
    fn drop(&mut self) { self.shutdown(); }
}

pub fn shutdown() {
    if let Some(service) = SERVICE.get() { service.shutdown(); }
}
fn load(root: &Path, key: &str, expected: f64) -> Option<Features> {
    let file = fs::File::open(root.join(format!("{key}.json"))).ok()?;
    if file.metadata().ok()?.len() > 512 * 1024 { return None }
    let f: Features =
        serde_json::from_reader(std::io::BufReader::new(file)).ok()?;
    (f.eligible() && (f.seconds - expected).abs() <= 1.0).then_some(f)
}
fn save(root: &Path, key: &str, data: &Features) -> std::io::Result<()> {
    fs::create_dir_all(root)?;
    let mut staged = NamedTempFile::new_in(root)?;
    serde_json::to_writer(staged.as_file_mut(), data)?;
    staged.as_file().sync_all()?;
    staged.persist(root.join(format!("{key}.json")))?;
    Ok(())
}
#[tauri::command]
pub async fn request_track_analysis(request: AnalysisRequest)
    -> Option<AnalysisReply> {
    // Keep filesystem lookup off the UI and the async audio forwarding runtime.
    tauri::async_runtime::spawn_blocking(move ||
                        {
                            let home =
                                std::env::var_os("USERPROFILE").or_else(||
                                            std::env::var_os("HOME"))?;
                            SERVICE.get_or_init(||
                                        Service::new(PathBuf::from(home).join(".lume-player").join("analysis-cache"))).request(request,
                                super::media_proxy::proxy_base_url())
                        }).await.ok().flatten()
}

#[tauri::command]
pub async fn release_track_capture(track_id: String, proxy_url: String, capture_id: String) {
    let Some(service) = SERVICE.get() else { return };
    let Some(base) = super::media_proxy::proxy_base_url() else { return };
    if let Some(source) = proxy_source(&proxy_url, &base) {
        let _ = tauri::async_runtime::spawn_blocking(move ||
            service.release(&track_id, &source, &capture_id)).await;
    }
}

#[derive(Clone,PartialEq)]
struct Object {
    total: u64,
    validator: Arc<str>,
}
// Accepted contiguous edges allow a later Range that fills the remaining gap to
// finish independently of a paused client. The disk worker still verifies every byte.
struct CapturedEdges {
    object: Object,
    prefix_end: u64,
    suffix_start: u64,
}

struct Packet {
    entry: Arc<Entry>,
    object: Object,
    suffix: &'static str,
    offset: u64,
    bytes: Bytes,
}
struct Spool {
    file: NamedTempFile,
    object: Object,
    ranges: Vec<(u64, u64)>,
}
impl Spool {
    fn new(root: &Path, object: &Object, suffix: &str) -> Option<Self> {
        let file =
            tempfile::Builder::new().prefix("audio-").suffix(suffix).tempfile_in(root).ok()?;
        Some(Self { file, object: object.clone(), ranges: Vec::new() })
    }
    fn write(&mut self, offset: u64, buf: &[u8]) -> std::io::Result<bool> {
        let end = offset + buf.len() as u64;
        if buf.is_empty() || end > self.object.total { return Ok(false) }
        self.file.seek(SeekFrom::Start(offset))?;
        self.file.write_all(buf)?;
        let first = self.ranges.partition_point(|r| r.1 < offset);
        let after = self.ranges.partition_point(|r| r.0 <= end);
        let mut merged = (offset, end);
        if after > first {
            merged =
                (offset.min(self.ranges[first].0),
                    end.max(self.ranges[after - 1].1));
        }
        self.ranges.splice(first..after, [merged]);
        if self.ranges.len() > 512 {
            return Err(std::io::Error::other("fragmented audio stream"))
        }
        Ok(self.ranges.as_slice() == [(0, self.object.total)])
    }
}
pub(super) struct Tap {
    entry: Arc<Entry>,
    tx: SyncSender<Option<Packet>>,
    object: Object,
    suffix: &'static str,
    next: u64,
    end: u64,
    start: u64,
    claimed: bool,
    pending: BytesMut,
}
fn response_range(status: u16, cl: Option<&str>, cr: Option<&str>)
    -> Option<(u64, u64, u64)> {
    let len = cl.map(str::parse::<u64>).transpose().ok()?;
    let (start, end, total) =
        match status {
            200 if cr.is_none() => (0, len?, len?),
            206 => {
                let (interval, total) =
                    cr?.strip_prefix("bytes ")?.split_once('/')?;
                let (s, e) = interval.split_once('-')?;
                let (s, e, total) =
                    (s.parse().ok()?, e.parse::<u64>().ok()?.checked_add(1)?,
                        total.parse().ok()?);
                if s >= e || e > total || len.is_some_and(|l| l != e - s) {
                    return None
                }
                (s, e, total)
            }
            _ => return None,
        };
    (total > 0 && total <= MAX_BYTES).then_some((start, end, total))
}
pub(super) fn tap(target: &str, status: u16, cl: Option<&str>,
    cr: Option<&str>, ct: &str, validator: Option<&str>) -> Option<Tap> {
    service_tap(SERVICE.get()?, target, status, cl, cr, ct, validator)
}
fn service_tap(s: &Service, target: &str, status: u16, cl: Option<&str>,
    cr: Option<&str>, ct: &str, validator: Option<&str>) -> Option<Tap> {
    let entries = s.entries.lock().ok()?;
    let e = entries.iter().find(|e| matches!(&e.source, Source::Proxy(url) if url == target)
        && !e.sealed.load(Ordering::Acquire) && !e.capture_failed.load(Ordering::Acquire))?.clone();
    drop(entries);
    let declared_total = match status {
        200 if cr.is_none() => cl,
        206 => cr.and_then(|range| range.strip_prefix("bytes ")?.split_once('/').map(|(_, total)| total)),
        _ => None,
    };
    if declared_total.and_then(|n| n.parse::<u64>().ok()).is_some_and(|n| n > MAX_BYTES) {
        e.capture_failed.store(true, Ordering::Release);
        return None;
    }
    let (next, end, total) = response_range(status, cl, cr)?;
    // Without a representation validator only one response may supply the object.
    let etag = validator.filter(|v| v.len() >= 2 && v.starts_with('"') && v.ends_with('"'));
    if etag.is_none() && (next != 0 || end != total) { return None; }
    let validator = etag.map(|tag| format!("etag:{tag}")).unwrap_or_else(||
        format!("response:{}", RESPONSE.fetch_add(1, Ordering::Relaxed)));
    let suffix =
        if ct.contains("flac") {
            ".flac"
        } else if ct.contains("mp4") {
            ".m4a"
        } else if ct.contains("ogg") {
            ".ogg"
        } else if ct.contains("aac") {
            ".aac"
        } else if ct.contains("mpeg") {
            ".mp3"
        } else if ct.contains("wav") { ".wav" } else { ".bin" };
    Some(Tap {
            entry: e,
            tx: s.writes.clone(),
            object: Object { total, validator: validator.into() },
            suffix,
            next, end, start: next, claimed: false, pending: BytesMut::new(),
        })
}
const CAPTURE_BLOCK: usize = 256 * 1024;

impl Tap {
    pub(super) fn completing_response_size(&self) -> Option<u64> {
        if !self.allow_read_ahead() { return None; }
        let already_covered = if self.start == 0 && self.end == self.object.total {
            true
        } else {
            self.entry.edges.lock().unwrap().as_ref().is_some_and(|edges| {
                edges.object == self.object && edges.prefix_end >= self.start && edges.suffix_start <= self.end
            })
        };
        already_covered.then_some(self.end - self.start)
    }
    pub(super) fn claim_read_ahead(&mut self) -> bool {
        self.claimed = self.entry.reader_claimed.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_ok();
        self.claimed
    }
    pub(super) fn allow_read_ahead(&self) -> bool {
        self.entry.read_ahead.load(Ordering::Acquire) &&
            !self.entry.cancelled.load(Ordering::Acquire) &&
            !self.entry.sealed.load(Ordering::Acquire) &&
            !self.entry.capture_failed.load(Ordering::Acquire)
    }
    fn active(&self) -> bool {
        !self.entry.cancelled.load(Ordering::Acquire) && !self.entry.sealed.load(Ordering::Acquire) &&
            !self.entry.capture_failed.load(Ordering::Acquire)
    }
    fn flush(&mut self) {
        if self.pending.is_empty() || !self.active() { return; }
        let bytes = self.pending.split().freeze();
        let offset = self.next - bytes.len() as u64;
        let packet = Packet { entry: self.entry.clone(), object: self.object.clone(),
            suffix: self.suffix, offset, bytes };
        // Serialize publication of a packet and its accepted-edge metadata.
        let mut state = self.entry.edges.lock().unwrap();
        if self.tx.try_send(Some(packet)).is_err() {
            // A stalled disk must not stall playback or publish a silently incomplete object.
            self.entry.capture_failed.store(true, Ordering::Release);
            return;
        }
        if state.as_ref().is_none_or(|edges| edges.object != self.object) {
            *state = Some(CapturedEdges { object: self.object.clone(), prefix_end: 0, suffix_start: self.object.total });
        }
        let edges = state.as_mut().unwrap();
        if offset <= edges.prefix_end { edges.prefix_end = edges.prefix_end.max(self.next); }
        if self.next >= edges.suffix_start { edges.suffix_start = edges.suffix_start.min(offset); }
    }
    pub(super) fn push(&mut self, bytes: &Bytes) {
        if !self.active() { return; }
        if self.next.saturating_add(bytes.len() as u64) > self.end {
            self.entry.capture_failed.store(true, Ordering::Release);
            return;
        }
        let mut remaining = bytes.as_ref();
        while !remaining.is_empty() {
            let n = remaining.len().min(CAPTURE_BLOCK - self.pending.len());
            self.pending.extend_from_slice(&remaining[..n]);
            self.next += n as u64;
            remaining = &remaining[n..];
            if self.pending.len() == CAPTURE_BLOCK || self.next == self.end { self.flush(); }
            if !self.active() { break; }
        }
    }
}
impl Drop for Tap {
    fn drop(&mut self) {
        self.flush();
        if self.claimed { self.entry.reader_claimed.store(false, Ordering::Release); }
    }
}
