//! Answers what the page asks for. It lives at an address of the app's own, niche://localhost (on
//! Windows http://niche.localhost), whatever the server is: the frontend's files come from this
//! device, /rest and /niche are passed on to the server, and covers seen before are kept.
use serde_json::json;
use tauri::http::{Method, Request, Response, StatusCode, header};

use crate::App;
use crate::downloads::is_image;

/// The policy of the Caddyfile, which these files don't pass through, and the way to the app (`ipc`).
const POLICY: &str = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ipc: http://ipc.localhost; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

type Answer = Response<Vec<u8>>;

fn answer(status: StatusCode, kind: &str, body: Vec<u8>) -> Answer {
    let mut res = Response::new(body);
    *res.status_mut() = status;
    let h = res.headers_mut();
    if let Ok(kind) = kind.parse() {
        h.insert(header::CONTENT_TYPE, kind);
    }
    h.insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, header::HeaderValue::from_static("nosniff"));
    res
}

pub async fn respond(app: &App, req: Request<Vec<u8>>) -> Answer {
    let path = req.uri().path().to_string();
    if path == "/rest/getCoverArt" || path == "/rest/getCoverArt.view" {
        return cover(app, req).await;
    }
    if path.starts_with("/rest/") || path.starts_with("/niche/") {
        return pass_on(app, req).await;
    }
    if path == "/_app.js" {
        // A page starts: nothing of the one before goes on.
        app.page_starts();
        return answer(StatusCode::OK, "text/javascript", script(app).into_bytes());
    }
    // The page's service worker is for browsers.
    let Some(mut bytes) = (path != "/sw.js").then(|| app.web.open(&path)).flatten() else {
        return answer(StatusCode::NOT_FOUND, "text/plain", vec![]);
    };
    let kind = crate::web::type_of(&path);
    if kind == "text/html" {
        // Before the page's own scripts, which look for the port as they load.
        bytes = String::from_utf8_lossy(&bytes).replacen("<head>", "<head><script src=\"/_app.js\"></script>", 1).into_bytes();
    }
    let mut res = answer(StatusCode::OK, kind, bytes);
    res.headers_mut().insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(POLICY));
    res
}

/// The port of lib/native.ts. One call at a time, each with all there is to say: calls side by side could overtake each other.
fn script(app: &App) -> String {
    let about = json!({ "server": app.server(), "session": app.memory.sign_in(), "version": env!("CARGO_PKG_VERSION") });
    // As JSON it is a JavaScript value; nothing in it can end the script, which is a file of its own.
    format!(
        r"(() => {{
  const heard = new Set()
  let queue = []
  let busy = false
  const flush = async () => {{
    if (busy) return
    busy = true
    while (queue.length) {{
      const messages = queue
      queue = []
      await window.__TAURI_INTERNALS__.invoke('hear', {{ messages }}).catch((e) => console.error('hear', e))
    }}
    busy = false
  }}
  window.NicheNative = {{
    desktop: {about},
    postMessage(m) {{
      queue.push(JSON.parse(m))
      queueMicrotask(flush)
    }},
    addEventListener: (_, cb) => void heard.add(cb),
    say: (m) => heard.forEach((cb) => cb({{ data: JSON.stringify(m) }})),
  }}
}})()"
    )
}

/// Headers that belong to one connection, or that say more than the server needs to know.
fn passes(name: &header::HeaderName) -> bool {
    let n = name.as_str();
    ![
        "host",
        "origin",
        "referer",
        "cookie",
        "user-agent",
        "connection",
        "content-length",
        "accept-encoding",
        "transfer-encoding",
        "content-encoding",
        "keep-alive",
        "te",
        "trailer",
        "upgrade",
        "set-cookie",
        "content-security-policy",
        "strict-transport-security",
        "x-frame-options",
    ]
    .contains(&n)
        && !n.starts_with("sec-")
        && !n.starts_with("access-control-")
}

/// The page takes 503 for "can't reach the server", as from Caddy (api/subsonic.ts, api/niche.ts).
fn unreachable() -> Answer {
    answer(StatusCode::SERVICE_UNAVAILABLE, "text/plain", b"no connection".to_vec())
}

async fn pass_on(app: &App, req: Request<Vec<u8>>) -> Answer {
    let Some(url) = app.absolute(&req.uri().path_and_query().map_or(String::new(), |p| p.to_string())) else { return unreachable() };
    let (parts, body) = req.into_parts();
    let mut ask = app.client.request(parts.method, url).body(body);
    for (name, value) in parts.headers.iter().filter(|(n, _)| passes(n)) {
        ask = ask.header(name, value);
    }
    let Ok(res) = ask.send().await else { return unreachable() };
    let mut out = Response::new(vec![]);
    *out.status_mut() = res.status();
    for (name, value) in res.headers().iter().filter(|(n, _)| passes(n)) {
        out.headers_mut().append(name, value.clone());
    }
    let Ok(body) = res.bytes().await else { return unreachable() };
    *out.body_mut() = body.to_vec();
    out
}

fn picture(bytes: Vec<u8>) -> Answer {
    let kind = if bytes.starts_with(b"RIFF") {
        "image/webp"
    } else if bytes.starts_with(b"\x89PNG") {
        "image/png"
    } else {
        "image/jpeg"
    };
    let mut res = answer(StatusCode::OK, kind, bytes);
    // By its address it never changes; and the address has the sign-in in it.
    res.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("private, max-age=31536000, immutable"));
    res
}

async fn cover(app: &App, req: Request<Vec<u8>>) -> Answer {
    let q =
        |k: &str| url::form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes()).find(|(n, _)| n == k).map_or(String::new(), |(_, v)| v.into_owned());
    let (id, size) = (q("id"), q("size"));
    if req.method() != Method::GET {
        return pass_on(app, req).await;
    }
    match cover_bytes(app, &id, &size, &req.uri().path_and_query().map_or(String::new(), |p| p.to_string())).await {
        Ok(bytes) => picture(bytes),
        Err(status) => answer(status, "text/plain", vec![]),
    }
}

/// A cover from here, else from the server, else at another size from here.
pub async fn cover_bytes(app: &App, id: &str, size: &str, path: &str) -> Result<Vec<u8>, StatusCode> {
    if let Some(bytes) = app.downloads.cover(id, size, false) {
        return Ok(bytes);
    }
    let from_server = async {
        let res = app.client.get(app.absolute(path)?).send().await.ok()?;
        let status = res.status();
        if status.is_server_error() {
            return None;
        }
        // An error comes as JSON or XML with status 200.
        if status != StatusCode::OK || !is_image(&res) {
            return Some(Err(if status == StatusCode::OK { StatusCode::NOT_FOUND } else { status }));
        }
        Some(Ok(res.bytes().await.ok()?.to_vec()))
    };
    match from_server.await {
        Some(Ok(bytes)) => {
            app.downloads.saw_cover(id, size, &bytes);
            Ok(bytes)
        }
        Some(Err(status)) => Err(status),
        None => app.downloads.cover(id, size, true).ok_or(StatusCode::SERVICE_UNAVAILABLE),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_passed_on() {
        let p = |n: &str| passes(&n.parse().unwrap());
        assert!(p("content-type") && p("range") && p("retry-after") && p("x-niche"));
        assert!(!p("cookie") && !p("origin") && !p("sec-fetch-site") && !p("content-encoding") && !p("Set-Cookie"));
    }
}
