//! The media keys and the song in the system's own controls: the volume flyout of Windows, Now Playing on a Mac.
use std::sync::{Arc, Mutex};
use std::time::Duration;

use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig, SeekDirection};

use crate::App;
use crate::media::{Change, State, Status};

pub struct Controls {
    controls: MediaControls,
    state: Arc<Mutex<State>>,
}

impl Controls {
    /// Windows shows the last position it was told: every few seconds, as its documentation asks. A Mac counts on by itself.
    pub const REMIND: Duration = if cfg!(windows) { Duration::from_secs(4) } else { Duration::MAX };

    pub fn new(app: App, state: Arc<Mutex<State>>, hwnd: Option<isize>) -> Result<Controls, String> {
        let config = PlatformConfig { display_name: "niche", dbus_name: "niche", hwnd: hwnd.map(|h| h as *mut _) };
        let mut controls = MediaControls::new(config).map_err(|e| format!("{e:?}"))?;
        controls.attach(move |e| act(&app, e)).map_err(|e| format!("{e:?}"))?;
        Ok(Controls { controls, state })
    }

    pub fn tell(&mut self, change: Change) -> Result<(), String> {
        let s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let seconds = |s: f64| Duration::try_from_secs_f64(s).unwrap_or_default();
        if matches!(change, Change::Song | Change::Length) {
            let url = s.picture.as_ref().map(|p| format!("file://{}", p.display()));
            // Always a text: one left out would keep the last song's.
            let metadata = MediaMetadata {
                title: Some(&s.song.title),
                artist: Some(&s.song.artist),
                album: Some(&s.song.album),
                cover_url: url.as_deref(),
                duration: (s.duration > 0.0).then(|| seconds(s.duration)),
            };
            self.controls.set_metadata(metadata).map_err(|e| format!("{e:?}"))?;
        }
        let progress = Some(MediaPosition(seconds(s.position())));
        let playback = match s.status {
            Status::Playing => MediaPlayback::Playing { progress },
            Status::Paused => MediaPlayback::Paused { progress },
            Status::Stopped => MediaPlayback::Stopped,
        };
        self.controls.set_playback(playback).map_err(|e| format!("{e:?}"))
    }
}

fn act(app: &App, e: MediaControlEvent) {
    let way = |d| if matches!(d, SeekDirection::Forward) { "seekforward" } else { "seekbackward" };
    match e {
        MediaControlEvent::Toggle => app.toggle(),
        MediaControlEvent::Play => app.play(),
        MediaControlEvent::Pause | MediaControlEvent::Stop => app.act("pause", None),
        MediaControlEvent::Next => app.act("nexttrack", None),
        MediaControlEvent::Previous => app.act("previoustrack", None),
        MediaControlEvent::Seek(d) => app.act(way(d), None),
        MediaControlEvent::SeekBy(d, by) => app.act_by(way(d), by.as_secs_f64()),
        MediaControlEvent::SetPosition(p) => app.act("seekto", Some(p.0.as_secs_f64())),
        _ => {}
    }
}
