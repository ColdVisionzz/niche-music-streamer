//! The server: finding it behind what someone typed (as android/…/Server.kt does), and asking it for things.
use std::io::{self, Read};
use std::net::Ipv4Addr;
use std::time::Duration;

use niche_audio::{Body, Fetch, FetchError};
use reqwest::{Client, Method, Response, StatusCode, header};
use tauri::async_runtime::block_on;
use url::Url;

pub fn client() -> Client {
    Client::builder()
        .user_agent(concat!("niche-desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        // Between two pieces, not for the whole: a song may take its time.
        .read_timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("the system's TLS")
}

/// The origins to try, best first. Unencrypted is only a guess for an address at home; elsewhere it has to be typed out.
fn candidates(typed: &str) -> Vec<String> {
    let text = typed.trim();
    let (scheme, rest) = match text.split_once("://") {
        Some((s, rest)) => (Some(s.to_lowercase()), rest),
        None => (None, text),
    };
    let schemes: &[&str] = match scheme.as_deref() {
        Some("https") => &["https"],
        Some("http") => &["http"],
        Some(_) => return vec![],
        None => &["https", "http"],
    };
    schemes
        .iter()
        .filter_map(|s| {
            let url = Url::parse(&format!("{s}://{rest}")).ok()?;
            let host = url.host_str()?;
            (scheme.is_some() || *s == "https" || at_home(host)).then(|| url.origin().ascii_serialization())
        })
        .collect()
}

fn at_home(host: &str) -> bool {
    if let Ok(ip) = host.parse::<Ipv4Addr>() {
        let [a, b, ..] = ip.octets();
        return ip.is_private() || ip.is_loopback() || (a == 100 && (64..128).contains(&b)); // the last is Tailscale's
    }
    !host.contains('.') || host.starts_with('[') || [".local", ".lan", ".home", ".internal"].iter().any(|end| host.ends_with(end))
}

/// The origin of a niche server at `typed`, or what is wrong with that.
pub async fn find(client: &Client, typed: &str) -> Result<String, String> {
    let all = candidates(typed);
    let last = all.last().ok_or("that isn’t an address. it looks like music.example.com")?;
    let mut problem = None;
    for origin in &all {
        match check(client, origin).await {
            Ok(found) => return Ok(found),
            Err(Some(answered)) => problem = Some(answered), // it answered, so this is the better reason
            Err(None) => {}
        }
    }
    let hint = if all.len() == 1 && !typed.contains("://") { ". without https, type http:// in front" } else { "" };
    Err(problem.unwrap_or_else(|| format!("nothing answers at {last}{hint}")))
}

/// The sidecar refuses a caller without a login in its own words, which tells it from any other server.
async fn check(client: &Client, origin: &str) -> Result<String, Option<String>> {
    let mut origin = origin.to_string();
    for redirected in [false, true] {
        let res = client.get(format!("{origin}/niche/health")).send().await.map_err(|_| None)?;
        if res.status().is_redirection() && !redirected {
            let to = res.headers().get(header::LOCATION).and_then(|l| res.url().join(l.to_str().ok()?).ok());
            // Only up: a redirect may lead to https, never away from it.
            if let Some(to) = to.filter(|to| to.scheme() == "https" || res.url().scheme() == "http") {
                origin = to.origin().ascii_serialization();
                continue;
            }
        }
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return match status {
            StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE => Err(Some("the server is there, but its music library doesn’t answer".into())),
            StatusCode::UNAUTHORIZED if body.contains("unauthorised") => Ok(origin),
            _ => Err(Some(format!("there is something at {origin}, but it isn’t niche"))),
        };
    }
    Err(None)
}

/// Asks for a file, from byte `from` on. An answer that isn't one is an error.
pub async fn file(client: &Client, url: &str, from: u64, to: Option<u64>) -> Result<Response, FetchError> {
    let mut ask = client.request(Method::GET, url).header(header::ACCEPT_ENCODING, "identity");
    if from > 0 || to.is_some() {
        ask = ask.header(header::RANGE, format!("bytes={from}-{}", to.map_or(String::new(), |t| (t - 1).to_string())));
    }
    // Without the address in it: that carries the sign-in.
    let res = ask.send().await.map_err(|e| FetchError::Broken(e.without_url().to_string()))?;
    let status = res.status();
    let kind = res.headers().get(header::CONTENT_TYPE).and_then(|t| t.to_str().ok()).unwrap_or("");
    if status.is_server_error() || matches!(status, StatusCode::TOO_MANY_REQUESTS | StatusCode::REQUEST_TIMEOUT) {
        return Err(FetchError::Broken(format!("the server said {}", status.as_u16())));
    }
    // An error of the Subsonic API comes with status 200.
    if !(status == StatusCode::PARTIAL_CONTENT || status == StatusCode::OK && from == 0) || ["json", "xml", "html"].iter().any(|x| kind.contains(x)) {
        return Err(FetchError::Refused(format!("the server said {}", status.as_u16())));
    }
    Ok(res)
}

/// A song on the server, for the engine to read.
pub struct Song {
    pub client: Client,
    pub url: String,
}

impl Fetch for Song {
    fn open(&self, from: u64, to: Option<u64>) -> Result<Body, FetchError> {
        let res = block_on(file(&self.client, &self.url, from, to))?;
        let range = res.headers().get(header::CONTENT_RANGE).and_then(|r| r.to_str().ok()?.rsplit('/').next()?.parse().ok());
        Ok(Body { total: range.or(res.content_length()), bytes: Box::new(Chunks { res, held: Default::default() }) })
    }
}

struct Chunks {
    res: Response,
    held: io::Cursor<Vec<u8>>,
}
impl Read for Chunks {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let n = self.held.read(out)?;
        if n > 0 || out.is_empty() {
            return Ok(n);
        }
        match block_on(self.res.chunk()).map_err(|e| io::Error::other(e.without_url()))? {
            Some(bytes) => self.held = io::Cursor::new(bytes.to_vec()),
            None => return Ok(0),
        }
        self.read(out)
    }
}

#[cfg(test)]
mod tests {
    use super::candidates;

    #[test]
    fn what_is_typed_becomes_addresses_to_try() {
        assert_eq!(candidates(" music.example.com/ "), ["https://music.example.com"]);
        assert_eq!(candidates("192.168.1.5:8080"), ["https://192.168.1.5:8080", "http://192.168.1.5:8080"]);
        assert_eq!(candidates("homeserver"), ["https://homeserver", "http://homeserver"]);
        assert_eq!(candidates("nas.local:443"), ["https://nas.local", "http://nas.local:443"]);
        assert_eq!(candidates("HTTP://Example.com:80/#/albums"), ["http://example.com"]);
        assert_eq!(candidates("https://box:8443"), ["https://box:8443"]);
        assert!(candidates("ftp://example.com").is_empty());
        assert!(candidates("").is_empty());
        assert_eq!(candidates("100.100.1.2").len(), 2); // Tailscale
        assert_eq!(candidates("172.32.0.1").len(), 1); // not at home
    }
}
