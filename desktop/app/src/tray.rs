//! The icon beside the clock: what plays, and the buttons for it.
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

use crate::{App, Now};

pub struct Tray {
    song: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
    icon: tauri::tray::TrayIcon,
}

impl Tray {
    pub fn new(app: &AppHandle) -> tauri::Result<Tray> {
        let item = |id: &str, text: &str, on| MenuItem::with_id(app, id, text, on, None::<&str>);
        let song = item("song", "nothing playing", false)?;
        let toggle = item("toggle", "play", true)?;
        let line = || PredefinedMenuItem::separator(app);
        let menu = Menu::with_items(
            app,
            &[
                &song,
                &line()?,
                &toggle,
                &item("next", "next", true)?,
                &item("previous", "previous", true)?,
                &line()?,
                &item("show", "show niche", true)?,
                &item("quit", "quit", true)?,
            ],
        )?;
        // In a Mac's menu bar an icon is a shape in the bar's own colour, and any click opens its menu.
        let mac = cfg!(target_os = "macos");
        let picture: &[u8] = if mac { include_bytes!("../icons/menubar.png") } else { include_bytes!("../icons/tray.png") };
        let picture = tauri::image::Image::from_bytes(picture)?;
        let icon = TrayIconBuilder::with_id("niche");
        let icon = if mac { icon.icon_templated(picture) } else { icon.icon(picture) }
            .tooltip("niche")
            .menu(&menu)
            .show_menu_on_left_click(mac)
            .on_menu_event(|app, e| {
                let app = app.state::<App>();
                match e.id.as_ref() {
                    "toggle" => app.toggle(),
                    "next" => app.act("nexttrack", None),
                    "previous" => app.act("previoustrack", None),
                    "show" => app.show(),
                    "quit" => app.quit(),
                    _ => {}
                }
            })
            .on_tray_icon_event(move |icon, e| {
                if !mac && let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                    icon.app_handle().state::<App>().show();
                }
            })
            .build(app)?;
        Ok(Tray { song, toggle, icon })
    }

    pub fn tell(&self, now: &Now) {
        let s = &now.song;
        let text = match (s.title.as_str(), s.artist.as_str()) {
            ("", _) => "nothing playing".to_string(),
            (title, "") => title.to_string(),
            (title, artist) => format!("{title} · {artist}"),
        };
        // An & marks a menu's shortcut key.
        let short: String = text.chars().take(60).collect();
        let _ = self.song.set_text(short.replace('&', "&&"));
        let _ = self.toggle.set_text(if now.playing { "pause" } else { "play" });
        let _ = self.icon.set_tooltip(Some(if s.title.is_empty() { "niche" } else { &short }));
    }
}
