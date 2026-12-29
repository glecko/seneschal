//! Images, videos and songs, asked for by random names so that no window ever receives an id or a file name.

use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Condvar, Mutex},
};

use image::{DynamicImage, ImageDecoder, ImageReader, codecs::jpeg::JpegEncoder, imageops::FilterType};
use serde_json::Value;
use tauri::{
    AppHandle, Manager, UriSchemeContext, UriSchemeResponder, Wry,
    http::{Request, Response, StatusCode, header, response::Builder},
};

use crate::files;

/// Longest side of the small copies, in pixels.
const SMALL: u32 = 640;
/// Below this many bytes an image is its own small copy.
const LIGHT: u64 = 150_000;
/// A song or a video is sent in pieces of at most this many bytes.
const PIECE: u64 = 4_000_000;

#[derive(Default)]
pub struct Tokens(Mutex<HashMap<String, PathBuf>>);

/// `{ clear, files: [[token, path or null]] }`
pub fn learn(app: &AppHandle, message: &Value) -> Result<(), String> {
    let state = app.state::<Tokens>();
    let mut tokens = state.0.lock().unwrap();
    if message["clear"] == true {
        tokens.clear();
    }
    for pair in message["files"].as_array().ok_or("tokens needs files")? {
        let token = pair[0].as_str().ok_or("a token is a text")?;
        match pair[1].as_str() {
            Some(path) => tokens.insert(token.into(), path.into()),
            None => tokens.remove(token),
        };
    }
    Ok(())
}

/// `http://seneschal.localhost/media/<token>`, with `?small` for a small copy and `?print` for one that can be turned to greys.
pub fn serve(context: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = context.app_handle().clone();
    std::thread::spawn(move || {
        let token = request.uri().path().rsplit('/').next().unwrap_or_default();
        let file = app.state::<Tokens>().0.lock().unwrap().get(token).cloned();
        let range = request.headers().get(header::RANGE).and_then(|range| range.to_str().ok());
        let response = file.and_then(|file| send(&file, request.uri().query(), range).ok());
        responder.respond(response.unwrap_or_else(|| empty(StatusCode::NOT_FOUND)));
    });
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

fn send(file: &Path, wanted: Option<&str>, range: Option<&str>) -> io::Result<Response<Vec<u8>>> {
    let small = if wanted == Some("small") { thumbnail(file) } else { None };
    let file = small.as_deref().unwrap_or(file);
    let mut source = File::open(file)?;
    let length = source.metadata()?.len();
    let mut answer = Response::builder().header(header::CONTENT_TYPE, mime(file)).header(header::ACCEPT_RANGES, "bytes").header(header::CACHE_CONTROL, "no-cache");
    if wanted == Some("print") {
        answer = answer.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    }
    let mut body = Vec::new();
    let Some(range) = range else {
        source.read_to_end(&mut body)?;
        return finish(answer, body);
    };
    let Some((from, to)) = piece(range, length) else { return Ok(empty(StatusCode::RANGE_NOT_SATISFIABLE)) };
    source.seek(SeekFrom::Start(from))?;
    source.take(to - from + 1).read_to_end(&mut body)?;
    finish(answer.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {from}-{to}/{length}")), body)
}

fn finish(answer: Builder, body: Vec<u8>) -> io::Result<Response<Vec<u8>>> {
    answer.body(body).map_err(io::Error::other)
}

/// The first and last bytes of `bytes=from-to`, `bytes=from-` or `bytes=-last`.
fn piece(range: &str, length: u64) -> Option<(u64, u64)> {
    let (from, to) = range.strip_prefix("bytes=")?.split(',').next()?.trim().split_once('-')?;
    let end = length.checked_sub(1)?;
    let (from, to) = if from.is_empty() { (length.saturating_sub(to.parse().ok()?), end) } else { (from.parse().ok()?, if to.is_empty() { end } else { to.parse().ok()? }) };
    (from <= to.min(end)).then(|| (from, to.min(end).min(from + PIECE - 1)))
}

fn mime(file: &Path) -> &'static str {
    match file.extension().unwrap_or_default().to_string_lossy().to_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        _ => "application/octet-stream",
    }
}

// --- Small copies ---------------------------------------------------------------------------------

/// How many are being made. More at once would take too much memory.
static MAKING: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());
const AT_ONCE: usize = 8;

/// A small copy, made once and kept on this PC. None when the image is already small or there is no way to make one.
fn thumbnail(file: &Path) -> Option<PathBuf> {
    if fs::metadata(file).ok()?.len() < LIGHT || matches!(mime(file), "image/svg+xml" | "image/gif") {
        return None;
    }
    let about = format!("{} {} {SMALL}", file.to_string_lossy().to_lowercase(), files::stamp(file).ok()?);
    let small = crate::data().join("thumbnails").join(format!("{}.jpg", &files::hash(about.as_bytes())[..32]));
    if small.exists() {
        return Some(small);
    }
    let (count, freed) = &MAKING;
    *freed.wait_while(count.lock().unwrap(), |making| *making >= AT_ONCE).unwrap() += 1;
    // Nobody must be left waiting because of an image that cannot be read.
    let made = std::panic::catch_unwind(|| shrink(file)).ok().flatten();
    *count.lock().unwrap() -= 1;
    freed.notify_one();
    files::write_atomically(&small, &made?).ok()?;
    Some(small)
}

fn shrink(file: &Path) -> Option<Vec<u8>> {
    let mut decoder = ImageReader::open(file).ok()?.with_guessed_format().ok()?.into_decoder().ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    if image.width().max(image.height()) > SMALL {
        image = image.resize(SMALL, SMALL, FilterType::Triangle);
    }
    // There is no transparency in a JPEG: it goes to black.
    let mut pixels = image.to_rgba8();
    for pixel in pixels.pixels_mut() {
        let [r, g, b, a] = pixel.0.map(u16::from);
        pixel.0 = [(r * a / 255) as u8, (g * a / 255) as u8, (b * a / 255) as u8, 255];
    }
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 86).encode_image(&DynamicImage::ImageRgba8(pixels).to_rgb8()).ok()?;
    Some(jpeg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces() {
        assert_eq!(piece("bytes=0-", 100), Some((0, 99)));
        assert_eq!(piece("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(piece("bytes=90-200", 100), Some((90, 99)));
        assert_eq!(piece("bytes=-5", 100), Some((95, 99)));
        assert_eq!(piece("bytes=0-", PIECE * 2), Some((0, PIECE - 1)));
        for wrong in ["bytes=100-", "bytes=9-3", "bytes=a-b", "lines=1-2", ""] {
            assert_eq!(piece(wrong, 100), None, "{wrong}");
        }
        assert_eq!(piece("bytes=0-", 0), None);
    }
}
