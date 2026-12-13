//! Public, single-recording metadata only. Never forward a media URL or session.
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::OnceLock, time::Duration};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Netease,
    Kugou,
    Qq,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    range_ms: [u64; 2],
    audio_id: Option<u64>,
}

fn number(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

pub fn qq_preview(track: &Value) -> Option<[u64; 2]> {
    for (obj, from, to) in [
        (&track["file"], "try_begin", "try_end"),
        (&track["preview"], "trybegin", "tryend"),
    ] {
        if let (Some(start), Some(end)) = (number(&obj[from]), number(&obj[to])) {
            if end > start {
                return Some([start, end]);
            }
        }
    }
    None
}

fn parse(platform: Platform, id: &str, data: &Value) -> Option<Marker> {
    let range_ms = match platform {
        Platform::Netease if data["code"] == 200 => {
            // The two arrays are aliases. The service may reorder a batch.
            let rows = data["chorus"].as_array().or_else(|| data["data"].as_array())?;
            let wanted = id.parse().ok()?;
            let row = rows.iter().find(|row| number(&row["id"]) == Some(wanted))?;
            [number(&row["startTime"])?, number(&row["endTime"])?]
        }
        Platform::Kugou if data["status"] == 1 => {
            // The returned hash can belong to a different bitrate. Check audio_id
            // against the queue item in the player, never against MixSongID.
            let [row] = data["data"].as_array()?.as_slice() else { return None };
            return Some(Marker {
                range_ms: [number(&row["start_time"])?, number(&row["end_time"])?],
                audio_id: Some(number(&row["audio_id"])?),
            });
        }
        Platform::Qq if data["code"] == 0 && data["req_0"]["code"] == 0 => {
            let track = &data["req_0"]["data"]["track_info"];
            if track["mid"] != id {
                return None;
            }
            qq_preview(track)?
        }
        _ => return None,
    };
    Some(Marker { range_ms, audio_id: None })
}

static CLIENT: OnceLock<Option<Client>> = OnceLock::new();

#[tauri::command]
pub async fn get_platform_marker(platform: Platform, id: String) -> Result<Option<Marker>, String> {
    let valid = match platform {
        Platform::Netease => (1..=16).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_digit()),
        Platform::Kugou => id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()),
        Platform::Qq => (1..=32).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric()),
    };
    if !valid {
        return Ok(None);
    }
    let client = CLIENT.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .ok()
    }).as_ref().ok_or("无法初始化标记查询")?;

    let req = match platform {
        Platform::Netease => {
            let mut url = Url::parse("https://music.163.com/api/song/chorus").unwrap();
            url.query_pairs_mut().append_pair("ids", &format!("[{id}]"));
            client.get(url).header("Referer", "https://music.163.com/")
        }
        Platform::Kugou => {
            let mut url = Url::parse("https://expendablekmrcdn.kugou.com/v1/audio_climax/audio").unwrap();
            url.query_pairs_mut().append_pair("data", &json!([{"hash": id}]).to_string());
            client.get(url)
        }
        Platform::Qq => client.post("https://u.y.qq.com/cgi-bin/musicu.fcg")
            .header("Referer", "https://y.qq.com/")
            .json(&json!({
                "comm": {"ct": 24, "cv": 0, "format": "json", "uin": 0},
                "req_0": {"module": "music.pf_song_detail_svr", "method": "get_song_detail_yqq",
                    "param": {"song_mid": id, "song_type": 0}}
            })),
    };
    let res = req.send().await.and_then(|r| r.error_for_status()).map_err(|_| "无法读取歌曲标记")?;
    let data: Value = res.json().await.map_err(|_| "歌曲标记格式错误")?;
    Ok(parse(platform, &id, &data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_requested_recording_and_present_timestamps() {
        let data = json!({"code":200,"chorus":[{"id":2,"startTime":null,"endTime":40000},
            {"id":"3","startTime":43500,"endTime":75000}]});
        assert!(parse(Platform::Netease,"1",&data).is_none());
        assert!(parse(Platform::Netease,"2",&data).is_none());
        assert_eq!(parse(Platform::Netease,"3",&data).unwrap().range_ms, [43500,75000]);
        let kg = json!({"status":1,"data":[{"start_time":"61849","end_time":"102449","audio_id":"15327235"}]});
        assert_eq!(parse(Platform::Kugou,"hash",&kg).unwrap(), Marker { range_ms:[61849,102449], audio_id:Some(15327235) });
        let empty = json!({"status":1,"data":[{"start_time":"","end_time":"","audio_id":"129551923"}]});
        assert!(parse(Platform::Kugou,"hash",&empty).is_none());
    }

    #[test]
    fn qq_only_exposes_a_preview_hint() {
        let data = json!({"code":0,"req_0":{"code":0,"data":{"track_info":{
            "mid":"recording", "file":{"try_begin":44540,"try_end":74278}}}}});
        assert!(parse(Platform::Qq,"other",&data).is_none());
        assert_eq!(parse(Platform::Qq,"recording",&data).unwrap().range_ms,[44540,74278]);
        assert_eq!(qq_preview(&json!({"preview":{"trybegin":10,"tryend":50}})),Some([10,50]));
        assert!(qq_preview(&json!({"file":{"try_begin":0,"try_end":0}})).is_none());
    }

    #[test]
    #[ignore = "explicit live check against public music metadata"]
    fn live_public_song_markers() {
        tauri::async_runtime::block_on(async {
            for (platform,id) in [
                (Platform::Netease,"438981337"),
                (Platform::Kugou,"2b481a85d49061561e30ffd798e7d716"),
                (Platform::Qq,"002Y8xoE0iyuIq"),
            ] {
                let marker = get_platform_marker(platform,id.to_owned()).await.unwrap().unwrap();
                println!("{id}: {marker:?}");
                let [start,end] = marker.range_ms;
                assert!(start > 0 && start + 8000 <= end && end < 230000);
            }
        });
    }
}
