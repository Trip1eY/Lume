use reqwest::header::{HeaderMap, HeaderValue, ACCEPT_ENCODING, RANGE, REFERER, USER_AGENT};
use std::sync::OnceLock;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

static PROXY_PORT: OnceLock<u16> = OnceLock::new();

const PROXY_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub fn proxy_base_url() -> Option<String> {
    PROXY_PORT.get().map(|p| format!("http://127.0.0.1:{p}"))
}

pub fn wrap_media_url(raw_url: &str) -> String {
    // Only upgrade the transport scheme. A signed query can itself contain a URL.
    match raw_url.strip_prefix("http://") {
        Some(rest) => wrap_media_url_preserve_scheme(&format!("https://{rest}")),
        None => wrap_media_url_preserve_scheme(raw_url),
    }
}

pub fn wrap_media_url_preserve_scheme(raw_url: &str) -> String {
    if let Some(base) = proxy_base_url() {
        let mut u = Url::parse(&format!("{base}/media")).unwrap();
        u.query_pairs_mut().append_pair("url", raw_url);
        u.to_string()
    } else {
        raw_url.to_string()
    }
}

fn is_kugou_host(low: &str) -> bool {
    low.ends_with(".kugou.com")
        || low == "kugou.com"
        || low.ends_with(".kgimg.com")
        || low.ends_with(".kugou.net")
        || low.ends_with(".kgcdn.com")
}

fn is_qq_host(low: &str) -> bool {
    low.ends_with(".qq.com")
        || low == "y.qq.com"
        || low.ends_with(".gtimg.cn")
        || low.ends_with(".qpic.cn")
        || low.ends_with(".qlogo.cn")
}

pub(crate) fn is_allowed_host(url_str: &str) -> bool {
    let Ok(u) = Url::parse(url_str) else {
        return false;
    };
    if u.scheme() != "http" && u.scheme() != "https" {
        return false;
    }
    let Some(host) = u.host_str() else {
        return false;
    };
    let low = host.to_ascii_lowercase();
    low.ends_with(".126.net")
        || low.ends_with(".163.com")
        || low == "music.163.com"
        || low.ends_with(".126.com")
        || is_kugou_host(&low)
        || is_qq_host(&low)
}

async fn write_error(stream: &mut TcpStream, status: &str, msg: &str, head_only: bool) {
    let body = msg.as_bytes();
    let resp = format!(
        "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    if !head_only {
        let _ = stream.write_all(body).await;
    }
}

// A single TCP read may contain just the request line, not the Range header.
async fn read_request(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0; 2048];
    while buf.len() < 32 * 1024 {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 { break; }
        let from = buf.len().saturating_sub(3);
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf[from..].windows(4).position(|part| part == b"\r\n\r\n") {
            buf.truncate(from + end);
            return String::from_utf8(buf).ok();
        }
    }
    None
}

// Return an inclusive range for a single media request when an upstream CDN
// ignores Range. Invalid and multipart requests keep the original response.
fn single_range(value: &str, total: u64) -> Option<(u64, u64)> {
    let (unit, range) = value.split_once('=')?;
    if !unit.eq_ignore_ascii_case("bytes") { return None; }
    let (start, end) = range.split_once('-')?;
    let last = total.checked_sub(1)?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        return (suffix > 0).then_some((total.saturating_sub(suffix), last));
    }
    let start = start.parse::<u64>().ok()?;
    let end = if end.is_empty() { last } else { end.parse::<u64>().ok()?.min(last) };
    (start <= end).then_some((start, end))
}

fn partial_length(value: &str) -> Option<u64> {
    let (interval, _) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = interval.split_once('-')?;
    end.parse::<u64>().ok()?.checked_sub(start.parse().ok()?)?.checked_add(1)
}

async fn handle_conn(mut stream: TcpStream, client: reqwest::Client) {
    let Ok(Some(req_str)) = tokio::time::timeout(
        std::time::Duration::from_secs(5), read_request(&mut stream),
    ).await else {
        return;
    };
    let mut lines = req_str.lines();
    let Some(first_line) = lines.next() else {
        return;
    };
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let path_and_query = parts[1];

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nAccess-Control-Max-Age: 86400\r\nConnection: close\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    }

    let head_only = method == "HEAD";
    if method != "GET" && !head_only {
        write_error(&mut stream, "405 Method Not Allowed", "Only GET/HEAD supported", false).await;
        return;
    }

    let Ok(parsed) = Url::parse(&format!("http://127.0.0.1{path_and_query}")) else {
        write_error(&mut stream, "400 Bad Request", "Invalid URL", head_only).await;
        return;
    };

    let target_url = parsed
        .query_pairs()
        .find(|(k, _)| k == "url")
        .map(|(_, v)| v.into_owned());

    let Some(target) = target_url else {
        write_error(&mut stream, "400 Bad Request", "Missing url param", head_only).await;
        return;
    };

    if !is_allowed_host(&target) {
        write_error(&mut stream, "403 Forbidden", "Host not allowed", head_only).await;
        return;
    }

    let range_hdr = lines.find_map(|line| {
        let (name, value) = line.split_once(':')?;
        (!head_only && name.trim().eq_ignore_ascii_case("range")).then(|| value.trim())
    });

    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(PROXY_UA));
    headers.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));
    let referer = Url::parse(&target)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .map(|h| {
            if is_kugou_host(&h) {
                "https://www.kugou.com/"
            } else if is_qq_host(&h) {
                "https://y.qq.com/"
            } else {
                "https://music.163.com/"
            }
        })
        .unwrap_or("https://music.163.com/");
    headers.insert(REFERER, HeaderValue::from_static(referer));
    if let Some(r) = range_hdr {
        if let Ok(v) = HeaderValue::from_str(r) {
            headers.insert(RANGE, v);
        }
    }

    let req_builder = if head_only {
        client.head(&target)
    } else {
        client.get(&target)
    };

    let upstream = match req_builder.headers(headers).send().await {
        Ok(r) => r,
        Err(_) => {
            // reqwest errors can include the provider's signed URL.
            write_error(&mut stream, "502 Bad Gateway", "Media unavailable", head_only).await;
            return;
        }
    };

    let mut status = upstream.status();
    let raw_ct = upstream
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream");
    let mime = raw_ct.split(';').next().unwrap_or_default().trim();
    let content_type = if mime.eq_ignore_ascii_case("application/octet-stream")
        || mime.eq_ignore_ascii_case("binary/octet-stream") {
        let path = upstream.url().path();
        match path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
            "mp3" => "audio/mpeg",
            "flac" => "audio/flac",
            "m4a" => "audio/mp4",
            "aac" => "audio/aac",
            "wav" => "audio/wav",
            "ogg" | "opus" => "audio/ogg",
            _ => raw_ct,
        }
    } else {
        raw_ct
    };
    let mut content_range = upstream
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok()).map(str::to_owned);
    let mut length = upstream.headers().get("content-length")
        .and_then(|v| v.to_str().ok()?.parse::<u64>().ok());
    let mut slice = None;
    if status == reqwest::StatusCode::PARTIAL_CONTENT && length.is_none() {
        length = content_range.as_deref().and_then(partial_length);
    } else if status == reqwest::StatusCode::OK && content_range.is_none() {
        // WKWebView probes the first bytes before requesting the actual track.
        // If the CDN answers 200, send only the requested bytes, without loading
        // the song into RAM or making an additional request.
        if let (Some(range), Some(total)) = (range_hdr, length) {
            if let Some((start, end)) = single_range(range, total) {
                status = reqwest::StatusCode::PARTIAL_CONTENT;
                content_range = Some(format!("bytes {start}-{end}/{total}"));
                let count = end - start + 1;
                length = Some(count);
                if count != total { slice = Some((start, count)); }
            }
        }
    }
    let content_length = length.map(|n| n.to_string());
    let content_length = content_length.as_deref();
    let content_range = content_range.as_deref();
    let status_code = status.as_u16();
    let reason = status.canonical_reason().unwrap_or("OK");

    let mut head = format!(
        "HTTP/1.1 {status_code} {reason}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\nContent-Type: {content_type}\r\nCache-Control: private, max-age=3600\r\n"
    );
    if let Some(cl) = content_length {
        head.push_str(&format!("Content-Length: {cl}\r\n"));
    }
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    head.push_str("Connection: close\r\n\r\n");

    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }

    if head_only {
        return;
    }

    let tap = crate::track_analysis::tap(
        &target,
        status_code,
        content_length,
        content_range,
        content_type,
        upstream.headers().get("etag").and_then(|value| value.to_str().ok()),
    );
    if let Some((skip, count)) = slice {
        forward_slice(stream, upstream, tap, skip, count).await;
    } else {
        forward_body(stream, upstream, tap).await;
    }
}

async fn forward_slice(
    mut stream: TcpStream, mut upstream: reqwest::Response, mut tap: Option<crate::track_analysis::Tap>,
    mut skip: u64, mut remaining: u64,
) {
    while let Ok(Some(chunk)) = upstream.chunk().await {
        let begin = skip.min(chunk.len() as u64) as usize;
        skip -= begin as u64;
        if begin == chunk.len() { continue; }
        let len = remaining.min((chunk.len() - begin) as u64) as usize;
        let bytes = chunk.slice(begin..begin + len);
        if let Some(capture) = tap.as_mut() { capture.push(&bytes); }
        if stream.write_all(&bytes).await.is_err() { break; }
        remaining -= len as u64;
        if remaining == 0 { break; }
    }
    let _ = stream.shutdown().await;
}

const MIB: u64 = 1024 * 1024;
const MAX_READ_AHEAD: u64 = 64 * MIB;
const TOTAL_READ_AHEAD: u64 = 96 * MIB;
const FORWARD_BLOCK: usize = 64 * 1024;
static RESERVED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

struct Reservation(u64);
impl Reservation {
    fn claim(bytes: u64) -> Option<Self> {
        use std::sync::atomic::Ordering;
        if bytes > MAX_READ_AHEAD { return None; }
        RESERVED.fetch_update(Ordering::AcqRel, Ordering::Acquire, |used| {
            (used + bytes <= TOTAL_READ_AHEAD).then_some(used + bytes)
        }).ok()?;
        Some(Self(bytes))
    }
}
impl Drop for Reservation {
    fn drop(&mut self) { RESERVED.fetch_sub(self.0, std::sync::atomic::Ordering::AcqRel); }
}

pub(crate) async fn forward_body(
    mut stream: TcpStream, mut upstream: reqwest::Response, mut tap: Option<crate::track_analysis::Tap>,
) {
    if let Some(capture) = tap.as_mut() {
        if let Some(budget) = capture.completing_response_size().and_then(Reservation::claim) {
            if capture.claim_read_ahead() {
                forward_complete(stream, upstream, tap.take().unwrap(), budget).await;
                return;
            }
        }
    }
    while let Ok(Some(chunk)) = upstream.chunk().await {
        if let Some(capture) = tap.as_mut() { capture.push(&chunk); }
        if stream.write_all(&chunk).await.is_err() { break; }
    }
    let _ = stream.shutdown().await;
}

// Mirror an already-open response that can complete the object while the media element buffers or pauses.
// Reservations bound retained data across all players. The socket writer owns the reservation
// until the last queued byte has been consumed or discarded.
async fn forward_complete(
    mut stream: TcpStream, mut upstream: reqwest::Response,
    mut tap: crate::track_analysis::Tap, reservation: Reservation,
) {
    use bytes::{Bytes, BytesMut};
    use tokio::sync::{mpsc, oneshot};
    use std::time::{Duration, Instant};

    let size = reservation.0;
    let (tx, mut rx) = mpsc::channel::<(Bytes, Option<oneshot::Sender<()>>)>(
        size as usize / FORWARD_BLOCK + 4);
    let writer = tokio::spawn(async move {
        let _reservation = reservation;
        while let Some((bytes, ack)) = rx.recv().await {
            if stream.write_all(&bytes).await.is_err() { break; }
            if let Some(ack) = ack { let _ = ack.send(()); }
        }
        let _ = stream.shutdown().await;
    });
    let deadline = Instant::now() + Duration::from_secs(90);
    let mut transferred = 0;
    let mut held = BytesMut::new();
    loop {
        let may_prefetch = tap.allow_read_ahead() && Instant::now() < deadline;
        if !may_prefetch && tx.is_closed() { break; }
        let Ok(Some(chunk)) = upstream.chunk().await else { break };
        transferred += chunk.len() as u64;
        if transferred > size { break; }
        tap.push(&chunk);
        let may_prefetch = may_prefetch && tap.allow_read_ahead() && Instant::now() < deadline;
        if !tx.is_closed() {
            held.extend_from_slice(&chunk);
            // Send initial playback bytes immediately. Coalesce only while a queued write is waiting.
            if held.len() >= FORWARD_BLOCK || tx.capacity() == tx.max_capacity() ||
                transferred == size || !may_prefetch {
                let (ack, wait) = if may_prefetch { (None, None) } else {
                    let (ack, wait) = oneshot::channel();
                    (Some(ack), Some(wait))
                };
                let _ = tx.send((held.split().freeze(), ack)).await;
                if let Some(wait) = wait { let _ = wait.await; }
            }
        }
        if transferred == size { break; }
    }
    if !held.is_empty() { let _ = tx.send((held.freeze(), None)).await; }
    drop(tx);
    drop(tap);
    let _ = writer.await;
}

/// Starts a lightweight localhost HTTP streaming proxy on an ephemeral port so
/// WebView2 and WKWebView media and image elements with anonymous CORS
/// can decode NetEase lossless/MP3 audio with full Web Audio FFT & Canvas cover glow!
pub fn start_media_proxy() {
    if PROXY_PORT.get().is_some() {
        return;
    }
    let std_listener = match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => return,
    };
    let port = match std_listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(_) => return,
    };
    let _ = std_listener.set_nonblocking(true);
    let _ = PROXY_PORT.set(port);

    tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::from_std(std_listener) else {
            return;
        };
        let Ok(client) = media_client().build()
        else {
            return;
        };

        loop {
            if let Ok((stream, _)) = listener.accept().await {
                let c = client.clone();
                tauri::async_runtime::spawn(async move {
                    handle_conn(stream, c).await;
                });
            }
        }
    });
}

fn media_client() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(30))
}

#[cfg(test)]
#[test]
fn media_range_limits() {
    assert_eq!(single_range("bytes=0-1", 12), Some((0, 1)));
    assert_eq!(single_range("bytes=9-", 12), Some((9, 11)));
    assert_eq!(single_range("bytes=-3", 12), Some((9, 11)));
    assert_eq!(single_range("bytes=9-99", 12), Some((9, 11)));
    assert_eq!(single_range("bytes=0-1,9-10", 12), None);
    assert_eq!(single_range("bytes=0-1", 0), None);
    assert_eq!(partial_length("bytes 1-2/12"), Some(2));
    assert_eq!(partial_length("bytes 7-2/12"), None);
    assert_eq!(partial_length("bytes */12"), None);
}

#[cfg(test)]
#[test]
fn loopback_media_probes_and_seeks() {
    async fn request(method: &str, range: &str, response: &'static str) -> String {
        // The allowed provider hostname resolves only to this test's loopback listener.
        let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = origin.local_addr().unwrap();
        let client = media_client().no_proxy().resolve("probe.126.net", addr).build().unwrap();
        let server = tokio::spawn(async move {
            let (mut conn, _) = origin.accept().await.unwrap();
            let headers = read_request(&mut conn).await.unwrap().to_ascii_lowercase();
            conn.write_all(response.as_bytes()).await.unwrap();
            headers
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut browser = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (conn, _) = listener.accept().await.unwrap();
        let relay = tokio::spawn(handle_conn(conn, client));
        let path = format!("/media?url=http://probe.126.net:{}/test.m4a", addr.port());
        let request = format!("{method} {path} HTTP/1.1\r\nX-Pad: {}\r\n", "x".repeat(8500));
        browser.write_all(request.as_bytes()).await.unwrap();
        browser.write_all(format!("rAnGe: {range}\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        browser.read_to_string(&mut out).await.unwrap();
        relay.await.unwrap();
        let headers = server.await.unwrap();
        if method == "HEAD" {
            assert!(headers.starts_with("head "));
            assert!(!headers.contains("range:"));
        } else {
            assert!(headers.contains(&format!("range: {range}")));
        }
        assert!(out.contains("Access-Control-Allow-Origin: *"));
        assert!(out.contains("Accept-Ranges: bytes"));
        assert!(out.contains("Content-Type: audio/mp4"));
        out
    }
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            let full = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nabcdefgh";
            let probe = request("GET", "bytes=0-1", full).await;
            assert!(probe.starts_with("HTTP/1.1 206 "));
            assert!(probe.contains("Content-Range: bytes 0-1/8\r\n"));
            assert!(probe.contains("Content-Length: 2\r\n"));
            assert!(probe.ends_with("\r\n\r\nab"));
            let seek = request("GET", "bytes=3-5", full).await;
            assert!(seek.ends_with("\r\n\r\ndef"));
            let partial = "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 6-7/8\r\n\r\ngh";
            let tail = request("GET", "bytes=6-", partial).await;
            assert!(tail.contains("Content-Length: 2\r\n"));
            assert!(tail.ends_with("\r\n\r\ngh"));
            let head = request("HEAD", "bytes=0-1", "HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\n").await;
            assert!(head.contains("Content-Length: 8\r\n"));
            assert!(head.ends_with("\r\n\r\n"));
        }).await.unwrap();
    });
}

#[cfg(test)]
#[test]
#[ignore = "waits for the real 30s read timeout"]
fn slow_stream_survives_but_idle_connection_times_out() {
    use std::time::Duration;
    async fn receive(stall: bool) {
        let origin = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/sample", origin.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut stream, _) = origin.accept().await.unwrap();
            stream.read(&mut [0; 2048]).await.unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 33792\r\n\r\n").await.unwrap();
            for _ in 0..33 {
                if stream.write_all(&[42; 1024]).await.is_err() { break; }
                tokio::time::sleep(Duration::from_secs(if stall { 35 } else { 1 })).await;
            }
        });
        let mut res = media_client().no_proxy().build().unwrap().get(url).send().await.unwrap();
        let mut received = 0;
        loop {
            match res.chunk().await {
                Ok(Some(chunk)) => received += chunk.len(),
                Ok(None) => { assert!(!stall); break; }
                Err(err) => { assert!(stall && err.is_timeout()); break; }
            }
        }
        server.abort();
        assert_eq!(received, if stall { 1024 } else { 33792 });
    }
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async {
        let idle = tokio::spawn(receive(true));
        receive(false).await;
        idle.await.unwrap();
    });
}
