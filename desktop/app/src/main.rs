//! niche for the desktop: the frontend in the system's own webview, and around it what a browser
//! can't do as well. The sound (../audio), downloads, media keys and the tray are here; every page
//! is the frontend's. See ../README.md.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod downloads;
#[cfg(any(windows, target_os = "macos"))]
mod flyout;
mod media;
#[cfg(target_os = "linux")]
mod mpris;
mod pages;
mod server;
mod session;
mod tray;
mod updates;
mod web;

use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, OnceLock};

use niche_audio::{Cmd, Engine, Event};
use reqwest::Client;
use serde_json::{Value, json};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, Theme, WebviewUrl, WindowEvent};
use url::Url;

const SCHEME: &str = "niche";
const WINDOW: &str = "main";

/// What plays, for the tray and for the window's ✕.
#[derive(Default)]
pub struct Now {
    pub song: media::Song,
    pub playing: bool,
}

pub struct Parts {
    handle: AppHandle,
    pub client: Client,
    pub engine: Engine,
    pub downloads: Arc<downloads::Downloads>,
    pub web: web::WebFiles,
    pub updates: updates::Updates,
    pub memory: session::Memory,
    pub warmed: Mutex<bridge::Warmed>,
    server: Mutex<Option<String>>,
    now: Mutex<Now>,
    tray: OnceLock<tray::Tray>,
    media: OnceLock<Mutex<Sender<media::Say>>>,
    cache: PathBuf,
}
pub type App = Arc<Parts>;

impl Parts {
    pub fn server(&self) -> Option<String> {
        self.server.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set_server(&self, server: Option<String>) {
        self.memory.set_server(server.as_deref());
        *self.server.lock().unwrap_or_else(|e| e.into_inner()) = server;
    }

    /// The server's address for a path the page gave. Nothing but a path: the page has no say in which server.
    pub fn absolute(&self, path: &str) -> Option<String> {
        (path.starts_with("/rest/") || path.starts_with("/niche/")).then(|| Some(self.server()? + path)).flatten()
    }

    /// Says something to the page.
    pub fn tell(&self, m: &Value) {
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            let _ = w.eval(format!("window.NicheNative?.say({m})"));
        }
    }

    pub fn reply(&self, id: u64, answer: Result<Value, String>) {
        self.tell(&match answer {
            Ok(value) => json!({ "t": "reply", "id": id, "value": value }),
            Err(error) => json!({ "t": "reply", "id": id, "error": error }),
        });
    }

    pub fn reload(&self) {
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            // Without the page that was open: it was the other server's.
            let _ = w.eval("location.replace('/')");
        }
    }

    /// The same view once more, with newer files.
    pub fn reload_here(&self) {
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            let _ = w.eval("location.reload()");
        }
    }

    pub fn page_starts(&self) {
        self.engine.send(Cmd::Reset);
        self.warmed.lock().unwrap_or_else(|e| e.into_inner()).drain(..).for_each(|(_, s)| s.close());
        self.now(|n| *n = Now::default());
        self.say(media::Say::Song(media::Song::default()));
        self.say(media::Say::State("none".into()));
    }

    // --- what plays, and the buttons outside the page ---

    pub fn now(&self, change: impl FnOnce(&mut Now)) {
        let mut now = self.now.lock().unwrap_or_else(|e| e.into_inner());
        change(&mut now);
        if let Some(t) = self.tray.get() {
            t.tell(&now);
        }
    }

    pub fn playing(&self) -> bool {
        self.now.lock().unwrap_or_else(|e| e.into_inner()).playing
    }

    pub fn say(&self, what: media::Say) {
        if let Some(m) = self.media.get() {
            let _ = m.lock().unwrap_or_else(|e| e.into_inner()).send(what);
        }
    }

    pub fn act(&self, action: &str, to: Option<f64>) {
        self.tell(&json!({ "t": "action", "action": action, "seekTime": to }));
    }

    pub fn act_by(&self, action: &str, by: f64) {
        self.tell(&json!({ "t": "action", "action": action, "seekOffset": by }));
    }

    pub fn toggle(&self) {
        self.act(if self.playing() { "pause" } else { "play" }, None);
    }

    /// The page's own "play" is a toggle: not while it plays.
    pub fn play(&self) {
        if !self.playing() {
            self.act("play", None);
        }
    }

    /// The song's picture as a file, for the system's controls.
    pub fn picture(&self, address: &str) -> Option<PathBuf> {
        let url = Url::parse(address).ok()?;
        let q = |k: &str| url.query_pairs().find(|(n, _)| n == k).map_or(String::new(), |(_, v)| v.into_owned());
        let bytes = if url.path().starts_with("/rest/") {
            let path = format!("{}?{}", url.path(), url.query().unwrap_or(""));
            // This is asked on a thread of its own.
            let app = self.handle.state::<App>().inner().clone();
            tauri::async_runtime::block_on(async move { pages::cover_bytes(&app, &q("id"), &q("size"), &path).await.ok() })?
        } else {
            self.web.open(url.path())?
        };
        let bytes = drawable(bytes)?;
        let dir = self.cache.join("playing");
        // A new name for each: whoever shows it remembers a picture by its name.
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).ok()?;
        let since = std::time::SystemTime::UNIX_EPOCH.elapsed().ok()?.as_millis();
        let file = dir.join(format!("{since}.{}", if bytes.starts_with(b"\x89PNG") { "png" } else { "jpg" }));
        std::fs::write(&file, bytes).ok()?;
        Some(file)
    }

    pub fn version(&self) -> String {
        self.handle.package_info().version.to_string()
    }

    // --- the window ---

    pub fn show(self: &Arc<Self>) {
        #[cfg(target_os = "macos")]
        let _ = self.handle.show();
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        updates::look_for_screens(self);
    }

    /// Puts the window away; the app goes on.
    fn hide(&self) {
        // The whole app, as ⌘H does: the Dock and ⌘Tab bring it back, and a full screen leaves no empty one behind.
        #[cfg(target_os = "macos")]
        let _ = self.handle.hide();
        #[cfg(not(target_os = "macos"))]
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            let _ = w.hide();
        }
    }

    pub fn paint(&self, light: bool) {
        if let Some(w) = self.handle.get_webview_window(WINDOW) {
            let _ = w.set_theme(Some(if light { Theme::Light } else { Theme::Dark }));
        }
    }

    pub fn quit(&self) {
        self.handle.exit(0);
    }
}

/// The page's own address, on this system or as Windows has it, and what the page made itself (a picture to save).
fn is_ours(url: &Url) -> bool {
    let page = |u: &Url| u.scheme() == SCHEME || (cfg!(windows) && u.scheme() == "http" && u.host_str() == Some("niche.localhost"));
    match url.scheme() {
        "blob" => Url::parse(url.path()).is_ok_and(|u| page(&u)),
        "about" => true,
        _ => page(url),
    }
}

/// A picture the system's controls can draw. Navidrome sends WebP, which Windows shows as nothing at all: that becomes a PNG.
fn drawable(bytes: Vec<u8>) -> Option<Vec<u8>> {
    if !bytes.starts_with(b"RIFF") {
        return Some(bytes);
    }
    let picture = image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP).ok()?;
    let mut png = Vec::new();
    // Without an alpha channel: a cover has none to show.
    picture.into_rgb8().write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    Some(png)
}

/// Another site is for the browser.
fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto")
        && let Err(e) = opener::open_browser(url.as_str())
    {
        eprintln!("niche: can't open the browser: {e}");
    }
}

/// `name` in `dir`, with a number if there is one already.
fn free_name(dir: &std::path::Path, name: &std::path::Path) -> PathBuf {
    let stem = name.file_stem().unwrap_or("niche".as_ref()).to_string_lossy().into_owned();
    let end = name.extension().map_or(String::new(), |e| format!(".{}", e.to_string_lossy()));
    (1..).map(|n| dir.join(if n == 1 { format!("{stem}{end}") } else { format!("{stem} ({n}){end}") })).find(|p| !p.exists()).expect("a free number")
}

fn build(handle: &AppHandle) -> Result<App, Box<dyn std::error::Error>> {
    let (data, cache) = (handle.path().app_data_dir()?, handle.path().app_cache_dir()?);
    std::fs::create_dir_all(&data)?;
    let client = server::client();
    let memory = session::Memory::new(&data);
    let to_page = |handle: &AppHandle| {
        let handle = handle.clone();
        move |m: Value| {
            if let Some(app) = handle.try_state::<App>() {
                app.tell(&m);
            }
        }
    };
    let (from_engine, from_downloads) = (to_page(handle), to_page(handle));
    let to_media = handle.clone();
    Ok(Arc::new(Parts {
        handle: handle.clone(),
        engine: Engine::start(move |e| {
            if let Event::Playing { .. } | Event::Waiting { .. } = e
                && let Some(app) = to_media.try_state::<App>()
            {
                app.say(media::Say::Stalled(matches!(e, Event::Waiting { .. })));
            }
            from_engine(bridge::event(e));
        }),
        downloads: downloads::Downloads::new(&data, &cache, client.clone(), from_downloads),
        web: web::WebFiles::new(handle, &data),
        updates: updates::Updates::default(),
        warmed: Mutex::default(),
        server: Mutex::new(memory.server()),
        now: Mutex::default(),
        tray: OnceLock::new(),
        media: OnceLock::new(),
        client,
        memory,
        cache,
    }))
}

fn open_window(app: &App) -> tauri::Result<()> {
    let handle = &app.handle;
    let address = Url::parse(&format!("{SCHEME}://localhost/")).expect("an address");
    // Without xdg-user-dirs nothing says which folder it is.
    let home = handle.path().home_dir()?;
    let downloads = handle.path().download_dir().ok().or(Some(home.join("Downloads")).filter(|d| d.is_dir())).unwrap_or(home);
    let w = WebviewWindowBuilder::new(handle, WINDOW, WebviewUrl::CustomProtocol(address))
        .title("niche")
        .inner_size(1280.0, 820.0)
        .min_inner_size(360.0, 480.0)
        // Before the first paint: no white flash.
        .background_color(tauri::window::Color(14, 13, 12, 255))
        .theme(Some(Theme::Dark))
        // The page drags songs about itself.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        // The page says what plays next, so its clocks must go on while the window is hidden or covered.
        // On a Mac (14 or newer) this does it; on Windows the arguments below, the first of which is passed anyway.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding",
        )
        .on_navigation(|url| {
            let ours = is_ours(url);
            if !ours {
                open_outside(url);
            }
            ours
        })
        .on_new_window(|url, _| {
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .on_download(move |_, e| {
            if let DownloadEvent::Requested { destination, .. } = e {
                let name = destination.file_name().map_or("niche".into(), PathBuf::from);
                *destination = free_name(&downloads, &name);
            }
            true
        })
        .build()?;
    #[cfg(windows)]
    let hwnd = w.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let hwnd = None;
    let _ = app.media.set(Mutex::new(media::start(app.clone(), hwnd)));
    let own = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { api, .. } = e {
            // ✕ closes the window, not the music: it is in the tray then, and a second start brings it back.
            // On a Mac an app without a window goes on in any case, until ⌘Q.
            if own.playing() || cfg!(target_os = "macos") {
                api.prevent_close();
                own.hide();
            }
        }
    });
    Ok(())
}

/// What is remembered of the window. Not that it was closed: a start shows it.
fn window_state() -> tauri_plugin_window_state::StateFlags {
    tauri_plugin_window_state::StateFlags::all() - tauri_plugin_window_state::StateFlags::VISIBLE
}

fn main() {
    let builder = tauri::Builder::default()
        // First, so a second start does nothing but this.
        .plugin(tauri_plugin_single_instance::init(|handle, _, _| {
            if let Some(app) = handle.try_state::<App>() {
                app.show();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(window_state()).build());
    #[cfg(any(windows, target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .register_asynchronous_uri_scheme_protocol(SCHEME, |ctx, req, responder| {
            let app = ctx.app_handle().state::<App>().inner().clone();
            tauri::async_runtime::spawn(async move { responder.respond(pages::respond(&app, req).await) });
        })
        .invoke_handler(tauri::generate_handler![bridge::hear])
        .setup(|tauri| {
            let handle = tauri.handle();
            let app = build(handle)?;
            handle.manage(app.clone());
            match tray::Tray::new(handle) {
                Ok(t) => drop(app.tray.set(t)),
                Err(e) => eprintln!("niche: no tray: {e}"),
            }
            open_window(&app)?;
            updates::start(app);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app")
        .run(|_handle, _event| {
            // A click in the Dock, or niche opened again.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event
                && let Some(app) = _handle.try_state::<App>()
            {
                app.show();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_never_replaces_another() {
        let dir = std::env::temp_dir().join(format!("niche-names-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_name(&dir, "a.png".as_ref()), dir.join("a.png"));
        std::fs::write(dir.join("a.png"), "").unwrap();
        assert_eq!(free_name(&dir, "a.png".as_ref()), dir.join("a (2).png"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_webp_cover_becomes_a_png() {
        let mut webp = Vec::new();
        let red = image::RgbImage::from_pixel(8, 8, image::Rgb([200, 30, 40]));
        red.write_to(&mut std::io::Cursor::new(&mut webp), image::ImageFormat::WebP).unwrap();
        let png = drawable(webp).unwrap();
        assert!(png.starts_with(b"\x89PNG"));
        assert_eq!(image::load_from_memory(&png).unwrap().into_rgb8(), red);
        assert_eq!(drawable(b"\xff\xd8 a jpeg".to_vec()).unwrap(), b"\xff\xd8 a jpeg");
        assert_eq!(drawable(b"RIFF nothing".to_vec()), None);
    }

    #[test]
    fn only_the_page_stays_inside() {
        let ours = |u: &str| is_ours(&Url::parse(u).unwrap());
        assert!(ours("niche://localhost/#/albums") && ours("blob:niche://localhost/0a1b"));
        assert!(!ours("blob:https://www.last.fm/0a1b") && !ours("data:text/html,x"));
        assert!(!ours("https://www.last.fm/") && !ours("file:///etc/passwd") && !ours("https://niche.localhost.example.com/"));
    }
}
