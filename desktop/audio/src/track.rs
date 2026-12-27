//! One song of a deck, decoded a few seconds ahead on a thread of its own, so that a slow connection
//! or disk is never in the way of the sound.
use std::collections::VecDeque;
use std::fs::File;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;

use symphonia::core::io::MediaSource;

use crate::CH;
use crate::decode::{Chunk, Decoder};
use crate::stream::{Reader, Stream};

/// Where a song comes from.
#[derive(Clone)]
pub enum Media {
    File(PathBuf),
    Stream(Arc<Stream>),
}

impl Media {
    fn complete(&self) -> bool {
        match self {
            Media::File(_) => true,
            Media::Stream(s) => s.complete(),
        }
    }
}

/// Seconds decoded ahead.
const AHEAD: f64 = 4.0;

#[derive(Default)]
struct State {
    chunks: VecDeque<Chunk>,
    /// Frames in them.
    frames: usize,
    rate: Option<u32>,
    seconds: Option<f64>,
    seek: Option<f64>,
    ended: bool,
    error: Option<String>,
    closed: bool,
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    /// Breaks off a read that waits for the network.
    stop: Arc<AtomicBool>,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// What a track has for the deck.
pub enum Next {
    Chunk(Chunk, u32),
    /// Not decoded yet.
    Wait,
    End,
}

pub struct Track {
    /// The page's name for it.
    pub key: u64,
    media: Media,
    shared: Arc<Shared>,
    /// Nothing of it has been taken since it was at `Some(at)`: starting there again is no work.
    fresh: Option<f64>,
    pub told_loaded: bool,
    pub told_error: bool,
}

impl Track {
    pub fn new(key: u64, media: Media, at: f64) -> Track {
        let shared =
            Arc::new(Shared { state: Mutex::new(State { seek: (at > 0.0).then_some(at), ..State::default() }), changed: Condvar::new(), stop: Arc::default() });
        let (s, m) = (shared.clone(), media.clone());
        thread::Builder::new().name("niche-decode".into()).spawn(move || decode(&s, &m)).expect("a thread");
        Track { key, media, shared, fresh: Some(at), told_loaded: false, told_error: false }
    }

    pub fn seek(&mut self, at: f64) {
        if self.fresh == Some(at) && self.shared.lock().error.is_none() {
            return;
        }
        self.fresh = Some(at);
        let mut s = self.shared.lock();
        s.seek = Some(at);
        s.chunks.clear();
        s.frames = 0;
        s.ended = false;
        self.shared.stop.store(true, Ordering::Relaxed);
        drop(s);
        self.shared.changed.notify_all();
    }

    pub fn take(&mut self) -> Next {
        let mut s = self.shared.lock();
        match s.chunks.pop_front() {
            Some(c) => {
                s.frames -= c.samples.len() / CH;
                let rate = s.rate.unwrap_or(44100);
                drop(s);
                self.fresh = None;
                self.shared.changed.notify_all();
                Next::Chunk(c, rate)
            }
            None if s.ended && s.seek.is_none() => Next::End,
            None => Next::Wait,
        }
    }

    /// Seconds ready to play; for ever, when that is all there is.
    pub fn ready(&self) -> f64 {
        let s = self.shared.lock();
        if s.ended && s.seek.is_none() { f64::INFINITY } else { s.rate.map_or(0.0, |r| s.frames as f64 / r as f64) }
    }

    /// All bytes of it are here.
    pub fn loaded(&self) -> bool {
        self.media.complete()
    }

    pub fn seconds(&self) -> Option<f64> {
        self.shared.lock().seconds
    }

    pub fn error(&self) -> Option<String> {
        self.shared.lock().error.clone()
    }
}

impl Drop for Track {
    fn drop(&mut self) {
        self.shared.lock().closed = true;
        self.shared.stop.store(true, Ordering::Relaxed);
        self.shared.changed.notify_all();
    }
}

fn decode(shared: &Shared, media: &Media) {
    let source: Result<Box<dyn MediaSource>, String> = match media {
        Media::File(path) => File::open(path).map(|f| Box::new(f) as _).map_err(|e| e.to_string()),
        Media::Stream(s) => Ok(Box::new(Reader::new(s.clone(), shared.stop.clone()))),
    };
    // A jump before it is open isn't in a hurry: opening goes on.
    let mut decoder = match source.and_then(Decoder::open) {
        Ok(d) => d,
        Err(_) if shared.lock().closed => return,
        // The jump broke off the opening. From the top, then.
        Err(_) if shared.stop.swap(false, Ordering::Relaxed) => return decode(shared, media),
        Err(e) => {
            // A download that broke off reads as a file that makes no sense. That it did is the better reason.
            let e = match media {
                Media::Stream(s) => s.error().map_or(e, |f| f.to_string()),
                Media::File(_) => e,
            };
            shared.lock().error = Some(e);
            return;
        }
    };
    let ahead = (AHEAD * decoder.rate() as f64) as usize;
    {
        let mut s = shared.lock();
        s.rate = Some(decoder.rate());
        s.seconds = decoder.seconds();
    }
    loop {
        let mut s = shared.lock();
        while !s.closed && s.seek.is_none() && (s.ended || s.error.is_some() || s.frames >= ahead) {
            s = shared.changed.wait(s).unwrap_or_else(|e| e.into_inner());
        }
        if s.closed {
            return;
        }
        let seek = s.seek;
        if seek.is_some() {
            s.error = None;
            shared.stop.store(false, Ordering::Relaxed);
        }
        drop(s);
        let mut result = match seek {
            Some(at) => match decoder.seek(at, media.complete()) {
                Ok(true) => decoder.next(),
                Ok(false) => Ok(None),
                Err(e) => Err(e),
            },
            None => decoder.next(),
        };
        let mut s = shared.lock();
        if s.closed {
            return;
        }
        if s.seek != seek || shared.stop.load(Ordering::Relaxed) {
            continue; // somewhere else already
        }
        s.seek = None;
        match &mut result {
            Ok(Some(c)) => {
                s.frames += c.samples.len() / CH;
                s.rate = Some(decoder.rate());
                s.chunks.push_back(std::mem::take(c));
            }
            Ok(None) => s.ended = true,
            Err(e) => s.error = Some(std::mem::take(e)),
        }
    }
}
