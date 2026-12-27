//! The frontend's own files (as android/…/WebFiles.kt). One build comes with the app. When the server
//! has a newer one that this app understands, it is fetched in the background and used from the next
//! start, so a feature added on the server gets here without a new app. Always read from this device:
//! the app opens at once, and without a connection.
use std::fs;
use std::path::{Path, PathBuf};

use reqwest::{Client, header};
use serde::Deserialize;
use tauri::AppHandle;
use tauri::async_runtime::Mutex;

/// Must match BRIDGE in frontend/src/lib/native.ts and DESKTOP in frontend/src/lib/desktop.ts.
pub const BRIDGE: u32 = 1;
pub const DESKTOP: u32 = 1;

#[derive(Deserialize)]
struct Shell {
    files: Vec<String>,
    built: String,
    #[serde(default)]
    bridge: u32,
    /// Not there in a frontend from before this app.
    #[serde(default)]
    desktop: u32,
}

impl Shell {
    fn usable(&self, than: &str) -> bool {
        self.bridge == BRIDGE && self.desktop == DESKTOP && self.built.as_str() > than
    }
}

pub struct WebFiles {
    app: AppHandle,
    home: PathBuf,
    /// A set from the server is in use; else the app's own.
    dir: Option<PathBuf>,
    built: String,
    updating: Mutex<()>,
}

impl WebFiles {
    pub fn new(app: &AppHandle, home: &Path) -> WebFiles {
        let bundled =
            app.asset_resolver().get("shell.json".into()).and_then(|a| serde_json::from_slice::<Shell>(&a.bytes).ok()).map_or(String::new(), |s| s.built);
        let newer = |d: &Path| read_shell(d).filter(|s| s.usable(&bundled)).map(|s| s.built);
        let (dir, next) = (home.join("web"), home.join("web.next"));
        if newer(&next).is_some() {
            let _ = fs::remove_dir_all(&dir);
            let _ = fs::rename(&next, &dir);
        }
        let _ = fs::remove_dir_all(&next);
        let updated = newer(&dir);
        if updated.is_none() {
            let _ = fs::remove_dir_all(&dir); // the app itself was updated since
        }
        WebFiles { app: app.clone(), home: home.into(), dir: updated.is_some().then_some(dir), built: updated.unwrap_or(bundled), updating: Mutex::default() }
    }

    /// A file of the frontend by its URL path, "/" being the page.
    pub fn open(&self, path: &str) -> Option<Vec<u8>> {
        let name = if path == "/" { "/index.html" } else { path };
        if !safe(name) {
            return None;
        }
        match &self.dir {
            Some(d) => fs::read(d.join(&name[1..])).ok(),
            // The resolver answers with the page for a name it doesn't know.
            None => self
                .app
                .asset_resolver()
                .iter()
                .any(|(n, _)| n.trim_start_matches('/') == &name[1..])
                .then(|| self.app.asset_resolver().get(name[1..].into()))?
                .map(|a| a.bytes),
        }
    }

    /// Fetches the server's build if it is newer, for the next start.
    pub async fn update(&self, client: &Client, server: &str) {
        // Two would write over each other.
        let Ok(_only) = self.updating.try_lock() else { return };
        if let Err(e) = self.try_update(client, server).await {
            eprintln!("niche: no update of the frontend: {e}");
        }
    }

    async fn try_update(&self, client: &Client, server: &str) -> Result<(), String> {
        let text = get(client, server, "/shell.json").await?;
        let theirs: Shell = serde_json::from_slice(&text).map_err(|e| e.to_string())?;
        if !theirs.usable(&self.built) {
            return Ok(());
        }
        if !theirs.files.iter().all(|f| safe(f)) {
            return Err("a file with an odd name".into());
        }
        let say = |e: std::io::Error| e.to_string();
        let temp = self.home.join("web.new");
        let _ = fs::remove_dir_all(&temp);
        for f in theirs.files.iter().map(String::as_str).chain(["/cover.png", "/"]) {
            let to = temp.join(if f == "/" { "index.html" } else { &f[1..] });
            fs::create_dir_all(to.parent().ok_or("no folder")?).map_err(say)?;
            fs::write(to, get(client, server, f).await?).map_err(say)?;
        }
        // Deployed in the middle of this: the files may be of two builds.
        if get(client, server, "/shell.json").await? != text {
            return Ok(());
        }
        fs::write(temp.join("shell.json"), text).map_err(say)?;
        let next = self.home.join("web.next");
        let _ = fs::remove_dir_all(&next);
        fs::rename(temp, next).map_err(say)
    }
}

fn read_shell(dir: &Path) -> Option<Shell> {
    serde_json::from_slice(&fs::read(dir.join("shell.json")).ok()?).ok()
}

async fn get(client: &Client, server: &str, path: &str) -> Result<Vec<u8>, String> {
    let res = client.get(format!("{server}{path}")).send().await.map_err(|e| e.to_string())?;
    if res.status() != 200 {
        return Err(format!("{path}: {}", res.status()));
    }
    // A server without the file answers with the page.
    if path != "/" && res.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.as_bytes().starts_with(b"text/html")) {
        return Err(format!("{path}: not there"));
    }
    Ok(res.bytes().await.map_err(|e| e.to_string())?.to_vec())
}

/// A plain path below the root, on every system.
fn safe(path: &str) -> bool {
    path.len() > 1
        && path.starts_with('/')
        && !path.contains("..")
        && !path.contains("//")
        && path.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
}

pub fn type_of(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|x| x.1) {
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("json") => "application/json",
        Some("webmanifest") => "application/manifest+json",
        _ => "text/html",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_names() {
        assert!(safe("/assets/index-Ab_1.js") && safe("/icons/192.png"));
        for bad in ["/", "", "assets/a.js", "/../app.json", "/a//b", "/a%2e", "/C:\\x", "/a b"] {
            assert!(!safe(bad), "{bad}");
        }
    }

    #[test]
    fn only_a_newer_build_that_fits() {
        let shell = |text: &str| serde_json::from_str::<Shell>(text).unwrap();
        let good = r#"{"files":[],"built":"2027-01-02","bridge":1,"desktop":1}"#;
        assert!(shell(good).usable("2027-01-01") && !shell(good).usable("2027-01-02"));
        assert!(!shell(r#"{"files":[],"built":"2027-01-02","bridge":1}"#).usable(""));
        assert!(!shell(r#"{"files":[],"built":"2027-01-02","bridge":2,"desktop":1}"#).usable(""));
    }
}
