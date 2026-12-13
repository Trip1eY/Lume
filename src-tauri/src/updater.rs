use flate2::read::DeflateDecoder;
use reqwest::header::{ACCEPT, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const GITHUB_OWNER: &str = "Trip1eY";
pub const GITHUB_REPO: &str = "Lume";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_date: String,
    pub release_url: String,
    pub notes: Vec<String>,
    pub asset_name: String,
    pub asset_size: u64,
    pub download_url: String,
    pub repo: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub downloaded: u64,
    pub total: u64,
    pub percent: f64,
    pub phase: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateManifest {
    #[serde(default)]
    app: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    date: String,
    #[serde(default)]
    notes: Vec<String>,
    #[serde(default)]
    payload: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePackageInfo {
    pub package_path: String,
    pub current_version: String,
    pub target_version: String,
    pub release_date: String,
    pub notes: Vec<String>,
    pub payload_kind: String, // "portable_exe" | "nsis_installer"
    pub payload_name: String,
    pub payload_size_bytes: u64,
    pub is_newer: bool,
}

#[derive(Debug, Clone)]
struct ZipEntryMeta {
    name: String,
    method: u16,
    comp_size: usize,
    uncomp_size: usize,
    local_header_offset: usize,
}

fn read_u16_le(data: &[u8], off: usize) -> Option<u16> {
    let b = data.get(off..off + 2)?;
    Some(u16::from_le_bytes([b[0], b[1]]))
}

fn read_u32_le(data: &[u8], off: usize) -> Option<u32> {
    let b = data.get(off..off + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn is_safe_zip_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.starts_with('\\') || name.contains(':') {
        return false;
    }
    for seg in name.split(['/', '\\']) {
        if seg == ".." {
            return false;
        }
    }
    true
}

fn parse_zip_directory(data: &[u8]) -> Result<Vec<ZipEntryMeta>, String> {
    if data.len() < 22 {
        return Err("无效的 ZIP 压缩包（文件过小）".to_string());
    }

    // Locate End of Central Directory signature 0x06054b50 from tail (max comment 65535)
    let search_start = data.len().saturating_sub(22 + 65535);
    let mut eocd_pos = None;
    for pos in (search_start..=data.len() - 22).rev() {
        if read_u32_le(data, pos) == Some(0x0605_4b50) {
            eocd_pos = Some(pos);
            break;
        }
    }
    let eocd = eocd_pos.ok_or_else(|| "无法识别 ZIP 目录结构，请确认文件未损坏".to_string())?;

    let entry_count = read_u16_le(data, eocd + 10).unwrap_or(0) as usize;
    let cd_offset = read_u32_le(data, eocd + 16).unwrap_or(0) as usize;

    let mut cursor = cd_offset;
    let mut entries = Vec::with_capacity(entry_count);

    for _ in 0..entry_count {
        if read_u32_le(data, cursor) != Some(0x0201_4b50) {
            break;
        }
        let method = read_u16_le(data, cursor + 10).unwrap_or(0);
        let comp_size = read_u32_le(data, cursor + 20).unwrap_or(0) as usize;
        let uncomp_size = read_u32_le(data, cursor + 24).unwrap_or(0) as usize;
        let name_len = read_u16_le(data, cursor + 28).unwrap_or(0) as usize;
        let extra_len = read_u16_le(data, cursor + 30).unwrap_or(0) as usize;
        let comment_len = read_u16_le(data, cursor + 32).unwrap_or(0) as usize;
        let local_header_offset = read_u32_le(data, cursor + 42).unwrap_or(0) as usize;

        let name_slice = data
            .get(cursor + 46..cursor + 46 + name_len)
            .ok_or_else(|| "ZIP 文件名区域损坏".to_string())?;
        let name = String::from_utf8_lossy(name_slice).replace('\\', "/");

        if is_safe_zip_name(&name) && !name.ends_with('/') {
            entries.push(ZipEntryMeta {
                name,
                method,
                comp_size,
                uncomp_size,
                local_header_offset,
            });
        }

        cursor = cursor + 46 + name_len + extra_len + comment_len;
        if cursor >= data.len() {
            break;
        }
    }

    Ok(entries)
}

fn read_zip_entry_bytes(data: &[u8], entry: &ZipEntryMeta) -> Result<Vec<u8>, String> {
    let off = entry.local_header_offset;
    if read_u32_le(data, off) != Some(0x0403_4b50) {
        return Err(format!("ZIP 条目头校验失败: {}", entry.name));
    }
    let name_len = read_u16_le(data, off + 26).unwrap_or(0) as usize;
    let extra_len = read_u16_le(data, off + 28).unwrap_or(0) as usize;
    let start = off + 30 + name_len + extra_len;
    let end = start
        .checked_add(entry.comp_size)
        .ok_or_else(|| "ZIP 条目大小溢出".to_string())?;
    let comp_slice = data
        .get(start..end)
        .ok_or_else(|| format!("ZIP 条目数据截断: {}", entry.name))?;

    match entry.method {
        0 => Ok(comp_slice.to_vec()),
        8 => {
            let mut decoder = DeflateDecoder::new(comp_slice);
            let mut out = Vec::with_capacity(entry.uncomp_size);
            decoder
                .read_to_end(&mut out)
                .map_err(|e| format!("ZIP 解压失败 ({}): {e}", entry.name))?;
            Ok(out)
        }
        other => Err(format!("不支持的 ZIP 压缩方式 ({other})，请使用标准 Deflate 压缩")),
    }
}

fn parse_semver(ver: &str) -> (u32, u32, u32) {
    let clean = ver.trim().trim_start_matches(['v', 'V']);
    let mut parts = clean.split('.');
    let major = parts
        .next()
        .and_then(|s| s.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok())
        .unwrap_or(0);
    let minor = parts
        .next()
        .and_then(|s| s.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok())
        .unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|s| s.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok())
        .unwrap_or(0);
    (major, minor, patch)
}

fn infer_version_from_filename(name: &str) -> Option<String> {
    let bytes = name.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i].is_ascii_digit() {
            let sub = &name[i..];
            let segs: Vec<&str> = sub.split(['.', '-', '_', ' ']).collect();
            if segs.len() >= 3
                && segs[0].chars().all(|c| c.is_ascii_digit())
                && !segs[0].is_empty()
                && segs[1].chars().all(|c| c.is_ascii_digit())
                && !segs[1].is_empty()
                && segs[2].chars().all(|c| c.is_ascii_digit())
                && !segs[2].is_empty()
            {
                return Some(format!("{}.{}.{}", segs[0], segs[1], segs[2]));
            }
        }
    }
    None
}

fn classify_exe_kind(filename: &str) -> &'static str {
    let low = filename.to_ascii_lowercase();
    if low.contains("setup") || low.contains("install") {
        "nsis_installer"
    } else {
        "portable_exe"
    }
}

fn pick_payload_entry<'a>(
    entries: &'a [ZipEntryMeta],
    manifest_payload: Option<&str>,
) -> Option<&'a ZipEntryMeta> {
    entries.iter()
        .filter_map(|entry| {
            let base = entry.name.rsplit('/').next()?;
            if manifest_payload.is_some_and(|target| {
                !base.eq_ignore_ascii_case(target) && !entry.name.eq_ignore_ascii_case(target)
            }) {
                return None;
            }
            if base.eq_ignore_ascii_case("lume-player.exe") || base.eq_ignore_ascii_case("lume.exe") {
                return Some((0, entry));
            }
            let version = infer_version_from_filename(base)?;
            base.eq_ignore_ascii_case(&format!("Lume_{version}_x64-setup.exe")).then_some((1, entry))
        })
        .min_by_key(|(priority, _)| *priority)
        .map(|(_, entry)| entry)
}

pub fn inspect_update_package(path: &str) -> Result<UpdatePackageInfo, String> {
    let pkg_path = Path::new(path);
    if !pkg_path.is_file() {
        return Err("更新文件不存在".to_string());
    }

    let file_name = pkg_path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = pkg_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "exe" {
        let meta = fs::metadata(pkg_path).map_err(|e| format!("读取文件失败: {e}"))?;
        let target_version =
            infer_version_from_filename(&file_name).unwrap_or_else(|| "未知版本".to_string());
        let is_newer = parse_semver(&target_version) > parse_semver(CURRENT_VERSION);
        let payload_kind = classify_exe_kind(&file_name).to_string();
        return Ok(UpdatePackageInfo {
            package_path: path.to_string(),
            current_version: CURRENT_VERSION.to_string(),
            target_version,
            release_date: String::new(),
            notes: vec![if payload_kind == "nsis_installer" {
                "将启动安装向导完成覆盖升级，个人设置与网易云/酷狗登录态会自动保留".to_string()
            } else {
                "将直接替换主程序并自动重启，个人设置与网易云/酷狗登录态会自动保留".to_string()
            }],
            payload_kind,
            payload_name: file_name,
            payload_size_bytes: meta.len(),
            is_newer,
        });
    }

    if ext != "zip" {
        return Err("请拖入 .zip 更新压缩包或 .exe 安装包".to_string());
    }

    let bytes = fs::read(pkg_path).map_err(|e| format!("读取更新压缩包失败: {e}"))?;
    let entries = parse_zip_directory(&bytes)?;

    let manifest: Option<UpdateManifest> = entries
        .iter()
        .find(|e| {
            let base = e.name.rsplit('/').next().unwrap_or(&e.name).to_ascii_lowercase();
            base == "manifest.json"
        })
        .and_then(|e| read_zip_entry_bytes(&bytes, e).ok())
        .and_then(|raw| {
            let text = String::from_utf8_lossy(&raw);
            let stripped = text.trim_start_matches('\u{feff}');
            serde_json::from_str::<UpdateManifest>(stripped).ok()
        });

    if let Some(ref m) = manifest {
        if !m.app.is_empty() && !m.app.eq_ignore_ascii_case("lume") {
            return Err(format!("该压缩包属于「{}」，并非 Lume 更新包", m.app));
        }
    }

    let payload_entry = pick_payload_entry(
        &entries,
        manifest.as_ref().and_then(|m| m.payload.as_deref()),
    )
    .ok_or_else(|| "压缩包内未找到可更新的 Lume 程序（.exe）".to_string())?;

    let payload_name = payload_entry
        .name
        .rsplit('/')
        .next()
        .unwrap_or(&payload_entry.name)
        .to_string();

    let target_version = manifest
        .as_ref()
        .map(|m| m.version.trim().to_string())
        .filter(|v| !v.is_empty())
        .or_else(|| infer_version_from_filename(&file_name))
        .unwrap_or_else(|| "新版本".to_string());

    let release_date = manifest
        .as_ref()
        .map(|m| m.date.trim().to_string())
        .unwrap_or_default();

    let notes = manifest
        .as_ref()
        .map(|m| m.notes.clone())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| vec!["包含最新功能优化与问题修复".to_string()]);

    let is_newer = parse_semver(&target_version) > parse_semver(CURRENT_VERSION);
    let payload_kind = classify_exe_kind(&payload_name).to_string();

    Ok(UpdatePackageInfo {
        package_path: path.to_string(),
        current_version: CURRENT_VERSION.to_string(),
        target_version,
        release_date,
        notes,
        payload_kind,
        payload_name,
        payload_size_bytes: payload_entry.uncomp_size as u64,
        is_newer,
    })
}

fn ps_escape(s: &str) -> String {
    s.replace('\'', "''")
}

pub fn apply_update_package(app: tauri::AppHandle, path: &str) -> Result<(), String> {
    let info = inspect_update_package(path)?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let stage_dir = std::env::temp_dir().join(format!("lume-update-{ts}"));
    fs::create_dir_all(&stage_dir).map_err(|e| format!("创建临时更新目录失败: {e}"))?;

    use sha2::{Digest, Sha256};
    let staged_exe: PathBuf = stage_dir.join(&info.payload_name);
    let payload = if path.to_ascii_lowercase().ends_with(".zip") {
        let bytes = fs::read(path).map_err(|e| format!("读取更新压缩包失败: {e}"))?;
        let entries = parse_zip_directory(&bytes)?;
        let entry = pick_payload_entry(&entries, Some(&info.payload_name))
            .ok_or_else(|| "解压更新包时未找到主程序".to_string())?;
        let exe_bytes = read_zip_entry_bytes(&bytes, entry)?;
        if exe_bytes.len() < 100_000 || &exe_bytes[..2] != b"MZ" {
            return Err("更新包内的程序校验失败（非有效 Windows 可执行文件）".to_string());
        }
        exe_bytes
    } else {
        let src_bytes = fs::read(path).map_err(|e| format!("读取安装包失败: {e}"))?;
        if src_bytes.len() < 100_000 || &src_bytes[..2] != b"MZ" {
            return Err("非有效 Windows 安装程序或可执行文件".to_string());
        }
        src_bytes
    };
    fs::write(&staged_exe, &payload).map_err(|e| format!("写出临时更新文件失败: {e}"))?;

    if info.payload_kind == "nsis_installer" {
        Command::new(&staged_exe)
            .spawn()
            .map_err(|e| format!("启动安装程序失败: {e}"))?;
        app.exit(0);
        return Ok(());
    }

    // Silent atomic self-swap for portable/installed exe (UTF-8 PowerShell script, ZERO cmd flash!)
    let current_exe = std::env::current_exe().map_err(|e| format!("无法定位当前程序路径: {e}"))?;
    let pid = std::process::id();

    let digest: String = Sha256::digest(&payload).iter().map(|byte| format!("{byte:02x}")).collect();
    let script = format!(
        "\u{feff}$pidToWait = {pid}\r\n$src = '{src}'\r\n$dst = '{dst}'\r\n$expected = '{digest}'\r\n{body}",
        src = ps_escape(&staged_exe.to_string_lossy()),
        dst = ps_escape(&current_exe.to_string_lossy()),
        body = include_str!("apply_update.ps1"),
    );

    let script_path = stage_dir.join("apply_lume_update.ps1");
    fs::write(&script_path, script.as_bytes()).map_err(|e| format!("生成更新脚本失败: {e}"))?;

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &script_path.to_string_lossy(),
    ]);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn().map_err(|e| format!("启动静默更新进程失败: {e}"))?;
    app.exit(0);
    Ok(())
}

// ===== GitHub Releases Automatic Update Checker & Streaming Downloader =====

fn parse_release_notes(body: &str) -> Vec<String> {
    let mut notes = Vec::new();
    for raw in body.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('>') || line.starts_with("---") {
            continue;
        }
        let cleaned = line
            .strip_prefix("- ")
            .or_else(|| line.strip_prefix("* "))
            .or_else(|| line.strip_prefix("• "))
            .map(|s| s.trim())
            .unwrap_or_else(|| {
                // Also handle numbered lists like "1. ..."
                if let Some(dot) = line.find(". ") {
                    if dot <= 3 && line[..dot].chars().all(|c| c.is_ascii_digit()) {
                        return line[dot + 2..].trim();
                    }
                }
                ""
            });
        if !cleaned.is_empty() {
            let plain = cleaned.replace("**", "").replace('`', "");
            if !plain.is_empty() {
                notes.push(plain);
            }
        }
        if notes.len() >= 8 {
            break;
        }
    }
    if notes.is_empty() {
        notes.push("包含最新功能升级与体验优化".to_string());
    }
    notes
}

fn is_trusted_release_url(url: &str) -> bool {
    let low = url.trim().to_ascii_lowercase();
    let repo_prefix = format!(
        "https://github.com/{}/{}/",
        GITHUB_OWNER.to_ascii_lowercase(),
        GITHUB_REPO.to_ascii_lowercase()
    );
    low.starts_with(&repo_prefix)
        || low.starts_with("https://objects.githubusercontent.com/")
        || low.starts_with("https://release-assets.githubusercontent.com/")
        || low.starts_with("https://github-releases.githubusercontent.com/")
}

fn select_update_asset<'a>(assets: &'a [Value], version: &str) -> Option<&'a Value> {
    let names = [format!("Lume-v{version}-update.zip"), format!("Lume_{version}_x64-setup.exe")];
    names.iter().find_map(|expected| {
        assets.iter().find(|asset| {
            asset.get("name").and_then(Value::as_str).is_some_and(|name| name.eq_ignore_ascii_case(expected))
        })
    })
}

fn sanitize_asset_filename(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("lume-update.zip");
    let safe: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    if safe.is_empty() {
        "lume-update.zip".to_string()
    } else {
        safe
    }
}

pub async fn check_github_update() -> Result<RemoteUpdateInfo, String> {
    let repo_slug = format!("{GITHUB_OWNER}/{GITHUB_REPO}");
    let ua = format!("Lume-Player/{CURRENT_VERSION}");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("初始化更新检查客户端失败: {e}"))?;

    let api_url = format!("https://api.github.com/repos/{repo_slug}/releases/latest");
    let api_resp = client
        .get(&api_url)
        .header(USER_AGENT, &ua)
        .header(ACCEPT, "application/vnd.github+json")
        .send()
        .await;

    if let Ok(resp) = api_resp {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<Value>().await {
                let tag = val
                    .get("tag_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let latest_version = tag.trim_start_matches(['v', 'V']).to_string();
                if !latest_version.is_empty() {
                    let release_date = val
                        .get("published_at")
                        .and_then(|v| v.as_str())
                        .map(|s| s.chars().take(10).collect::<String>())
                        .unwrap_or_default();
                    let release_url = val
                        .get("html_url")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("https://github.com/{repo_slug}/releases"));
                    let body = val.get("body").and_then(|v| v.as_str()).unwrap_or("");
                    let notes = parse_release_notes(body);

                    let assets = val
                        .get("assets")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();

                    let picked = select_update_asset(&assets, &latest_version);

                    let (asset_name, asset_size, download_url) = if let Some(a) = picked {
                        (
                            a.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                            a.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
                            a.get("browser_download_url")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                        )
                    } else {
                        (String::new(), 0, String::new())
                    };

                    let has_update = parse_semver(&latest_version) > parse_semver(CURRENT_VERSION)
                        && !download_url.is_empty();

                    return Ok(RemoteUpdateInfo {
                        current_version: CURRENT_VERSION.to_string(),
                        latest_version,
                        has_update,
                        release_date,
                        release_url,
                        notes,
                        asset_name,
                        asset_size,
                        download_url,
                        repo: repo_slug,
                    });
                }
            }
        }
    }

    // Fallback when api.github.com is rate-limited: resolve latest tag via web redirect
    let latest_web = format!("https://github.com/{repo_slug}/releases/latest");
    let resp = client
        .get(&latest_web)
        .header(USER_AGENT, &ua)
        .send()
        .await
        .map_err(|e| format!("连接 GitHub Releases 检查更新失败: {e}"))?;
    let final_url = resp.url().as_str().to_string();
    let tag = final_url
        .rsplit("/tag/")
        .next()
        .filter(|s| *s != final_url && !s.is_empty())
        .map(|s| s.split(['?', '#']).next().unwrap_or(s).to_string())
        .ok_or_else(|| "暂未在 GitHub Releases 上发现已发布的版本".to_string())?;
    let latest_version = tag.trim_start_matches(['v', 'V']).to_string();
    let asset_name = format!("Lume-v{latest_version}-update.zip");
    let download_url = format!(
        "https://github.com/{repo_slug}/releases/download/{tag}/{asset_name}"
    );
    let has_update = parse_semver(&latest_version) > parse_semver(CURRENT_VERSION);

    Ok(RemoteUpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version,
        has_update,
        release_date: String::new(),
        release_url: final_url,
        notes: vec!["已从 GitHub Releases 检测到新版本更新包".to_string()],
        asset_name,
        asset_size: 0,
        download_url,
        repo: repo_slug,
    })
}

pub async fn download_github_update(
    app: tauri::AppHandle,
    download_url: &str,
    asset_name: &str,
) -> Result<UpdatePackageInfo, String> {
    if !is_trusted_release_url(download_url) {
        return Err("拒绝下载不受信任来源的更新包".to_string());
    }

    let _ = app.emit(
        "lume-update-progress",
        UpdateDownloadProgress {
            downloaded: 0,
            total: 0,
            percent: 0.0,
            phase: "connecting".to_string(),
        },
    );

    let ua = format!("Lume-Player/{CURRENT_VERSION}");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {e}"))?;

    let mut resp = client
        .get(download_url)
        .header(USER_AGENT, &ua)
        .send()
        .await
        .map_err(|e| format!("下载更新包失败（请检查网络）: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub 下载返回异常状态码 ({})", resp.status().as_u16()));
    }

    let total = resp.content_length().unwrap_or(0);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let dl_dir = std::env::temp_dir().join(format!("lume-gh-dl-{ts}"));
    fs::create_dir_all(&dl_dir).map_err(|e| format!("创建临时下载目录失败: {e}"))?;
    let safe_name = sanitize_asset_filename(asset_name);
    let dest_path = dl_dir.join(&safe_name);

    let mut file = fs::File::create(&dest_path).map_err(|e| format!("创建临时更新文件失败: {e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载更新包中断: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入更新包失败: {e}"))?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let percent = if total > 0 {
                ((downloaded as f64 / total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            let _ = app.emit(
                "lume-update-progress",
                UpdateDownloadProgress {
                    downloaded,
                    total,
                    percent,
                    phase: "downloading".to_string(),
                },
            );
        }
    }
    file.flush().map_err(|e| format!("刷新更新包缓存失败: {e}"))?;
    drop(file);

    let _ = app.emit(
        "lume-update-progress",
        UpdateDownloadProgress {
            downloaded,
            total: total.max(downloaded),
            percent: 100.0,
            phase: "verifying".to_string(),
        },
    );

    inspect_update_package(&dest_path.to_string_lossy())
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn swap_checks_copy_and_launch_and_restores_original() {
        // Replace only disposable text files. Simulate launch and early process exit.
        for case in ["missing", "corrupt", "crash", "success"] {
            let dir = tempfile::tempdir().unwrap();
            let stage = dir.path().join("stage");
            fs::create_dir(&stage).unwrap();
            let dst = dir.path().join("old.txt");
            fs::write(&dst, "old").unwrap();
            if case != "missing" { fs::write(stage.join("new.txt"), "new").unwrap(); }
            let setup = r#"
$pidToWait = 2147483647
$src = Join-Path $PSScriptRoot 'new.txt'
$dst = Join-Path (Split-Path $PSScriptRoot) 'old.txt'
$expected = if ($env:LUME_CASE -in @('missing','corrupt')) { 'bad' } else { '11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437' }
function Start-Process {
    param($FilePath, [switch]$PassThru, $ErrorAction)
    $mock = [PSCustomObject]@{ Content = [IO.File]::ReadAllText($FilePath) }
    $mock | Add-Member ScriptMethod WaitForExit { return ($this.Content -eq 'new' -and $env:LUME_CASE -eq 'crash') }
    return $mock
}
"#;
            let script = stage.join("test.ps1");
            fs::write(&script, format!("{setup}\n{}", include_str!("apply_update.ps1"))).unwrap();
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
                .arg(&script).env("LUME_CASE", case).output().unwrap();
            assert_eq!(out.status.success(), case == "success", "{case}: {}", String::from_utf8_lossy(&out.stderr));
            assert_eq!(fs::read_to_string(dst).unwrap(), if case == "success" { "new" } else { "old" });
            assert_eq!(stage.join("update-error.log").exists(), case != "success");
            let backups: Vec<_> = fs::read_dir(dir.path()).unwrap().flatten().map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|ext| ext == "bak")).collect();
            assert_eq!(backups.len(), usize::from(case == "crash"), "{case} {:?}",
                fs::read_to_string(stage.join("update-error.log")));
            if case == "crash" { assert_eq!(fs::read(&backups[0]).unwrap(), b"old"); }
        }
    }
    use super::*;
    use flate2::write::DeflateEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn test_semver_compare() {
        assert!(parse_semver("0.2.0") > parse_semver("0.1.0"));
        assert!(parse_semver("0.4.0") > parse_semver("0.3.0"));
        assert!(parse_semver("v1.0.0") > parse_semver("0.9.9"));
        assert_eq!(parse_semver("v0.2.0"), (0, 2, 0));
    }

    #[test]
    fn test_release_notes_and_trusted_url() {
        let md = "## 更新内容\n- **新增** GitHub 自动检查更新\n- 支持酷狗音乐\n> 提示";
        let notes = parse_release_notes(md);
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0], "新增 GitHub 自动检查更新");
        assert!(is_trusted_release_url(
            "https://github.com/Trip1eY/Lume/releases/download/v0.4.0/Lume-v0.4.0-update.zip"
        ));
        assert!(!is_trusted_release_url("https://evil.example.com/fake.zip"));
    }

    #[test]
    fn release_selects_only_matching_lume_packages() {
        let models = serde_json::json!([{"name":"voice-model-update.zip"},{"name":"Lume-v0.5.0-update.zip"},{"name":"tools.exe"}]);
        let mut assets = models.as_array().unwrap().clone();
        assert!(select_update_asset(&assets, "0.6.0").is_none());
        assets.push(serde_json::json!({"name":"Lume_0.6.0_x64-setup.exe"}));
        assert_eq!(select_update_asset(&assets,"0.6.0").unwrap()["name"], "Lume_0.6.0_x64-setup.exe");
        assets.push(serde_json::json!({"name":"Lume-v0.6.0-update.zip"}));
        assert_eq!(select_update_asset(&assets,"0.6.0").unwrap()["name"], "Lume-v0.6.0-update.zip");
    }

    #[test]
    fn local_packages_select_known_payloads() {
        let entries = ["model.onnx", "helper.exe", "Lume_0.5.0_x64-setup.exe", "lume-player.exe"]
            .map(|name| ZipEntryMeta { name: name.into(), method: 0, comp_size: 0, uncomp_size: 0, local_header_offset: 0 });
        assert!(pick_payload_entry(&entries[..2], None).is_none());
        assert!(pick_payload_entry(&entries, Some("model.onnx")).is_none());
        assert_eq!(pick_payload_entry(&entries[..3], None).unwrap().name, "Lume_0.5.0_x64-setup.exe");
        assert_eq!(pick_payload_entry(&entries, None).unwrap().name, "lume-player.exe");
    }

    #[test]
    fn test_zip_deflate_reader() {
        // Construct a minimal valid Deflate ZIP in memory and verify our parser extracts it cleanly
        let filename = b"manifest.json";
        let plain = br#"{"app":"Lume","version":"0.2.0","notes":["test"]}"#;
        let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
        enc.write_all(plain).unwrap();
        let comp = enc.finish().unwrap();

        let mut zip = Vec::new();
        // Local file header
        zip.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        zip.extend_from_slice(&20u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&8u16.to_le_bytes()); // Deflate
        zip.extend_from_slice(&0u32.to_le_bytes()); // time/date
        zip.extend_from_slice(&0u32.to_le_bytes()); // crc
        zip.extend_from_slice(&(comp.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(plain.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(filename.len() as u16).to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(filename);
        zip.extend_from_slice(&comp);

        let cd_offset = zip.len() as u32;
        // Central directory header
        zip.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        zip.extend_from_slice(&20u16.to_le_bytes());
        zip.extend_from_slice(&20u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&8u16.to_le_bytes());
        zip.extend_from_slice(&0u32.to_le_bytes());
        zip.extend_from_slice(&0u32.to_le_bytes());
        zip.extend_from_slice(&(comp.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(plain.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(filename.len() as u16).to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u32.to_le_bytes());
        zip.extend_from_slice(&0u32.to_le_bytes()); // local offset
        zip.extend_from_slice(filename);

        let cd_size = (zip.len() as u32) - cd_offset;
        // EOCD
        zip.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());
        zip.extend_from_slice(&1u16.to_le_bytes());
        zip.extend_from_slice(&1u16.to_le_bytes());
        zip.extend_from_slice(&cd_size.to_le_bytes());
        zip.extend_from_slice(&cd_offset.to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes());

        let entries = parse_zip_directory(&zip).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "manifest.json");
        let decoded = read_zip_entry_bytes(&zip, &entries[0]).unwrap();
        assert_eq!(decoded, plain);
    }
}
