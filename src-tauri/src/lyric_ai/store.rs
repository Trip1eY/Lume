//! Explicit installs only. Archive paths and the network cannot select a destination or a digest.
use super::{APPLE_SILICON, ENGINE};
use flate2::read::GzDecoder;
use reqwest::{header, Client, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, MutexGuard},
    time::Duration,
};
use tempfile::NamedTempFile;
use zip::ZipArchive;

#[derive(Deserialize)]
struct Artifact {
    name: String,
    bytes: u64,
    sha256: String,
    #[serde(default)]
    url: String,
    fallback: Option<String>,
    member: Option<String>,
}

impl Artifact {
    fn partial(&self, root: &Path) -> PathBuf {
        root.join(format!("{}.part", self.name))
    }
}

#[derive(Deserialize)]
struct Manifest {
    version: String,
    archive: Artifact,
    dictionaries: Vec<Artifact>,
    members: Vec<Artifact>,
}

impl Manifest {
    fn downloads(&self) -> impl Iterator<Item = &Artifact> {
        std::iter::once(&self.archive).chain(&self.dictionaries)
    }

    fn installed_files(&self) -> impl Iterator<Item = &Artifact> {
        self.members.iter().chain(&self.dictionaries)
    }
}

// Embedded at build time. Never trust a manifest from a downloaded or user-supplied ZIP.
static PACK: LazyLock<Manifest> = LazyLock::new(|| {
    let source = if APPLE_SILICON {
        include_str!("manifest-macos-arm64.json")
    } else {
        include_str!("manifest.json")
    };
    serde_json::from_str(source).expect("invalid lyric model manifest")
});

pub(super) fn version() -> &'static str {
    &PACK.version
}

#[derive(Clone, Copy, PartialEq)]
enum Stop {
    No,
    Pause,
    Cancel,
}

struct Task {
    root: PathBuf,
    phase: &'static str,
    received: u64,
    error: String,
    stop: Stop,
}

impl Task {
    fn busy(&self) -> bool {
        matches!(self.phase, "downloading" | "verifying")
    }
}

// Only one worker writes the staging files. No hashing, network reads or ZIP work under this lock.
static TASK: Mutex<Option<Task>> = Mutex::new(None);

fn lock() -> MutexGuard<'static, Option<Task>> {
    TASK.lock().unwrap_or_else(|e| e.into_inner())
}

fn redirected(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT, including junctions
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

fn file_size(path: &Path) -> Option<u64> {
    fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file() && !redirected(m))
        .map(|m| m.len())
}

fn check_root(root: &Path) -> Result<(), String> {
    if !fs::symlink_metadata(root).is_ok_and(|m| m.is_dir() && !redirected(&m)) {
        return Err("歌词模型目录无效或已重定向".into());
    }
    Ok(())
}

// Windows looks for dependent DLLs beside the executable. Never allow a second
// runtime or DLL redirection in this directory. Ordinary scratch directories
// and unrelated non-executable files are not touched.
fn check_layout(root: &Path) -> Result<(), String> {
    check_root(root)?;
    for item in fs::read_dir(root).map_err(|_| "无法检查歌词模型目录")? {
        let item = item.map_err(|_| "无法读取歌词模型目录")?;
        let meta = item.metadata().map_err(|_| "无法检查歌词模型文件")?;
        if redirected(&meta) || !(meta.is_file() || meta.is_dir()) {
            return Err("歌词模型目录中包含非普通文件".into());
        }
        let name = item.file_name();
        let lower = name
            .to_string_lossy()
            .trim_end_matches([' ', '.'])
            .to_ascii_lowercase();
        let loadable = lower.ends_with(".exe")
            || lower.ends_with(".dll")
            || (APPLE_SILICON
                && [".dylib", ".so", ".framework", ".metallib", ".metal"]
                    .iter()
                    .any(|suffix| lower.ends_with(*suffix)));
        if lower == "tifa.exe.local"
            || lower == "tifa.exe.manifest"
            || (loadable && !PACK.members.iter().any(|f| name == f.name.as_str()))
        {
            return Err("歌词模型目录包含未知程序或运行库，请检查目录后重试".into());
        }
    }
    Ok(())
}

fn pending_bytes(root: &Path) -> u64 {
    PACK.downloads()
        .map(|f| file_size(&f.partial(root)).unwrap_or_default().min(f.bytes))
        .sum()
}

// Cheap UI polling only. Before launch the inference worker checks every digest.
fn installed(root: &Path) -> bool {
    PACK.installed_files()
        .all(|f| file_size(&root.join(&f.name)) == Some(f.bytes))
}

pub(super) fn status(root: &Path) -> Value {
    let total: u64 = PACK.downloads().map(|f| f.bytes).sum();
    let guard = lock();
    let (state, received, error) = if let Some(task) = guard.as_ref().filter(|t| t.root == root) {
        (task.phase, task.received, task.error.as_str())
    } else if installed(root) {
        ("ready", total, "")
    } else if PACK.downloads().any(|file| file.partial(root).exists()) {
        ("paused", pending_bytes(root), "")
    } else {
        ("absent", 0, "")
    };
    json!({
        "state": state, "path": root, "received": received, "total": total,
        "error": error, "version": version(), "archive": PACK.archive.name,
        "canUninstall": state == "error" && installed(root)
    })
}

fn progress(phase: &'static str, received: u64) -> Result<(), String> {
    let mut state = lock();
    let task = state.as_mut().ok_or("任务已结束")?;
    if task.stop != Stop::No {
        return Err("任务已停止".into());
    }
    task.phase = phase;
    task.received = received;
    Ok(())
}

fn write_error(_: io::Error) -> String {
    "无法写入模型文件，请检查磁盘空间和目录权限".into()
}

fn remove(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法删除模型文件，请确认文件未被占用后重试".into()),
    }
}

fn remove_parts(root: &Path) -> Result<(), String> {
    PACK.downloads()
        .try_for_each(|file| remove(&file.partial(root)))
}

fn checked_copy(reader: impl Read, mut writer: impl Write, file: &Artifact) -> Result<(), String> {
    let mut input = reader.take(file.bytes + 1);
    let mut buf = vec![0; 256 * 1024];
    let mut hash = Sha256::new();
    let mut length = 0;
    loop {
        let count = input
            .read(&mut buf)
            .map_err(|_| format!("读取 {} 失败", file.name))?;
        if count == 0 {
            break;
        }
        length += count as u64;
        if length > file.bytes {
            break;
        }
        hash.update(&buf[..count]);
        writer.write_all(&buf[..count]).map_err(write_error)?;
    }
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if length != file.bytes || digest != file.sha256 {
        return Err(format!(
            "{} 的大小或 SHA-256 校验失败，请重新下载或导入",
            file.name
        ));
    }
    Ok(())
}

fn check_path(path: &Path, file: &Artifact) -> Result<(), String> {
    if file_size(path) != Some(file.bytes) {
        return Err(format!("{} 缺失或不完整", file.name));
    }
    let source = File::open(path).map_err(|_| format!("无法读取 {}", file.name))?;
    checked_copy(source, io::sink(), file)
}

/// Called on the inference worker before loading any code, even on a cold app start.
pub(super) fn verify_installed(root: &Path) -> Result<(), String> {
    check_layout(root)?;
    for file in PACK.installed_files() {
        check_path(&root.join(&file.name), file)?;
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::PermissionsExt;
        let meta = fs::metadata(root.join(ENGINE)).map_err(|_| "无法读取模型权限")?;
        if meta.permissions().mode() & 0o100 == 0 {
            return Err("模型引擎无执行权限，请重新安装".into());
        }
        let status = std::process::Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict"])
            .args(
                PACK.members
                    .iter()
                    .filter(|f| f.name == ENGINE || f.name.ends_with(".dylib"))
                    .map(|f| root.join(&f.name)),
            )
            .output();
        if !status.is_ok_and(|s| s.status.success()) {
            return Err("macOS 未能验证歌词引擎签名，已保留原歌词".into());
        }
    }
    Ok(())
}

fn stage(input: impl Read, file: &Artifact, root: &Path) -> Result<NamedTempFile, String> {
    let mut temp = NamedTempFile::new_in(root).map_err(write_error)?;
    checked_copy(input, &mut temp, file)?;
    temp.as_file().sync_all().map_err(write_error)?;
    Ok(temp)
}

fn extract(
    zip: &mut ZipArchive<File>,
    member: &str,
    file: &Artifact,
    root: &Path,
) -> Result<NamedTempFile, String> {
    let item = zip
        .by_name(member)
        .map_err(|_| format!("模型包缺少 {member} 或格式不支持"))?;
    if !item.is_file() || item.size() != file.bytes {
        return Err(format!("模型包中的 {} 大小或格式不正确", file.name));
    }
    stage(item, file, root)
}

fn open_zip(file: File) -> Result<ZipArchive<File>, String> {
    if file.metadata().map_err(|_| "无法读取模型包")?.len() > 64 * 1024 * 1024 {
        return Err("模型包过大，请选择对应版本的歌词补全包".into());
    }
    ZipArchive::new(file).map_err(|_| "模型 ZIP 文件已损坏或格式不支持".into())
}

type Staged = Vec<(String, NamedTempFile)>;

// Both sources authenticate the complete release archive before decoding it.
// Never call unpack(): every output name must come from the embedded manifest.
fn expand_tifa(input: impl Read, members: &[Artifact], root: &Path) -> Result<Staged, String> {
    let mut archive = tar::Archive::new(GzDecoder::new(input).take(128 * 1024 * 1024));
    let mut staged = Staged::new();
    for item in archive.entries().map_err(|_| "无法读取 TIFA 压缩包")? {
        let item = item.map_err(|_| "TIFA 压缩包损坏")?;
        let name = item.path_bytes();
        let Some(file) = members.iter().find(|file| {
            file.member
                .as_ref()
                .is_some_and(|m| m.as_bytes() == name.as_ref())
        }) else {
            continue;
        };
        if !item.header().entry_type().is_file()
            || item.size() != file.bytes
            || staged.iter().any(|(n, _)| n == &file.name)
        {
            return Err(format!("TIFA 包内的 {} 重复或格式错误", file.name));
        }
        staged.push((file.name.clone(), stage(item, file, root)?));
    }
    if staged.len() != members.len() {
        return Err("TIFA 包缺少必需文件".into());
    }
    Ok(staged)
}

fn unpack(root: &Path, file: File) -> Result<Staged, String> {
    let mut zip = open_zip(file)?;
    let compressed = extract(&mut zip, &PACK.archive.name, &PACK.archive, root)?;
    let mut staged = expand_tifa(
        compressed.reopen().map_err(|_| "无法读取 TIFA 包")?,
        &PACK.members,
        root,
    )?;
    for file in &PACK.dictionaries {
        staged.push((
            file.name.clone(),
            extract(&mut zip, &file.name, file, root)?,
        ));
    }
    Ok(staged)
}

// Bound long GitHub release transfers so a connection that drops can resume.
fn range_end(offset: u64, size: u64) -> u64 {
    if size <= 4 * 1024 * 1024 {
        size - 1
    } else {
        (offset + 3 * 1024 * 1024).min(size) - 1
    }
}

fn range_start(
    status: StatusCode,
    range: Option<&str>,
    offset: u64,
    size: u64,
) -> Result<u64, String> {
    if status == StatusCode::OK {
        return Ok(0);
    }
    if status == StatusCode::PARTIAL_CONTENT
        && range == Some(format!("bytes {offset}-{}/{size}", range_end(offset, size)).as_str())
    {
        return Ok(offset);
    }
    Err(format!(
        "下载响应异常（{}），可重试或导入离线包",
        status.as_u16()
    ))
}

async fn transfer(
    client: &Client,
    root: &Path,
    file: &Artifact,
    url: &str,
    base: u64,
) -> Result<(), String> {
    let path = file.partial(root);
    let mut done = file_size(&path).ok_or("下载临时文件不存在")?;
    if done == file.bytes {
        return Ok(());
    }
    // Never truncate or append to someone else's file through an existing hard link.
    let mut temp = NamedTempFile::new_in(root).map_err(write_error)?;
    if done > 0 {
        let mut prefix = File::open(&path).map_err(write_error)?.take(done);
        if io::copy(&mut prefix, &mut temp).map_err(write_error)? != done {
            return Err("模型续传文件已更改".into());
        }
    }
    let mut out = temp.persist(&path).map_err(|e| write_error(e.error))?;
    progress("downloading", base + done)?;
    while done < file.bytes {
        let end = range_end(done, file.bytes);
        let mut request = client
            .get(url)
            .header(header::ACCEPT_ENCODING, "identity")
            .header(header::ACCEPT, "application/octet-stream");
        if done > 0 || end + 1 < file.bytes {
            request = request.header(header::RANGE, format!("bytes={done}-{end}"));
        }
        let mut response = request
            .send()
            .await
            .map_err(|_| "无法连接模型下载源，请检查网络或导入离线包")?;
        let range = response
            .headers()
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok());
        let start = range_start(response.status(), range, done, file.bytes)?;
        let limit = if response.status() == StatusCode::OK {
            file.bytes
        } else {
            end + 1
        };
        if response
            .content_length()
            .is_some_and(|n| n != limit - start)
        {
            return Err("下载文件长度与清单不符，请重新下载".into());
        }
        // If a server ignores Range it sends the complete object. Restart at byte zero.
        if start != done {
            use std::io::Seek;
            out.set_len(0).map_err(write_error)?;
            out.rewind().map_err(write_error)?;
            done = 0;
        }
        progress("downloading", base + done)?;
        while let Some(chunk) = response.chunk().await.map_err(|_| "下载中断，可继续下载")?
        {
            done += chunk.len() as u64;
            if done > limit {
                return Err("下载文件超过预期长度".into());
            }
            out.write_all(&chunk).map_err(write_error)?;
            progress("downloading", base + done)?;
        }
        if done != limit {
            return Err("下载不完整，可继续下载".into());
        }
    }
    out.sync_all().map_err(write_error)
}

async fn download(root: &Path) -> Result<Staged, String> {
    let client = Client::builder()
        .https_only(true)
        .no_gzip()
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(30))
        .user_agent("Lume-Lyric-Alignment")
        .build()
        .map_err(|_| "无法初始化模型下载")?;
    let mut base = 0;
    for file in PACK.downloads() {
        let path = file.partial(root);
        if file_size(&path).is_none_or(|n| n > file.bytes) {
            remove(&path)?;
            File::create_new(&path).map_err(write_error)?;
        }
        let mut result = transfer(&client, root, file, &file.url, base).await;
        for delay in [500, 1500] {
            if result.is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(delay)).await;
            progress("downloading", base + file_size(&path).unwrap_or(0))?;
            result = transfer(&client, root, file, &file.url, base).await;
        }
        if let Err(error) = result {
            let Some(fallback) = &file.fallback else {
                return Err(error);
            };
            transfer(&client, root, file, fallback, base)
                .await
                .map_err(|_| error)?;
        }
        base += file.bytes;
    }
    progress("verifying", base)?;
    for file in PACK.downloads() {
        let path = file.partial(root);
        if let Err(error) = check_path(&path, file) {
            remove(&path)?;
            return Err(error);
        }
    }
    let archive = File::open(PACK.archive.partial(root)).map_err(|_| "无法读取 TIFA 包")?;
    let mut staged = expand_tifa(archive, &PACK.members, root)?;
    for file in &PACK.dictionaries {
        let source = File::open(file.partial(root)).map_err(|_| "无法读取发音词典")?;
        staged.push((file.name.clone(), stage(source, file, root)?));
    }
    Ok(staged)
}

fn fetch(root: &Path) -> Result<Staged, String> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "无法创建下载任务")?;
    rt.block_on(async {
        let mut future = std::pin::pin!(download(root));
        loop {
            // Drop even a blocked connect or read promptly when a user pauses or cancels.
            if let Ok(result) = tokio::time::timeout(Duration::from_millis(180), &mut future).await
            {
                return result;
            }
            if lock().as_ref().is_none_or(|t| t.stop != Stop::No) {
                return Err("任务已停止".into());
            }
        }
    })
}

fn install(root: &Path, mut staged: Staged) -> Result<(), String> {
    check_layout(root)?;
    // All outputs are pinned and already checked. Publish the executable last.
    staged.sort_by_key(|(name, _)| name == ENGINE);
    for (name, file) in staged {
        #[cfg(target_os = "macos")]
        if name == ENGINE {
            use std::os::unix::fs::PermissionsExt;
            file.as_file()
                .set_permissions(fs::Permissions::from_mode(0o700))
                .map_err(write_error)?;
        }
        file.persist(root.join(name))
            .map_err(|_| "模型文件被占用或无法写入，请稍后重试")?;
    }
    remove_parts(root)
}

fn run(root: &Path, archive: Option<File>) {
    let result = match archive {
        Some(file) => unpack(root, file),
        None => fetch(root),
    };
    let mut guard = lock();
    let Some(task) = guard.as_mut() else { return };
    let result = match task.stop {
        Stop::Pause => {
            task.phase = "paused";
            task.received = pending_bytes(root);
            return;
        }
        Stop::Cancel => remove_parts(root),
        Stop::No => result.and_then(|staged| install(root, staged)),
    };
    match result {
        Ok(()) => *guard = None,
        Err(error) => {
            task.phase = "error";
            task.error = error;
            task.received = pending_bytes(root);
        }
    }
}

fn exclusive(root: &Path) -> Result<File, String> {
    fs::create_dir_all(root).map_err(write_error)?;
    check_root(root)?;
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(".install.lock"))
        .map_err(write_error)?;
    file.try_lock()
        .map_err(|_| "另一个播放器正在操作歌词模型")?;
    Ok(file)
}

fn start(root: &Path, archive: Option<File>) -> Result<(), String> {
    let mut guard = lock();
    if guard.as_ref().is_some_and(Task::busy) {
        return Err("已有模型任务正在进行".into());
    }
    let claim = exclusive(root)?;
    check_layout(root)?;
    *guard = Some(Task {
        root: root.to_owned(),
        phase: if archive.is_some() {
            "verifying"
        } else {
            "downloading"
        },
        received: if archive.is_some() {
            0
        } else {
            pending_bytes(root)
        },
        error: String::new(),
        stop: Stop::No,
    });
    let path = root.to_owned();
    std::thread::Builder::new()
        .name("lyric-package".into())
        .spawn(move || {
            let _claim = claim;
            run(&path, archive);
        })
        .map_err(|_| {
            *guard = None;
            "无法启动模型任务".to_string()
        })?;
    Ok(())
}

pub(super) fn import(root: &Path, zip: &Path) -> Result<(), String> {
    let file = File::open(zip).map_err(|_| "无法打开离线模型包")?;
    start(root, Some(file))
}

pub(super) fn action(root: &Path, action: &str) -> Result<(), String> {
    match action {
        "download" | "resume" | "retry" => start(root, None),
        "pause" | "cancel" | "uninstall" => {
            let mut guard = lock();
            if let Some(task) = guard.as_mut().filter(|t| t.busy()) {
                if task.root != root || action == "uninstall" {
                    return Err("请先取消正在进行的模型任务".into());
                }
                if action == "cancel" {
                    task.stop = Stop::Cancel;
                } else if task.stop == Stop::No && task.phase == "downloading" {
                    task.stop = Stop::Pause;
                }
                return Ok(());
            }
            if action == "pause" {
                return Ok(());
            }
            if root.exists() {
                let _claim = exclusive(root)?;
                if action == "uninstall" {
                    for file in PACK.installed_files() {
                        remove(&root.join(&file.name))?;
                    }
                }
                remove_parts(root)?;
            }
            *guard = None;
            Ok(())
        }
        _ => Err("未知模型操作".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn test_file() -> Artifact {
        Artifact {
            name: "fixture.bin".into(),
            bytes: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
            url: String::new(),
            fallback: None,
            member: None,
        }
    }

    #[test]
    fn integrity_rejects_wrong_length_and_same_length_corruption() {
        let file = test_file();
        checked_copy(&b"abc"[..], io::sink(), &file).unwrap();
        for bytes in [&b"ab"[..], &b"abd"[..], &b"abcd"[..]] {
            assert!(checked_copy(bytes, io::sink(), &file).is_err());
        }
    }

    #[test]
    fn resume_restarts_if_range_ignored_and_rejects_unrelated_bytes() {
        assert_eq!(range_start(StatusCode::OK, None, 3, 8), Ok(0));
        assert_eq!(
            range_start(StatusCode::PARTIAL_CONTENT, Some("bytes 3-7/8"), 3, 8),
            Ok(3)
        );
        for header in [
            None,
            Some("bytes 0-7/8"),
            Some("bytes 3-7/9"),
            Some("bytes 3-8/8"),
        ] {
            assert!(range_start(StatusCode::PARTIAL_CONTENT, header, 3, 8).is_err());
        }
        assert!(range_start(StatusCode::NOT_FOUND, None, 0, 8).is_err());
        let partial = StatusCode::PARTIAL_CONTENT;
        assert_eq!(
            range_start(partial, Some("bytes 0-3145727/5000000"), 0, 5000000),
            Ok(0)
        );
        assert_eq!(
            range_start(
                partial,
                Some("bytes 3145728-4999999/5000000"),
                3145728,
                5000000
            ),
            Ok(3145728)
        );
        assert!(range_start(partial, Some("bytes 0-3145727/5000000"), 3145728, 5000000).is_err());
    }

    #[test]
    fn zip_import_selects_only_expected_root_members_and_checks_content() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("models");
        fs::create_dir(&root).unwrap();
        let mut writer = ZipWriter::new(tempfile::tempfile().unwrap());
        for (name, payload) in [
            ("../outside", b"abc"),
            ("archive/fixture.bin", b"abc"),
            ("fixture.bin", b"bad"),
            ("verified.bin", b"abc"),
        ] {
            writer
                .start_file(name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(payload).unwrap();
        }
        let mut archive = open_zip(writer.finish().unwrap()).unwrap();
        let expected = test_file();
        assert!(extract(&mut archive, "fixture.bin", &expected, &root).is_err());
        assert!(extract(&mut archive, "missing.bin", &expected, &root).is_err());
        let verified = extract(&mut archive, "verified.bin", &expected, &root).unwrap();
        assert_eq!(fs::read(verified.path()).unwrap(), b"abc");
        assert!(!root.join("archive").exists() && !dir.path().join("outside").exists());
    }

    #[test]
    fn archive_stages_only_pinned_files_and_rejects_unexpected_content() {
        use flate2::{write::GzEncoder, Compression};
        fn fixture(names: &[&str]) -> Vec<u8> {
            let mut tar = tar::Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
            for name in names {
                let mut header = tar::Header::new_gnu();
                header.set_size(3);
                header.set_mode(0o644);
                header.set_cksum();
                tar.append_data(&mut header, name, &b"abc"[..]).unwrap();
            }
            tar.into_inner().unwrap().finish().unwrap()
        }
        let root = tempfile::tempdir().unwrap();
        let mut files = [test_file()];
        files[0].member = Some("release/models/fixture.bin".into());
        let path = root.path();
        let valid = fixture(&["release/models/fixture.bin", "extra.dll"]);
        let staged = expand_tifa(&valid[..], &files, path).unwrap();
        assert_eq!(staged.len(), 1);
        assert_eq!(staged[0].0, "fixture.bin");
        assert_eq!(fs::read(staged[0].1.path()).unwrap(), b"abc");
        assert!(!path.join("release").exists() && !path.join("extra.dll").exists());
        let missing = fixture(&["different/fixture.bin"]);
        assert!(expand_tifa(&missing[..], &files, path).is_err());
        let duplicate = fixture(&["release/models/fixture.bin", "release/models/fixture.bin"]);
        assert!(expand_tifa(&duplicate[..], &files, path).is_err());
        files[0].sha256.clear();
        assert!(expand_tifa(&valid[..], &files, path).is_err());
    }

    #[test]
    fn check_layout_rejects_extra_libraries_before_install_and_launch() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path();
        fs::create_dir(path.join("work")).unwrap();
        fs::write(path.join("untouched"), b"ok").unwrap();
        check_layout(path).unwrap();
        for name in [
            "extra.DLL",
            "other.EXE",
            "tifa.exe.local",
            "tifa.exe.manifest",
        ] {
            fs::write(path.join(name), b"data").unwrap();
            assert!(check_layout(path).is_err());
            remove(&path.join(name)).unwrap();
        }
        assert_eq!(PACK.downloads().count(), 3);
        if APPLE_SILICON {
            fs::write(path.join("extra.dylib"), b"bad").unwrap();
            assert!(check_layout(path).is_err());
            assert_eq!(PACK.installed_files().count(), 9);
            assert_eq!(PACK.downloads().map(|f| f.bytes).sum::<u64>(), 32_825_296);
        } else {
            assert_eq!(PACK.installed_files().count(), 16);
            assert_eq!(PACK.downloads().map(|f| f.bytes).sum::<u64>(), 47_929_400);
        }
    }

    #[test]
    fn macos_manifest_pins_only_required_files_and_shares_the_q4_weights() {
        let mac: Manifest =
            serde_json::from_str(include_str!("manifest-macos-arm64.json")).unwrap();
        let win: Manifest = serde_json::from_str(include_str!("manifest.json")).unwrap();
        assert_ne!(mac.version, win.version);
        assert_eq!(mac.members.len(), 7);
        assert_eq!(mac.downloads().map(|f| f.bytes).sum::<u64>(), 32_825_296);
        for item in &mac.members {
            assert!(
                matches!(item.name.as_str(), "tifa" | "tifa.gguf")
                    || item.name.ends_with(".0.dylib")
            );
            assert!(!item.name.contains('/'));
            assert_eq!(item.sha256.len(), 64);
        }
        for item in mac
            .installed_files()
            .filter(|f| f.name.ends_with(".txt") || f.name.ends_with(".gguf"))
        {
            assert!(win.installed_files().any(|f| {
                f.name == item.name && f.sha256 == item.sha256 && f.bytes == item.bytes
            }));
        }
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[test]
    #[ignore = "Requires the pinned offline ZIP supplied by macOS CI"]
    fn macos_archive_smoke() {
        use super::super::runtime;
        assert!(runtime::loader_present());
        let path = std::env::var_os("LUME_TEST_TIFA_ZIP").expect("missing LUME_TEST_TIFA_ZIP");
        let zip = File::open(path).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let staged = unpack(&root, zip).unwrap();
        install(&root, staged).unwrap();
        verify_installed(&root).unwrap();
        let status = runtime::engine(&root)
            .unwrap()
            .current_dir(&root)
            .args(["inspect", "tifa.gguf"])
            .status()
            .unwrap();
        assert!(status.success(), "tifa inspect failed: {status}");
    }

    #[test]
    fn no_implicit_install_and_uninstall_keeps_unrelated_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("models");
        assert_eq!(status(&root)["state"], "absent");
        assert!(!root.exists());
        let claim = exclusive(&root).unwrap();
        assert!(exclusive(&root).is_err());
        drop(claim);
        fs::write(PACK.archive.partial(&root), b"prefix").unwrap();
        assert_eq!(status(&root)["state"], "paused");
        assert_eq!(status(&root)["received"], 6);
        action(&root, "cancel").unwrap();
        assert_eq!(status(&root)["state"], "absent");
        fs::write(root.join("untouched"), b"keep").unwrap();
        for file in PACK.installed_files() {
            fs::write(root.join(&file.name), b"partial").unwrap();
        }
        fs::write(root.join("unrelated.dll"), b"keep").unwrap();
        assert!(verify_installed(&root).is_err());
        action(&root, "uninstall").unwrap();
        assert!(PACK
            .installed_files()
            .all(|file| !root.join(&file.name).exists()));
        assert_eq!(fs::read(root.join("untouched")).unwrap(), b"keep");
        assert_eq!(fs::read(root.join("unrelated.dll")).unwrap(), b"keep");
    }
}
