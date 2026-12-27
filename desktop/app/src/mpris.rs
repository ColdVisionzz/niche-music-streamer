//! MPRIS: what playerctl, the media keys and the desktop's own widget speak on Linux.
//! https://specifications.freedesktop.org/mpris-spec/latest/
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use zbus::blocking::Connection;
use zbus::blocking::connection::Builder;
use zbus::object_server::SignalEmitter;
use zbus::zvariant::{ObjectPath, Value};
use zbus::{block_on, interface};

use crate::App;
use crate::media::{Change, State, Status};

const PATH: &str = "/org/mpris/MediaPlayer2";
const NONE: &str = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

struct Root(App);

#[interface(name = "org.mpris.MediaPlayer2")]
impl Root {
    fn raise(&self) {
        self.0.show();
    }
    fn quit(&self) {
        self.0.quit();
    }
    #[zbus(property)]
    fn can_quit(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn can_raise(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn has_track_list(&self) -> bool {
        false
    }
    #[zbus(property)]
    fn identity(&self) -> &str {
        "niche"
    }
    /// niche.desktop, for the icon.
    #[zbus(property)]
    fn desktop_entry(&self) -> &str {
        "niche"
    }
    #[zbus(property)]
    fn supported_uri_schemes(&self) -> Vec<String> {
        vec![]
    }
    #[zbus(property)]
    fn supported_mime_types(&self) -> Vec<String> {
        vec![]
    }
}

struct Player {
    app: App,
    state: Arc<Mutex<State>>,
}

impl Player {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn micros(seconds: f64) -> i64 {
    (seconds * 1e6) as i64
}
fn track(s: &State) -> String {
    if s.song.title.is_empty() { NONE.into() } else { format!("/io/github/coldvisionzz/niche/track/{}", s.number) }
}

#[interface(name = "org.mpris.MediaPlayer2.Player")]
impl Player {
    fn next(&self) {
        self.app.act("nexttrack", None);
    }
    fn previous(&self) {
        self.app.act("previoustrack", None);
    }
    fn pause(&self) {
        self.app.act("pause", None);
    }
    fn stop(&self) {
        self.app.act("pause", None);
    }
    fn play_pause(&self) {
        self.app.toggle();
    }
    fn play(&self) {
        self.app.play();
    }
    fn seek(&self, by: i64) {
        self.app.act_by(if by < 0 { "seekbackward" } else { "seekforward" }, by.unsigned_abs() as f64 / 1e6);
    }
    fn set_position(&self, id: ObjectPath<'_>, position: i64) {
        // Of a song that is over, or past the end: to be ignored, says the specification.
        let s = self.state();
        if id.as_str() == track(&s) && position >= 0 && (s.duration == 0.0 || position <= micros(s.duration)) {
            drop(s);
            self.app.act("seekto", Some(position as f64 / 1e6));
        }
    }
    fn open_uri(&self, _uri: &str) {}

    #[zbus(property)]
    fn playback_status(&self) -> &str {
        match self.state().status {
            Status::Playing => "Playing",
            Status::Paused => "Paused",
            Status::Stopped => "Stopped",
        }
    }
    #[zbus(property)]
    fn metadata(&self) -> HashMap<&'static str, Value<'static>> {
        let s = self.state();
        let mut m = HashMap::new();
        if let Ok(id) = ObjectPath::try_from(track(&s)) {
            m.insert("mpris:trackid", Value::from(id));
        }
        if s.song.title.is_empty() {
            return m;
        }
        m.insert("xesam:title", s.song.title.clone().into());
        m.insert("xesam:artist", vec![s.song.artist.clone()].into());
        m.insert("xesam:album", s.song.album.clone().into());
        if s.duration > 0.0 {
            m.insert("mpris:length", micros(s.duration).into());
        }
        if let Some(url) = s.picture.as_ref().and_then(|p| url::Url::from_file_path(p).ok()) {
            m.insert("mpris:artUrl", url.to_string().into());
        }
        m
    }
    #[zbus(property(emits_changed_signal = "false"))]
    fn position(&self) -> i64 {
        micros(self.state().position())
    }
    #[zbus(property)]
    fn rate(&self) -> f64 {
        self.state().rate
    }
    #[zbus(property)]
    fn minimum_rate(&self) -> f64 {
        0.5
    }
    #[zbus(property)]
    fn maximum_rate(&self) -> f64 {
        2.0
    }
    #[zbus(property)]
    fn volume(&self) -> f64 {
        1.0
    }
    #[zbus(property)]
    fn can_go_next(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn can_go_previous(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn can_play(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn can_pause(&self) -> bool {
        true
    }
    #[zbus(property)]
    fn can_seek(&self) -> bool {
        true
    }
    #[zbus(property(emits_changed_signal = "const"))]
    fn can_control(&self) -> bool {
        true
    }

    /// Whoever shows the position counts on by itself, and is told of a jump.
    #[zbus(signal)]
    async fn seeked(emitter: &SignalEmitter<'_>, position: i64) -> zbus::Result<()>;
}

pub struct Controls {
    connection: Connection,
}

impl Controls {
    /// Whoever wants the position asks for it: no need to remind anyone.
    pub const REMIND: Duration = Duration::MAX;

    pub fn new(app: App, state: Arc<Mutex<State>>, _hwnd: Option<isize>) -> zbus::Result<Controls> {
        let player = Player { app: app.clone(), state };
        let connection = Builder::session()?.serve_at(PATH, Root(app))?.serve_at(PATH, player)?.name("org.mpris.MediaPlayer2.niche")?.build()?;
        Ok(Controls { connection })
    }

    pub fn tell(&mut self, change: Change) -> zbus::Result<()> {
        let player = self.connection.object_server().interface::<_, Player>(PATH)?;
        let to = player.signal_emitter();
        let p = player.get();
        let position = p.position();
        block_on(async {
            match change {
                Change::Nothing => {}
                Change::Song => p.metadata_changed(to).await?,
                Change::Status => p.playback_status_changed(to).await?,
                Change::Length => {
                    p.metadata_changed(to).await?;
                    p.rate_changed(to).await?;
                    Player::seeked(to, position).await?;
                }
                Change::Position => {
                    p.rate_changed(to).await?;
                    Player::seeked(to, position).await?;
                }
            }
            Ok(())
        })
    }
}
