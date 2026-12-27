//! Loopback-only HTTP Range media server for Linux.
//!
//! WebKitGTK's GStreamer backend fails with `FormatError` when streaming `<video>` over Tauri's
//! custom `asset://` scheme. On Linux, we serve approved video files from `127.0.0.1:<ephemeral>`
//! with a per-launch random token and full RFC 7233 `Range` (`206 Partial Content`) support.
//! Every request still goes through `roots::ensure_allowed`, so only files inside folders the
//! user picked in the native dialog can be read.

#[cfg(any(target_os = "linux", test))]
use std::fs::File;
#[cfg(any(target_os = "linux", test))]
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
#[cfg(any(target_os = "linux", test))]
use std::net::{TcpListener, TcpStream};
#[cfg(any(target_os = "linux", test))]
use std::path::Path;
#[cfg(any(target_os = "linux", test))]
use std::time::Duration;

use tauri::State;

#[cfg(any(target_os = "linux", test))]
use crate::roots::ensure_allowed;
use crate::roots::Roots;

/// Base URL (`http://127.0.0.1:<port>/<token>`) when running on Linux, or `None` elsewhere.
pub struct MediaServer(pub Option<String>);

#[tauri::command]
pub fn media_server_base(server: State<'_, MediaServer>) -> Option<String> {
    server.0.clone()
}

/// Starts the loopback server on Linux; no-op on Windows and macOS.
pub fn start(roots: Roots) -> MediaServer {
    #[cfg(target_os = "linux")]
    {
        match start_listener(roots) {
            Ok(base_url) => MediaServer(Some(base_url)),
            Err(e) => {
                eprintln!("Louvre: failed to start local video server: {e}");
                MediaServer(None)
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = roots;
        MediaServer(None)
    }
}

#[cfg(any(target_os = "linux", test))]
fn start_listener(roots: Roots) -> io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let token = generate_token();
    let base_url = format!("http://127.0.0.1:{port}/{token}");

    std::thread::Builder::new()
        .name("louvre-media-server".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let roots = roots.clone();
                let token = token.clone();
                std::thread::spawn(move || {
                    let _ = handle_connection(stream, &roots, &token);
                });
            }
        })?;

    Ok(base_url)
}

#[cfg(any(target_os = "linux", test))]
fn generate_token() -> String {
    let mut bytes = [0u8; 16];
    #[cfg(unix)]
    {
        if let Ok(mut f) = File::open("/dev/urandom") {
            let _ = f.read_exact(&mut bytes);
        }
    }
    // Fallback / extra mixing via RandomState (uses OS CSPRNG SipHash keys on all platforms).
    if bytes.iter().all(|&b| b == 0) {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        for chunk in bytes.chunks_mut(8) {
            let h = RandomState::new().build_hasher().finish().to_ne_bytes();
            chunk.copy_from_slice(&h[..chunk.len()]);
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(any(target_os = "linux", test))]
fn handle_connection(mut stream: TcpStream, roots: &Roots, token: &str) -> io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));

    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("");

    let mut range_header: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.eq_ignore_ascii_case("range") {
                range_header = Some(value.trim().to_string());
            }
        }
    }

    if method != "GET" && method != "HEAD" {
        return write_status(&mut stream, "405 Method Not Allowed");
    }

    let path_part = raw_target.split('?').next().unwrap_or("");
    let prefix = format!("/{token}/");
    let Some(encoded_path) = path_part.strip_prefix(&prefix) else {
        return write_status(&mut stream, "403 Forbidden");
    };
    let Some(decoded_path) = percent_decode(encoded_path) else {
        return write_status(&mut stream, "400 Bad Request");
    };

    let Ok(canon) = ensure_allowed(roots, &decoded_path) else {
        return write_status(&mut stream, "403 Forbidden");
    };
    let Ok(mut file) = File::open(&canon) else {
        return write_status(&mut stream, "404 Not Found");
    };
    let Ok(meta) = file.metadata() else {
        return write_status(&mut stream, "404 Not Found");
    };
    if !meta.is_file() {
        return write_status(&mut stream, "404 Not Found");
    }

    let total = meta.len();
    let content_type = mime_for_path(&canon);

    if let Some(range_str) = range_header {
        match parse_range(&range_str, total) {
            Some((start, end)) => {
                let len = end - start + 1;
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\n\
                     Content-Type: {content_type}\r\n\
                     Accept-Ranges: bytes\r\n\
                     Content-Range: bytes {start}-{end}/{total}\r\n\
                     Content-Length: {len}\r\n\
                     Connection: close\r\n\r\n"
                );
                stream.write_all(header.as_bytes())?;
                if method == "GET" {
                    file.seek(SeekFrom::Start(start))?;
                    let _ = io::copy(&mut file.take(len), &mut stream);
                }
                return Ok(());
            }
            None => {
                let header = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\n\
                     Content-Range: bytes */{total}\r\n\
                     Content-Length: 0\r\n\
                     Connection: close\r\n\r\n"
                );
                return stream.write_all(header.as_bytes());
            }
        }
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: {content_type}\r\n\
         Accept-Ranges: bytes\r\n\
         Content-Length: {total}\r\n\
         Connection: close\r\n\r\n"
    );
    stream.write_all(header.as_bytes())?;
    if method == "GET" {
        let _ = io::copy(&mut file, &mut stream);
    }
    Ok(())
}

#[cfg(any(target_os = "linux", test))]
fn write_status(stream: &mut TcpStream, status: &str) -> io::Result<()> {
    let resp = format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    stream.write_all(resp.as_bytes())
}

/// Decodes `%XX` sequences into a UTF-8 string.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = hex_val(bytes[i + 1])?;
            let lo = hex_val(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(any(target_os = "linux", test))]
fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Parses a single HTTP `Range: bytes=...` header into inclusive `(start, end)`.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = header.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start_s, end_s) = spec.split_once('-')?;

    if start_s.is_empty() {
        // Suffix range: bytes=-500
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }

    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("ogg" | "ogv") => "video/ogg",
        Some("mov") => "video/quicktime",
        Some("mkv") => "video/x-matroska",
        Some("avi") => "video/x-msvideo",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::{Arc, Mutex};

    #[test]
    fn percent_decodes_paths_and_unicode() {
        assert_eq!(
            percent_decode("%2Fhome%2Fme%2Fmy%20video%20%231.mp4").as_deref(),
            Some("/home/me/my video #1.mp4")
        );
        assert_eq!(
            percent_decode("%2Ftmp%2F%E6%97%A5%E6%9C%AC.mp4").as_deref(),
            Some("/tmp/日本.mp4")
        );
        assert!(percent_decode("%ZZ").is_none());
    }

    #[test]
    fn parses_byte_ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=50-999", 100), Some((50, 99)));
        assert_eq!(parse_range("bytes=-25", 100), Some((75, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=20-10", 100), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    #[test]
    fn serves_range_requests_and_blocks_unapproved_paths() {
        let base = std::env::temp_dir().join(format!("louvre_srv_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let video = base.join("clip.mp4");
        fs::write(&video, b"0123456789abcdef").unwrap();
        let canon_base = dunce::canonicalize(&base).unwrap();
        let canon_video = dunce::canonicalize(&video).unwrap();

        let roots = Roots(Arc::new(Mutex::new(vec![canon_base])));
        let url = start_listener(roots).unwrap();
        let addr = url
            .strip_prefix("http://")
            .unwrap()
            .split('/')
            .next()
            .unwrap();
        let token = url.rsplit('/').next().unwrap();

        // Valid range request
        let encoded: String = canon_video
            .to_string_lossy()
            .bytes()
            .map(|b| format!("%{b:02X}"))
            .collect();
        let mut s = TcpStream::connect(addr).unwrap();
        write!(
            s,
            "GET /{token}/{encoded} HTTP/1.1\r\nHost: localhost\r\nRange: bytes=4-9\r\n\r\n"
        )
        .unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 206 Partial Content\r\n"));
        assert!(resp.contains("Content-Type: video/mp4\r\n"));
        assert!(resp.contains("Content-Range: bytes 4-9/16\r\n"));
        assert!(resp.ends_with("\r\n\r\n456789"));

        // Wrong token is rejected with 403
        let mut s = TcpStream::connect(addr).unwrap();
        write!(
            s,
            "GET /wrong-token/{encoded} HTTP/1.1\r\nHost: localhost\r\n\r\n"
        )
        .unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 403 Forbidden\r\n"));

        fs::remove_dir_all(&base).unwrap();
    }
}
