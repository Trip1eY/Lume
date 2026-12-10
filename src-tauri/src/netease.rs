use crate::media_proxy::{proxy_base_url, wrap_media_url};
use crate::netease_crypto::eapi_encrypt;
use reqwest::header::{HeaderMap, HeaderValue, COOKIE, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredNeteaseSession {
    pub cookie: String,
    pub uid: i64,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
    #[serde(default)]
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseUser {
    pub uid: i64,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseSessionInfo {
    pub logged_in: bool,
    pub user: Option<NeteaseUser>,
    pub liked_ids: Vec<String>,
    pub proxy_base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseQrCreateResult {
    pub unikey: String,
    pub qr_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseQrCheckResult {
    pub code: i64,
    pub message: String,
    pub user: Option<NeteaseUser>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteasePlaylist {
    pub id: String,
    pub name: String,
    pub cover_url: String,
    pub track_count: i64,
    pub play_count: i64,
    pub creator: String,
    pub is_liked_list: bool,
    pub copywriter: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseTrackItem {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub cover_url: Option<String>,
    pub fee: i64,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteasePlaylistTracksPage {
    pub total: usize,
    pub tracks: Vec<NeteaseTrackItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseStreamResult {
    pub url: Option<String>,
    pub level: Option<String>,
    pub bitrate: i64,
    pub format: Option<String>,
    pub is_trial: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseLyricsResult {
    pub lrc: String,
    pub translated_lrc: Option<String>,
    pub has_verbatim: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeteaseMatchResult {
    pub track: NeteaseTrackItem,
    pub lyrics: NeteaseLyricsResult,
}

fn session_file_path() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".lume-player")
        .join("netease_session.json")
}

fn load_stored_session() -> Option<StoredNeteaseSession> {
    let path = session_file_path();
    let raw = fs::read_to_string(path).ok()?;
    let sess: StoredNeteaseSession = serde_json::from_str(&raw).ok()?;
    if sess.cookie.trim().is_empty() {
        return None;
    }
    Some(sess)
}

fn save_stored_session(session: &StoredNeteaseSession) -> Result<(), String> {
    let path = session_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建会话目录: {e}"))?;
    }
    let body = serde_json::to_string_pretty(session).map_err(|e| e.to_string())?;
    fs::write(path, body).map_err(|e| format!("保存登录态失败: {e}"))
}

pub fn logout() -> Result<(), String> {
    let path = session_file_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("清除登录态失败: {e}"))?;
    }
    Ok(())
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

async fn eapi_post_raw(
    api_path: &str,
    mut data: Value,
    cookie_override: Option<&str>,
) -> Result<(Value, Vec<String>), String> {
    let cookie_str = match cookie_override {
        Some(c) => format!("os=pc; appver=3.0.18.203152; {c}"),
        None => match load_stored_session() {
            Some(s) => format!("os=pc; appver=3.0.18.203152; {}", s.cookie),
            None => "os=pc; appver=3.0.18.203152;".to_string(),
        },
    };

    let req_id = format!("{}_{:04}", now_ms(), now_ms() % 1000);
    let header_json = json!({
        "os": "pc",
        "appver": "3.0.18.203152",
        "channel": "netease",
        "osver": "Microsoft-Windows-10-Professional-build-19045-64bit",
        "requestId": req_id,
    })
    .to_string();

    if let Some(obj) = data.as_object_mut() {
        obj.insert("header".to_string(), Value::String(header_json));
    }

    let data_str = serde_json::to_string(&data).map_err(|e| e.to_string())?;
    let params = eapi_encrypt(api_path, &data_str);
    let eapi_url = format!(
        "https://interface.music.163.com{}",
        api_path.replacen("/api/", "/eapi/", 1)
    );

    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(BROWSER_UA));
    headers.insert(REFERER, HeaderValue::from_static("https://music.163.com/"));
    if let Ok(cv) = HeaderValue::from_str(&cookie_str) {
        headers.insert(COOKIE, cv);
    }

    let client = reqwest::Client::builder()
        .default_headers(headers)
        .timeout(Duration::from_secs(14))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .post(&eapi_url)
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(format!("params={params}"))
        .send()
        .await
        .map_err(|e| format!("网易云请求失败: {e}"))?;

    let set_cookies: Vec<String> = resp
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok().map(|s| s.to_string()))
        .collect();

    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取网易云响应失败: {e}"))?;
    let parsed: Value =
        serde_json::from_str(&text).map_err(|e| format!("解析网易云响应失败: {e}"))?;
    Ok((parsed, set_cookies))
}

fn merge_set_cookies(set_cookies: &[String]) -> String {
    let mut map: HashMap<String, String> = HashMap::new();
    for raw in set_cookies {
        if let Some(pair) = raw.split(';').next() {
            if let Some((k, v)) = pair.trim().split_once('=') {
                map.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
    }
    map.into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

fn parse_song(s: &Value) -> Option<NeteaseTrackItem> {
    let id = s.get("id")?.as_i64()?.to_string();
    let title = s.get("name")?.as_str()?.trim().to_string();
    let artist = s
        .get("ar")
        .or_else(|| s.get("artists"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .filter(|x| !x.is_empty())
        .unwrap_or_else(|| "未知歌手".to_string());
    let al = s.get("al").or_else(|| s.get("album"));
    let album = al
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .unwrap_or("")
        .to_string();
    let cover_url = al
        .and_then(|a| a.get("picUrl"))
        .and_then(|u| u.as_str())
        .filter(|u| !u.is_empty())
        .map(|u| wrap_media_url(&format!("{}?param=500y500", u.replace("http://", "https://"))));
    let duration_ms = s
        .get("dt")
        .or_else(|| s.get("duration"))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let fee = s.get("fee").and_then(|v| v.as_i64()).unwrap_or(0);
    let reason = s
        .get("reason")
        .and_then(|v| v.as_str())
        .filter(|r| !r.trim().is_empty())
        .map(|r| r.to_string());

    Some(NeteaseTrackItem {
        id,
        title,
        artist,
        album,
        duration: duration_ms / 1000.0,
        cover_url,
        fee,
        reason,
    })
}

fn fmt_lrc_ts(ms: u64) -> String {
    let total_cs = ms / 10;
    let cs = total_cs % 100;
    let total_s = total_cs / 100;
    let s = total_s % 60;
    let m = total_s / 60;
    format!("{m:02}:{s:02}.{cs:02}")
}

/// Converts NetEase YRC verbatim lines `[lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)字`
/// into Lume's exact-duration enhanced LRC `[mm:ss.xx]<start>字<end>` so every syllable hits dead-on!
fn convert_yrc_to_enhanced_lrc(yrc: &str) -> Option<String> {
    let mut out_lines = Vec::new();
    for raw in yrc.lines() {
        let line = raw.trim();
        if !line.starts_with('[') {
            continue;
        }
        let Some(close_br) = line.find(']') else {
            continue;
        };
        let header = &line[1..close_br];
        let Some((start_str, _dur_str)) = header.split_once(',') else {
            continue;
        };
        let Ok(line_start_ms) = start_str.trim().parse::<u64>() else {
            continue;
        };
        let body = &line[close_br + 1..];
        let mut enhanced = format!("[{}]", fmt_lrc_ts(line_start_ms));
        let mut cursor = 0;
        let mut word_count = 0;
        let mut last_end_ms = line_start_ms;

        while let Some(open_p) = body[cursor..].find('(') {
            let abs_open = cursor + open_p;
            let Some(close_p_rel) = body[abs_open..].find(')') else {
                break;
            };
            let abs_close = abs_open + close_p_rel;
            let tuple = &body[abs_open + 1..abs_close];
            let next_open = body[abs_close + 1..]
                .find('(')
                .map(|r| abs_close + 1 + r)
                .unwrap_or(body.len());
            let word_text = &body[abs_close + 1..next_open];

            let mut parts = tuple.split(',');
            if let (Some(ws_str), Some(wd_str)) = (parts.next(), parts.next()) {
                if let (Ok(ws_ms), Ok(wd_ms)) = (
                    ws_str.trim().parse::<u64>(),
                    wd_str.trim().parse::<u64>(),
                ) {
                    if !word_text.is_empty() {
                        enhanced.push_str(&format!("<{}>{}", fmt_lrc_ts(ws_ms), word_text));
                        last_end_ms = ws_ms.saturating_add(wd_ms.max(50));
                        word_count += 1;
                    }
                }
            }
            cursor = next_open;
        }

        if word_count > 0 {
            // Emit exact closing timestamp so the final word's duration is preserved!
            enhanced.push_str(&format!("<{}>", fmt_lrc_ts(last_end_ms)));
            out_lines.push(enhanced);
        }
    }

    if out_lines.len() >= 2 {
        Some(out_lines.join("\n"))
    } else {
        None
    }
}

pub async fn get_session() -> Result<NeteaseSessionInfo, String> {
    let proxy = proxy_base_url();
    let Some(mut sess) = load_stored_session() else {
        return Ok(NeteaseSessionInfo {
            logged_in: false,
            user: None,
            liked_ids: vec![],
            proxy_base_url: proxy,
        });
    };

    // Refresh profile & VIP status safely
    if let Ok((acc, _)) = eapi_post_raw("/api/nuser/account/get", json!({}), Some(&sess.cookie)).await {
        if let Some(profile) = acc.get("profile").filter(|v| v.is_object()) {
            let uid = profile.get("userId").and_then(|v| v.as_i64()).unwrap_or(sess.uid);
            let nickname = profile
                .get("nickname")
                .and_then(|v| v.as_str())
                .unwrap_or(&sess.nickname)
                .to_string();
            let avatar = profile
                .get("avatarUrl")
                .and_then(|v| v.as_str())
                .unwrap_or(&sess.avatar_url)
                .replace("http://", "https://");
            let vip_type = acc
                .pointer("/account/vipType")
                .or_else(|| profile.get("vipType"))
                .and_then(|v| v.as_i64())
                .unwrap_or(sess.vip_type);
            if uid > 0 {
                sess.uid = uid;
                sess.nickname = nickname;
                sess.avatar_url = avatar;
                sess.vip_type = vip_type;
                let _ = save_stored_session(&sess);
            }
        }
    }

    let mut liked_ids = Vec::new();
    if sess.uid > 0 {
        if let Ok((likes, _)) = eapi_post_raw(
            "/api/song/like/get",
            json!({ "uid": sess.uid }),
            Some(&sess.cookie),
        )
        .await
        {
            if let Some(arr) = likes.get("ids").and_then(|v| v.as_array()) {
                liked_ids = arr
                    .iter()
                    .filter_map(|x| x.as_i64().map(|n| n.to_string()))
                    .collect();
            }
        }
    }

    Ok(NeteaseSessionInfo {
        logged_in: sess.uid > 0,
        user: if sess.uid > 0 {
            Some(NeteaseUser {
                uid: sess.uid,
                nickname: sess.nickname,
                avatar_url: if sess.avatar_url.is_empty() {
                    String::new()
                } else {
                    wrap_media_url(&sess.avatar_url)
                },
                vip_type: sess.vip_type,
            })
        } else {
            None
        },
        liked_ids,
        proxy_base_url: proxy,
    })
}

pub async fn qr_create() -> Result<NeteaseQrCreateResult, String> {
    let (resp, _) = eapi_post_raw("/api/login/qrcode/unikey", json!({ "type": 1 }), Some("")).await?;
    let unikey = resp
        .get("unikey")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "获取网易云二维码 Key 失败".to_string())?
        .to_string();
    let qr_url = format!("https://music.163.com/login?codekey={unikey}");
    Ok(NeteaseQrCreateResult { unikey, qr_url })
}

pub async fn qr_check(unikey: &str) -> Result<NeteaseQrCheckResult, String> {
    let (resp, set_cookies) = eapi_post_raw(
        "/api/login/qrcode/client/login",
        json!({ "key": unikey, "type": 1 }),
        Some(""),
    )
    .await?;

    let code = resp.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
    let message = resp
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if code == 803 {
        let cookie = merge_set_cookies(&set_cookies);
        let (acc, _) = eapi_post_raw("/api/nuser/account/get", json!({}), Some(&cookie)).await?;
        let profile = acc.get("profile");
        let uid = profile
            .and_then(|p| p.get("userId"))
            .or_else(|| acc.pointer("/account/id"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let nickname = profile
            .and_then(|p| p.get("nickname"))
            .and_then(|v| v.as_str())
            .unwrap_or("网易云用户")
            .to_string();
        let avatar_raw = profile
            .and_then(|p| p.get("avatarUrl"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .replace("http://", "https://");
        let vip_type = acc
            .pointer("/account/vipType")
            .or_else(|| profile.and_then(|p| p.get("vipType")))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);

        let stored = StoredNeteaseSession {
            cookie,
            uid,
            nickname: nickname.clone(),
            avatar_url: avatar_raw.clone(),
            vip_type,
            saved_at: now_ms().to_string(),
        };
        save_stored_session(&stored)?;

        return Ok(NeteaseQrCheckResult {
            code,
            message,
            user: Some(NeteaseUser {
                uid,
                nickname,
                avatar_url: if avatar_raw.is_empty() {
                    String::new()
                } else {
                    wrap_media_url(&avatar_raw)
                },
                vip_type,
            }),
        });
    }

    Ok(NeteaseQrCheckResult {
        code,
        message,
        user: None,
    })
}

pub async fn get_user_playlists() -> Result<Vec<NeteasePlaylist>, String> {
    let sess = load_stored_session().ok_or_else(|| "请先扫码登录网易云账号".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/user/playlist",
        json!({
            "uid": sess.uid,
            "limit": 60,
            "offset": 0,
            "includeVideo": true
        }),
        None,
    )
    .await?;

    let arr = resp
        .get("playlist")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    for (idx, p) in arr.iter().enumerate() {
        let Some(id) = p.get("id").and_then(|v| v.as_i64()) else {
            continue;
        };
        let name = p
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("未命名歌单")
            .to_string();
        let cover_raw = p
            .get("coverImgUrl")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .replace("http://", "https://");
        let cover_url = if cover_raw.is_empty() {
            String::new()
        } else {
            wrap_media_url(&format!("{cover_raw}?param=300y300"))
        };
        let track_count = p.get("trackCount").and_then(|v| v.as_i64()).unwrap_or(0);
        let play_count = p.get("playCount").and_then(|v| v.as_i64()).unwrap_or(0);
        let creator = p
            .pointer("/creator/nickname")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let special = p.get("specialType").and_then(|v| v.as_i64()).unwrap_or(0);

        out.push(NeteasePlaylist {
            id: id.to_string(),
            name,
            cover_url,
            track_count,
            play_count,
            creator,
            is_liked_list: idx == 0 && special == 5,
            copywriter: None,
        });
    }
    Ok(out)
}

pub async fn get_recommend_playlists() -> Result<Vec<NeteasePlaylist>, String> {
    let (resp, _) = eapi_post_raw("/api/v1/discovery/recommend/resource", json!({}), None).await?;
    let arr = resp
        .get("recommend")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    for p in arr {
        let Some(id) = p.get("id").and_then(|v| v.as_i64()) else {
            continue;
        };
        let name = p
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("推荐歌单")
            .to_string();
        let cover_raw = p
            .get("picUrl")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .replace("http://", "https://");
        let cover_url = if cover_raw.is_empty() {
            String::new()
        } else {
            wrap_media_url(&format!("{cover_raw}?param=300y300"))
        };
        let track_count = p.get("trackCount").and_then(|v| v.as_i64()).unwrap_or(0);
        let play_count = p.get("playcount").and_then(|v| v.as_i64()).unwrap_or(0);
        let creator = p
            .pointer("/creator/nickname")
            .and_then(|v| v.as_str())
            .unwrap_or("网易云推荐")
            .to_string();
        let copywriter = p
            .get("copywriter")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());

        out.push(NeteasePlaylist {
            id: id.to_string(),
            name,
            cover_url,
            track_count,
            play_count,
            creator,
            is_liked_list: false,
            copywriter,
        });
    }
    Ok(out)
}

pub async fn get_playlist_tracks(
    playlist_id: &str,
    offset: usize,
    limit: usize,
) -> Result<NeteasePlaylistTracksPage, String> {
    let pid: i64 = playlist_id
        .trim()
        .parse()
        .map_err(|_| "无效的歌单 ID".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/v6/playlist/detail",
        json!({ "id": pid, "n": 50, "s": 0 }),
        None,
    )
    .await?;

    let track_ids: Vec<i64> = resp
        .pointer("/playlist/trackIds")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("id").and_then(|i| i.as_i64()))
                .collect()
        })
        .unwrap_or_default();

    let embedded_tracks: Vec<NeteaseTrackItem> = resp
        .pointer("/playlist/tracks")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();

    if track_ids.is_empty() {
        let total = embedded_tracks.len();
        let sliced = embedded_tracks
            .into_iter()
            .skip(offset)
            .take(limit)
            .collect();
        return Ok(NeteasePlaylistTracksPage {
            total,
            tracks: sliced,
        });
    }

    let total = track_ids.len();
    if offset == 0 && limit <= embedded_tracks.len() {
        return Ok(NeteasePlaylistTracksPage {
            total,
            tracks: embedded_tracks.into_iter().take(limit).collect(),
        });
    }

    let page_ids: Vec<i64> = track_ids
        .into_iter()
        .skip(offset)
        .take(limit.min(100))
        .collect();
    if page_ids.is_empty() {
        return Ok(NeteasePlaylistTracksPage {
            total,
            tracks: vec![],
        });
    }

    let c_arr: Vec<Value> = page_ids.iter().map(|id| json!({ "id": id })).collect();
    let (detail, _) = eapi_post_raw(
        "/api/v3/song/detail",
        json!({ "c": serde_json::to_string(&c_arr).unwrap_or_else(|_| "[]".to_string()) }),
        None,
    )
    .await?;

    let tracks = detail
        .get("songs")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();

    Ok(NeteasePlaylistTracksPage { total, tracks })
}

pub async fn get_personal_fm(mode: &str) -> Result<Vec<NeteaseTrackItem>, String> {
    let payload = match mode {
        "FAMILIAR" => json!({ "mode": "FAMILIAR" }),
        "EXPLORE" => json!({ "mode": "EXPLORE" }),
        "NIGHT_EMO" | "FOCUS" | "CURE" | "RELAX" | "EXERCISE" => {
            json!({ "mode": "SCENE_RCMD", "subMode": mode })
        }
        _ => json!({ "mode": "DEFAULT" }),
    };

    let (resp, _) = eapi_post_raw("/api/v1/radio/get", payload, None).await?;
    let tracks = resp
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn fm_trash(song_id: &str) -> Result<bool, String> {
    let id: i64 = song_id.parse().map_err(|_| "无效歌曲 ID".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/radio/trash/add",
        json!({ "songId": id, "alg": "RT", "time": 25 }),
        None,
    )
    .await?;
    Ok(resp.get("code").and_then(|v| v.as_i64()).unwrap_or(0) == 200)
}

pub async fn like_song(song_id: &str, like: bool) -> Result<bool, String> {
    let id: i64 = song_id.parse().map_err(|_| "无效歌曲 ID".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/radio/like",
        json!({ "alg": "itembased", "trackId": id, "like": like, "time": 3 }),
        None,
    )
    .await?;
    Ok(resp.get("code").and_then(|v| v.as_i64()).unwrap_or(0) == 200)
}

pub async fn get_daily_songs() -> Result<Vec<NeteaseTrackItem>, String> {
    let (resp, _) = eapi_post_raw("/api/v3/discovery/recommend/songs", json!({}), None).await?;
    let tracks = resp
        .pointer("/data/dailySongs")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn get_similar_songs(song_id: &str) -> Result<Vec<NeteaseTrackItem>, String> {
    let id: i64 = song_id.parse().map_err(|_| "无效歌曲 ID".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/v1/discovery/simiSong",
        json!({ "songid": id, "limit": 12, "offset": 0 }),
        None,
    )
    .await?;
    let tracks = resp
        .get("songs")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn search_songs(keyword: &str) -> Result<Vec<NeteaseTrackItem>, String> {
    let kw = keyword.trim();
    if kw.is_empty() {
        return Ok(vec![]);
    }
    let (resp, _) = eapi_post_raw(
        "/api/cloudsearch/pc",
        json!({
            "s": kw,
            "type": 1,
            "limit": 24,
            "offset": 0,
            "total": true
        }),
        None,
    )
    .await?;
    let tracks = resp
        .pointer("/result/songs")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn get_song_url(song_id: &str, quality: &str) -> Result<NeteaseStreamResult, String> {
    let id: i64 = song_id.parse().map_err(|_| "无效歌曲 ID".to_string())?;
    let level = match quality {
        "standard" | "exhigh" | "lossless" | "hires" => quality,
        _ => "exhigh",
    };

    let (resp, _) = eapi_post_raw(
        "/api/song/enhance/player/url/v1",
        json!({
            "ids": format!("[{id}]"),
            "level": level,
            "encodeType": "flac"
        }),
        None,
    )
    .await?;

    let Some(item) = resp.pointer("/data/0") else {
        return Ok(NeteaseStreamResult {
            url: None,
            level: None,
            bitrate: 0,
            format: None,
            is_trial: false,
            message: Some("未获取到该歌曲音频地址".to_string()),
        });
    };

    let raw_url = item
        .get("url")
        .and_then(|v| v.as_str())
        .filter(|u| u.starts_with("http"));

    let got_level = item.get("level").and_then(|v| v.as_str()).map(|s| s.to_string());
    let bitrate = item.get("br").and_then(|v| v.as_i64()).unwrap_or(0);
    let format = item.get("type").and_then(|v| v.as_str()).map(|s| s.to_string());
    let is_trial = item
        .get("freeTrialInfo")
        .map(|v| !v.is_null())
        .unwrap_or(false);

    if let Some(u) = raw_url {
        return Ok(NeteaseStreamResult {
            url: Some(wrap_media_url(u)),
            level: got_level,
            bitrate,
            format,
            is_trial,
            message: if is_trial {
                Some("当前返回试听片段（可能为付费数字专辑或非 VIP 权益）".to_string())
            } else {
                None
            },
        });
    }

    Ok(NeteaseStreamResult {
        url: None,
        level: got_level,
        bitrate: 0,
        format: None,
        is_trial: false,
        message: Some("该曲目在网易云暂无播放版权或需单独购买数字专辑".to_string()),
    })
}

pub async fn get_lyrics(song_id: &str) -> Result<NeteaseLyricsResult, String> {
    let id: i64 = song_id.parse().map_err(|_| "无效歌曲 ID".to_string())?;
    let (resp, _) = eapi_post_raw(
        "/api/song/lyric/v1",
        json!({
            "id": id,
            "cp": false,
            "tv": 0,
            "lv": 0,
            "rv": 0,
            "kv": 0,
            "yv": 0,
            "ytv": 0,
            "yrv": 0
        }),
        None,
    )
    .await?;

    let yrc_raw = resp.pointer("/yrc/lyric").and_then(|v| v.as_str()).unwrap_or("");
    let lrc_raw = resp.pointer("/lrc/lyric").and_then(|v| v.as_str()).unwrap_or("");
    let tlyric = resp
        .pointer("/tlyric/lyric")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string());

    if let Some(enhanced) = convert_yrc_to_enhanced_lrc(yrc_raw) {
        return Ok(NeteaseLyricsResult {
            lrc: enhanced,
            translated_lrc: tlyric,
            has_verbatim: true,
        });
    }

    Ok(NeteaseLyricsResult {
        lrc: lrc_raw.to_string(),
        translated_lrc: tlyric,
        has_verbatim: false,
    })
}

pub async fn match_lyrics(title: &str, artist: &str) -> Result<Option<NeteaseMatchResult>, String> {
    let query = format!("{} {}", title.trim(), artist.trim()).trim().to_string();
    if query.is_empty() {
        return Ok(None);
    }
    let candidates = search_songs(&query).await?;
    if candidates.is_empty() {
        return Ok(None);
    }

    let low_title = title.trim().to_ascii_lowercase();
    let low_artist = artist.trim().to_ascii_lowercase();
    let best = candidates
        .into_iter()
        .max_by_key(|c| {
            let mut score = 0i32;
            let ct = c.title.to_ascii_lowercase();
            let ca = c.artist.to_ascii_lowercase();
            if ct == low_title {
                score += 60;
            } else if ct.contains(&low_title) || low_title.contains(&ct) {
                score += 30;
            }
            if !low_artist.is_empty() && (ca.contains(&low_artist) || low_artist.contains(&ca)) {
                score += 40;
            }
            score
        });

    if let Some(track) = best {
        let lyrics = get_lyrics(&track.id).await?;
        if !lyrics.lrc.trim().is_empty() {
            return Ok(Some(NeteaseMatchResult { track, lyrics }));
        }
    }
    Ok(None)
}
