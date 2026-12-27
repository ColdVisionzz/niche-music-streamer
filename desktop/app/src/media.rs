//! The system's own controls: media keys and what shows the song beside the clock. MPRIS on Linux
//! (mpris.rs), those of Windows and macOS through souvlaki (flyout.rs). On a thread of its own, since
//! the picture may have to come from the server first.
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::App;
#[cfg(any(windows, target_os = "macos"))]
use crate::flyout::Controls;
#[cfg(target_os = "linux")]
use crate::mpris::Controls;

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
    Position {
        duration: f64,
        position: f64,
        rate: f64,
    },
    /// It should play and waits for the network, or it is heard again. From the engine.
    Stalled(bool),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status {
    Playing,
    Paused,
    Stopped,
}

/// What plays, as the system is to see it.
pub struct State {
    pub song: Song,
    pub picture: Option<PathBuf>,
    pub status: Status,
    /// Seconds; 0 when nobody knows.
    pub duration: f64,
    pub rate: f64,
    /// Another number for each song.
    pub number: u64,
    stalled: bool,
    /// Where it was, and when.
    at: (f64, Instant),
}

impl State {
    fn new() -> State {
        State { song: Song::default(), picture: None, status: Status::Stopped, duration: 0.0, rate: 1.0, number: 0, stalled: false, at: (0.0, Instant::now()) }
    }

    /// Seconds into the song, now. The page only tells of jumps (lib/native.ts).
    pub fn position(&self) -> f64 {
        let on = if self.status == Status::Playing && !self.stalled { self.at.1.elapsed().as_secs_f64() * self.rate } else { 0.0 };
        let end = if self.duration > 0.0 { self.duration } else { f64::MAX };
        (self.at.0 + on).clamp(0.0, end)
    }

    fn hear(&mut self, what: Say) -> Change {
        match what {
            Say::Song(song) => {
                if song == self.song {
                    return Change::Nothing;
                }
                self.number += 1;
                self.song = song;
                Change::Song
            }
            Say::State(s) => {
                self.at = (self.position(), Instant::now());
                self.status = match s.as_str() {
                    "playing" => Status::Playing,
                    "paused" => Status::Paused,
                    _ => Status::Stopped,
                };
                Change::Status
            }
            Say::Stalled(on) => {
                if on == self.stalled {
                    return Change::Nothing;
                }
                self.at = (self.position(), Instant::now());
                self.stalled = on;
                Change::Position
            }
            Say::Position { duration, position, rate } => {
                let length = duration != self.duration;
                (self.duration, self.rate) = (duration, rate);
                self.at = (position, Instant::now());
                if length { Change::Length } else { Change::Position }
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Change {
    Nothing,
    Song,
    Status,
    /// And the position.
    Length,
    Position,
}

pub fn start(app: App, hwnd: Option<isize>) -> Sender<Say> {
    let (tx, rx) = channel();
    thread::Builder::new().name("niche-media".into()).spawn(move || run(&app, hwnd, &rx)).expect("a thread");
    tx
}

fn run(app: &App, hwnd: Option<isize>, rx: &Receiver<Say>) {
    let state = Arc::new(Mutex::new(State::new()));
    let mut controls = match Controls::new(app.clone(), state.clone(), hwnd) {
        Ok(c) => c,
        Err(e) => return eprintln!("niche: no media keys: {e}"),
    };
    let lock = || state.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let playing = lock().status == Status::Playing;
        let change = match rx.recv_timeout(if playing { Controls::REMIND } else { Duration::MAX }) {
            Ok(Say::Song(song)) => {
                let known = lock().song.artwork == song.artwork;
                let picture = if known { None } else { Some(song.artwork.as_deref().and_then(|a| app.picture(a))) };
                let mut s = lock();
                if let Some(p) = picture {
                    s.picture = p;
                }
                s.hear(Say::Song(song))
            }
            Ok(what) => lock().hear(what),
            Err(RecvTimeoutError::Timeout) => Change::Position,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        if change != Change::Nothing
            && let Err(e) = controls.tell(change)
        {
            eprintln!("niche: the media controls don't listen: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_position_moves_only_while_it_plays() {
        let mut s = State::new();
        assert_eq!(s.hear(Say::Position { duration: 100.0, position: 40.0, rate: 2.0 }), Change::Length);
        assert_eq!(s.position(), 40.0);
        s.hear(Say::State("playing".into()));
        thread::sleep(Duration::from_millis(50));
        assert!(s.position() > 40.09 && s.position() < 41.0);
        s.hear(Say::State("paused".into()));
        let there = s.position();
        assert!(there > 40.09 && there == s.position());
        assert_eq!(s.hear(Say::Position { duration: 100.0, position: 99.99, rate: 1.0 }), Change::Position);
        s.hear(Say::State("playing".into()));
        thread::sleep(Duration::from_millis(30));
        assert_eq!(s.position(), 100.0); // not past its end
        s.hear(Say::Position { duration: 100.0, position: 10.0, rate: 1.0 });
        s.hear(Say::Stalled(true));
        let there = s.position();
        thread::sleep(Duration::from_millis(30));
        assert_eq!(s.position(), there); // nor while nothing is heard
    }

    #[test]
    fn the_same_song_told_again_is_no_news() {
        let mut s = State::new();
        let song = Song { title: "a".into(), ..Song::default() };
        assert_eq!(s.hear(Say::Song(song.clone())), Change::Song);
        assert_eq!((s.hear(Say::Song(song)), s.number), (Change::Nothing, 1));
    }
}
