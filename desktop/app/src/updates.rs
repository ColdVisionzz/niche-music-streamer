//! Newer versions: of the app itself, on GitHub, and of the screens, on the user's server (web.rs).
//! Both are looked for when the app starts and every few hours after, the screens also whenever the
//! page is loaded or the window comes back, and fetched in the background. The page then shows a
//! notice (frontend/src/lib/update.ts), and nothing changes until its button is pressed. On Windows
//! and a Mac the app replaces itself; on Linux that is the package manager's work, so there it only
//! opens the page to download from.
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{Value, json};

use crate::App;

const EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// The version of the app that waits for a yes.
#[derive(Default)]
pub struct Updates(Mutex<Option<Newer>>);

#[cfg(any(windows, target_os = "macos"))]
#[derive(Clone)]
struct Newer {
    version: String,
    update: tauri_plugin_updater::Update,
    /// Here already, and its signature holds.
    file: std::sync::Arc<Vec<u8>>,
}
#[cfg(target_os = "linux")]
#[derive(Clone)]
struct Newer {
    version: String,
}

impl Updates {
    fn newer(&self) -> std::sync::MutexGuard<'_, Option<Newer>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub fn start(app: App) {
    tauri::async_runtime::spawn(async move {
        loop {
            screens(&app).await;
            // One that is run from its source has no newer version.
            if !cfg!(debug_assertions)
                && let Err(e) = look(&app).await
            {
                eprintln!("niche: no look for a newer version: {e}");
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}

/// Fetches the server's screens if they are newer.
pub async fn screens(app: &App) {
    if let Some(server) = app.server()
        && app.web.update(&app.client, &server).await
    {
        offer(app);
    }
}

/// The same without waiting for it: someone who reloads or opens the window wants what is on the server now.
pub fn look_for_screens(app: &App) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { screens(&app).await });
}

/// Tells the page what waits, if anything does. The app goes first: it brings its own screens.
pub fn offer(app: &App) {
    let version = app.updates.newer().as_ref().map(|n| n.version.clone());
    if let Some(m) = notice(version.as_deref(), app.web.has_next()) {
        app.tell(&m);
    }
}

fn notice(version: Option<&str>, screens: bool) -> Option<Value> {
    match version {
        Some(v) => Some(json!({ "t": "update", "kind": "app", "version": v, "restart": !cfg!(target_os = "linux") })),
        None => screens.then(|| json!({ "t": "update", "kind": "page" })),
    }
}

/// The page's yes.
pub fn take(app: &App) {
    let newer = app.updates.newer().clone();
    match newer {
        Some(newer) => install(app, newer),
        None => {
            if app.web.use_next() {
                app.reload_here();
            }
        }
    }
}

#[cfg(any(windows, target_os = "macos"))]
async fn look(app: &App) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use tauri_plugin_updater::UpdaterExt;
    let updater =
        app.handle.updater_builder().configure_client(|c| c.connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(60))).build()?;
    let Some(update) = updater.check().await? else { return Ok(()) };
    if app.updates.newer().as_ref().is_some_and(|n| n.version == update.version) {
        return Ok(());
    }
    let file = update.download(|_, _| {}, || {}).await?.into();
    *app.updates.newer() = Some(Newer { version: update.version.clone(), update, file });
    offer(app);
    Ok(())
}

/// Puts the new version in place of this one and starts it.
#[cfg(any(windows, target_os = "macos"))]
fn install(app: &App, newer: Newer) {
    use tauri_plugin_window_state::AppHandleExt;
    // On Windows the installer ends the app before it could do this itself.
    let _ = app.handle.save_window_state(crate::window_state());
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || match newer.update.install(&*newer.file) {
        Ok(()) => app.handle.request_restart(),
        Err(e) => {
            eprintln!("niche: the update failed: {e}");
            // Fetched anew with the next look.
            *app.updates.newer() = None;
            app.tell(&json!({ "t": "update", "kind": "failed" }));
        }
    });
}

#[cfg(target_os = "linux")]
async fn look(app: &App) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    // The same address as elsewhere, from tauri.conf.json.
    let config = app.handle.config().plugins.0.get("updater").and_then(|u| u["endpoints"][0].as_str()).ok_or("no address")?;
    // Unlike the client for the server this one follows GitHub to where it keeps the files.
    let client = reqwest::Client::builder().user_agent("niche-desktop").timeout(Duration::from_secs(60)).build()?;
    let latest: Value = serde_json::from_slice(&client.get(config).send().await?.error_for_status()?.bytes().await?)?;
    let version = latest["version"].as_str().ok_or("no version")?;
    if !is_newer(version, &app.version()) || app.updates.newer().as_ref().is_some_and(|n| n.version == version) {
        return Ok(());
    }
    *app.updates.newer() = Some(Newer { version: version.into() });
    offer(app);
    Ok(())
}

#[cfg(target_os = "linux")]
fn install(_: &App, _: Newer) {
    let page = concat!(env!("CARGO_PKG_REPOSITORY"), "/releases/latest");
    crate::open_outside(&url::Url::parse(page).expect("an address"));
}

#[cfg(target_os = "linux")]
fn is_newer(theirs: &str, ours: &str) -> bool {
    let numbers = |v: &str| {
        let mut parts = v.split('.').map(|n| n.parse::<u32>().ok());
        let three = [parts.next()??, parts.next()??, parts.next()??];
        parts.next().is_none().then_some(three)
    };
    numbers(theirs).is_some_and(|t| numbers(ours).is_some_and(|o| t > o))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_goes_before_the_screens() {
        assert_eq!(notice(None, false), None);
        assert_eq!(notice(None, true).unwrap()["kind"], "page");
        let app = notice(Some("0.2.0"), true).unwrap();
        assert_eq!((app["kind"].as_str(), app["version"].as_str()), (Some("app"), Some("0.2.0")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn compares_versions_by_number() {
        assert!(is_newer("0.1.10", "0.1.9") && is_newer("1.0.0", "0.9.9"));
        assert!(!is_newer("0.1.9", "0.1.9") && !is_newer("0.1.9", "0.1.10"));
        assert!(!is_newer("0.2", "0.1.0") && !is_newer("0.2.0-beta", "0.1.0") && !is_newer("0.2.0.1", "0.1.0"));
    }
}
