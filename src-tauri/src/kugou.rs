use crate::kugou_crypto::{
    aes_cbc_decrypt, aes_cbc_encrypt, calculate_mid, convert_krc_to_enhanced_lrc, decode_krc_base64,
    generate_guid, random_alnum_lower, rsa_encrypt_pkcs1_v15, rsa_encrypt_raw_zero_pad,
    sign_android, sign_params_key, sign_track_key, sign_web, KUGOU_APPID, KUGOU_CLIENTVER,
    KUGOU_SRCAPPID,
};
use crate::media_proxy::{proxy_base_url, wrap_media_url, wrap_media_url_preserve_scheme};
use crate::netease_crypto::md5_hex;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, COOKIE, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const ANDROID_UA: &str = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredKugouSession {
    pub guid: String,
    pub mid: String,
    pub dfid: String,
    pub userid: i64,
    pub token: String,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
    #[serde(default)]
    pub vip_token: String,
    #[serde(default)]
    pub saved_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceIdentity {
    guid: String,
    mid: String,
    dfid: String,
}

static DEVICE_CACHE: OnceLock<Mutex<Option<DeviceIdentity>>> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouUser {
    pub userid: i64,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouSessionInfo {
    pub logged_in: bool,
    pub user: Option<KugouUser>,
    pub proxy_base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouQrCreateResult {
    pub qr_key: String,
    pub qr_url: String,
    pub qr_img: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouQrCheckResult {
    pub status: i64,
    pub message: String,
    pub user: Option<KugouUser>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouPlaylist {
    pub id: String,
    pub list_id: i64,
    pub name: String,
    pub cover_url: String,
    pub track_count: i64,
    pub creator: String,
    pub is_liked_list: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouTrackItem {
    pub hash: String,
    pub audio_id: i64,
    pub hq_hash: Option<String>,
    pub sq_hash: Option<String>,
    pub res_hash: Option<String>,
    pub album_id: String,
    pub album_audio_id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: f64,
    pub cover_url: Option<String>,
    pub privilege: i64,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouPlaylistTracksPage {
    pub total: usize,
    pub tracks: Vec<KugouTrackItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouStreamResult {
    pub url: Option<String>,
    pub quality: Option<String>,
    pub bitrate: i64,
    pub format: Option<String>,
    pub is_trial: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KugouLyricsResult {
    pub lrc: String,
    pub translated_lrc: Option<String>,
    pub has_verbatim: bool,
}

fn session_file_path() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".lume-player")
        .join("kugou_session.json")
}

fn load_session() -> Option<StoredKugouSession> {
    let path = session_file_path();
    let raw = fs::read_to_string(path).ok()?;
    let sess: StoredKugouSession = serde_json::from_str(&raw).ok()?;
    if sess.token.trim().is_empty() || sess.userid <= 0 {
        return None;
    }
    Some(sess)
}

fn save_session(sess: &StoredKugouSession) -> Result<(), String> {
    let path = session_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建酷狗会话目录失败: {e}"))?;
    }
    let json_str = serde_json::to_string_pretty(sess).map_err(|e| e.to_string())?;
    fs::write(path, json_str).map_err(|e| format!("保存酷狗登录状态失败: {e}"))?;
    Ok(())
}

fn delete_session() -> Result<(), String> {
    let path = session_file_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("清除酷狗登录状态失败: {e}"))?;
    }
    Ok(())
}

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(1_700_000_000)
}

fn unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(1_700_000_000_000)
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

fn normalize_kugou_cover(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let sized = trimmed.replace("{size}", "480");
    if sized.starts_with("http://") || sized.starts_with("https://") {
        Some(wrap_media_url(&sized))
    } else {
        None
    }
}

enum SignMode {
    Android,
    Web,
}

async fn kg_request_raw(
    method: &str,
    full_url: &str,
    extra_params: Vec<(String, String)>,
    body_text: Option<String>,
    sign_mode: SignMode,
    x_router: Option<&str>,
    content_type: Option<&str>,
    cookie_header: Option<&str>,
    dfid: &str,
    mid: &str,
    userid: i64,
    token: &str,
    clear_default_params: bool,
) -> Result<Vec<u8>, String> {
    let client = http_client()?;
    let ct = unix_secs().to_string();

    let mut map: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    if !clear_default_params {
        map.insert("dfid".to_string(), dfid.to_string());
        map.insert("mid".to_string(), mid.to_string());
        map.insert("uuid".to_string(), "-".to_string());
        map.insert("appid".to_string(), KUGOU_APPID.to_string());
        map.insert("clientver".to_string(), KUGOU_CLIENTVER.to_string());
        map.insert("clienttime".to_string(), ct.clone());
        if !token.is_empty() {
            map.insert("token".to_string(), token.to_string());
        }
        if userid > 0 {
            map.insert("userid".to_string(), userid.to_string());
        }
    }
    for (k, v) in extra_params {
        map.insert(k, v);
    }

    let params_vec: Vec<(String, String)> = map.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    let body_ref = body_text.as_deref().unwrap_or("");
    let sig = match sign_mode {
        SignMode::Android => sign_android(&params_vec, body_ref),
        SignMode::Web => sign_web(&params_vec, body_ref),
    };
    map.insert("signature".to_string(), sig);

    let header_ct = map
        .get("clienttime")
        .cloned()
        .unwrap_or_else(|| ct.clone());

    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(ANDROID_UA));
    if let Ok(v) = HeaderValue::from_str(dfid) {
        headers.insert("dfid", v);
    }
    if let Ok(v) = HeaderValue::from_str(&header_ct) {
        headers.insert("clienttime", v);
    }
    if let Ok(v) = HeaderValue::from_str(mid) {
        headers.insert("mid", v);
    }
    headers.insert("kg-rc", HeaderValue::from_static("1"));
    headers.insert("kg-thash", HeaderValue::from_static("5d816a0"));
    headers.insert("kg-rec", HeaderValue::from_static("1"));
    headers.insert(
        "kg-rf",
        HeaderValue::from_static("B9EDA08A64250DEFFBCADDEE00F8F25F"),
    );
    if let Some(router) = x_router {
        if let Ok(v) = HeaderValue::from_str(router) {
            headers.insert("x-router", v);
        }
    }
    if let Some(ck) = cookie_header {
        if !ck.trim().is_empty() {
            if let Ok(v) = HeaderValue::from_str(ck) {
                headers.insert(COOKIE, v);
            }
        }
    }
    if let Some(ct_hdr) = content_type {
        if let Ok(v) = HeaderValue::from_str(ct_hdr) {
            headers.insert(CONTENT_TYPE, v);
        }
    } else if body_text.is_some() {
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/json; charset=utf-8"),
        );
    }

    let query_pairs: Vec<(String, String)> = map.into_iter().collect();
    let final_url = url::Url::parse_with_params(full_url, &query_pairs)
        .map_err(|e| format!("构造酷狗请求地址失败: {e}"))?;
    let mut req = if method.eq_ignore_ascii_case("POST") {
        client.post(final_url)
    } else {
        client.get(final_url)
    };
    req = req.headers(headers);
    if let Some(b) = body_text {
        req = req.body(b);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("酷狗网络请求失败: {e}"))?;
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取酷狗响应失败: {e}"))?;
    Ok(bytes.to_vec())
}

async fn kg_request_json(
    method: &str,
    full_url: &str,
    extra_params: Vec<(String, String)>,
    body: Option<Value>,
    sign_mode: SignMode,
    x_router: Option<&str>,
    dfid: &str,
    mid: &str,
    userid: i64,
    token: &str,
) -> Result<Value, String> {
    let body_text = body.map(|v| serde_json::to_string(&v).unwrap_or_default());
    let raw = kg_request_raw(
        method,
        full_url,
        extra_params,
        body_text,
        sign_mode,
        x_router,
        None,
        None,
        dfid,
        mid,
        userid,
        token,
        false,
    )
    .await?;
    let text = String::from_utf8_lossy(&raw);
    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("解析酷狗接口响应失败: {e}"))
}

async fn kg_request_json_with_cookie(
    method: &str,
    full_url: &str,
    extra_params: Vec<(String, String)>,
    body: Option<Value>,
    sign_mode: SignMode,
    x_router: Option<&str>,
    cookie_header: Option<&str>,
    dfid: &str,
    mid: &str,
    userid: i64,
    token: &str,
) -> Result<Value, String> {
    let body_text = body.map(|v| serde_json::to_string(&v).unwrap_or_default());
    let raw = kg_request_raw(
        method,
        full_url,
        extra_params,
        body_text,
        sign_mode,
        x_router,
        None,
        cookie_header,
        dfid,
        mid,
        userid,
        token,
        false,
    )
    .await?;
    let text = String::from_utf8_lossy(&raw);
    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("解析酷狗接口响应失败: {e}"))
}

async fn fetch_union_vip_details(
    dfid: &str,
    mid: &str,
    userid: i64,
    token: &str,
) -> (i64, String) {
    let mut best_type = 0i64;
    let mut best_token = String::new();
    for busi in ["kugou", "concept"] {
        if let Ok(vip_info) = kg_request_json(
            "GET",
            "https://kugouvip.kugou.com/v1/get_union_vip",
            vec![("busi_type".to_string(), busi.to_string())],
            None,
            SignMode::Android,
            None,
            dfid,
            mid,
            userid,
            token,
        )
        .await
        {
            if let Some(vd) = vip_info.get("data") {
                let vt = value_as_i64(vd.get("vip_type"));
                if vt > best_type {
                    best_type = vt;
                }
                if best_token.is_empty() {
                    if let Some(vtok) = non_empty_str(vd.get("vip_token")) {
                        best_token = vtok;
                    }
                }
            }
        }
        if !best_token.is_empty() && best_type > 0 {
            break;
        }
    }
    (best_type, best_token)
}

async fn register_device(guid: &str, mid: &str) -> Result<String, String> {
    let aes_key_str = random_alnum_lower(6);
    let md5k = md5_hex(aes_key_str.as_bytes());
    let ek = &md5k.as_bytes()[0..16];
    let mut iv = [0u8; 16];
    iv.copy_from_slice(&md5k.as_bytes()[16..32]);

    let dev_map = json!({
        "availableRamSize": 4983533568_u64,
        "availableRomSize": 48114719_u64,
        "availableSDSize": 48114717_u64,
        "basebandVer": "",
        "batteryLevel": 100,
        "batteryStatus": 3,
        "brand": "Redmi",
        "buildSerial": "unknown",
        "device": "marble",
        "imei": guid,
        "imsi": "",
        "manufacturer": "Xiaomi",
        "uuid": guid,
        "accelerometer": false,
        "accelerometerValue": "",
        "gravity": false,
        "gravityValue": "",
        "gyroscope": false,
        "gyroscopeValue": "",
        "light": false,
        "lightValue": "",
        "magnetic": false,
        "magneticValue": "",
        "orientation": false,
        "orientationValue": "",
        "pressure": false,
        "pressureValue": "",
        "step_counter": false,
        "step_counterValue": "",
        "temperature": false,
        "temperatureValue": "",
    });
    let dev_plain = serde_json::to_string(&dev_map).map_err(|e| e.to_string())?;
    let encrypted = aes_cbc_encrypt(dev_plain.as_bytes(), ek, &iv)?;
    let dev_b64 = BASE64.encode(&encrypted);

    let p_plain = json!({ "aes": aes_key_str, "uid": 0, "token": "" }).to_string();
    let p_hex = rsa_encrypt_pkcs1_v15(p_plain.as_bytes())?;

    let raw_resp = kg_request_raw(
        "POST",
        "https://userservice.kugou.com/risk/v3/r_register_dev",
        vec![
            ("part".to_string(), "1".to_string()),
            ("platid".to_string(), "1".to_string()),
            ("p".to_string(), p_hex),
        ],
        Some(dev_b64),
        SignMode::Android,
        None,
        Some("text/plain"),
        None,
        "-",
        mid,
        0,
        "",
        false,
    )
    .await?;

    let decrypted = aes_cbc_decrypt(&raw_resp, ek, &iv)
        .unwrap_or_else(|_| raw_resp.clone());
    let text = String::from_utf8_lossy(&decrypted);
    let val: Value = serde_json::from_str(&text)
        .map_err(|e| format!("解析酷狗设备注册响应失败: {e}"))?;
    let dfid = val
        .pointer("/data/dfid")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if dfid.is_empty() {
        return Err(format!("酷狗设备注册未返回 dfid: {text}"));
    }
    Ok(dfid)
}

fn device_file_path() -> PathBuf {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".lume-player")
        .join("kugou_device.json")
}

async fn ensure_device() -> Result<DeviceIdentity, String> {
    if let Some(sess) = load_session() {
        if !sess.dfid.is_empty() && sess.dfid != "-" && !sess.mid.is_empty() {
            return Ok(DeviceIdentity {
                guid: sess.guid,
                mid: sess.mid,
                dfid: sess.dfid,
            });
        }
    }

    let cache = DEVICE_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some(dev) = guard.as_ref() {
            return Ok(dev.clone());
        }
    }

    // Reuse persisted device fingerprint if available
    if let Ok(raw) = fs::read_to_string(device_file_path()) {
        if let Ok(dev) = serde_json::from_str::<DeviceIdentity>(&raw) {
            if !dev.dfid.is_empty() && dev.dfid != "-" && !dev.mid.is_empty() {
                if let Ok(mut guard) = cache.lock() {
                    *guard = Some(dev.clone());
                }
                return Ok(dev);
            }
        }
    }

    let guid = generate_guid();
    let mid = calculate_mid(&guid);
    let dfid = register_device(&guid, &mid).await?;
    let dev = DeviceIdentity { guid, mid, dfid };
    let path = device_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string_pretty(&dev) {
        let _ = fs::write(path, text);
    }
    if let Ok(mut guard) = cache.lock() {
        *guard = Some(dev.clone());
    }
    Ok(dev)
}

fn require_session() -> Result<StoredKugouSession, String> {
    load_session().ok_or_else(|| "请先扫码登录酷狗音乐账号".to_string())
}

fn non_empty_str(v: Option<&Value>) -> Option<String> {
    v.and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn value_as_i64(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().unwrap_or_else(|| n.as_f64().unwrap_or(0.0) as i64),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn value_as_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn parse_kugou_track(item: &Value) -> Option<KugouTrackItem> {
    // Hash extraction across search / playlist / daily / FM / top_song schemas
    let mut hash_128 = non_empty_str(item.get("FileHash"))
        .or_else(|| non_empty_str(item.get("hash")))
        .or_else(|| non_empty_str(item.get("hash_128")));

    let mut hq_hash = non_empty_str(item.get("HQFileHash"))
        .or_else(|| non_empty_str(item.get("hash_320")))
        .or_else(|| non_empty_str(item.get("320hash")));

    let mut sq_hash = non_empty_str(item.get("SQFileHash"))
        .or_else(|| non_empty_str(item.get("hash_flac")))
        .or_else(|| non_empty_str(item.get("sqhash")));

    let mut res_hash = non_empty_str(item.get("ResFileHash"))
        .or_else(|| non_empty_str(item.get("hash_high")));

    if let Some(goods) = item.get("relate_goods").and_then(|v| v.as_array()) {
        for g in goods {
            let Some(h) = non_empty_str(g.get("hash")) else {
                continue;
            };
            let level = value_as_i64(g.get("level"));
            let br = value_as_i64(g.get("bitrate"));
            if level >= 6 || br >= 1500 {
                if res_hash.is_none() {
                    res_hash = Some(h);
                }
            } else if level == 5 || br >= 500 {
                if sq_hash.is_none() {
                    sq_hash = Some(h);
                }
            } else if level == 4 || br == 320 {
                if hq_hash.is_none() {
                    hq_hash = Some(h);
                }
            } else if hash_128.is_none() {
                hash_128 = Some(h);
            }
        }
    }

    let primary_hash = hash_128
        .clone()
        .or_else(|| hq_hash.clone())
        .or_else(|| sq_hash.clone())?;

    // Name & Artist
    let mut title = non_empty_str(item.get("SongName"))
        .or_else(|| non_empty_str(item.get("ori_audio_name")))
        .or_else(|| non_empty_str(item.get("songname")))
        .or_else(|| non_empty_str(item.get("audio_name")))
        .or_else(|| non_empty_str(item.get("name")))
        .unwrap_or_else(|| "未知曲目".to_string());

    let mut artist = non_empty_str(item.get("SingerName"))
        .or_else(|| non_empty_str(item.get("author_name")))
        .or_else(|| non_empty_str(item.get("singername")))
        .or_else(|| {
            item.get("singerinfo")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|s| s.get("name").and_then(|n| n.as_str()))
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_default();

    // Playlist items often store `name: "歌手 - 歌名"` even when `singerinfo` is present
    if let Some((prefix, rest)) = title.split_once(" - ") {
        let p_trim = prefix.trim();
        let r_trim = rest.trim();
        if !r_trim.is_empty() {
            if artist.is_empty() {
                artist = p_trim.to_string();
                title = r_trim.to_string();
            } else if p_trim.eq_ignore_ascii_case(&artist)
                || artist.starts_with(p_trim)
                || p_trim.contains(&artist)
            {
                title = r_trim.to_string();
            }
        }
    }
    if artist.is_empty() {
        artist = "未知歌手".to_string();
    }
    // Clean HTML highlight tags if any
    title = title.replace("<em>", "").replace("</em>", "");
    artist = artist.replace("<em>", "").replace("</em>", "");

    let album = non_empty_str(item.get("AlbumName"))
        .or_else(|| non_empty_str(item.get("album_name")))
        .or_else(|| non_empty_str(item.pointer("/albuminfo/name")))
        .unwrap_or_default();

    // Duration: `Duration` is usually seconds, `timelen` is milliseconds
    let dur_sec = if let Some(d) = item.get("Duration").and_then(|v| v.as_f64()) {
        if d > 3600.0 { d / 1000.0 } else { d }
    } else if let Some(ms) = item.get("timelen").and_then(|v| v.as_f64()) {
        if ms > 3600.0 { ms / 1000.0 } else { ms }
    } else if let Some(ms) = item.get("time_length").and_then(|v| v.as_f64()) {
        if ms > 3600.0 { ms / 1000.0 } else { ms }
    } else {
        0.0
    };

    let album_id = value_as_string(
        item.get("AlbumID")
            .or_else(|| item.get("album_id"))
            .or_else(|| item.pointer("/albuminfo/id")),
    );

    let album_audio_id = value_as_i64(
        item.get("MixSongID")
            .or_else(|| item.get("mixsongid"))
            .or_else(|| item.get("album_audio_id"))
            .or_else(|| item.get("audio_id")),
    );

    let raw_cover = non_empty_str(item.get("Image"))
        .or_else(|| non_empty_str(item.pointer("/trans_param/union_cover")))
        .or_else(|| non_empty_str(item.get("sizable_cover")))
        .or_else(|| non_empty_str(item.get("album_sizable_cover")))
        .or_else(|| non_empty_str(item.get("cover")))
        .or_else(|| non_empty_str(item.get("img")));
    let cover_url = raw_cover.as_deref().and_then(normalize_kugou_cover);

    let privilege = value_as_i64(
        item.get("Privilege")
            .or_else(|| item.get("privilege"))
            .or_else(|| item.get("pay_type")),
    );

    let reason = non_empty_str(item.get("rec_copy_write"))
        .or_else(|| non_empty_str(item.get("rec_reason")))
        .or_else(|| non_empty_str(item.get("reason")));

    Some(KugouTrackItem {
        hash: primary_hash,
        // MixSongID identifies the album entry, not the recording.
        audio_id: value_as_i64(item.get("Audioid").or_else(|| item.get("audio_id")).or_else(|| item.get("audioid"))),
        hq_hash,
        sq_hash,
        res_hash,
        album_id,
        album_audio_id,
        title,
        artist,
        album,
        duration: dur_sec,
        cover_url,
        privilege,
        reason,
    })
}

// ===== Public Async API Functions =====

pub async fn get_session_info() -> Result<KugouSessionInfo, String> {
    if let Some(mut sess) = load_session() {
        // Lazily hydrate/refresh VIP type & vip_token for existing sessions (e.g., upgraded from older builds)
        if sess.vip_token.trim().is_empty() || sess.vip_type <= 0 {
            let (vt, vtok) = fetch_union_vip_details(&sess.dfid, &sess.mid, sess.userid, &sess.token).await;
            if vt > sess.vip_type || (!vtok.is_empty() && sess.vip_token.is_empty()) {
                if vt > 0 {
                    sess.vip_type = vt;
                }
                if !vtok.is_empty() {
                    sess.vip_token = vtok;
                }
                let _ = save_session(&sess);
            }
        }
        let avatar_url = normalize_kugou_cover(&sess.avatar_url).unwrap_or(sess.avatar_url);
        return Ok(KugouSessionInfo {
            logged_in: true,
            user: Some(KugouUser {
                userid: sess.userid,
                nickname: sess.nickname,
                avatar_url,
                vip_type: sess.vip_type,
            }),
            proxy_base_url: proxy_base_url(),
        });
    }
    Ok(KugouSessionInfo {
        logged_in: false,
        user: None,
        proxy_base_url: proxy_base_url(),
    })
}

pub async fn qr_create() -> Result<KugouQrCreateResult, String> {
    let dev = ensure_device().await?;
    let val = kg_request_json(
        "GET",
        "https://login-user.kugou.com/v2/qrcode",
        vec![
            ("appid".to_string(), "1001".to_string()),
            ("type".to_string(), "1".to_string()),
            ("plat".to_string(), "4".to_string()),
            (
                "qrcode_txt".to_string(),
                format!(
                    "https://h5.kugou.com/apps/loginQRCode/html/index.html?appid={KUGOU_APPID}&"
                ),
            ),
            ("srcappid".to_string(), KUGOU_SRCAPPID.to_string()),
        ],
        None,
        SignMode::Web,
        None,
        &dev.dfid,
        &dev.mid,
        0,
        "",
    )
    .await?;

    let qr_key = val
        .pointer("/data/qrcode")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if qr_key.is_empty() {
        return Err(format!("生成酷狗二维码失败: {val}"));
    }
    let qr_img = val
        .pointer("/data/qrcode_img")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("data:image/"))
        .map(|s| s.to_string());
    let qr_url =
        format!("https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=1001&qrcode={qr_key}");

    Ok(KugouQrCreateResult {
        qr_key,
        qr_url,
        qr_img,
    })
}

pub async fn qr_check(qr_key: &str) -> Result<KugouQrCheckResult, String> {
    let dev = ensure_device().await?;
    let val = kg_request_json(
        "GET",
        "https://login-user.kugou.com/v2/get_userinfo_qrcode",
        vec![
            ("plat".to_string(), "4".to_string()),
            ("appid".to_string(), KUGOU_APPID.to_string()),
            ("srcappid".to_string(), KUGOU_SRCAPPID.to_string()),
            ("qrcode".to_string(), qr_key.to_string()),
        ],
        None,
        SignMode::Web,
        None,
        &dev.dfid,
        &dev.mid,
        0,
        "",
    )
    .await?;

    let data = val.get("data").unwrap_or(&Value::Null);
    let status = value_as_i64(data.get("status"));

    match status {
        0 => Ok(KugouQrCheckResult {
            status: 0,
            message: "二维码已过期，请点击刷新".to_string(),
            user: None,
        }),
        1 => Ok(KugouQrCheckResult {
            status: 1,
            message: "请使用手机酷狗音乐 App 扫码登录".to_string(),
            user: None,
        }),
        2 => Ok(KugouQrCheckResult {
            status: 2,
            message: "已扫码，请在手机酷狗上点击确认".to_string(),
            user: None,
        }),
        4 => {
            let userid = value_as_i64(data.get("userid"));
            let token = non_empty_str(data.get("token")).unwrap_or_default();
            if userid <= 0 || token.is_empty() {
                return Err("酷狗登录成功但未返回有效凭证，请重试".to_string());
            }
            let mut nickname =
                non_empty_str(data.get("nickname")).unwrap_or_else(|| format!("酷狗用户 {userid}"));
            let mut raw_avatar = non_empty_str(data.get("pic")).unwrap_or_default();
            let mut vip_type = value_as_i64(data.get("vip_type"));
            let mut vip_token = non_empty_str(data.get("vip_token")).unwrap_or_default();

            // Fetch full user profile via /v3/get_my_info
            let ct = unix_secs();
            if let Ok(pk_hex) = rsa_encrypt_raw_zero_pad(
                json!({ "token": token, "clienttime": ct }).to_string().as_bytes(),
            ) {
                if let Ok(info) = kg_request_json(
                    "POST",
                    "https://gateway.kugou.com/v3/get_my_info",
                    vec![("plat".to_string(), "1".to_string())],
                    Some(json!({
                        "visit_time": ct,
                        "usertype": 1,
                        "p": pk_hex.to_uppercase(),
                        "userid": userid,
                    })),
                    SignMode::Android,
                    Some("usercenter.kugou.com"),
                    &dev.dfid,
                    &dev.mid,
                    userid,
                    &token,
                )
                .await
                {
                    if let Some(ud) = info.get("data") {
                        if let Some(n) = non_empty_str(ud.get("nickname")) {
                            nickname = n;
                        }
                        if let Some(p) = non_empty_str(ud.get("pic")) {
                            raw_avatar = p;
                        }
                        let vt = value_as_i64(ud.get("vip_type"));
                        if vt > 0 {
                            vip_type = vt;
                        }
                    }
                }
            }

            // Check VIP union detail (try main edition "kugou" first, then "concept")
            let (vt, vtok) = fetch_union_vip_details(&dev.dfid, &dev.mid, userid, &token).await;
            if vt > 0 {
                vip_type = vt;
            }
            if !vtok.is_empty() {
                vip_token = vtok;
            }

            let sess = StoredKugouSession {
                guid: dev.guid,
                mid: dev.mid,
                dfid: dev.dfid,
                userid,
                token,
                nickname: nickname.clone(),
                avatar_url: raw_avatar.clone(),
                vip_type,
                vip_token,
                saved_at: unix_secs().to_string(),
            };
            save_session(&sess)?;

            let display_avatar = normalize_kugou_cover(&raw_avatar).unwrap_or(raw_avatar);
            Ok(KugouQrCheckResult {
                status: 4,
                message: "酷狗登录成功".to_string(),
                user: Some(KugouUser {
                    userid,
                    nickname,
                    avatar_url: display_avatar,
                    vip_type,
                }),
            })
        }
        other => Ok(KugouQrCheckResult {
            status: other,
            message: format!("等待扫码中 (状态 {other})"),
            user: None,
        }),
    }
}

pub fn logout() -> Result<(), String> {
    delete_session()
}

pub async fn get_user_playlists() -> Result<Vec<KugouPlaylist>, String> {
    let sess = require_session()?;
    let val = kg_request_json(
        "POST",
        "https://gateway.kugou.com/v7/get_all_list",
        vec![("plat".to_string(), "1".to_string())],
        Some(json!({
            "userid": sess.userid,
            "token": sess.token,
            "total_ver": 979,
            "type": 2,
            "page": 1,
            "pagesize": 100,
        })),
        SignMode::Android,
        Some("cloudlist.service.kugou.com"),
        &sess.dfid,
        &sess.mid,
        sess.userid,
        &sess.token,
    )
    .await?;

    let mut out = Vec::new();
    if let Some(arr) = val.pointer("/data/info").and_then(|v| v.as_array()) {
        for item in arr {
            let gid = non_empty_str(item.get("global_collection_id")).unwrap_or_default();
            if gid.is_empty() {
                continue;
            }
            let list_id = value_as_i64(item.get("listid"));
            let name = non_empty_str(item.get("name")).unwrap_or_else(|| "未命名歌单".to_string());
            let count = value_as_i64(item.get("count"));
            let creator = non_empty_str(item.get("list_create_username"))
                .unwrap_or_else(|| sess.nickname.clone());
            let cover_url = non_empty_str(item.get("pic"))
                .as_deref()
                .and_then(normalize_kugou_cover)
                .unwrap_or_default();
            let is_liked_list = list_id == 2 || name == "我喜欢" || name.contains("我喜欢");
            out.push(KugouPlaylist {
                id: gid,
                list_id,
                name,
                cover_url,
                track_count: count,
                creator,
                is_liked_list,
            });
        }
    }
    Ok(out)
}

pub async fn get_playlist_tracks(
    playlist_id: &str,
    page: usize,
    pagesize: usize,
) -> Result<KugouPlaylistTracksPage, String> {
    let sess = require_session()?;
    let ps = pagesize.clamp(1, 100);
    let begin_idx = page.saturating_sub(1) * ps;

    let val = kg_request_json(
        "GET",
        "https://gateway.kugou.com/pubsongs/v2/get_other_list_file_nofilt",
        vec![
            ("area_code".to_string(), "1".to_string()),
            ("begin_idx".to_string(), begin_idx.to_string()),
            ("plat".to_string(), "1".to_string()),
            ("type".to_string(), "1".to_string()),
            ("mode".to_string(), "1".to_string()),
            ("personal_switch".to_string(), "1".to_string()),
            (
                "extend_fields".to_string(),
                "abtags,hot_cmt,popularization".to_string(),
            ),
            ("pagesize".to_string(), ps.to_string()),
            ("global_collection_id".to_string(), playlist_id.to_string()),
        ],
        None,
        SignMode::Android,
        None,
        &sess.dfid,
        &sess.mid,
        sess.userid,
        &sess.token,
    )
    .await?;

    let total = value_as_i64(val.pointer("/data/count")).max(0) as usize;
    let mut tracks = Vec::new();
    let arr = val
        .pointer("/data/songs")
        .or_else(|| val.pointer("/data/info"))
        .and_then(|v| v.as_array());
    if let Some(items) = arr {
        for item in items {
            if let Some(t) = parse_kugou_track(item) {
                tracks.push(t);
            }
        }
    }
    let final_total = total.max(tracks.len());
    Ok(KugouPlaylistTracksPage {
        total: final_total,
        tracks,
    })
}

pub async fn get_daily_songs() -> Result<Vec<KugouTrackItem>, String> {
    let sess = require_session()?;
    let val = kg_request_json(
        "POST",
        "https://gateway.kugou.com/everyday_song_recommend",
        vec![("platform".to_string(), "ios".to_string())],
        None,
        SignMode::Android,
        Some("everydayrec.service.kugou.com"),
        &sess.dfid,
        &sess.mid,
        sess.userid,
        &sess.token,
    )
    .await?;

    let mut out = Vec::new();
    if let Some(arr) = val.pointer("/data/song_list").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(t) = parse_kugou_track(item) {
                out.push(t);
            }
        }
    }
    Ok(out)
}

pub async fn get_personal_fm() -> Result<Vec<KugouTrackItem>, String> {
    let sess = require_session()?;
    let now_ms = unix_millis();
    let pkey = sign_params_key(&now_ms.to_string());

    let body = json!({
        "appid": KUGOU_APPID,
        "clienttime": now_ms,
        "mid": sess.mid,
        "action": "play",
        "recommend_source_locked": 0,
        "song_pool_id": 0,
        "callerid": 0,
        "m_type": 1,
        "platform": "ios",
        "area_code": 1,
        "remain_songcnt": 0,
        "clientver": KUGOU_CLIENTVER,
        "is_overplay": 0,
        "mode": "normal",
        "fakem": "ca981cfc583a4c37f28d2d49000013c16a0a",
        "key": pkey,
        "userid": sess.userid,
        "kguid": sess.userid,
        "token": sess.token,
        "vip_type": sess.vip_type,
    });

    let val = kg_request_json(
        "POST",
        "https://gateway.kugou.com/v2/personal_recommend",
        vec![],
        Some(body),
        SignMode::Android,
        Some("persnfm.service.kugou.com"),
        &sess.dfid,
        &sess.mid,
        sess.userid,
        &sess.token,
    )
    .await?;

    let mut out = Vec::new();
    let arr = val
        .pointer("/data/song_list")
        .or_else(|| val.pointer("/data/songs"))
        .and_then(|v| v.as_array());
    if let Some(items) = arr {
        for item in items {
            if let Some(t) = parse_kugou_track(item) {
                out.push(t);
            }
        }
    }
    Ok(out)
}

pub async fn get_top_songs(tab: &str) -> Result<Vec<KugouTrackItem>, String> {
    let dev = ensure_device().await?;
    let sess = load_session();
    let (userid, token) = sess
        .as_ref()
        .map(|s| (s.userid, s.token.as_str()))
        .unwrap_or((0, ""));

    let rank_id: i64 = match tab {
        "chinese" => 21608,
        "eu" => 28,
        "korea" => 24045,
        "japan" => 24047,
        _ => 0,
    };

    let body = json!({
        "show_video": 1,
        "filter_original_remarks": 1,
        "user_id": userid,
        "page": 1,
        "pagesize": 40,
        "rank_id": rank_id,
        "area_code": "1",
    });

    let val = kg_request_json(
        "POST",
        "https://gateway.kugou.com/musicadservice/container/v1/newsong_publish",
        vec![],
        Some(body),
        SignMode::Android,
        None,
        &dev.dfid,
        &dev.mid,
        userid,
        token,
    )
    .await?;

    let mut out = Vec::new();
    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(t) = parse_kugou_track(item) {
                out.push(t);
            }
        }
    }
    Ok(out)
}

pub async fn search_songs(keywords: &str, limit: usize) -> Result<Vec<KugouTrackItem>, String> {
    let dev = ensure_device().await?;
    let sess = load_session();
    let (userid, token) = sess
        .as_ref()
        .map(|s| (s.userid, s.token.as_str()))
        .unwrap_or((0, ""));

    let val = kg_request_json(
        "GET",
        "https://gateway.kugou.com/v2/search/song",
        vec![
            ("keyword".to_string(), keywords.trim().to_string()),
            ("page".to_string(), "1".to_string()),
            ("pagesize".to_string(), limit.clamp(1, 50).to_string()),
            ("platform".to_string(), "AndroidFilter".to_string()),
            ("iscorrection".to_string(), "1".to_string()),
            ("privilegefilter".to_string(), "0".to_string()),
            ("area_code".to_string(), "1".to_string()),
            ("dopicfull".to_string(), "1".to_string()),
        ],
        None,
        SignMode::Android,
        Some("complexsearch.kugou.com"),
        &dev.dfid,
        &dev.mid,
        userid,
        token,
    )
    .await?;

    let mut out = Vec::new();
    if let Some(arr) = val.pointer("/data/lists").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(t) = parse_kugou_track(item) {
                out.push(t);
            }
        }
    }
    Ok(out)
}

async fn request_v5_url(
    sess: &StoredKugouSession,
    hash: &str,
    quality_code: &str,
    album_id: &str,
    album_audio_id: i64,
    free_part: bool,
    clientver_override: &str,
) -> Result<Value, String> {
    let lower_hash = hash.trim().to_ascii_lowercase();
    let skey = sign_track_key(&lower_hash, KUGOU_APPID, &sess.mid, sess.userid);
    let aid_num: i64 = album_id.trim().parse().unwrap_or(0);

    let mut params = vec![
        ("album_id".to_string(), aid_num.to_string()),
        ("area_code".to_string(), "1".to_string()),
        ("hash".to_string(), lower_hash),
        ("ssa_flag".to_string(), "is_fromtrack".to_string()),
        ("version".to_string(), clientver_override.to_string()),
        ("page_id".to_string(), "151369488".to_string()),
        ("quality".to_string(), quality_code.to_string()),
        ("album_audio_id".to_string(), album_audio_id.to_string()),
        ("behavior".to_string(), "play".to_string()),
        ("pid".to_string(), "2".to_string()),
        ("cmd".to_string(), "26".to_string()),
        ("pidversion".to_string(), "3001".to_string()),
        (
            "IsFreePart".to_string(),
            if free_part { "1" } else { "0" }.to_string(),
        ),
        (
            "ppage_id".to_string(),
            "463467626,350369493,788954147".to_string(),
        ),
        ("cdnBackup".to_string(), "1".to_string()),
        ("module".to_string(), String::new()),
        ("clientver".to_string(), clientver_override.to_string()),
        ("key".to_string(), skey),
    ];

    if !sess.vip_token.trim().is_empty() {
        params.push(("vip_token".to_string(), sess.vip_token.trim().to_string()));
    }
    if sess.vip_type > 0 {
        params.push(("vip_type".to_string(), sess.vip_type.to_string()));
    }

    let mut cookie_parts = vec![
        format!("KugouID={}", sess.userid),
        format!("t={}", sess.token),
        format!("token={}", sess.token),
        format!("userid={}", sess.userid),
        format!("mid={}", sess.mid),
        format!("dfid={}", sess.dfid),
        format!("appid={}", KUGOU_APPID),
    ];
    if !sess.vip_token.trim().is_empty() {
        cookie_parts.push(format!("vip_token={}", sess.vip_token.trim()));
    }
    if sess.vip_type > 0 {
        cookie_parts.push(format!("vip_type={}", sess.vip_type));
    }
    let cookie_hdr = cookie_parts.join("; ");

    kg_request_json_with_cookie(
        "GET",
        "https://gateway.kugou.com/v5/url",
        params,
        None,
        SignMode::Android,
        Some("trackercdn.kugou.com"),
        Some(&cookie_hdr),
        &sess.dfid,
        &sess.mid,
        sess.userid,
        &sess.token,
    )
    .await
}

pub async fn get_song_url(
    hash: &str,
    quality: &str,
    album_id: Option<&str>,
    album_audio_id: Option<i64>,
    hq_hash: Option<&str>,
    sq_hash: Option<&str>,
    res_hash: Option<&str>,
) -> Result<KugouStreamResult, String> {
    let mut sess = require_session()?;
    if sess.vip_token.trim().is_empty() || sess.vip_type <= 0 {
        let (vt, vtok) = fetch_union_vip_details(&sess.dfid, &sess.mid, sess.userid, &sess.token).await;
        if vt > sess.vip_type || (!vtok.is_empty() && sess.vip_token.is_empty()) {
            if vt > 0 {
                sess.vip_type = vt;
            }
            if !vtok.is_empty() {
                sess.vip_token = vtok;
            }
            let _ = save_session(&sess);
        }
    }
    let aid = album_id.unwrap_or("0");
    let aaid = album_audio_id.unwrap_or(0);

    // Build descending quality candidates according to user preference
    let mut attempts: Vec<(String, &str, &str)> = Vec::new();
    let push_if = |list: &mut Vec<(String, &str, &str)>, h: Option<&str>, q: &'static str, label: &'static str| {
        if let Some(s) = h {
            let trimmed = s.trim();
            if !trimmed.is_empty() && !list.iter().any(|(eh, eq, _)| eh.eq_ignore_ascii_case(trimmed) && *eq == q) {
                list.push((trimmed.to_string(), q, label));
            }
        }
    };

    match quality {
        "hires" => {
            push_if(&mut attempts, res_hash, "high", "Hi-Res");
            push_if(&mut attempts, sq_hash, "flac", "无损 FLAC");
            push_if(&mut attempts, hq_hash, "320", "极高 320k");
            push_if(&mut attempts, Some(hash), "128", "标准 128k");
        }
        "lossless" => {
            push_if(&mut attempts, sq_hash, "flac", "无损 FLAC");
            push_if(&mut attempts, hq_hash, "320", "极高 320k");
            push_if(&mut attempts, Some(hash), "128", "标准 128k");
        }
        "exhigh" => {
            push_if(&mut attempts, hq_hash, "320", "极高 320k");
            push_if(&mut attempts, Some(hash), "128", "标准 128k");
        }
        _ => {
            push_if(&mut attempts, Some(hash), "128", "标准 128k");
            push_if(&mut attempts, hq_hash, "320", "极高 320k");
        }
    }

    // 1. Try full-track playback first (main clientver 20489, then fallback 11430)
    let clientver_str = KUGOU_CLIENTVER.to_string();
    let mut trial_fallback: Option<KugouStreamResult> = None;

    'outer: for cv in [clientver_str.as_str(), "11430"] {
        for (h, qcode, label) in &attempts {
            if let Ok(val) = request_v5_url(&sess, h, qcode, aid, aaid, false, cv).await {
                let raw_url = val
                    .get("url")
                    .and_then(|u| u.as_array())
                    .and_then(|a| a.first())
                    .and_then(|s| s.as_str())
                    .or_else(|| {
                        val.get("backupUrl")
                            .and_then(|u| u.as_array())
                            .and_then(|a| a.first())
                            .and_then(|s| s.as_str())
                    });
                if let Some(u) = raw_url {
                    if !u.trim().is_empty() {
                        let bitrate = value_as_i64(val.get("bitRate"));
                        let ext = non_empty_str(val.get("extName")).unwrap_or_else(|| {
                            if *qcode == "flac" || *qcode == "high" {
                                "flac".to_string()
                            } else {
                                "mp3".to_string()
                            }
                        });
                        let is_trial = value_as_i64(val.get("priv_status")) == 2
                            || value_as_i64(val.get("status")) == 2;
                        let res = KugouStreamResult {
                            url: Some(wrap_media_url_preserve_scheme(u)),
                            quality: Some(label.to_string()),
                            bitrate,
                            format: Some(ext),
                            is_trial,
                            message: if is_trial {
                                Some("该曲目当前仅可播放试听片段".to_string())
                            } else {
                                None
                            },
                        };
                        if !is_trial {
                            return Ok(res);
                        }
                        if trial_fallback.is_none() {
                            trial_fallback = Some(res);
                        }
                        // Don't keep hitting higher qualities if server explicitly returned trial status; try next cv once
                        break;
                    }
                }
            }
        }
        if trial_fallback.is_some() && cv == "11430" {
            break 'outer;
        }
    }

    if let Some(res) = trial_fallback {
        return Ok(res);
    }

    // 2. Fallback to 60s trial preview (`IsFreePart=1`) for VIP-locked songs
    if let Ok(val) = request_v5_url(&sess, hash, "128", aid, aaid, true, &clientver_str).await {
        let raw_url = val
            .get("url")
            .and_then(|u| u.as_array())
            .and_then(|a| a.first())
            .and_then(|s| s.as_str());
        if let Some(u) = raw_url {
            if !u.trim().is_empty() {
                return Ok(KugouStreamResult {
                    url: Some(wrap_media_url_preserve_scheme(u)),
                    quality: Some("试听 128k".to_string()),
                    bitrate: value_as_i64(val.get("bitRate")),
                    format: non_empty_str(val.get("extName")).or_else(|| Some("mp3".to_string())),
                    is_trial: true,
                    message: Some("当前账号无此 VIP 曲目完整权限，已自动播放试听片段".to_string()),
                });
            }
        }
    }

    Ok(KugouStreamResult {
        url: None,
        quality: None,
        bitrate: 0,
        format: None,
        is_trial: false,
        message: Some("暂未获取到该曲目的酷狗播放直链（可能需要 VIP 权限或重新扫码登录）".to_string()),
    })
}

pub async fn get_lyrics(
    hash: &str,
    keyword: &str,
    duration_ms: i64,
    album_audio_id: Option<i64>,
) -> Result<KugouLyricsResult, String> {
    let dev = ensure_device().await?;
    let aaid = album_audio_id.unwrap_or(0);

    // Step 1: Search lyric candidates (signed with Android salt, clearDefaultParams = true)
    let search_raw = kg_request_raw(
        "GET",
        "https://lyrics.kugou.com/v1/search",
        vec![
            ("album_audio_id".to_string(), aaid.to_string()),
            ("appid".to_string(), KUGOU_APPID.to_string()),
            ("clientver".to_string(), KUGOU_CLIENTVER.to_string()),
            ("duration".to_string(), duration_ms.max(0).to_string()),
            ("hash".to_string(), hash.trim().to_string()),
            ("keyword".to_string(), keyword.trim().to_string()),
            ("lrctxt".to_string(), "1".to_string()),
            ("man".to_string(), "no".to_string()),
        ],
        None,
        SignMode::Android,
        None,
        None,
        None,
        &dev.dfid,
        &dev.mid,
        0,
        "",
        true,
    )
    .await?;

    let search_val: Value = serde_json::from_slice(&search_raw)
        .map_err(|e| format!("解析酷狗歌词候选列表失败: {e}"))?;
    let candidates = search_val
        .get("candidates")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let Some(best) = candidates.first() else {
        return Ok(KugouLyricsResult {
            lrc: String::new(),
            translated_lrc: None,
            has_verbatim: false,
        });
    };

    let cand_id = value_as_string(best.get("id"));
    let accesskey = value_as_string(best.get("accesskey"));
    if cand_id.is_empty() || accesskey.is_empty() {
        return Ok(KugouLyricsResult {
            lrc: String::new(),
            translated_lrc: None,
            has_verbatim: false,
        });
    }

    // Step 2: Download KRC verbatim lyrics
    let dl_val = kg_request_json(
        "GET",
        "https://lyrics.kugou.com/download",
        vec![
            ("ver".to_string(), "1".to_string()),
            ("client".to_string(), "android".to_string()),
            ("id".to_string(), cand_id.clone()),
            ("accesskey".to_string(), accesskey.clone()),
            ("fmt".to_string(), "krc".to_string()),
            ("charset".to_string(), "utf8".to_string()),
        ],
        None,
        SignMode::Android,
        None,
        &dev.dfid,
        &dev.mid,
        0,
        "",
    )
    .await?;

    if let Some(content_b64) = non_empty_str(dl_val.get("content")) {
        let content_type = value_as_i64(dl_val.get("contenttype"));
        if content_type == 0 {
            if let Ok(decoded_krc) = decode_krc_base64(&content_b64) {
                let (lrc, translated_lrc, has_verbatim) = convert_krc_to_enhanced_lrc(&decoded_krc);
                if !lrc.is_empty() {
                    return Ok(KugouLyricsResult {
                        lrc,
                        translated_lrc,
                        has_verbatim,
                    });
                }
            }
        } else if let Ok(bytes) = BASE64.decode(content_b64.trim()) {
            let lrc = String::from_utf8_lossy(&bytes).into_owned();
            if !lrc.trim().is_empty() {
                return Ok(KugouLyricsResult {
                    lrc,
                    translated_lrc: None,
                    has_verbatim: false,
                });
            }
        }
    }

    // Step 3: Fallback to standard LRC format
    if let Ok(dl_lrc) = kg_request_json(
        "GET",
        "https://lyrics.kugou.com/download",
        vec![
            ("ver".to_string(), "1".to_string()),
            ("client".to_string(), "android".to_string()),
            ("id".to_string(), cand_id),
            ("accesskey".to_string(), accesskey),
            ("fmt".to_string(), "lrc".to_string()),
            ("charset".to_string(), "utf8".to_string()),
        ],
        None,
        SignMode::Android,
        None,
        &dev.dfid,
        &dev.mid,
        0,
        "",
    )
    .await
    {
        if let Some(content_b64) = non_empty_str(dl_lrc.get("content")) {
            if let Ok(bytes) = BASE64.decode(content_b64.trim()) {
                return Ok(KugouLyricsResult {
                    lrc: String::from_utf8_lossy(&bytes).into_owned(),
                    translated_lrc: None,
                    has_verbatim: false,
                });
            }
        }
    }

    Ok(KugouLyricsResult {
        lrc: String::new(),
        translated_lrc: None,
        has_verbatim: false,
    })
}
