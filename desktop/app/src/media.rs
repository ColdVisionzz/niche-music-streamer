//! The system's own controls: media keys, MPRIS on Linux (playerctl, the desktop's widget), the media
//! flyout on Windows. On a thread of its own, since the picture may have to come from the server first.
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig, SeekDirection};

use crate::App;

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Song {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    pub artwork: Option<String>,
}

pub enum Say {
    Song(Song),
    State(String),
    Position { duration: f64, position: f64, rate: f64 },
}

pub fn start(app: App, hwnd: Option<isize>) -> Sender<Say> {
    let (tx, rx) = channel();
    thread::Builder::new().name("niche-media".into()).spawn(move || run(&app, hwnd, &rx)).expect("a thread");
    tx
}

fn run(app: &App, hwnd: Option<isize>, rx: &Receiver<Say>) {
    let config = PlatformConfig { display_name: "niche", dbus_name: "niche", hwnd: hwnd.map(|h| h as *mut _) };
    let mut controls = match MediaControls::new(config) {
        Ok(c) => c,
        Err(e) => return eprintln!("niche: no media controls: {e:?}"),
    };
    let to = app.clone();
    if let Err(e) = controls.attach(move |e| act(&to, e)) {
        eprintln!("niche: no media keys: {e:?}");
    }
    let mut song = Song::default();
    let mut picture: Option<PathBuf> = None;
    let mut state = String::from("none");
    let (mut duration, mut position, mut rate, mut since) = (0.0, 0.0, 1.0, Instant::now());
    loop {
        // Once a second while it plays: whoever asks for the position gets the last one told.
        let wait = if state == "playing" { Duration::from_secs(1) } else { Duration::from_secs(3600) };
        let said = match rx.recv_timeout(wait) {
            Ok(s) => Some(s),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let now = position + if state == "playing" { since.elapsed().as_secs_f64() * rate } else { 0.0 };
        (position, since) = (now, Instant::now());
        let mut new = false;
        match said {
            Some(Say::Song(s)) => {
                if s.artwork != song.artwork {
                    picture = s.artwork.as_deref().and_then(|a| app.picture(a));
                }
                new = s != song;
                song = s;
            }
            Some(Say::State(s)) => state = s,
            Some(Say::Position { duration: d, position: p, rate: r }) => {
                new = d != duration;
                (duration, position, rate) = (d, p, r);
            }
            None => {}
        }
        let seconds = |s: f64| Duration::try_from_secs_f64(s).unwrap_or_default();
        if new {
            let url = picture.as_ref().map(|p| format!("file://{}", p.display()));
            let text = |s| Some(s).filter(|s: &&str| !s.is_empty());
            let _ = controls.set_metadata(MediaMetadata {
                title: text(&song.title),
                artist: text(&song.artist),
                album: text(&song.album),
                cover_url: url.as_deref(),
                duration: (duration > 0.0).then(|| seconds(duration)),
            });
        }
        let progress = Some(MediaPosition(seconds(position)));
        let _ = controls.set_playback(match state.as_str() {
            "playing" => MediaPlayback::Playing { progress },
            "paused" => MediaPlayback::Paused { progress },
            _ => MediaPlayback::Stopped,
        });
    }
}

fn act(app: &App, e: MediaControlEvent) {
    match e {
        MediaControlEvent::Toggle => app.toggle(),
        // The page's own "play" is a toggle too.
        MediaControlEvent::Play if !app.playing() => app.act("play", None),
        MediaControlEvent::Play => {}
        MediaControlEvent::Pause | MediaControlEvent::Stop => app.act("pause", None),
        MediaControlEvent::Next => app.act("nexttrack", None),
        MediaControlEvent::Previous => app.act("previoustrack", None),
        MediaControlEvent::Seek(d) => app.act(if d == SeekDirection::Forward { "seekforward" } else { "seekbackward" }, None),
        MediaControlEvent::SeekBy(d, by) => app.act_by(if d == SeekDirection::Forward { "seekforward" } else { "seekbackward" }, by.as_secs_f64()),
        MediaControlEvent::SetPosition(p) => app.act("seekto", Some(p.0.as_secs_f64())),
        MediaControlEvent::Raise => app.show(),
        MediaControlEvent::Quit => app.quit(),
        _ => {}
    }
}
