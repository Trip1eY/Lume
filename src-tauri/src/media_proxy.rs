use reqwest::header::{HeaderMap, HeaderValue, RANGE, REFERER, USER_AGENT};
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
    let https_url = raw_url.replace("http://", "https://");
    if let Some(base) = proxy_base_url() {
        let mut u = Url::parse(&format!("{base}/media")).unwrap();
        u.query_pairs_mut().append_pair("url", &https_url);
        u.to_string()
    } else {
        https_url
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

async fn write_error(stream: &mut TcpStream, status: &str, msg: &str) {
    let body = msg.as_bytes();
    let resp = format!(
        "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.write_all(body).await;
}

async fn handle_conn(mut stream: TcpStream, client: reqwest::Client) {
    let mut buf = vec![0u8; 8192];
    let n = match stream.read(&mut buf).await {
        Ok(0) | Err(_) => return,
        Ok(n) => n,
    };
    let req_str = String::from_utf8_lossy(&buf[..n]);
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

    if method != "GET" && method != "HEAD" {
        write_error(&mut stream, "405 Method Not Allowed", "Only GET/HEAD supported").await;
        return;
    }

    let Ok(parsed) = Url::parse(&format!("http://127.0.0.1{path_and_query}")) else {
        write_error(&mut stream, "400 Bad Request", "Invalid URL").await;
        return;
    };

    let target_url = parsed
        .query_pairs()
        .find(|(k, _)| k == "url")
        .map(|(_, v)| v.into_owned());

    let Some(target) = target_url else {
        write_error(&mut stream, "400 Bad Request", "Missing url param").await;
        return;
    };

    if !is_allowed_host(&target) {
        write_error(&mut stream, "403 Forbidden", "Host not allowed").await;
        return;
    }

    let mut range_hdr: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range_hdr = Some(v.trim().to_string());
            }
        }
    }

    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(PROXY_UA));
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
        if let Ok(v) = HeaderValue::from_str(&r) {
            headers.insert(RANGE, v);
        }
    }

    let req_builder = if method == "HEAD" {
        client.head(&target)
    } else {
        client.get(&target)
    };

    let upstream = match req_builder.headers(headers).send().await {
        Ok(r) => r,
        Err(e) => {
            write_error(&mut stream, "502 Bad Gateway", &format!("Upstream error: {e}")).await;
            return;
        }
    };

    let status_code = upstream.status().as_u16();
    let reason = upstream.status().canonical_reason().unwrap_or("OK");
    let raw_ct = upstream
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream");
    let content_type = if raw_ct == "application/octet-stream" {
        let low_target = target.to_ascii_lowercase();
        if low_target.contains(".mp3") {
            "audio/mpeg"
        } else if low_target.contains(".flac") {
            "audio/flac"
        } else if low_target.contains(".m4a") {
            "audio/mp4"
        } else if low_target.contains(".ogg") {
            "audio/ogg"
        } else {
            raw_ct
        }
    } else {
        raw_ct
    };
    let content_length = upstream
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok());
    let content_range = upstream
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok());

    let mut head = format!(
        "HTTP/1.1 {status_code} {reason}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\nContent-Type: {content_type}\r\nCache-Control: public, max-age=3600\r\n"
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

    if method == "HEAD" {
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
    forward_body(stream, upstream, tap).await;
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
/// WebView2 `<audio crossOrigin="anonymous">` and `<img crossOrigin="anonymous">`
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
