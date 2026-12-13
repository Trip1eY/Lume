use crate::media_proxy::{proxy_base_url, wrap_media_url};
use crate::qqmusic_crypto::{
    clean_qq_translated_lrc, convert_qrc_to_enhanced_lrc, generate_hex_guid, generate_search_id,
    generate_uuid_v4, hash33, qrc_decrypt_hex, zzc_sign,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, COOKIE, ORIGIN, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;

const UA_ANDROID: &str = "QQMusic 20090008(android 13)";
const UA_WEB: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const DEFAULT_QIMEI36: &str = "6c9d3cd110abca9b16311cee10001e717614";
const WX_APPID: &str = "wx48db31d50e334801";
const QQ_APPID: &str = "716027609";
const QQ_THIRD_AID: &str = "100497308";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StoredQqSession {
    #[serde(default)]
    pub openid: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub expired_at: i64,
    #[serde(default)]
    pub musicid: i64,
    #[serde(default)]
    pub musickey: String,
    #[serde(default)]
    pub unionid: String,
    #[serde(default)]
    pub str_musicid: String,
    #[serde(default)]
    pub refresh_key: String,
    #[serde(default, alias = "musickeyCreateTime")]
    pub musickey_create_time: i64,
    #[serde(default, alias = "keyExpiresIn")]
    pub key_expires_in: i64,
    #[serde(default, alias = "encryptUin")]
    pub encrypt_uin: String,
    #[serde(default, alias = "loginType")]
    pub login_type: i64,
    #[serde(default)]
    pub guid: String,
    #[serde(default)]
    pub nickname: String,
    #[serde(default, alias = "avatarUrl")]
    pub avatar_url: String,
    #[serde(default, alias = "vipType")]
    pub vip_type: i64,
}

impl StoredQqSession {
    fn resolved_uin(&self) -> String {
        if !self.str_musicid.is_empty() && self.str_musicid != "0" {
            self.str_musicid.clone()
        } else if self.musicid > 0 {
            self.musicid.to_string()
        } else {
            String::new()
        }
    }

    fn resolved_login_type(&self) -> i64 {
        if self.login_type > 0 {
            self.login_type
        } else if self.musickey.starts_with("W_X") {
            1
        } else if !self.musickey.is_empty() {
            2
        } else {
            0
        }
    }

    fn resolved_guid(&self) -> String {
        if self.guid.len() >= 16 {
            self.guid.clone()
        } else {
            "7b8f4e2a9c1d3056a2e4f8c1d7b3a902".to_string()
        }
    }

    fn needs_refresh(&self) -> bool {
        if self.musickey.is_empty() || self.refresh_key.is_empty() {
            return false;
        }
        if self.musickey_create_time <= 0 || self.key_expires_in <= 0 {
            return false;
        }
        let now = now_secs();
        now + 3600 >= self.musickey_create_time + self.key_expires_in
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicUser {
    pub musicid: String,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
    pub login_type: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicSessionInfo {
    pub logged_in: bool,
    pub user: Option<QqMusicUser>,
    pub liked_mids: Vec<String>,
    pub proxy_base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicQrCreateResult {
    pub qr_key: String,
    pub qr_img: String,
    pub qr_url: Option<String>,
    pub login_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicQrCheckResult {
    /// 0 = expired, 1 = waiting scan, 2 = scanned awaiting confirm, 3 = refused, 4 = logged in
    pub status: i64,
    pub message: String,
    pub user: Option<QqMusicUser>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicPlaylist {
    pub id: String,
    pub dir_id: i64,
    pub name: String,
    pub cover_url: String,
    pub track_count: i64,
    pub creator: String,
    pub is_liked_list: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicTrackItem {
    pub id: i64,
    pub preview_ms: Option<[u64; 2]>,
    pub mid: String,
    pub media_mid: String,
    pub vs0: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_mid: String,
    pub duration: f64,
    pub cover_url: Option<String>,
    pub pay_play: i64,
    pub has_flac: bool,
    pub has_320: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicPlaylistTracksPage {
    pub total: usize,
    pub tracks: Vec<QqMusicTrackItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicStreamResult {
    pub url: Option<String>,
    pub quality: Option<String>,
    pub bitrate: i64,
    pub format: Option<String>,
    pub is_trial: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqMusicLyricsResult {
    pub lrc: String,
    pub translated_lrc: Option<String>,
    pub has_verbatim: bool,
}

static QQ_QR_SIGS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn qr_sigs_map() -> &'static Mutex<HashMap<String, String>> {
    QQ_QR_SIGS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn session_file_path() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".lume-player")
        .join("qqmusic_session.json")
}

fn load_stored_session() -> Option<StoredQqSession> {
    let path = session_file_path();
    let raw = fs::read_to_string(path).ok()?;
    let mut sess: StoredQqSession = serde_json::from_str(&raw).ok()?;
    if sess.musickey.is_empty() {
        return None;
    }
    if sess.guid.is_empty() {
        sess.guid = "7b8f4e2a9c1d3056a2e4f8c1d7b3a902".to_string();
    }
    if sess.login_type == 0 {
        sess.login_type = sess.resolved_login_type();
    }
    Some(sess)
}

fn save_stored_session(sess: &StoredQqSession) -> Result<(), String> {
    let path = session_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建会话目录失败: {e}"))?;
    }
    // Preserve camelCase aliases so Python/Vite dev plugin and Rust share the exact same JSON schema.
    let obj = json!({
        "openid": sess.openid,
        "refresh_token": sess.refresh_token,
        "access_token": sess.access_token,
        "expired_at": sess.expired_at,
        "musicid": sess.musicid,
        "musickey": sess.musickey,
        "unionid": sess.unionid,
        "str_musicid": sess.resolved_uin(),
        "refresh_key": sess.refresh_key,
        "musickeyCreateTime": sess.musickey_create_time,
        "keyExpiresIn": sess.key_expires_in,
        "encryptUin": sess.encrypt_uin,
        "loginType": sess.resolved_login_type(),
        "guid": sess.resolved_guid(),
        "nickname": sess.nickname,
        "avatarUrl": sess.avatar_url,
        "vipType": sess.vip_type,
    });
    let text = serde_json::to_string_pretty(&obj).map_err(|e| format!("序列化会话失败: {e}"))?;
    fs::write(path, text).map_err(|e| format!("写入 QQ 音乐会话失败: {e}"))
}

fn build_http_client(timeout_secs: u64, follow_redirects: bool) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(timeout_secs));
    if !follow_redirects {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    builder
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

fn build_comm(
    sess: Option<&StoredQqSession>,
    extra_comm: Option<&HashMap<&str, String>>,
    platform: &str,
) -> Value {
    let uin = sess.map(|s| s.resolved_uin()).unwrap_or_default();
    let mk = sess.map(|s| s.musickey.clone()).unwrap_or_default();
    let login_type = sess.map(|s| s.resolved_login_type()).unwrap_or(0);
    let guid = sess
        .map(|s| s.resolved_guid())
        .unwrap_or_else(|| "7b8f4e2a9c1d3056a2e4f8c1d7b3a902".to_string());

    let mut map = serde_json::Map::new();
    if platform == "web" {
        let g_tk = if mk.is_empty() {
            5381
        } else {
            hash33(&mk, 5381)
        };
        map.insert("ct".into(), json!("24"));
        map.insert("cv".into(), json!("4747474"));
        map.insert("platform".into(), json!("yqq.json"));
        map.insert("chid".into(), json!("0"));
        map.insert(
            "uin".into(),
            json!(if uin.is_empty() { "0" } else { uin.as_str() }),
        );
        map.insert("g_tk".into(), json!(g_tk.to_string()));
        map.insert("g_tk_new_20200303".into(), json!(g_tk.to_string()));
        map.insert("format".into(), json!("json"));
        map.insert("inCharset".into(), json!("utf-8"));
        map.insert("outCharset".into(), json!("utf-8"));
        map.insert("notice".into(), json!("0"));
        map.insert("need_new_code".into(), json!("1"));
    } else {
        let uid_part = if uin.is_empty() { &guid } else { &uin };
        map.insert("ct".into(), json!("11"));
        map.insert("cv".into(), json!("20090008"));
        map.insert("v".into(), json!("20090008"));
        map.insert("chid".into(), json!("10003505"));
        map.insert("tmeAppID".into(), json!("qqmusic"));
        map.insert(
            "traceid".into(),
            json!(format!("10002_{uid_part}_{}", now_secs())),
        );
        map.insert("QIMEI36".into(), json!(DEFAULT_QIMEI36));
        map.insert("OpenUDID".into(), json!(guid));
        map.insert("udid".into(), json!(guid));
        map.insert("os_ver".into(), json!("13"));
        map.insert("phonetype".into(), json!("Pixel 7"));
        if !uin.is_empty() && uin != "0" {
            map.insert("qq".into(), json!(uin));
        }
        if !mk.is_empty() {
            map.insert("authst".into(), json!(mk));
        }
        if login_type > 0 {
            map.insert("tmeLoginType".into(), json!(login_type.to_string()));
        }
    }

    if let Some(extra) = extra_comm {
        for (k, v) in extra {
            if v.is_empty() {
                map.remove(*k);
            } else {
                map.insert((*k).to_string(), json!(v));
            }
        }
    }
    Value::Object(map)
}

async fn cgi_post(
    module: &str,
    method: &str,
    param: Value,
    sess: Option<&StoredQqSession>,
    extra_comm: Option<&HashMap<&str, String>>,
    platform: &str,
) -> Result<Value, String> {
    let comm = build_comm(sess, extra_comm, platform);
    let payload = json!({
        "comm": comm,
        "req_0": {
            "module": module,
            "method": method,
            "param": param,
        }
    });
    let body_str =
        serde_json::to_string(&payload).map_err(|e| format!("序列化 QQ CGI 请求失败: {e}"))?;
    let sig = zzc_sign(&body_str);
    let url = format!(
        "https://u.y.qq.com/cgi-bin/musics.fcg?_={}&sign={sig}",
        now_ms()
    );

    let mut headers = HeaderMap::new();
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static(if platform == "web" {
            UA_WEB
        } else {
            UA_ANDROID
        }),
    );
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(REFERER, HeaderValue::from_static("https://y.qq.com/"));
    headers.insert(ORIGIN, HeaderValue::from_static("https://y.qq.com"));
    if let Some(s) = sess {
        if !s.musickey.is_empty() {
            let uin = s.resolved_uin();
            let cookie = format!(
                "uin={uin}; qqmusic_uin={uin}; qm_keyst={}; qqmusic_key={}",
                s.musickey, s.musickey
            );
            if let Ok(v) = HeaderValue::from_str(&cookie) {
                headers.insert(COOKIE, v);
            }
        }
    }

    let client = build_http_client(18, true)?;
    let mut last_err = String::new();
    for attempt in 0..2 {
        match client
            .post(&url)
            .headers(headers.clone())
            .body(body_str.clone())
            .send()
            .await
        {
            Ok(resp) => {
                let text = resp
                    .text()
                    .await
                    .map_err(|e| format!("读取 QQ 音乐响应失败: {e}"))?;
                let parsed: Value = serde_json::from_str(&text)
                    .map_err(|e| format!("解析 QQ 音乐 JSON 失败: {e}"))?;
                return Ok(parsed);
            }
            Err(e) => {
                last_err = format!("请求 QQ 音乐失败: {e}");
                if attempt == 0 {
                    tokio::time::sleep(Duration::from_millis(300)).await;
                }
            }
        }
    }
    Err(last_err)
}

async fn try_refresh_session(sess: &mut StoredQqSession) -> bool {
    if sess.refresh_key.is_empty() || sess.musickey.is_empty() {
        return false;
    }
    let mut extra = HashMap::new();
    extra.insert("tmeLoginType", sess.resolved_login_type().to_string());
    let param = json!({
        "loginMode": 2,
        "openid": sess.openid,
        "refresh_token": sess.refresh_token,
        "str_musicid": sess.resolved_uin(),
        "musickey": sess.musickey,
        "unionid": sess.unionid,
        "refresh_key": sess.refresh_key,
    });
    let Ok(resp) = cgi_post(
        "music.login.LoginServer",
        "Login",
        param,
        Some(sess),
        Some(&extra),
        "android",
    )
    .await
    else {
        return false;
    };
    let req0 = &resp["req_0"];
    if req0["code"].as_i64() != Some(0) {
        return false;
    }
    let data = &req0["data"];
    if let Some(mk) = data["musickey"].as_str().filter(|s| !s.is_empty()) {
        sess.musickey = mk.to_string();
        if let Some(rk) = data["refresh_key"].as_str().filter(|s| !s.is_empty()) {
            sess.refresh_key = rk.to_string();
        }
        if let Some(rt) = data["refresh_token"].as_str().filter(|s| !s.is_empty()) {
            sess.refresh_token = rt.to_string();
        }
        if let Some(ct) = data["musickeyCreateTime"].as_i64() {
            sess.musickey_create_time = ct;
        }
        if let Some(exp) = data["keyExpiresIn"].as_i64() {
            sess.key_expires_in = exp;
        }
        if let Some(euin) = data["encryptUin"].as_str().filter(|s| !s.is_empty()) {
            sess.encrypt_uin = euin.to_string();
        }
        let _ = save_stored_session(sess);
        return true;
    }
    false
}

async fn ensure_session() -> Option<StoredQqSession> {
    let mut sess = load_stored_session()?;
    if sess.needs_refresh() {
        let _ = try_refresh_session(&mut sess).await;
    }
    Some(sess)
}

fn album_cover_url(album_mid: &str) -> Option<String> {
    let trimmed = album_mid.trim();
    if trimmed.is_empty() || trimmed == "0" {
        return None;
    }
    Some(wrap_media_url(&format!(
        "https://y.gtimg.cn/music/photo_new/T002R500x500M000{trimmed}.jpg"
    )))
}

fn wrap_optional_img(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("//") {
        wrap_media_url(&format!("https:{trimmed}"))
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        wrap_media_url(trimmed)
    } else {
        trimmed.to_string()
    }
}

fn parse_song_value(item: &Value, reason: Option<String>) -> Option<QqMusicTrackItem> {
    let obj = item.get("Track").unwrap_or(item);
    let mid = obj["mid"]
        .as_str()
        .or_else(|| obj["songmid"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if mid.is_empty() {
        return None;
    }
    let id = obj["id"]
        .as_i64()
        .or_else(|| obj["songid"].as_i64())
        .unwrap_or(0);
    let title = obj["name"]
        .as_str()
        .or_else(|| obj["title"].as_str())
        .or_else(|| obj["songname"].as_str())
        .unwrap_or("未知曲目")
        .trim()
        .to_string();

    let singers = obj["singer"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    s["name"]
                        .as_str()
                        .or_else(|| s["title"].as_str())
                        .map(|n| n.trim())
                        .filter(|n| !n.is_empty())
                })
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    let artist = if singers.is_empty() {
        "未知艺术家".to_string()
    } else {
        singers
    };

    let album_obj = &obj["album"];
    let album = album_obj["name"]
        .as_str()
        .or_else(|| album_obj["title"].as_str())
        .or_else(|| obj["albumname"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let album_mid = album_obj["mid"]
        .as_str()
        .or_else(|| obj["albummid"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let file = &obj["file"];
    let media_mid = file["media_mid"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(&mid)
        .to_string();
    let has_flac = file["size_flac"].as_i64().unwrap_or(0) > 0;
    let has_320 = file["size_320mp3"].as_i64().unwrap_or(0) > 0;

    let vs0 = obj["vs"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let duration = obj["interval"]
        .as_f64()
        .or_else(|| obj["interval"].as_i64().map(|x| x as f64))
        .unwrap_or(0.0);

    let pay_play = obj["pay"]["pay_play"]
        .as_i64()
        .or_else(|| obj["pay"]["payplay"].as_i64())
        .unwrap_or(0);

    let cover_url = album_cover_url(&album_mid);

    Some(QqMusicTrackItem {
        id,
        preview_ms: crate::platform_marker::qq_preview(obj),
        mid,
        media_mid,
        vs0,
        title,
        artist,
        album,
        album_mid,
        duration,
        cover_url,
        pay_play,
        has_flac,
        has_320,
        reason,
    })
}

async fn populate_user_profile(sess: &mut StoredQqSession) -> QqMusicUser {
    if !sess.encrypt_uin.is_empty() {
        if let Ok(hp) = cgi_post(
            "music.UnifiedHomepage.UnifiedHomepageSrv",
            "GetHomepageHeader",
            json!({ "uin": sess.encrypt_uin, "IsQueryTabDetail": 1 }),
            Some(sess),
            None,
            "android",
        )
        .await
        {
            let base = &hp["req_0"]["data"]["Info"]["BaseInfo"];
            if let Some(name) = base["Name"].as_str().filter(|s| !s.is_empty()) {
                sess.nickname = name.to_string();
            }
            if let Some(av) = base["Avatar"]
                .as_str()
                .or_else(|| base["BigAvatar"].as_str())
                .filter(|s| !s.is_empty())
            {
                sess.avatar_url = av.to_string();
            }
        }
    }

    if let Ok(vip) = cgi_post(
        "VipLogin.VipLoginInter",
        "vip_login_base",
        json!({}),
        Some(sess),
        None,
        "android",
    )
    .await
    {
        let vd = &vip["req_0"]["data"];
        let svip = vd["svip"].as_i64().unwrap_or(0);
        let id_vip = vd["identity"]["vip"].as_i64().unwrap_or(0);
        sess.vip_type = if svip > 0 {
            2
        } else if id_vip > 0 {
            1
        } else {
            0
        };
    }

    let _ = save_stored_session(sess);

    QqMusicUser {
        musicid: sess.resolved_uin(),
        nickname: if sess.nickname.is_empty() {
            "QQ音乐用户".to_string()
        } else {
            sess.nickname.clone()
        },
        avatar_url: wrap_optional_img(&sess.avatar_url),
        vip_type: sess.vip_type,
        login_type: sess.resolved_login_type(),
    }
}

pub async fn get_session_info() -> Result<QqMusicSessionInfo, String> {
    let Some(mut sess) = ensure_session().await else {
        return Ok(QqMusicSessionInfo {
            logged_in: false,
            user: None,
            liked_mids: vec![],
            proxy_base_url: proxy_base_url(),
        });
    };

    let user = populate_user_profile(&mut sess).await;

    // Fetch first 200 liked song mids for heart badges
    let mut liked_mids = Vec::new();
    if let Ok(resp) = cgi_post(
        "music.srfDissInfo.DissInfo",
        "CgiGetDiss",
        json!({
            "disstid": 0,
            "dirid": 201,
            "enc_host_uin": sess.encrypt_uin,
            "song_begin": 0,
            "song_num": 200,
            "onlysonglist": 0,
            "userinfo": 0,
            "tag": 1,
        }),
        Some(&sess),
        None,
        "android",
    )
    .await
    {
        if let Some(arr) = resp["req_0"]["data"]["songlist"].as_array() {
            for s in arr {
                if let Some(mid) = s["mid"].as_str().filter(|x| !x.is_empty()) {
                    liked_mids.push(mid.to_string());
                }
            }
        }
    }

    Ok(QqMusicSessionInfo {
        logged_in: true,
        user: Some(user),
        liked_mids,
        proxy_base_url: proxy_base_url(),
    })
}

pub fn logout() -> Result<(), String> {
    let path = session_file_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("清除 QQ 音乐登录态失败: {e}"))?;
    }
    Ok(())
}

fn extract_between<'a>(haystack: &'a str, start_pat: &str, end_char: char) -> Option<&'a str> {
    let idx = haystack.find(start_pat)?;
    let rest = &haystack[idx + start_pat.len()..];
    let end = rest.find(end_char)?;
    Some(&rest[..end])
}

pub async fn qr_create(login_type: &str) -> Result<QqMusicQrCreateResult, String> {
    let mode = if login_type.eq_ignore_ascii_case("qq") {
        "qq"
    } else {
        "wx"
    };
    let client = build_http_client(15, true)?;

    if mode == "qq" {
        let rand_t = format!("0.{}", now_ms() % 1_000_000_000);
        let url = Url::parse_with_params(
            "https://ssl.ptlogin2.qq.com/ptqrshow",
            &[
                ("appid", QQ_APPID),
                ("e", "2"),
                ("l", "M"),
                ("s", "3"),
                ("d", "72"),
                ("v", "4"),
                ("t", rand_t.as_str()),
                ("daid", "383"),
                ("pt_3rd_aid", QQ_THIRD_AID),
            ],
        )
        .map_err(|e| format!("构造 QQ 二维码链接失败: {e}"))?;

        let resp = client
            .get(url)
            .header(USER_AGENT, UA_WEB)
            .header(REFERER, "https://xui.ptlogin2.qq.com/")
            .send()
            .await
            .map_err(|e| format!("获取 QQ 二维码失败: {e}"))?;

        let mut qrsig = String::new();
        for hv in resp.headers().get_all("set-cookie") {
            if let Ok(s) = hv.to_str() {
                if let Some(rest) = s.split(';').next() {
                    if let Some(val) = rest.trim().strip_prefix("qrsig=") {
                        qrsig = val.to_string();
                    }
                }
            }
        }
        if qrsig.is_empty() {
            return Err("未获取到 QQ 登录签名 qrsig".to_string());
        }
        let img_bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("读取 QQ 二维码图片失败: {e}"))?;
        let token = generate_hex_guid();
        if let Ok(mut guard) = qr_sigs_map().lock() {
            guard.insert(token.clone(), qrsig);
        }
        return Ok(QqMusicQrCreateResult {
            qr_key: format!("qq:{token}"),
            qr_img: format!("data:image/png;base64,{}", BASE64.encode(img_bytes)),
            qr_url: None,
            login_type: "qq".to_string(),
        });
    }

    // Default: WeChat QR (open.weixin.qq.com)
    let page_url = Url::parse_with_params(
        "https://open.weixin.qq.com/connect/qrconnect",
        &[
            ("appid", WX_APPID),
            (
                "redirect_uri",
                "https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/",
            ),
            ("response_type", "code"),
            ("scope", "snsapi_login"),
            ("state", "STATE"),
            (
                "href",
                "https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css#wechat_redirect",
            ),
        ],
    )
    .map_err(|e| format!("构造微信扫码页失败: {e}"))?;

    let html = client
        .get(page_url)
        .header(USER_AGENT, UA_WEB)
        .send()
        .await
        .map_err(|e| format!("请求微信开放平台失败: {e}"))?
        .text()
        .await
        .map_err(|e| format!("读取微信扫码页失败: {e}"))?;

    let uuid = extract_between(&html, "uuid=", '"')
        .or_else(|| extract_between(&html, "/connect/qrcode/", '"'))
        .ok_or_else(|| "未能解析微信二维码 UUID".to_string())?
        .to_string();

    let qr_img_resp = client
        .get(format!("https://open.weixin.qq.com/connect/qrcode/{uuid}"))
        .header(USER_AGENT, UA_WEB)
        .header(REFERER, "https://open.weixin.qq.com/connect/qrconnect")
        .send()
        .await
        .map_err(|e| format!("下载微信二维码图片失败: {e}"))?;
    let mime = qr_img_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    let img_bytes = qr_img_resp
        .bytes()
        .await
        .map_err(|e| format!("读取微信二维码图片失败: {e}"))?;

    Ok(QqMusicQrCreateResult {
        qr_key: format!("wx:{uuid}"),
        qr_img: format!("data:{mime};base64,{}", BASE64.encode(img_bytes)),
        qr_url: Some(format!("https://open.weixin.qq.com/connect/confirm?uuid={uuid}")),
        login_type: "wx".to_string(),
    })
}

fn parse_credential_from_login(data: &Value, default_login_type: i64) -> Result<StoredQqSession, String> {
    let musickey = data["musickey"].as_str().unwrap_or("").to_string();
    if musickey.is_empty() {
        return Err("QQ 音乐登录成功但未返回有效凭证".to_string());
    }
    let musicid = data["musicid"].as_i64().unwrap_or(0);
    let str_musicid = data["str_musicid"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| musicid.to_string());
    let login_type = data["loginType"].as_i64().unwrap_or(default_login_type);

    Ok(StoredQqSession {
        openid: data["openid"].as_str().unwrap_or("").to_string(),
        refresh_token: data["refresh_token"].as_str().unwrap_or("").to_string(),
        access_token: data["access_token"].as_str().unwrap_or("").to_string(),
        expired_at: data["expired_at"].as_i64().unwrap_or(0),
        musicid,
        musickey,
        unionid: data["unionid"].as_str().unwrap_or("").to_string(),
        str_musicid,
        refresh_key: data["refresh_key"].as_str().unwrap_or("").to_string(),
        musickey_create_time: data["musickeyCreateTime"]
            .as_i64()
            .unwrap_or_else(now_secs),
        key_expires_in: data["keyExpiresIn"].as_i64().unwrap_or(259_200),
        encrypt_uin: data["encryptUin"].as_str().unwrap_or("").to_string(),
        login_type,
        guid: generate_hex_guid(),
        nickname: String::new(),
        avatar_url: String::new(),
        vip_type: 0,
    })
}

async fn check_wx_qr(uuid: &str) -> Result<QqMusicQrCheckResult, String> {
    // WeChat lp.open.weixin.qq.com is a long-poll endpoint (~25s); use a 4s timeout so frontend polling stays snappy.
    let client = build_http_client(4, true)?;
    let url = format!(
        "https://lp.open.weixin.qq.com/connect/l/qrconnect?uuid={uuid}&_={}",
        now_ms()
    );
    let text = match client
        .get(&url)
        .header(USER_AGENT, UA_WEB)
        .header(REFERER, "https://open.weixin.qq.com/")
        .send()
        .await
    {
        Ok(resp) => resp.text().await.unwrap_or_default(),
        Err(e) if e.is_timeout() => {
            return Ok(QqMusicQrCheckResult {
                status: 1,
                message: "请使用微信扫一扫登录 QQ 音乐".to_string(),
                user: None,
            });
        }
        Err(e) => return Err(format!("轮询微信扫码状态失败: {e}")),
    };

    let errcode = extract_between(&text, "wx_errcode=", ';')
        .and_then(|s| s.trim().parse::<i64>().ok())
        .unwrap_or(408);
    let wx_code = extract_between(&text, "wx_code='", '\'').unwrap_or("");

    match errcode {
        408 => Ok(QqMusicQrCheckResult {
            status: 1,
            message: "请使用微信扫一扫登录 QQ 音乐".to_string(),
            user: None,
        }),
        404 => Ok(QqMusicQrCheckResult {
            status: 2,
            message: "已扫码，请在微信上点击确认登录...".to_string(),
            user: None,
        }),
        402 => Ok(QqMusicQrCheckResult {
            status: 0,
            message: "二维码已过期，请点击刷新".to_string(),
            user: None,
        }),
        403 => Ok(QqMusicQrCheckResult {
            status: 3,
            message: "已取消微信授权".to_string(),
            user: None,
        }),
        405 if !wx_code.is_empty() => {
            let mut extra = HashMap::new();
            extra.insert("tmeLoginType", "1".to_string());
            let resp = cgi_post(
                "music.login.LoginServer",
                "Login",
                json!({ "code": wx_code, "strAppid": WX_APPID }),
                None,
                Some(&extra),
                "android",
            )
            .await?;
            let req0 = &resp["req_0"];
            if req0["code"].as_i64() != Some(0) {
                return Err(format!(
                    "微信换取 QQ 音乐凭证失败 (code={:?})",
                    req0["code"]
                ));
            }
            let mut sess = parse_credential_from_login(&req0["data"], 1)?;
            let user = populate_user_profile(&mut sess).await;
            Ok(QqMusicQrCheckResult {
                status: 4,
                message: "微信登录成功".to_string(),
                user: Some(user),
            })
        }
        _ => Ok(QqMusicQrCheckResult {
            status: 1,
            message: "等待微信扫码...".to_string(),
            user: None,
        }),
    }
}

async fn check_qq_qr(token: &str) -> Result<QqMusicQrCheckResult, String> {
    let qrsig = qr_sigs_map()
        .lock()
        .ok()
        .and_then(|m| m.get(token).cloned())
        .ok_or_else(|| "QQ 二维码会话已失效，请重新生成".to_string())?;

    let ptqrtoken = hash33(&qrsig, 0).to_string();
    let url = Url::parse_with_params(
        "https://ssl.ptlogin2.qq.com/ptqrlogin",
        &[
            ("u1", "https://graph.qq.com/oauth2.0/login_jump"),
            ("ptqrtoken", ptqrtoken.as_str()),
            ("ptredirect", "0"),
            ("h", "1"),
            ("t", "1"),
            ("g", "1"),
            ("from_ui", "1"),
            ("ptlang", "2052"),
            ("action", &format!("0-0-{}", now_ms())),
            ("js_ver", "20102616"),
            ("js_type", "1"),
            ("pt_uistyle", "40"),
            ("aid", QQ_APPID),
            ("daid", "383"),
            ("pt_3rd_aid", QQ_THIRD_AID),
            ("has_onekey", "1"),
        ],
    )
    .map_err(|e| format!("构造 QQ 轮询链接失败: {e}"))?;

    let client = build_http_client(12, true)?;
    let text = client
        .get(url)
        .header(USER_AGENT, UA_WEB)
        .header(REFERER, "https://xui.ptlogin2.qq.com/")
        .header(COOKIE, format!("qrsig={qrsig}"))
        .send()
        .await
        .map_err(|e| format!("查询 QQ 扫码状态失败: {e}"))?
        .text()
        .await
        .map_err(|e| format!("读取 QQ 扫码状态失败: {e}"))?;

    // ptuiCB('66','0','','0','二维码未失效。','')
    let parts: Vec<&str> = text
        .split('\'')
        .enumerate()
        .filter(|(idx, _)| idx % 2 == 1)
        .map(|(_, v)| v)
        .collect();
    let code = parts.first().copied().unwrap_or("66");

    match code {
        "66" => Ok(QqMusicQrCheckResult {
            status: 1,
            message: "请使用手机 QQ 扫一扫登录".to_string(),
            user: None,
        }),
        "67" => Ok(QqMusicQrCheckResult {
            status: 2,
            message: "已扫码，请在手机 QQ 上点击确认登录...".to_string(),
            user: None,
        }),
        "65" => Ok(QqMusicQrCheckResult {
            status: 0,
            message: "二维码已过期，请点击刷新".to_string(),
            user: None,
        }),
        "68" => Ok(QqMusicQrCheckResult {
            status: 3,
            message: "已取消 QQ 授权".to_string(),
            user: None,
        }),
        "0" => {
            let check_sig_url = parts
                .get(2)
                .copied()
                .filter(|s| s.starts_with("http"))
                .ok_or_else(|| "QQ 登录回调链接缺失".to_string())?;

            let no_redir = build_http_client(15, false)?;
            let sig_resp = no_redir
                .get(check_sig_url)
                .header(USER_AGENT, UA_WEB)
                .header(REFERER, "https://xui.ptlogin2.qq.com/")
                .send()
                .await
                .map_err(|e| format!("QQ check_sig 校验失败: {e}"))?;

            let mut cookie_pairs: Vec<String> = Vec::new();
            let mut p_skey = String::new();
            for hv in sig_resp.headers().get_all("set-cookie") {
                if let Ok(s) = hv.to_str() {
                    if let Some(pair) = s.split(';').next() {
                        let trimmed = pair.trim();
                        if let Some((k, v)) = trimmed.split_once('=') {
                            if !v.is_empty() {
                                cookie_pairs.push(trimmed.to_string());
                                if k == "p_skey" {
                                    p_skey = v.to_string();
                                }
                            }
                        }
                    }
                }
            }
            if p_skey.is_empty() {
                return Err("获取 QQ p_skey 失败".to_string());
            }

            let g_tk = hash33(&p_skey, 5381).to_string();
            let auth_time = (now_secs() * 1000).to_string();
            let ui = generate_uuid_v4();
            let form_body = url::form_urlencoded::Serializer::new(String::new())
                .append_pair("response_type", "code")
                .append_pair("client_id", QQ_THIRD_AID)
                .append_pair(
                    "redirect_uri",
                    "https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/",
                )
                .append_pair("scope", "get_user_info,get_app_friends")
                .append_pair("state", "state")
                .append_pair("switch", "")
                .append_pair("from_ptlogin", "1")
                .append_pair("src", "1")
                .append_pair("update_auth", "1")
                .append_pair("openapi", "1010_1030")
                .append_pair("g_tk", &g_tk)
                .append_pair("auth_time", &auth_time)
                .append_pair("ui", &ui)
                .finish();

            let auth_resp = no_redir
                .post("https://graph.qq.com/oauth2.0/authorize")
                .header(USER_AGENT, UA_WEB)
                .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
                .header(COOKIE, cookie_pairs.join("; "))
                .body(form_body)
                .send()
                .await
                .map_err(|e| format!("QQ OAuth 授权失败: {e}"))?;

            let location = auth_resp
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            let parsed_loc =
                Url::parse(location).map_err(|_| "解析 QQ OAuth 回调地址失败".to_string())?;
            let qq_code = parsed_loc
                .query_pairs()
                .find(|(k, _)| k == "code")
                .map(|(_, v)| v.into_owned())
                .ok_or_else(|| "QQ OAuth 未返回 code".to_string())?;

            let mut extra = HashMap::new();
            extra.insert("tmeLoginType", "2".to_string());
            let resp = cgi_post(
                "QQConnectLogin.LoginServer",
                "QQLogin",
                json!({ "code": qq_code }),
                None,
                Some(&extra),
                "android",
            )
            .await?;
            let req0 = &resp["req_0"];
            if req0["code"].as_i64() != Some(0) {
                return Err(format!("QQ 换取 QQ 音乐凭证失败 (code={:?})", req0["code"]));
            }
            if let Ok(mut guard) = qr_sigs_map().lock() {
                guard.remove(token);
            }
            let mut sess = parse_credential_from_login(&req0["data"], 2)?;
            let user = populate_user_profile(&mut sess).await;
            Ok(QqMusicQrCheckResult {
                status: 4,
                message: "QQ 登录成功".to_string(),
                user: Some(user),
            })
        }
        _ => Ok(QqMusicQrCheckResult {
            status: 1,
            message: "等待手机 QQ 扫码...".to_string(),
            user: None,
        }),
    }
}

pub async fn qr_check(qr_key: &str) -> Result<QqMusicQrCheckResult, String> {
    if let Some(uuid) = qr_key.strip_prefix("wx:") {
        check_wx_qr(uuid).await
    } else if let Some(token) = qr_key.strip_prefix("qq:") {
        check_qq_qr(token).await
    } else {
        Err("无效的 QQ 音乐二维码标识".to_string())
    }
}

pub async fn get_user_playlists() -> Result<Vec<QqMusicPlaylist>, String> {
    let sess = ensure_session()
        .await
        .ok_or_else(|| "请先扫码登录 QQ 音乐".to_string())?;
    let uin = sess.resolved_uin();

    let mut out: Vec<QqMusicPlaylist> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    // 1. Created playlists (includes "我喜欢" dirId=201)
    if let Ok(resp) = cgi_post(
        "music.musicasset.PlaylistBaseRead",
        "GetPlaylistByUin",
        json!({ "uin": uin }),
        Some(&sess),
        None,
        "android",
    )
    .await
    {
        if let Some(arr) = resp["req_0"]["data"]["v_playlist"].as_array() {
            for p in arr {
                let dir_id = p["dirId"].as_i64().unwrap_or(0);
                let tid = p["tid"].as_i64().unwrap_or(0);
                let name = p["dirName"]
                    .as_str()
                    .unwrap_or("未命名歌单")
                    .trim()
                    .to_string();
                let is_liked = dir_id == 201 || name == "我喜欢";
                let id = if tid > 0 {
                    tid.to_string()
                } else {
                    format!("dir_{dir_id}")
                };
                if seen_ids.insert(id.clone()) {
                    out.push(QqMusicPlaylist {
                        id,
                        dir_id,
                        name,
                        cover_url: wrap_optional_img(p["picUrl"].as_str().unwrap_or("")),
                        track_count: p["songNum"].as_i64().unwrap_or(0),
                        creator: sess.nickname.clone(),
                        is_liked_list: is_liked,
                    });
                }
            }
        }
    }

    // 2. Collected external playlists
    if !sess.encrypt_uin.is_empty() {
        if let Ok(resp) = cgi_post(
            "music.musicasset.PlaylistFavRead",
            "CgiGetPlaylistFavInfo",
            json!({ "uin": sess.encrypt_uin, "offset": 0, "size": 50 }),
            Some(&sess),
            None,
            "android",
        )
        .await
        {
            if let Some(arr) = resp["req_0"]["data"]["v_list"].as_array() {
                for p in arr {
                    let tid = p["tid"]
                        .as_i64()
                        .or_else(|| p["dissid"].as_i64())
                        .unwrap_or(0);
                    if tid <= 0 {
                        continue;
                    }
                    let id = tid.to_string();
                    if !seen_ids.insert(id.clone()) {
                        continue;
                    }
                    let name = p["name"]
                        .as_str()
                        .or_else(|| p["dirName"].as_str())
                        .unwrap_or("收藏歌单")
                        .trim()
                        .to_string();
                    out.push(QqMusicPlaylist {
                        id,
                        dir_id: p["dirId"].as_i64().unwrap_or(0),
                        name,
                        cover_url: wrap_optional_img(
                            p["logo"]
                                .as_str()
                                .or_else(|| p["picUrl"].as_str())
                                .unwrap_or(""),
                        ),
                        track_count: p["songNum"]
                            .as_i64()
                            .or_else(|| p["song_num"].as_i64())
                            .unwrap_or(0),
                        creator: p["creator"]
                            .as_str()
                            .or_else(|| p["nickname"].as_str())
                            .unwrap_or("")
                            .to_string(),
                        is_liked_list: false,
                    });
                }
            }
        }
    }

    // Keep "我喜欢" at the very top
    out.sort_by_key(|p| if p.is_liked_list { 0 } else { 1 });
    Ok(out)
}

pub async fn get_playlist_tracks(
    playlist_id: &str,
    dir_id: i64,
    offset: usize,
    limit: usize,
) -> Result<QqMusicPlaylistTracksPage, String> {
    let sess = ensure_session()
        .await
        .ok_or_else(|| "请先扫码登录 QQ 音乐".to_string())?;
    let disstid = if dir_id == 201 {
        0i64
    } else {
        playlist_id.parse::<i64>().unwrap_or(0)
    };
    let mut param = json!({
        "disstid": disstid,
        "dirid": dir_id,
        "song_begin": offset,
        "song_num": limit.min(100),
        "onlysonglist": 0,
        "userinfo": 1,
        "tag": 1,
        "orderlist": 1,
    });
    if dir_id == 201 && !sess.encrypt_uin.is_empty() {
        param["enc_host_uin"] = json!(sess.encrypt_uin);
    }

    let resp = cgi_post(
        "music.srfDissInfo.DissInfo",
        "CgiGetDiss",
        param,
        Some(&sess),
        None,
        "android",
    )
    .await?;
    let data = &resp["req_0"]["data"];
    let total = data["total_song_num"]
        .as_u64()
        .or_else(|| data["dirinfo"]["songnum"].as_u64())
        .unwrap_or(0) as usize;
    let tracks = data["songlist"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| parse_song_value(item, None))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Ok(QqMusicPlaylistTracksPage {
        total: total.max(tracks.len()),
        tracks,
    })
}

pub async fn like_song(song_id: i64, like: bool) -> Result<bool, String> {
    let sess = ensure_session()
        .await
        .ok_or_else(|| "请先扫码登录 QQ 音乐".to_string())?;
    let method = if like { "AddSonglist" } else { "DelSonglist" };
    let resp = cgi_post(
        "music.musicasset.PlaylistDetailWrite",
        method,
        json!({
            "dirId": 201,
            "tid": 0,
            "bFmtUtf8": true,
            "v_songInfo": [{ "songId": song_id, "songType": 0 }],
        }),
        Some(&sess),
        None,
        "android",
    )
    .await?;
    let req0 = &resp["req_0"];
    Ok(req0["code"].as_i64() == Some(0) && req0["data"]["retCode"].as_i64().unwrap_or(0) == 0)
}

pub async fn get_personal_fm() -> Result<Vec<QqMusicTrackItem>, String> {
    let sess = ensure_session().await;
    let resp = cgi_post(
        "music.radioProxy.MbTrackRadioSvr",
        "get_radio_track",
        json!({
            "id": 99,
            "num": 10,
            "from": 0,
            "scene": 0,
            "song_ids": [],
        }),
        sess.as_ref(),
        None,
        "android",
    )
    .await?;
    let tracks = resp["req_0"]["data"]["tracks"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| parse_song_value(item, Some("猜你喜欢".to_string())))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn get_radar_songs() -> Result<Vec<QqMusicTrackItem>, String> {
    let sess = ensure_session().await;
    let resp = cgi_post(
        "music.recommend.TrackRelationServer",
        "GetRadarSong",
        json!({
            "Page": 1,
            "ReqType": 0,
            "FavSongs": [],
            "EntranceSongs": [],
        }),
        sess.as_ref(),
        None,
        "android",
    )
    .await?;
    let tracks = resp["req_0"]["data"]["VecSongs"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let reason = item["Reason"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .or_else(|| Some("私人雷达".to_string()));
                    parse_song_value(item, reason)
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn get_new_songs(area: &str) -> Result<Vec<QqMusicTrackItem>, String> {
    let sess = ensure_session().await;
    let area_code: i64 = match area {
        "inland" => 1,
        "hk_tw" => 6,
        "eu_us" => 2,
        "japan" => 3,
        "korea" => 4,
        _ => 5, // latest
    };
    let resp = cgi_post(
        "newsong.NewSongServer",
        "get_new_song_info",
        json!({ "type": area_code }),
        sess.as_ref(),
        None,
        "android",
    )
    .await?;
    let tracks = resp["req_0"]["data"]["songlist"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .take(40)
                .filter_map(|item| parse_song_value(item, None))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn search_songs(keyword: &str) -> Result<Vec<QqMusicTrackItem>, String> {
    let kw = keyword.trim();
    if kw.is_empty() {
        return Ok(vec![]);
    }
    let sess = ensure_session().await;

    // Primary: Mobile search with QIMEI36 + bit-packed searchid
    if let Ok(resp) = cgi_post(
        "music.search.SearchCgiService",
        "DoSearchForQQMusicMobile",
        json!({
            "searchid": generate_search_id(),
            "query": kw,
            "search_type": 0,
            "num_per_page": 30,
            "page_num": 1,
            "highlight": 0,
            "grp": 1,
            "selectors": {},
            "vec_selectors": [],
        }),
        sess.as_ref(),
        None,
        "android",
    )
    .await
    {
        let body = &resp["req_0"]["data"]["body"];
        if let Some(arr) = body["item_song"].as_array().filter(|a| !a.is_empty()) {
            let list: Vec<QqMusicTrackItem> = arr
                .iter()
                .filter_map(|item| parse_song_value(item, None))
                .collect();
            if !list.is_empty() {
                return Ok(list);
            }
        }
    }

    // Fallback: Desktop Web search
    let resp = cgi_post(
        "music.search.SearchCgiService",
        "DoSearchForQQMusicDesktop",
        json!({
            "query": kw,
            "search_type": 0,
            "num_per_page": 30,
            "page_num": 1,
            "remoteplace": "txt.yqq.song",
        }),
        sess.as_ref(),
        None,
        "web",
    )
    .await?;
    let list = resp["req_0"]["data"]["body"]["song"]["list"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| parse_song_value(item, None))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(list)
}

pub async fn get_song_url(
    mid: &str,
    media_mid: Option<&str>,
    vs0: Option<&str>,
    quality: &str,
) -> Result<QqMusicStreamResult, String> {
    let sess = ensure_session().await;
    let uin = sess
        .as_ref()
        .map(|s| s.resolved_uin())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "0".to_string());
    let guid = sess
        .as_ref()
        .map(|s| s.resolved_guid())
        .unwrap_or_else(|| "7b8f4e2a9c1d3056a2e4f8c1d7b3a902".to_string());

    let mmid = media_mid.filter(|s| !s.is_empty()).unwrap_or(mid);

    // Ordered quality candidate chain: (filename, label, bitrate, format, is_trial)
    let mut candidates: Vec<(String, &str, i64, &str, bool)> = Vec::new();
    match quality {
        "hires" | "lossless" => {
            candidates.push((format!("F000{mmid}.flac"), "无损 FLAC", 999, "flac", false));
            candidates.push((format!("M800{mmid}.mp3"), "极高 320k", 320, "mp3", false));
            candidates.push((format!("M500{mmid}.mp3"), "标准 128k", 128, "mp3", false));
            candidates.push((format!("C400{mmid}.m4a"), "流畅 AAC", 96, "m4a", false));
        }
        "exhigh" => {
            candidates.push((format!("M800{mmid}.mp3"), "极高 320k", 320, "mp3", false));
            candidates.push((format!("M500{mmid}.mp3"), "标准 128k", 128, "mp3", false));
            candidates.push((format!("C400{mmid}.m4a"), "流畅 AAC", 96, "m4a", false));
        }
        _ => {
            candidates.push((format!("M500{mmid}.mp3"), "标准 128k", 128, "mp3", false));
            candidates.push((format!("C400{mmid}.m4a"), "流畅 AAC", 96, "m4a", false));
        }
    }
    if let Some(v) = vs0.filter(|s| !s.is_empty()) {
        candidates.push((format!("RS02{v}.mp3"), "VIP 试听片段", 128, "mp3", true));
    }

    for (fname, label, bitrate, fmt, is_trial) in candidates {
        let Ok(resp) = cgi_post(
            "music.vkey.GetVkey",
            "UrlGetVkey",
            json!({
                "uin": uin,
                "filename": [fname],
                "guid": guid,
                "songmid": [mid],
                "songtype": [0],
                "ctx": 0,
            }),
            sess.as_ref(),
            None,
            "android",
        )
        .await
        else {
            continue;
        };

        let data = &resp["req_0"]["data"];
        let purl = data["midurlinfo"]
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|m| m["purl"].as_str())
            .unwrap_or("")
            .trim();
        if purl.is_empty() {
            continue;
        }
        let sip = data["sip"]
            .as_array()
            .and_then(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str())
                    .find(|s| s.starts_with("https://"))
                    .or_else(|| arr.first().and_then(|v| v.as_str()))
            })
            .unwrap_or("https://isure.stream.qqmusic.qq.com/");

        let raw_url = if purl.starts_with("http://") || purl.starts_with("https://") {
            purl.to_string()
        } else {
            format!("{sip}{purl}")
        };

        return Ok(QqMusicStreamResult {
            url: Some(wrap_media_url(&raw_url)),
            quality: Some(label.to_string()),
            bitrate,
            format: Some(fmt.to_string()),
            is_trial,
            message: if is_trial {
                Some("该曲为 QQ 音乐绿钻 VIP 专享，已自动播放试听片段".to_string())
            } else {
                None
            },
        });
    }

    Ok(QqMusicStreamResult {
        url: None,
        quality: None,
        bitrate: 0,
        format: None,
        is_trial: false,
        message: Some("该曲暂不可播（可能需绿钻 VIP 或版权限制）".to_string()),
    })
}

pub async fn get_lyrics(song_mid: &str, song_id: Option<i64>) -> Result<QqMusicLyricsResult, String> {
    let sess = ensure_session().await;
    let mut param = json!({
        "crypt": 1,
        "lrc_t": 0,
        "qrc": 1,
        "qrc_t": 0,
        "roma": 0,
        "roma_t": 0,
        "trans": 1,
        "trans_t": 0,
        "needSingingAnnotations": false,
        "type": 1,
    });
    if let Some(id) = song_id.filter(|&x| x > 0) {
        param["songId"] = json!(id);
    } else {
        param["songMid"] = json!(song_mid);
    }

    let resp = cgi_post(
        "music.musichallSong.PlayLyricInfo",
        "GetPlayLyricInfo",
        param,
        sess.as_ref(),
        None,
        "android",
    )
    .await?;
    let data = &resp["req_0"]["data"];
    let enc_lyric = data["lyric"].as_str().unwrap_or("");
    let enc_trans = data["trans"].as_str().unwrap_or("");

    let (lrc, has_verbatim) = if !enc_lyric.is_empty() {
        match qrc_decrypt_hex(enc_lyric) {
            Ok(dec) => convert_qrc_to_enhanced_lrc(&dec),
            Err(_) => (String::new(), false),
        }
    } else {
        (String::new(), false)
    };

    let translated_lrc = if !enc_trans.is_empty() {
        qrc_decrypt_hex(enc_trans)
            .ok()
            .and_then(|dec| clean_qq_translated_lrc(&dec))
    } else {
        None
    };

    Ok(QqMusicLyricsResult {
        lrc,
        translated_lrc,
        has_verbatim,
    })
}
