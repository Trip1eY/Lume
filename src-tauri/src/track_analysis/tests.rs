use super::*;
use std::time::{Duration, Instant};

const BASE: &str = "http://127.0.0.1:48131";
const UPSTREAM: &str = "https://audio.126.net/fixture.wav";

// Generated PCM fixture: stereo at 44.1 kHz exercises both mixdown and resampling.
fn wave(is_dynamic: bool, seconds: usize) -> Vec<u8> {
    let rate = 44_100usize;
    let data_len = (rate * seconds * 4) as u32;
    let mut bytes = Vec::with_capacity(data_len as usize + 44);
    bytes.extend(b"RIFF");
    bytes.extend((data_len + 36).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend((rate as u32).to_le_bytes());
    bytes.extend((rate as u32 * 4).to_le_bytes());
    bytes.extend(4u16.to_le_bytes());
    bytes.extend(16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(data_len.to_le_bytes());
    for i in 0..rate * seconds {
        let t = i as f64 / rate as f64;
        let bass = (std::f64::consts::TAU * 215. * t).sin();
        let bright =
            (std::f64::consts::TAU *
                            (3300. + ((i * 8 / rate) % 4) as f64 * 520.) * t).sin();
        let sample =
            if is_dynamic && (24..42).contains(&(i / rate)) {
                0.35 * bass + 0.28 * bright
            } else { 0.055 * bass };
        bytes.extend(((sample * 32767.) as i16).to_le_bytes());
        bytes.extend(((sample * 24000.) as i16).to_le_bytes());
    }
    bytes
}
fn request(path: Option<&Path>, seconds: f64, trial: bool)
    -> AnalysisRequest {
    AnalysisRequest {
        track_id: path.map(|p|
                    p.to_string_lossy().into_owned()).unwrap_or_else(||
                "ne-fixture".into()),
        duration: seconds,
        is_trial: trial,
        register_only: false,
        capture_id: None,
        local_path: path.map(|p| p.to_string_lossy().into_owned()),
        proxy_url: path.is_none().then(||
                format!("{BASE}/media?url={UPSTREAM}")),
        chorus_ranges: vec![[24.,42.]],
    }
}
fn wait_for_result(service: &Service, path: Option<&Path>, duration: f64)
    -> serde_json::Value {
    let limit = Instant::now() + Duration::from_secs(60);
    loop {
        let res =
            service.request(request(path, duration, false),
                Some(BASE.into()));
        if !matches!(res, None | Some(AnalysisReply::Status("analyzing" | "waiting"))) {
            return serde_json::to_value(res).unwrap()
        }
        assert!(Instant::now()<limit,"offline analysis timed out");
        std::thread::sleep(Duration::from_millis(25));
    }
}
#[cfg(any(windows, target_os = "macos"))]
#[test]
fn native_wav_service_cache_and_vetoes() {
    let temp = tempfile::tempdir().unwrap();
    let cache = temp.path().join("analysis-cache");
    let song = temp.path().join("音乐 100% #专辑.wav");
    fs::write(&song, wave(true, 64)).unwrap();
    let service = Service::new(cache.clone());
    let result = wait_for_result(&service, Some(&song), 64.);
    assert_eq!(result["source"],"rule","{result}");
    assert_eq!(result["climaxes"].as_array().unwrap().len(),1);
    let peak = &result["climaxes"][0];
    assert!(peak["confidence"].as_f64().unwrap()>=0.8);
    assert!((peak["startTime"].as_f64().unwrap()-24.).abs()<2.);
    assert_eq!(fs::read_dir(&cache).unwrap().count(),1);
    let cold = Service::new(cache.clone());
    assert_eq!(serde_json::to_value(cold.request(request(Some(&song),64.,false),None)).unwrap(),result,"disk hit on first IPC");
    let low = temp.path().join("steady.wav");
    fs::write(&low, wave(false, 50)).unwrap();
    assert_eq!(wait_for_result(&service,Some(&low),50.)["climaxes"],serde_json::json!([]));
    assert_eq!(fs::read_dir(&cache).unwrap().count(),1,"low dynamics must stay memory-only");
    let short = temp.path().join("preview.wav");
    fs::write(&short, wave(true, 30)).unwrap();
    assert_eq!(wait_for_result(&service,Some(&short),64.),"unavailable","false catalog length is vetoed by decoded PCM");
    assert_eq!(fs::read_dir(&cache).unwrap().count(),1);
}

#[test]
fn registration_refuses_trial_unknown_duration_and_wrong_sources() {
    let dir = tempfile::tempdir().unwrap();
    let s = Service::new(dir.path().join("cache"));
    for (sec, trial) in
        [(30., false), (45., true), (0., false), (721., false)] {
        assert!(matches!(s.request(request(None,sec,trial),Some(BASE.into())),Some(AnalysisReply::Status("unavailable"))));
    }
    let mut req = request(None, 90., false);
    req.proxy_url = Some(format!("https://example.org/media?url={UPSTREAM}"));
    assert!(matches!(s.request(req,Some(BASE.into())),Some(AnalysisReply::Status("unavailable"))));
    let mut req = request(None, 90., false);
    req.local_path =
        Some(dir.path().join("qqmusic_session.json").to_string_lossy().into_owned());
    assert!(matches!(s.request(req,Some(BASE.into())),Some(AnalysisReply::Status("unavailable"))));
    assert!(s.entries.lock().unwrap().is_empty());
    assert!(!s.root.exists());
    assert!(response_range(206,Some("12"),Some("bytes 0-10/20")).is_none());
    assert!(response_range(206,None,Some("bytes 10-8/20")).is_none());
    assert!(response_range(200,Some("300000000"),None).is_none());
}

fn feed(service: &Service, data: &[u8], start: usize, end: usize,
    validator: Option<&str>) {
    let range = format!("bytes {}-{}/{}",start,end-1,data.len());
    let Some(mut tap) =
        service_tap(service, UPSTREAM, 206, Some(&(end - start).to_string()),
                Some(&range), "audio/wav", validator) else { return };
    for b in data[start..end].chunks(511) {
        tap.push(&Bytes::copy_from_slice(b));
    }
}
#[cfg(any(windows, target_os = "macos"))]
#[test]
fn ranged_stream_joins_only_verified_complete_object() {
    let dir = tempfile::tempdir().unwrap();
    let s = Service::new(dir.path().join("cache"));
    let data = wave(true, 64);
    let half = data.len() / 2;
    assert!(matches!(s.request(request(None,63.49,false),Some(BASE.into())), Some(AnalysisReply::Status("waiting"))));
    feed(&s, &data, half, data.len(), Some("\"A\""));
    assert!(matches!(s.request(request(None,64.,false),Some(BASE.into())), Some(AnalysisReply::Status("waiting"))));
    assert_eq!(s.entries.lock().unwrap().len(),1,"same track keeps earlier ranges across rounded duration");
    feed(&s, &data, half, data.len(), Some("\"A\""));
    assert!(!s.root.exists());
    feed(&s, &data, 0, half, Some("\"A\""));
    let result = wait_for_result(&s, None, 64.);
    assert_eq!(result["climaxes"].as_array().unwrap().len(),1);
    let cold = Service::new(s.root.clone());
    assert_eq!(serde_json::to_value(cold.request(request(None,64.,false),Some(BASE.into()))).unwrap(),result);
    let other = Service::new(dir.path().join("partial"));
    assert!(matches!(other.request(request(None,64.,false),Some(BASE.into())), Some(AnalysisReply::Status("waiting"))));
    feed(&other, &data, 0, half, None);
    feed(&other, &data, half, data.len(), None);
    feed(&other, &data, 0, half, Some("\"A\""));
    feed(&other, &data, half + 1, data.len(), Some("\"A\""));
    std::thread::sleep(Duration::from_millis(300));
    assert!(matches!(other.request(request(None,64.,false),Some(BASE.into())), Some(AnalysisReply::Status("waiting"))));
    assert!(!other.root.exists(),"holes and unverified representations cannot populate cache");
}

#[cfg(target_os = "macos")]
#[test]
fn macos_unknown_mime_capture_decodes_and_cancels_between_blocks() {
    let dir = tempfile::tempdir().unwrap();
    let song = dir.path().join("audio-fixture.bin");
    fs::write(&song, wave(true, 64)).unwrap();
    let polls = std::cell::Cell::new(0);
    let interrupted = decoder::decode(&song, || {
        polls.set(polls.get() + 1);
        polls.get() >= 12
    });
    assert!(interrupted.is_none());
    assert_eq!(polls.get(), 12, "cancellation must interrupt a valid stream");

    let full = decoder::decode(&song, || false).expect("WAV with a generic capture suffix");
    assert_eq!(full.seconds, 64.);
    let result = serde_json::to_value(full.evaluate(&[])).unwrap();
    assert_eq!(result["climaxes"].as_array().unwrap().len(), 1);
    assert!((result["climaxes"][0]["startTime"].as_f64().unwrap() - 24.).abs() < 2.);
    fs::write(&song, b"not an audio file").unwrap();
    assert!(decoder::decode(&song, || false).is_none());
}

#[cfg(target_os = "macos")]
#[test]
fn macos_compressed_capture_keeps_timing_without_a_file_extension_hint() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.wav");
    let song = dir.path().join("音乐 100% #专辑.m4a");
    let capture = dir.path().join("audio-capture.bin");
    fs::write(&source, wave(true, 64)).unwrap();
    // Apple's bundled encoder only creates the test fixture. The decoder
    // itself never invokes an executable or requires a third-party codec.
    let status = std::process::Command::new("/usr/bin/afconvert")
        .args(["-f", "m4af", "-d", "aac"])
        .arg(&source)
        .arg(&song)
        .status()
        .expect("macOS system audio encoder");
    assert!(status.success());
    let local = decoder::decode(&song, || false).expect("AAC in M4A");
    fs::rename(&song, &capture).unwrap();
    let staged = decoder::decode(&capture, || false).expect("AAC in a generic capture");
    assert!((staged.seconds - 64.).abs() < 0.2);
    assert_eq!(local.seconds, staged.seconds);
    let result = serde_json::to_value(staged.evaluate(&[])).unwrap();
    assert_eq!(result["climaxes"].as_array().unwrap().len(), 1);
    assert!((result["climaxes"][0]["startTime"].as_f64().unwrap() - 24.).abs() < 2.);
}

#[cfg(any(windows, target_os = "macos"))]
#[test]
#[ignore =
"optional codec probe; requires local FFmpeg with MP3, FLAC, and AAC encoders"]
fn desktop_compressed_formats() {
    let temp = tempfile::tempdir().unwrap();
    let input = temp.path().join("source.wav");
    fs::write(&input, wave(true, 64)).unwrap();
    for (extension, codec) in
        [("mp3", "libmp3lame"), ("flac", "flac"), ("m4a", "aac")] {
        let output = temp.path().join(format!("音乐 100% #专辑.{extension}"));
        let status =
            std::process::Command::new("ffmpeg").args(["-v", "error",
                                            "-nostdin",
                                            "-i"]).arg(&input).args(["-c:a",
                                    codec]).arg(&output).status().expect("local FFmpeg");
        assert!(status.success());
        let features =
            decoder::decode(&output,
                    ||
                        false).unwrap_or_else(||
                    panic!("native decoder could not decode {extension}"));
        assert!((features.seconds-64.).abs()<0.2);
        assert_eq!(serde_json::to_value(features.evaluate(&[])).unwrap()["climaxes"].as_array().unwrap().len(),1,"{extension}");
    }
}


fn register(service: &Service, seconds: f64, token: &str) {
    let mut req = request(None, seconds, false);
    req.register_only = true;
    req.capture_id = Some(token.to_owned());
    assert!(matches!(service.request(req, Some(BASE.into())), Some(AnalysisReply::Status("waiting"))));
}

#[test]
fn last_owner_cleans_partial_and_staged_files_even_with_a_live_tap() {
    for complete in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let service = Service::new(dir.path().join("cache"));
        register(&service, 0.0, "A");
        register(&service, 0.0, "B");
        let bytes = wave(true, 1);
        let mut tap = service_tap(&service, UPSTREAM, 200, Some(&bytes.len().to_string()),
            None, "audio/wav", None).unwrap();
        let n = if complete { bytes.len() } else { bytes.len()/2 };
        tap.push(&Bytes::copy_from_slice(&bytes[..n]));
        tap.flush();
        let entry = tap.entry.clone();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !entry.sealed.load(Ordering::Acquire) && entry.covered.load(Ordering::Acquire) == 0 {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
        let path = if complete {
            entry.staged.lock().unwrap().as_ref().unwrap().to_path_buf()
        } else {
            entry.spool.lock().unwrap().as_ref().unwrap().file.path().to_owned()
        };
        let source = Source::Proxy(UPSTREAM.into());
        service.release("ne-fixture", &source, "A");
        assert!(path.exists() && !entry.cancelled.load(Ordering::Acquire));
        assert_eq!(tap.active(), !complete, "sealed entries no longer accept bytes");
        if !complete {
            let mut poll = request(None, 64., false);
            poll.capture_id = Some("B".into());
            assert!(matches!(service.request(poll, Some(BASE.into())),
                Some(AnalysisReply::Progress { bytes, .. }) if bytes == n as u64));
        }
        service.release("ne-fixture", &source, "B");
        assert!(!tap.active() && !path.exists());
        tap.push(&Bytes::copy_from_slice(&bytes[n..]));
        let mut late = request(None, 64., false);
        late.capture_id = Some("A".into());
        assert!(matches!(service.request(late, Some(BASE.into())), Some(AnalysisReply::Status("unavailable"))));
        assert!(service.entries.lock().unwrap().is_empty());
        service.shutdown();
        assert!(!path.parent().unwrap().exists());
    }
}

#[test]
fn shutdown_clears_unclaimed_recording_and_stops_new_requests() {
    let dir = tempfile::tempdir().unwrap();
    let s = Service::new(dir.path().join("cache"));
    register(&s, 0.0, "playing");
    let data = wave(true, 1);
    feed(&s, &data, 0, data.len(), None);
    let entry = s.entries.lock().unwrap().front().unwrap().clone();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !entry.sealed.load(Ordering::Acquire) {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let path = entry.staged.lock().unwrap().as_ref().unwrap().to_path_buf();
    s.shutdown();
    assert!(!path.exists());
    assert!(matches!(s.request(request(None, 64., false), Some(BASE.into())), Some(AnalysisReply::Status("unavailable"))));
}

#[test]
fn failed_capture_recovers_on_new_selection_and_release_checks_generation() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(dir.path().join("cache"));
    register(&service, 0.0, "A");
    assert!(service_tap(&service, UPSTREAM, 200, Some("300000000"), None, "audio/wav", None).is_none());
    assert!(matches!(service.request(request(None,64.,false),Some(BASE.into())),Some(AnalysisReply::Status("unavailable"))));
    register(&service, 0.0, "B");
    let old = service_tap(&service, UPSTREAM, 200, Some("100"), None, "audio/wav", None).unwrap();
    assert!(old.allow_read_ahead());
    let source = Source::Proxy(UPSTREAM.into());
    service.release("ne-fixture", &source, "A");
    assert!(old.allow_read_ahead());
    service.release("ne-fixture", &source, "B");
    assert!(!old.allow_read_ahead());
    assert!(!service.root.exists());
}

#[cfg(any(windows, target_os = "macos"))]
#[test]
fn paused_http_playback_completes_same_response_and_waits_for_actual_duration() {
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    let dir = tempfile::tempdir().unwrap();
    let service = Arc::new(Service::new(dir.path().join("cache")));
    let bytes = wave(true, 64);
    let size = bytes.len();
    let requests = Arc::new(AtomicUsize::new(0));
    register(&service, 0.0, "selection");
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runtime.block_on(async {
        let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/fixture.wav", origin.local_addr().unwrap());
        let count = requests.clone();
        let origin_task = tokio::spawn(async move {
            let (mut socket, _) = origin.accept().await.unwrap();
            let mut request = [0u8; 1024];
            assert!(socket.read(&mut request).await.unwrap() > 0);
            count.fetch_add(1, Ordering::Relaxed);
            let header = format!("HTTP/1.1 206 Partial Content\r\nContent-Length: {size}\r\nContent-Range: bytes 0-{}/{size}\r\nConnection: close\r\n\r\n", size-1);
            socket.write_all(header.as_bytes()).await.unwrap();
            socket.write_all(&bytes).await.unwrap();
        });
        let sink = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let media_element = TcpStream::connect(sink.local_addr().unwrap()).await.unwrap();
        let (writer, _) = sink.accept().await.unwrap();
        let response = reqwest::Client::builder().no_proxy().build().unwrap().get(url)
            .header("Range", "bytes=0-").send().await.unwrap();
        let header = |name: &str| response.headers().get(name).unwrap().to_str().unwrap();
        let tap = service_tap(&service, UPSTREAM, response.status().as_u16(),
            Some(header("content-length")), Some(header("content-range")), "audio/wav", None).unwrap();
        let relay = tokio::spawn(crate::media_proxy::forward_body(writer, response, Some(tap)));
        // Leave the client socket open and unread, as with a player parked at zero.
        let entry = service.entries.lock().unwrap().front().unwrap().clone();
        tokio::time::timeout(Duration::from_secs(15), async {
            while !entry.sealed.load(Ordering::Acquire) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.expect("complete object captured despite stalled client");
        assert!(entry.confirmed.get().is_none());
        assert!(!service.root.exists(), "no analysis-cache write before real media duration arrives");
        let svc = service.clone();
        let data = tokio::task::spawn_blocking(move || wait_for_result(&svc, None, 64.)).await.unwrap();
        assert_eq!(data["climaxes"].as_array().unwrap().len(), 1);
        assert_eq!(requests.load(Ordering::Relaxed), 1);
        drop(media_element);
        relay.await.unwrap();
        origin_task.await.unwrap();
        let cold = Service::new(service.root.clone());
        register(&cold, 0.0, "replay");
        let cached = cold.request(request(None, 64., false), Some(BASE.into()));
        assert_eq!(serde_json::to_value(cached).unwrap(), data, "warm replay needs no network bytes");
    });
}

#[test]
fn read_ahead_requires_the_current_response_to_fill_every_missing_byte() {
    let dir = tempfile::tempdir().unwrap();
    let svc = Service::new(dir.path().join("cache"));
    register(&svc, 0.0, "playing");
    let open = |range: &str, tag: &str| service_tap(
        &svc, UPSTREAM, 206, None, Some(range), "audio/wav", Some(tag)).unwrap();
    let mut prefix = open("bytes 0-1/100", "\"A\"");
    assert_eq!(prefix.completing_response_size(), None);
    prefix.push(&Bytes::from_static(b"RI"));
    assert_eq!(open("bytes 3-99/100", "\"A\"").completing_response_size(), None);
    assert_eq!(open("bytes 2-99/100", "\"B\"").completing_response_size(), None);
    assert_eq!(open("bytes 2-99/100", "\"A\"").completing_response_size(), Some(98));
}

#[test]
fn switching_away_stops_reading_an_abandoned_upstream_response() {
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    let dir = tempfile::tempdir().unwrap();
    let svc = Service::new(dir.path().join("cache"));
    register(&svc, 0.0, "playing");
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runtime.block_on(async {
        let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/fixture", origin.local_addr().unwrap());
        let chunks = Arc::new(AtomicUsize::new(0));
        let sent = chunks.clone();
        let size = 16 * 1024 * 1024;
        let origin_task = tokio::spawn(async move {
            let (mut socket, _) = origin.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request).await.unwrap();
            let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n");
            socket.write_all(head.as_bytes()).await.unwrap();
            let block = vec![0; 32768];
            for _ in 0..(size/block.len()) {
                if socket.write_all(&block).await.is_err() { break; }
                sent.fetch_add(1, Ordering::Release);
                tokio::time::sleep(Duration::from_millis(4)).await;
            }
        });
        let sink = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = TcpStream::connect(sink.local_addr().unwrap()).await.unwrap();
        let (writer, _) = sink.accept().await.unwrap();
        let response = reqwest::Client::builder().no_proxy().build().unwrap().get(url).send().await.unwrap();
        let tap = service_tap(&svc, UPSTREAM, 200, Some(&size.to_string()), None, "audio/wav", None).unwrap();
        let relay = tokio::spawn(crate::media_proxy::forward_body(writer, response, Some(tap)));
        drop(client);
        while chunks.load(Ordering::Acquire) < 4 { tokio::time::sleep(Duration::from_millis(5)).await; }
        assert!(!relay.is_finished(), "same response survives the client disconnect while selected");
        svc.release("ne-fixture", &Source::Proxy(UPSTREAM.into()), "playing");
        tokio::time::timeout(Duration::from_secs(2), relay).await.expect("released stream stopped").unwrap();
        tokio::time::timeout(Duration::from_secs(2), origin_task).await.expect("origin observed the close").unwrap();
        assert!(chunks.load(Ordering::Acquire) < size/32768);
        assert!(!svc.root.exists());
    });
}
