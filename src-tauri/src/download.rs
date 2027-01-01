use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::AsyncWriteExt;

pub struct DownloadState {
    tasks: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl DownloadState {
    pub fn new() -> Self {
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DownloadEvent {
    Started { total: Option<u64>, resumed: u64 },
    Progress { received: u64, total: Option<u64> },
    Done { received: u64 },
    Error { message: String },
    Canceled { received: u64 },
}

enum DownloadEnd {
    Canceled(u64),
    Failed(String),
}

const EMIT_INTERVAL_MS: u128 = 250;
const EMIT_BYTES: u64 = 4 * 1024 * 1024;
const MIN_VIDEO_BYTES: u64 = 512 * 1024;
/// Without a byte for this long an automatic download has failed. What it has stays, so it can go on
/// later. One started by hand waits: its peers may come back, and nothing would start it again.
const QUIET_LIMIT: Duration = Duration::from_secs(10 * 60);
const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/// What only holds for a download that nobody started by hand.
#[derive(Clone, Copy)]
struct Automatic {
    quiet_limit: Duration,
    /// How big the file was when the first part of it came.
    total: Option<u64>,
}

fn total_from_content_range(value: &str) -> Option<u64> {
    value
        .rsplit('/')
        .next()
        .and_then(|s| s.trim().parse::<u64>().ok())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn download_start(
    state: State<'_, DownloadState>,
    id: String,
    url: String,
    dest: String,
    headers: Option<HashMap<String, String>>,
    on_event: Channel<DownloadEvent>,
    media_kind: Option<String>,
    automatic: Option<bool>,
    expected_total: Option<u64>,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    state
        .tasks
        .lock()
        .unwrap()
        .insert(id.clone(), cancel.clone());

    let outcome = run_download(
        &url,
        &dest,
        &headers.unwrap_or_default(),
        &cancel,
        &on_event,
        media_kind.as_deref() == Some("audio"),
        (automatic == Some(true)).then_some(Automatic {
            quiet_limit: QUIET_LIMIT,
            total: expected_total,
        }),
    )
    .await;
    state.tasks.lock().unwrap().remove(&id);

    match outcome {
        Ok(()) => Ok(()),
        Err(DownloadEnd::Canceled(received)) => {
            let _ = on_event.send(DownloadEvent::Canceled { received });
            Ok(())
        }
        Err(DownloadEnd::Failed(message)) => {
            let _ = on_event.send(DownloadEvent::Error {
                message: message.clone(),
            });
            Err(message)
        }
    }
}

#[tauri::command]
pub fn download_cancel(state: State<'_, DownloadState>, id: String) {
    if let Some(flag) = state.tasks.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

async fn run_download(
    url: &str,
    dest: &str,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    audio: bool,
    automatic: Option<Automatic>,
) -> Result<(), DownloadEnd> {
    let quiet_limit = automatic.map(|a| a.quiet_limit);
    let part = format!("{}.part", dest);

    if let Some(parent) = std::path::Path::new(dest).parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| DownloadEnd::Failed(format!("create folder: {}", e)))?;
        }
    }

    let start_byte = match tokio::fs::metadata(&part).await {
        Ok(meta) => meta.len(),
        Err(_) => 0,
    };

    let client = reqwest::Client::builder()
        .user_agent(BROWSER_UA)
        .build()
        .map_err(|e| DownloadEnd::Failed(format!("client: {}", e)))?;
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));
    let mut req = client.get(url);
    if !has("accept") {
        req = req.header(reqwest::header::ACCEPT, "*/*");
    }
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if start_byte > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", start_byte));
    } else if !has("range") {
        req = req.header(reqwest::header::RANGE, "bytes=0-");
    }
    eprintln!(
        "[harbor::download] GET {} resume-from={}",
        log_host(url),
        start_byte
    );
    let resp = tokio::select! {
        biased;
        _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(start_byte)),
        r = within(quiet_limit, req.send()) => r?
            .map_err(|e| DownloadEnd::Failed(format!("request: {}", e)))?,
    };
    let status = resp.status();
    eprintln!(
        "[harbor::download] status={} content-length={:?}",
        status.as_u16(),
        resp.content_length()
    );

    let expected = automatic.and_then(|a| a.total).filter(|_| start_byte > 0);
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && start_byte > 0 {
        if expected.is_some_and(|total| total != start_byte) {
            return Err(other_file());
        }
        let _ = tokio::fs::rename(&part, dest).await;
        let _ = on_event.send(DownloadEvent::Done {
            received: start_byte,
        });
        return Ok(());
    }
    if !status.is_success() {
        eprintln!(
            "[harbor::download] upstream rejected: HTTP {}",
            status.as_u16()
        );
        return Err(DownloadEnd::Failed(format!("HTTP {}", status.as_u16())));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let declared = resp.content_length();
    eprintln!(
        "[harbor::download] content-type={} content-length={:?}",
        content_type, declared
    );
    let non_video = content_type.starts_with("text/")
        || content_type.contains("html")
        || content_type.contains("json")
        || content_type.contains("xml");
    if non_video || (audio && (content_type.contains("mpegurl") || content_type.contains("dash+xml"))) || declared.map(|n| n < if audio { 1024 } else { 65_536 }).unwrap_or(false) {
        let body = resp.text().await.unwrap_or_default();
        let snippet: String = body.chars().take(500).collect();
        eprintln!(
            "[harbor::download] NON-VIDEO response ({} bytes): {}",
            body.len(),
            snippet
        );
        return Err(DownloadEnd::Failed(format!(
            "source returned a {} page, not the video: {}",
            if content_type.is_empty() {
                "small"
            } else {
                content_type.as_str()
            },
            snippet.chars().take(160).collect::<String>()
        )));
    }

    let resuming = start_byte > 0 && status == reqwest::StatusCode::PARTIAL_CONTENT;
    let total = if resuming {
        resp.headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|h| h.to_str().ok())
            .and_then(total_from_content_range)
    } else {
        resp.content_length()
    };
    // Before the part is opened: another file must not be added to it, nor take its place.
    if expected.is_some() && total.is_some() && expected != total {
        return Err(other_file());
    }

    let mut received = if resuming { start_byte } else { 0 };
    let file = if resuming {
        tokio::fs::OpenOptions::new().append(true).open(&part).await
    } else {
        tokio::fs::File::create(&part).await
    }
    .map_err(|e| DownloadEnd::Failed(format!("open: {}", e)))?;
    let mut writer = tokio::io::BufWriter::with_capacity(1 << 20, file);

    let _ = on_event.send(DownloadEvent::Started {
        total,
        resumed: received,
    });

    let mut stream = resp.bytes_stream();
    let mut last = Instant::now();
    let mut since: u64 = 0;
    loop {
        let next = tokio::select! {
            biased;
            _ = wait_cancelled(cancel) => {
                let _ = writer.flush().await;
                return Err(DownloadEnd::Canceled(received));
            }
            n = within(quiet_limit, stream.next()) => n,
        };
        let next = match next {
            Ok(next) => next,
            Err(quiet) => {
                let _ = writer.flush().await;
                return Err(quiet);
            }
        };
        let Some(chunk) = next else { break };
        let bytes = match chunk {
            Ok(bytes) => bytes,
            Err(e) => {
                // Keeps what is still in memory, so the next try goes on from the last byte.
                let _ = writer.flush().await;
                return Err(DownloadEnd::Failed(format!("stream: {}", e)));
            }
        };
        writer
            .write_all(&bytes)
            .await
            .map_err(|e| DownloadEnd::Failed(format!("write: {}", e)))?;
        received += bytes.len() as u64;
        since += bytes.len() as u64;
        if last.elapsed().as_millis() >= EMIT_INTERVAL_MS || since >= EMIT_BYTES {
            let _ = on_event.send(DownloadEvent::Progress { received, total });
            last = Instant::now();
            since = 0;
        }
    }

    writer.flush().await.map_err(|e| DownloadEnd::Failed(format!("flush: {}", e)))?;
    drop(writer);
    if audio && total.is_some_and(|expected| expected != received) {
        return Err(DownloadEnd::Failed("audio download was incomplete".to_string()));
    }

    if received < if audio { 1024 } else { MIN_VIDEO_BYTES } {
        eprintln!(
            "[harbor::download] refusing {} bytes (not a video file)",
            received
        );
        let _ = tokio::fs::remove_file(&part).await;
        return Err(DownloadEnd::Failed(format!(
            "source returned only {} bytes, not the video (try a different source)",
            received
        )));
    }

    tokio::fs::rename(&part, dest)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("rename: {}", e)))?;

    eprintln!("[harbor::download] done {} bytes -> {}", received, dest);
    let _ = on_event.send(DownloadEvent::Progress { received, total });
    let _ = on_event.send(DownloadEvent::Done { received });
    Ok(())
}

/// Waits for as long as it takes when there is no limit.
async fn within<F: std::future::Future>(
    limit: Option<Duration>,
    work: F,
) -> Result<F::Output, DownloadEnd> {
    match limit {
        Some(limit) => tokio::time::timeout(limit, work)
            .await
            .map_err(|_| DownloadEnd::Failed("the source stopped sending".to_string())),
        None => Ok(work.await),
    }
}

fn other_file() -> DownloadEnd {
    DownloadEnd::Failed("the source has a different file now".to_string())
}

async fn wait_cancelled(cancel: &Arc<AtomicBool>) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

fn log_host(url: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => format!("{}://{}/…", scheme, rest.split('/').next().unwrap_or("")),
        None => url.chars().take(48).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    const HALF: usize = 600_000;

    /// Sends the first half and then nothing more, and the rest to whoever asks for it.
    async fn quiet_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/film.mkv", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut request = vec![0; 4096];
                    let read = socket.read(&mut request).await.unwrap_or(0);
                    let request = String::from_utf8_lossy(&request[..read]).to_lowercase();
                    let rest = request.contains(&format!("range: bytes={HALF}-"));
                    let (from, length) = if rest { (HALF, HALF) } else { (0, 2 * HALF) };
                    let head = format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Type: video/x-matroska\r\nContent-Length: {length}\r\nContent-Range: bytes {from}-{}/{}\r\n\r\n",
                        2 * HALF - 1,
                        2 * HALF
                    );
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(&vec![u8::from(rest); HALF]).await;
                    tokio::time::sleep(Duration::from_secs(30)).await;
                });
            }
        });
        url
    }

    fn folder(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("harbor-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    async fn get(
        url: &str,
        dest: &std::path::Path,
        automatic: Option<Automatic>,
    ) -> Result<(), DownloadEnd> {
        run_download(
            url,
            dest.to_str().unwrap(),
            &HashMap::new(),
            &Arc::new(AtomicBool::new(false)),
            &Channel::new(|_| Ok(())),
            false,
            automatic,
        )
        .await
    }

    fn automatic(total: Option<usize>) -> Option<Automatic> {
        Some(Automatic {
            quiet_limit: Duration::from_millis(400),
            total: total.map(|t| t as u64),
        })
    }

    #[tokio::test]
    async fn a_download_started_by_hand_waits_for_a_quiet_source() {
        let dir = folder("by-hand");
        let dest = dir.join("film.mkv");
        let url = quiet_server().await;
        let waiting =
            tokio::time::timeout(Duration::from_millis(1500), get(&url, &dest, None)).await;
        assert!(waiting.is_err(), "it is still waiting");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_different_file_is_never_added_to_the_first_half() {
        let dir = folder("other-file");
        let dest = dir.join("film.mkv");
        let part = dir.join("film.mkv.part");
        let url = quiet_server().await;
        std::fs::write(&part, vec![7; HALF]).unwrap();

        let other = get(&url, &dest, automatic(Some(3 * HALF))).await;
        assert!(matches!(other, Err(DownloadEnd::Failed(_))));
        assert_eq!(std::fs::read(&part).unwrap(), vec![7; HALF], "the half is untouched");

        assert!(get(&url, &dest, automatic(Some(2 * HALF))).await.is_ok());
        assert_eq!(std::fs::metadata(&dest).unwrap().len(), 2 * HALF as u64);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_source_that_goes_quiet_fails_and_the_next_try_goes_on() {
        let dir = folder("quiet");
        let dest = dir.join("film.mkv");
        let url = quiet_server().await;
        let run = || get(&url, &dest, automatic(None));

        assert!(matches!(run().await, Err(DownloadEnd::Failed(_))));
        assert_eq!(std::fs::metadata(dir.join("film.mkv.part")).unwrap().len(), HALF as u64);

        assert!(run().await.is_ok());
        let saved = std::fs::read(&dest).unwrap();
        assert_eq!(saved.len(), 2 * HALF);
        assert_eq!((saved[HALF - 1], saved[HALF]), (0, 1));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
