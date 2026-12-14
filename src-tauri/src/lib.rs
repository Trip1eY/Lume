mod kugou;
mod kugou_crypto;
mod media_proxy;
mod lyric_ai;
#[cfg(debug_assertions)]
pub use lyric_ai::lyric_ai_dev;
mod platform_marker;
mod track_analysis;
mod netease;
mod netease_crypto;
mod qqmusic;
mod qqmusic_crypto;
#[cfg(windows)]
mod updater;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use kugou::{
    KugouLyricsResult, KugouPlaylist, KugouPlaylistTracksPage, KugouQrCheckResult,
    KugouQrCreateResult, KugouSessionInfo, KugouStreamResult, KugouTrackItem,
};
use lofty::prelude::{Accessor, AudioFile, ItemKey, TaggedFileExt};
use lofty::probe::Probe;
use netease::{
    NeteaseLyricsResult, NeteaseMatchResult, NeteasePlaylist, NeteasePlaylistTracksPage,
    NeteaseQrCheckResult, NeteaseQrCreateResult, NeteaseSessionInfo, NeteaseStreamResult,
    NeteaseTrackItem,
};
use qqmusic::{
    QqMusicLyricsResult, QqMusicPlaylist, QqMusicPlaylistTracksPage, QqMusicQrCheckResult,
    QqMusicQrCreateResult, QqMusicSessionInfo, QqMusicStreamResult, QqMusicTrackItem,
};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use updater::{RemoteUpdateInfo, UpdatePackageInfo};
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMetadata {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub cover_path: Option<String>,
    pub embedded_cover: bool,
    pub lyrics_raw: Option<String>,
    pub lyrics_path: Option<String>,
}

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "flac", "wav", "m4a", "ogg", "aac", "opus", "webm"];

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn decode_text_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) && bytes.len() >= 2 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) && bytes.len() >= 2 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    String::from_utf8_lossy(bytes).into_owned()
}

const MAX_COVER_BYTES: u64 = 15 * 1024 * 1024;

fn valid_cover_file(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && (1..=MAX_COVER_BYTES).contains(&m.len()))
}

fn image_bytes_to_data_url(path: &Path) -> Option<String> {
    use std::io::Read;
    if !valid_cover_file(path) { return None; }
    let mut bytes = Vec::new();
    fs::File::open(path).ok()?.take(MAX_COVER_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_COVER_BYTES {
        return None;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("jpeg")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    };
    Some(format!("data:{};base64,{}", mime, BASE64.encode(bytes)))
}

fn find_sidecar_cover(audio_path: &Path) -> Option<String> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_string_lossy();
    let candidates = [
        format!("{stem}.jpg"),
        format!("{stem}.jpeg"),
        format!("{stem}.png"),
        format!("{stem}.webp"),
        "cover.jpg".to_string(),
        "cover.png".to_string(),
        "folder.jpg".to_string(),
    ];
    for name in candidates {
        let p = parent.join(name);
        if valid_cover_file(&p) {
            return Some(p.to_string_lossy().into_owned());
        }
    }
    None
}

fn find_sidecar_lyrics(audio_path: &Path) -> Option<(String, String)> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_string_lossy();
    for ext in ["lrc", "LRC", "qrc", "krc"] {
        let p = parent.join(format!("{stem}.{ext}"));
        if p.is_file() {
            if let Ok(bytes) = fs::read(&p) {
                return Some((decode_text_bytes(&bytes), p.to_string_lossy().into_owned()));
            }
        }
    }
    None
}

fn fallback_title_artist(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_else(|| "未知曲目".to_string());
    if let Some((left, right)) = stem.split_once(" - ") {
        let a = left.trim();
        let t = right.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string());
        }
    }
    (stem, "未知艺术家".to_string())
}

fn extract_metadata(path: &Path) -> Result<TrackMetadata, String> {
    if !path.is_file() {
        return Err(format!("文件不存在: {}", path.display()));
    }

    let (fallback_title, fallback_artist) = fallback_title_artist(path);
    let mut title = fallback_title;
    let mut artist = fallback_artist;
    let mut album = String::new();
    let mut duration = 0.0;
    let mut embedded_cover = false;
    let mut embedded_lyrics: Option<String> = None;

    if let Ok(probe) = Probe::open(path) {
        if let Ok(tagged_file) = probe.read() {
            duration = tagged_file.properties().duration().as_secs_f64();
            if let Some(tag) = tagged_file
                .primary_tag()
                .or_else(|| tagged_file.first_tag())
            {
                if let Some(t) = tag.title() {
                    let s = t.trim();
                    if !s.is_empty() {
                        title = s.to_string();
                    }
                }
                if let Some(a) = tag.artist() {
                    let s = a.trim();
                    if !s.is_empty() {
                        artist = s.to_string();
                    }
                }
                if let Some(al) = tag.album() {
                    album = al.trim().to_string();
                }
                if let Some(lyr) = tag.get_string(&ItemKey::Lyrics) {
                    let s = lyr.trim();
                    if !s.is_empty() {
                        embedded_lyrics = Some(s.to_string());
                    }
                }
                embedded_cover = tag.pictures().first().is_some_and(|pic|
                    (1..=MAX_COVER_BYTES).contains(&(pic.data().len() as u64)));
            }
        }
    }

    let cover_path = if embedded_cover { None } else { find_sidecar_cover(path) };

    let (lyrics_raw, lyrics_path) = match find_sidecar_lyrics(path) {
        Some((raw, lpath)) => (Some(raw), Some(lpath)),
        None => (embedded_lyrics, None),
    };

    let path_str = path.to_string_lossy().into_owned();
    Ok(TrackMetadata {
        id: path_str.clone(),
        path: path_str,
        title,
        artist,
        album,
        duration,
        cover_path,
        embedded_cover,
        lyrics_raw,
        lyrics_path,
    })
}

#[tauri::command]
async fn inspect_audio_file(path: String) -> Result<TrackMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || extract_metadata(Path::new(&path)))
        .await.map_err(|e| e.to_string())?
}

// Embedded artwork is loaded only for the active song or a visible queue row.
// Binary IPC keeps full-size images out of serialized track lists.
#[tauri::command]
async fn read_embedded_cover(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        if !is_audio_file(path) { return Err("不支持的音频文件".to_string()); }
        let tagged = Probe::open(path).map_err(|e| e.to_string())?
            .read().map_err(|e| e.to_string())?;
        let picture = tagged.primary_tag().or_else(|| tagged.first_tag())
            .and_then(|tag| tag.pictures().first())
            .filter(|pic| (1..=MAX_COVER_BYTES).contains(&(pic.data().len() as u64)))
            .ok_or_else(|| "无法读取内嵌封面".to_string())?;
        Ok(tauri::ipc::Response::new(picture.data().to_vec()))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_audio_folder(folder: String) -> Result<Vec<TrackMetadata>, String> {
    tauri::async_runtime::spawn_blocking(move || scan_folder(folder))
        .await.map_err(|e| e.to_string())?
}

fn scan_folder(folder: String) -> Result<Vec<TrackMetadata>, String> {
    let root = PathBuf::from(&folder);
    if !root.is_dir() {
        return Err(format!("目录不存在: {folder}"));
    }
    let mut files: Vec<PathBuf> = WalkDir::new(&root)
        .max_depth(3)
        .into_iter()
        .filter_map(|e| e.ok())
        .map(|e| e.into_path())
        .filter(|p| p.is_file() && is_audio_file(p))
        .collect();
    files.sort();

    let mut tracks = Vec::with_capacity(files.len());
    for file in files {
        if let Ok(meta) = extract_metadata(&file) {
            tracks.push(meta);
        }
    }
    Ok(tracks)
}

#[cfg(test)]
mod cover_tests {
    use super::*;

    #[test]
    fn shared_cover_is_a_path_and_oversized_images_are_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let cover = dir.path().join("cover.jpg");
        fs::write(&cover, vec![42; 768 * 1024]).unwrap();
        for i in 0..80 {
            fs::write(dir.path().join(format!("sample-{i}.wav")), b"RIFF").unwrap();
        }
        let tracks = scan_folder(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(tracks.len(), 80);
        assert!(tracks.iter().all(|track| track.cover_path.as_deref() == cover.to_str()));
        let size = serde_json::to_vec(&tracks).unwrap().len();
        println!("80 tracks, shared 768 KiB cover: {size} bytes");
        assert!(size < 128 * 1024);
        fs::File::create(&cover).unwrap().set_len(MAX_COVER_BYTES + 1).unwrap();
        assert!(find_sidecar_cover(Path::new(&tracks[0].path)).is_none());
        assert!(image_bytes_to_data_url(&cover).is_none());
    }
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(decode_text_bytes(&bytes))
}

#[tauri::command]
fn read_image_data_url(path: String) -> Result<String, String> {
    image_bytes_to_data_url(Path::new(&path)).ok_or_else(|| "无法读取封面图片".to_string())
}

// --- Native NetEase Cloud Music Commands ---
#[tauri::command]
async fn netease_get_session() -> Result<NeteaseSessionInfo, String> {
    netease::get_session().await
}

#[tauri::command]
async fn netease_qr_create() -> Result<NeteaseQrCreateResult, String> {
    netease::qr_create().await
}

#[tauri::command]
async fn netease_qr_check(unikey: String) -> Result<NeteaseQrCheckResult, String> {
    netease::qr_check(&unikey).await
}

#[tauri::command]
fn netease_logout() -> Result<(), String> {
    netease::logout()
}

#[tauri::command]
async fn netease_get_playlists() -> Result<Vec<NeteasePlaylist>, String> {
    netease::get_user_playlists().await
}

#[tauri::command]
async fn netease_get_recommend_playlists() -> Result<Vec<NeteasePlaylist>, String> {
    netease::get_recommend_playlists().await
}

#[tauri::command]
async fn netease_get_playlist_tracks(
    playlist_id: String,
    offset: usize,
    limit: usize,
) -> Result<NeteasePlaylistTracksPage, String> {
    netease::get_playlist_tracks(&playlist_id, offset, limit).await
}

#[tauri::command]
async fn netease_get_personal_fm(mode: String) -> Result<Vec<NeteaseTrackItem>, String> {
    netease::get_personal_fm(&mode).await
}

#[tauri::command]
async fn netease_fm_trash(song_id: String) -> Result<bool, String> {
    netease::fm_trash(&song_id).await
}

#[tauri::command]
async fn netease_like_song(song_id: String, like: bool) -> Result<bool, String> {
    netease::like_song(&song_id, like).await
}

#[tauri::command]
async fn netease_get_daily_songs() -> Result<Vec<NeteaseTrackItem>, String> {
    netease::get_daily_songs().await
}

#[tauri::command]
async fn netease_get_similar_songs(song_id: String) -> Result<Vec<NeteaseTrackItem>, String> {
    netease::get_similar_songs(&song_id).await
}

#[tauri::command]
async fn netease_search(keyword: String) -> Result<Vec<NeteaseTrackItem>, String> {
    netease::search_songs(&keyword).await
}

#[tauri::command]
async fn netease_get_song_url(
    song_id: String,
    quality: String,
) -> Result<NeteaseStreamResult, String> {
    netease::get_song_url(&song_id, &quality).await
}

#[tauri::command]
async fn netease_get_lyrics(song_id: String) -> Result<NeteaseLyricsResult, String> {
    netease::get_lyrics(&song_id).await
}

#[tauri::command]
async fn netease_match_lyrics(
    title: String,
    artist: String,
) -> Result<Option<NeteaseMatchResult>, String> {
    netease::match_lyrics(&title, &artist).await
}

// --- Native KuGou Music Commands (Main Edition appid=1005) ---
#[tauri::command]
async fn kugou_get_session() -> Result<KugouSessionInfo, String> {
    kugou::get_session_info().await
}

#[tauri::command]
async fn kugou_qr_create() -> Result<KugouQrCreateResult, String> {
    kugou::qr_create().await
}

#[tauri::command]
async fn kugou_qr_check(qr_key: String) -> Result<KugouQrCheckResult, String> {
    kugou::qr_check(&qr_key).await
}

#[tauri::command]
fn kugou_logout() -> Result<(), String> {
    kugou::logout()
}

#[tauri::command]
async fn kugou_get_playlists() -> Result<Vec<KugouPlaylist>, String> {
    kugou::get_user_playlists().await
}

#[tauri::command]
async fn kugou_get_playlist_tracks(
    playlist_id: String,
    page: usize,
    pagesize: usize,
) -> Result<KugouPlaylistTracksPage, String> {
    kugou::get_playlist_tracks(&playlist_id, page, pagesize).await
}

#[tauri::command]
async fn kugou_get_daily_songs() -> Result<Vec<KugouTrackItem>, String> {
    kugou::get_daily_songs().await
}

#[tauri::command]
async fn kugou_get_personal_fm() -> Result<Vec<KugouTrackItem>, String> {
    kugou::get_personal_fm().await
}

#[tauri::command]
async fn kugou_get_top_songs(tab: String) -> Result<Vec<KugouTrackItem>, String> {
    kugou::get_top_songs(&tab).await
}

#[tauri::command]
async fn kugou_search(keyword: String) -> Result<Vec<KugouTrackItem>, String> {
    kugou::search_songs(&keyword, 30).await
}

#[tauri::command]
async fn kugou_get_song_url(
    hash: String,
    quality: String,
    album_id: Option<String>,
    album_audio_id: Option<i64>,
    hq_hash: Option<String>,
    sq_hash: Option<String>,
    res_hash: Option<String>,
) -> Result<KugouStreamResult, String> {
    kugou::get_song_url(
        &hash,
        &quality,
        album_id.as_deref(),
        album_audio_id,
        hq_hash.as_deref(),
        sq_hash.as_deref(),
        res_hash.as_deref(),
    )
    .await
}

#[tauri::command]
async fn kugou_get_lyrics(
    hash: String,
    keyword: String,
    duration_ms: i64,
    album_audio_id: Option<i64>,
) -> Result<KugouLyricsResult, String> {
    kugou::get_lyrics(&hash, &keyword, duration_ms, album_audio_id).await
}

// --- Native QQ Music Commands (WeChat & QQ QR + QRC Verbatim Lyrics) ---
#[tauri::command]
async fn qqmusic_get_session() -> Result<QqMusicSessionInfo, String> {
    qqmusic::get_session_info().await
}

#[tauri::command]
async fn qqmusic_qr_create(login_type: String) -> Result<QqMusicQrCreateResult, String> {
    qqmusic::qr_create(&login_type).await
}

#[tauri::command]
async fn qqmusic_qr_check(qr_key: String) -> Result<QqMusicQrCheckResult, String> {
    qqmusic::qr_check(&qr_key).await
}

#[tauri::command]
fn qqmusic_logout() -> Result<(), String> {
    qqmusic::logout()
}

#[tauri::command]
async fn qqmusic_get_playlists() -> Result<Vec<QqMusicPlaylist>, String> {
    qqmusic::get_user_playlists().await
}

#[tauri::command]
async fn qqmusic_get_playlist_tracks(
    playlist_id: String,
    dir_id: i64,
    offset: usize,
    limit: usize,
) -> Result<QqMusicPlaylistTracksPage, String> {
    qqmusic::get_playlist_tracks(&playlist_id, dir_id, offset, limit).await
}

#[tauri::command]
async fn qqmusic_like_song(song_id: i64, like: bool) -> Result<bool, String> {
    qqmusic::like_song(song_id, like).await
}

#[tauri::command]
async fn qqmusic_get_personal_fm() -> Result<Vec<QqMusicTrackItem>, String> {
    qqmusic::get_personal_fm().await
}

#[tauri::command]
async fn qqmusic_get_radar_songs() -> Result<Vec<QqMusicTrackItem>, String> {
    qqmusic::get_radar_songs().await
}

#[tauri::command]
async fn qqmusic_get_new_songs(area: String) -> Result<Vec<QqMusicTrackItem>, String> {
    qqmusic::get_new_songs(&area).await
}

#[tauri::command]
async fn qqmusic_search(keyword: String) -> Result<Vec<QqMusicTrackItem>, String> {
    qqmusic::search_songs(&keyword).await
}

#[tauri::command]
async fn qqmusic_get_song_url(
    mid: String,
    media_mid: Option<String>,
    vs0: Option<String>,
    quality: String,
) -> Result<QqMusicStreamResult, String> {
    qqmusic::get_song_url(&mid, media_mid.as_deref(), vs0.as_deref(), &quality).await
}

#[tauri::command]
async fn qqmusic_get_lyrics(
    song_mid: String,
    song_id: Option<i64>,
) -> Result<QqMusicLyricsResult, String> {
    qqmusic::get_lyrics(&song_mid, song_id).await
}

// Only Windows can inspect or install the EXE/ZIP update format.
#[cfg(windows)]
#[tauri::command]
fn inspect_update_package(path: String) -> Result<UpdatePackageInfo, String> {
    updater::inspect_update_package(&path)
}

#[cfg(windows)]
#[tauri::command]
fn apply_update_package(app: tauri::AppHandle, path: String) -> Result<(), String> {
    updater::apply_update_package(app, &path)
}

#[cfg(windows)]
#[tauri::command]
async fn check_github_update() -> Result<RemoteUpdateInfo, String> {
    updater::check_github_update().await
}

#[cfg(windows)]
#[tauri::command]
async fn download_github_update(
    app: tauri::AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<UpdatePackageInfo, String> {
    updater::download_github_update(app, &download_url, &asset_name).await
}

pub fn player_builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|_app| {
            media_proxy::start_media_proxy();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            lyric_ai::lyric_ai_request,
            platform_marker::get_platform_marker,
            track_analysis::request_track_analysis,
            track_analysis::release_track_capture,
            inspect_audio_file,
            read_embedded_cover,
            scan_audio_folder,
            read_text_file,
            read_image_data_url,
            netease_get_session,
            netease_qr_create,
            netease_qr_check,
            netease_logout,
            netease_get_playlists,
            netease_get_recommend_playlists,
            netease_get_playlist_tracks,
            netease_get_personal_fm,
            netease_fm_trash,
            netease_like_song,
            netease_get_daily_songs,
            netease_get_similar_songs,
            netease_search,
            netease_get_song_url,
            netease_get_lyrics,
            netease_match_lyrics,
            kugou_get_session,
            kugou_qr_create,
            kugou_qr_check,
            kugou_logout,
            kugou_get_playlists,
            kugou_get_playlist_tracks,
            kugou_get_daily_songs,
            kugou_get_personal_fm,
            kugou_get_top_songs,
            kugou_search,
            kugou_get_song_url,
            kugou_get_lyrics,
            qqmusic_get_session,
            qqmusic_qr_create,
            qqmusic_qr_check,
            qqmusic_logout,
            qqmusic_get_playlists,
            qqmusic_get_playlist_tracks,
            qqmusic_like_song,
            qqmusic_get_personal_fm,
            qqmusic_get_radar_songs,
            qqmusic_get_new_songs,
            qqmusic_search,
            qqmusic_get_song_url,
            qqmusic_get_lyrics,
            #[cfg(windows)]
            inspect_update_package,
            #[cfg(windows)]
            apply_update_package,
            #[cfg(windows)]
            check_github_update,
            #[cfg(windows)]
            download_github_update
        ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    player_builder()
        .build(tauri::generate_context!())
        .expect("error while building Lume Player")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) { track_analysis::shutdown(); }
        });
}
