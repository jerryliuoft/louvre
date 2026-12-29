//! Loopback-only HTTP media & thumbnail server.
//!
//! Serves two endpoints on `http://127.0.0.1:<ephemeral>/<token>/...`:
//! - `/<token>/file/<encoded_path>`: streams approved files with full RFC 7233 `Range` (`206`)
//!   support. Used on Linux for `<video>` because WebKitGTK's GStreamer backend fails with
//!   `FormatError` over Tauri's custom `asset://` scheme.
//! - `/<token>/thumb/<encoded_path>`: returns a disk-cached downscaled JPEG thumbnail (max 480px
//!   tall) for static raster images (JPEG/PNG/WebP), cutting grid RAM & decode CPU by 10-30x on
//!   low-memory devices. Animated/vector formats (GIF/SVG/AVIF) are served as-is.
//!
//! Every request checks the per-launch random token and `roots::ensure_allowed`.

use std::collections::hash_map::DefaultHasher;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::{self, BufRead, BufReader, Cursor, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::ImageReader;
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::roots::{ensure_allowed, Roots};

const THUMB_MAX_WIDTH: u32 = 960;
const THUMB_MAX_HEIGHT: u32 = 480;
const THUMB_JPEG_QUALITY: u8 = 82;
/// Limit simultaneous full-res image decodes so opening a big folder on a 4 GB device never OOMs.
const MAX_CONCURRENT_THUMBS: usize = 2;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaServerInfo {
    pub base_url: String,
    pub stream_videos: bool,
}

pub struct MediaServer(pub Option<MediaServerInfo>);

#[tauri::command]
pub fn media_server_info(server: State<'_, MediaServer>) -> Option<MediaServerInfo> {
    server.0.clone()
}

struct ThumbLimiter {
    active: Mutex<usize>,
    ready: Condvar,
}

impl ThumbLimiter {
    fn new() -> Self {
        Self {
            active: Mutex::new(0),
            ready: Condvar::new(),
        }
    }

    fn acquire(&self) -> ThumbGuard<'_> {
        let mut active = self.active.lock().unwrap();
        while *active >= MAX_CONCURRENT_THUMBS {
            active = self.ready.wait(active).unwrap();
        }
        *active += 1;
        ThumbGuard(self)
    }
}

struct ThumbGuard<'a>(&'a ThumbLimiter);

impl Drop for ThumbGuard<'_> {
    fn drop(&mut self) {
        let mut active = self.0.active.lock().unwrap();
        *active = active.saturating_sub(1);
        self.0.ready.notify_one();
    }
}

/// Starts the loopback media & thumbnail server.
pub fn start<R: Runtime>(app: &AppHandle<R>, roots: Roots) -> MediaServer {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .ok()
        .map(|d| d.join("thumbs"));
    if let Some(dir) = &cache_dir {
        let _ = fs::create_dir_all(dir);
    }

    match start_listener(roots, cache_dir) {
        Ok(base_url) => MediaServer(Some(MediaServerInfo {
            base_url,
            stream_videos: cfg!(target_os = "linux"),
        })),
        Err(e) => {
            eprintln!("Louvre: failed to start local media server: {e}");
            MediaServer(None)
        }
    }
}

fn start_listener(roots: Roots, cache_dir: Option<PathBuf>) -> io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let token = generate_token();
    let base_url = format!("http://127.0.0.1:{port}/{token}");
    let limiter = Arc::new(ThumbLimiter::new());

    std::thread::Builder::new()
        .name("louvre-media-server".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let roots = roots.clone();
                let token = token.clone();
                let cache_dir = cache_dir.clone();
                let limiter = limiter.clone();
                std::thread::spawn(move || {
                    let _ = handle_connection(stream, &roots, &token, cache_dir.as_deref(), &limiter);
                });
            }
        })?;

    Ok(base_url)
}

fn generate_token() -> String {
    let mut bytes = [0u8; 16];
    #[cfg(unix)]
    {
        if let Ok(mut f) = File::open("/dev/urandom") {
            let _ = f.read_exact(&mut bytes);
        }
    }
    if bytes.iter().all(|&b| b == 0) {
        use std::collections::hash_map::RandomState;
        use std::hash::BuildHasher;
        for chunk in bytes.chunks_mut(8) {
            let h = RandomState::new().build_hasher().finish().to_ne_bytes();
            chunk.copy_from_slice(&h[..chunk.len()]);
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn handle_connection(
    mut stream: TcpStream,
    roots: &Roots,
    token: &str,
    cache_dir: Option<&Path>,
    limiter: &ThumbLimiter,
) -> io::Result<()> {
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
    let Some(rest) = path_part.strip_prefix(&prefix) else {
        return write_status(&mut stream, "403 Forbidden");
    };

    let (is_thumb, encoded_path) = if let Some(p) = rest.strip_prefix("thumb/") {
        (true, p)
    } else if let Some(p) = rest.strip_prefix("file/") {
        (false, p)
    } else {
        (false, rest)
    };

    let Some(decoded_path) = percent_decode(encoded_path) else {
        return write_status(&mut stream, "400 Bad Request");
    };

    let Ok(canon) = ensure_allowed(roots, &decoded_path) else {
        return write_status(&mut stream, "403 Forbidden");
    };

    if is_thumb && is_thumbnailable_image(&canon) {
        if let Some(jpeg) = get_or_build_thumb(&canon, cache_dir, limiter) {
            let header = format!(
                "HTTP/1.1 200 OK\r\n\
                 Content-Type: image/jpeg\r\n\
                 Content-Length: {}\r\n\
                 Cache-Control: public, max-age=86400\r\n\
                 Connection: close\r\n\r\n",
                jpeg.len()
            );
            stream.write_all(header.as_bytes())?;
            if method == "GET" {
                let _ = stream.write_all(&jpeg);
            }
            return Ok(());
        }
    }

    serve_file(&mut stream, &canon, method, range_header.as_deref())
}

fn serve_file(
    stream: &mut TcpStream,
    canon: &Path,
    method: &str,
    range_header: Option<&str>,
) -> io::Result<()> {
    let Ok(mut file) = File::open(canon) else {
        return write_status(stream, "404 Not Found");
    };
    let Ok(meta) = file.metadata() else {
        return write_status(stream, "404 Not Found");
    };
    if !meta.is_file() {
        return write_status(stream, "404 Not Found");
    }

    let total = meta.len();
    let content_type = mime_for_path(canon);

    if let Some(range_str) = range_header {
        match parse_range(range_str, total) {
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
                    let _ = io::copy(&mut file.take(len), stream);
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
        let _ = io::copy(&mut file, stream);
    }
    Ok(())
}

fn is_thumbnailable_image(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("jpg" | "jpeg" | "png" | "webp")
    )
}

fn thumb_cache_path(cache_dir: &Path, canon: &Path, size: u64, mtime_secs: u64) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    canon.hash(&mut hasher);
    size.hash(&mut hasher);
    mtime_secs.hash(&mut hasher);
    THUMB_MAX_HEIGHT.hash(&mut hasher);
    cache_dir.join(format!("{:016x}.jpg", hasher.finish()))
}

fn get_or_build_thumb(
    canon: &Path,
    cache_dir: Option<&Path>,
    limiter: &ThumbLimiter,
) -> Option<Vec<u8>> {
    let meta = fs::metadata(canon).ok()?;
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let cached_path = cache_dir.map(|dir| thumb_cache_path(dir, canon, meta.len(), mtime_secs));
    if let Some(ref p) = cached_path {
        if let Ok(bytes) = fs::read(p) {
            return Some(bytes);
        }
    }

    let _guard = limiter.acquire();

    // Another thread may have finished generating the same thumbnail while we waited.
    if let Some(ref p) = cached_path {
        if let Ok(bytes) = fs::read(p) {
            return Some(bytes);
        }
    }

    let img = ImageReader::open(canon)
        .ok()?
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;

    let resized = if img.height() > THUMB_MAX_HEIGHT || img.width() > THUMB_MAX_WIDTH {
        img.resize(THUMB_MAX_WIDTH, THUMB_MAX_HEIGHT, FilterType::Triangle)
    } else {
        img
    };

    let rgb = resized.to_rgb8();
    let mut buf = Cursor::new(Vec::with_capacity(24 * 1024));
    let mut encoder = JpegEncoder::new_with_quality(&mut buf, THUMB_JPEG_QUALITY);
    encoder.encode_image(&rgb).ok()?;
    let jpeg = buf.into_inner();

    if let Some(ref p) = cached_path {
        let tmp = p.with_extension(format!("tmp.{}", std::process::id()));
        if fs::write(&tmp, &jpeg).is_ok() {
            let _ = fs::rename(&tmp, p);
        }
    }

    Some(jpeg)
}

fn write_status(stream: &mut TcpStream, status: &str) -> io::Result<()> {
    let resp = format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    stream.write_all(resp.as_bytes())
}

/// Decodes `%XX` sequences into a UTF-8 string.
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

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Parses a single HTTP `Range: bytes=...` header into inclusive `(start, end)`.
pub(crate) fn parse_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = header.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start_s, end_s) = spec.split_once('-')?;

    if start_s.is_empty() {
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
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png" | "apng") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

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
    fn serves_range_requests_thumbnails_and_blocks_unapproved_paths() {
        let base = std::env::temp_dir().join(format!("louvre_srv_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let cache = base.join("cache");
        fs::create_dir_all(&cache).unwrap();

        let video = base.join("clip.mp4");
        fs::write(&video, b"0123456789abcdef").unwrap();

        let photo = base.join("big.png");
        let img = RgbImage::from_pixel(1200, 900, Rgb([40, 120, 200]));
        img.save(&photo).unwrap();

        let canon_base = dunce::canonicalize(&base).unwrap();
        let canon_video = dunce::canonicalize(&video).unwrap();
        let canon_photo = dunce::canonicalize(&photo).unwrap();

        let roots = Roots(Arc::new(Mutex::new(vec![canon_base])));
        let url = start_listener(roots, Some(cache.clone())).unwrap();
        let addr = url
            .strip_prefix("http://")
            .unwrap()
            .split('/')
            .next()
            .unwrap();
        let token = url.rsplit('/').next().unwrap();

        // 1. Valid range request on /file/
        let encoded_video: String = canon_video
            .to_string_lossy()
            .bytes()
            .map(|b| format!("%{b:02X}"))
            .collect();
        let mut s = TcpStream::connect(addr).unwrap();
        write!(
            s,
            "GET /{token}/file/{encoded_video} HTTP/1.1\r\nHost: localhost\r\nRange: bytes=4-9\r\n\r\n"
        )
        .unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 206 Partial Content\r\n"));
        assert!(resp.contains("Content-Type: video/mp4\r\n"));
        assert!(resp.contains("Content-Range: bytes 4-9/16\r\n"));
        assert!(resp.ends_with("\r\n\r\n456789"));

        // 2. Thumbnail request on /thumb/ downscales 1200x900 PNG to <= 480px tall JPEG and caches it
        let encoded_photo: String = canon_photo
            .to_string_lossy()
            .bytes()
            .map(|b| format!("%{b:02X}"))
            .collect();
        let mut s = TcpStream::connect(addr).unwrap();
        write!(
            s,
            "GET /{token}/thumb/{encoded_photo} HTTP/1.1\r\nHost: localhost\r\n\r\n"
        )
        .unwrap();
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).unwrap();
        let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let header = std::str::from_utf8(&raw[..split]).unwrap();
        let body = &raw[split + 4..];
        assert!(header.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(header.contains("Content-Type: image/jpeg\r\n"));
        let decoded = image::load_from_memory(body).unwrap();
        assert_eq!(decoded.height(), THUMB_MAX_HEIGHT);
        assert_eq!(decoded.width(), 640);
        assert!(fs::read_dir(&cache).unwrap().count() == 1);

        // 3. Wrong token is rejected with 403
        let mut s = TcpStream::connect(addr).unwrap();
        write!(
            s,
            "GET /wrong-token/file/{encoded_video} HTTP/1.1\r\nHost: localhost\r\n\r\n"
        )
        .unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 403 Forbidden\r\n"));

        fs::remove_dir_all(&base).unwrap();
    }
}
