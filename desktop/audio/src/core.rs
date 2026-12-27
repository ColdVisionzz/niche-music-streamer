//! The decks and what happens to their sound, without a device or a clock: commands go in, samples
//! come out, and each event is told when its sample is heard, not when it is made.
use std::collections::VecDeque;

use crate::CH;
use crate::eq::{Eq, Filter};
use crate::resample::Resampler;
use crate::spectrum::Spectrum;
use crate::stretch::Stretch;
use crate::track::{Media, Next, Track};

/// What the page asks for. `deck` and `key` are its own numbers, for a deck and for one load of a song.
pub enum Cmd {
    /// Plays this and nothing else, from `at` seconds into it, once the deck plays.
    Load {
        deck: u32,
        key: u64,
        media: Media,
        at: f64,
    },
    /// Follows the last track, without a gap.
    Chain {
        deck: u32,
        key: u64,
        media: Media,
    },
    /// Drops what follows `key`. If that is playing already, the deck is at its end.
    Unchain {
        deck: u32,
        key: u64,
    },
    /// Goes to `at` in this track, one that waits its turn too. `Gone` when the deck has left it.
    Seek {
        deck: u32,
        key: u64,
        at: f64,
    },
    Play {
        deck: u32,
    },
    Pause {
        deck: u32,
    },
    Volume {
        deck: u32,
        gain: f32,
    },
    /// `pitch`: keep it as it is.
    Speed {
        deck: u32,
        speed: f64,
        pitch: bool,
    },
    Close {
        deck: u32,
    },
    /// The page is gone, and everything it played with it.
    Reset,
    Eq {
        preamp: f64,
        filters: Vec<Filter>,
    },
    Spectrum {
        on: bool,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    /// Its sound is heard from here on, after a start, a jump or a wait.
    Playing {
        deck: u32,
        key: u64,
        at: f64,
    },
    /// It should play and can't: nothing has arrived.
    Waiting {
        deck: u32,
    },
    /// Where it is, a few times a second. Also when the next track has taken over.
    Time {
        deck: u32,
        key: u64,
        at: f64,
    },
    Ended {
        deck: u32,
        key: u64,
    },
    /// Its length, from the file.
    Length {
        deck: u32,
        key: u64,
        seconds: f64,
    },
    /// All of it has arrived.
    Loaded {
        deck: u32,
        key: u64,
    },
    Failed {
        deck: u32,
        key: u64,
        why: String,
    },
    /// A seek asked for a track that isn't in the line any more: it has to be loaded again.
    Gone {
        deck: u32,
        key: u64,
    },
    Spectrum {
        levels: Vec<u8>,
        rate: u32,
    },
}

/// Seconds between two Time events.
const TICK: f64 = 0.2;
/// Seconds to have before sound starts, and before it goes on after it ran dry.
const START: f64 = 0.05;
const AGAIN: f64 = 0.5;
/// Frames a cut is faded over, so it doesn't click.
const FADE: usize = 256;

/// Sound ready to go out, and what it is.
struct Span {
    frames: usize,
    key: u64,
    at: f64,
    /// Seconds of the song per frame.
    step: f64,
}

struct Deck {
    id: u32,
    tracks: VecDeque<Track>,
    playing: bool,
    /// Told to play, but it has nothing.
    waiting: bool,
    /// Sound has come since the last start, jump or wait.
    sounding: bool,
    ran_dry: bool,
    ended: bool,
    gain: f32,
    gain_to: f32,
    speed: f64,
    pitch: bool,
    stretch: Option<(u32, Stretch)>,
    resampler: Resampler,
    out: Vec<f32>,
    spans: VecDeque<Span>,
    /// The last track's end has gone through the filters.
    flushed: bool,
    told: Option<(u64, f64)>,
    told_length: Option<u64>,
}

impl Deck {
    fn new(id: u32) -> Deck {
        Deck {
            id,
            tracks: VecDeque::new(),
            playing: false,
            waiting: false,
            sounding: false,
            ran_dry: false,
            ended: false,
            gain: 1.0,
            gain_to: 1.0,
            speed: 1.0,
            pitch: true,
            stretch: None,
            resampler: Resampler::new(1.0),
            out: Vec::new(),
            spans: VecDeque::new(),
            flushed: false,
            told: None,
            told_length: None,
        }
    }

    /// Forgets the sound under way: what comes next has nothing to do with it.
    fn cut(&mut self) {
        self.out.clear();
        self.spans.clear();
        self.resampler.reset();
        if let Some((_, s)) = &mut self.stretch {
            s.reset();
        }
        self.sounding = false;
        self.ran_dry = false;
        self.ended = false;
        self.flushed = false;
        self.told = None;
    }

    fn filter(&mut self, samples: &[f32], rate: u32, out_rate: u32) {
        let tape = if self.pitch { 1.0 } else { self.speed };
        let stretched;
        let mut input = samples;
        if self.pitch && (self.speed != 1.0 || self.stretch.is_some()) {
            if self.stretch.as_ref().is_none_or(|(r, _)| *r != rate) {
                self.stretch = Some((rate, Stretch::new(rate)));
            }
            let mut out = Vec::new();
            if let Some((_, s)) = &mut self.stretch {
                s.set_speed(self.speed, &mut out);
                s.push(samples, &mut out);
            }
            stretched = out;
            input = &stretched;
        }
        self.resampler.retune(rate as f64 * tape / out_rate as f64, &mut self.out);
        self.resampler.push(input, &mut self.out);
    }

    /// The very end: what the filters still hold.
    fn flush(&mut self) {
        if let Some((_, s)) = &mut self.stretch {
            let mut rest = Vec::new();
            s.flush(&mut rest);
            self.resampler.push(&rest, &mut self.out);
        }
        self.resampler.flush(&mut self.out);
        self.flushed = true;
    }

    /// Adds `frames` of its sound to `mix`.
    fn render(&mut self, mix: &mut [f32], out_rate: u32, frame: u64, marks: &mut VecDeque<(u64, Event)>) {
        let frames = mix.len() / CH;
        let id = self.id;
        if !self.playing || self.ended {
            return;
        }
        if !self.sounding && self.out.is_empty() {
            let need = if self.ran_dry { AGAIN } else { START };
            if self.tracks.front().is_none_or(|t| t.ready() < need) {
                if !self.waiting {
                    self.waiting = true;
                    marks.push_back((frame, Event::Waiting { deck: id }));
                }
                return;
            }
        }
        while self.out.len() < frames * CH && !self.flushed {
            let Some(track) = self.tracks.front_mut() else { break };
            let key = track.key;
            match track.take() {
                Next::Chunk(c, rate) => {
                    let before = self.out.len();
                    self.filter(&c.samples, rate, out_rate);
                    let made = (self.out.len() - before) / CH;
                    if made > 0 {
                        // Counted back from the end of what went in, less what the stretch holds back.
                        let step = self.speed / out_rate as f64;
                        let at = match &self.stretch {
                            Some((_, s)) if self.pitch && self.speed != 1.0 => {
                                c.at + ((c.samples.len() / CH) as f64 - s.waiting()) / rate as f64 - made as f64 * step
                            }
                            _ => c.at,
                        };
                        self.spans.push_back(Span { frames: made, key, at: at.max(0.0), step });
                    }
                }
                Next::Wait => break,
                Next::End if self.tracks.len() > 1 => {
                    self.tracks.pop_front(); // and on in the same breath
                }
                Next::End => {
                    let before = self.out.len();
                    self.flush();
                    let made = (self.out.len() - before) / CH;
                    if let Some(s) = self.spans.back_mut() {
                        s.frames += made;
                    }
                }
            }
        }
        let n = frames.min(self.out.len() / CH);
        if n > 0 {
            for (i, (m, s)) in mix.chunks_exact_mut(CH).zip(self.out.chunks_exact(CH)).take(n).enumerate() {
                // A step in the volume over one block is too short to hear as one.
                let g = self.gain + (self.gain_to - self.gain) * (i + 1) as f32 / n as f32;
                m[0] += s[0] * g;
                m[1] += s[1] * g;
            }
            self.gain = self.gain_to;
            self.out.drain(..n * CH);
            self.heard(n, frame, marks);
        }
        if n < frames {
            if self.flushed {
                self.ended = true;
                self.sounding = false;
                if let Some(t) = self.tracks.front() {
                    marks.push_back((frame + n as u64, Event::Ended { deck: id, key: t.key }));
                }
            } else if self.sounding {
                self.sounding = false;
                self.ran_dry = true;
                self.waiting = true;
                marks.push_back((frame + n as u64, Event::Waiting { deck: id }));
            }
        }
    }

    /// `n` frames of the spans have gone out from `frame` on.
    fn heard(&mut self, mut n: usize, mut frame: u64, marks: &mut VecDeque<(u64, Event)>) {
        let deck = self.id;
        while n > 0 {
            let Some(s) = self.spans.front_mut() else { return };
            let (key, at) = (s.key, s.at);
            let used = n.min(s.frames);
            s.at += used as f64 * s.step;
            s.frames -= used;
            if s.frames == 0 {
                self.spans.pop_front();
            }
            if !self.sounding {
                self.sounding = true;
                self.waiting = false;
                self.told = Some((key, at));
                marks.push_back((frame, Event::Playing { deck, key, at }));
            } else if self.told.is_none_or(|(k, t)| k != key || (at - t).abs() >= TICK) {
                self.told = Some((key, at));
                marks.push_back((frame, Event::Time { deck, key, at }));
            }
            n -= used;
            frame += used as u64;
        }
    }

    /// What the listener hears last before a cut: a few milliseconds, going down.
    fn fade(&mut self, tail: &mut Vec<f32>) {
        if !self.playing || self.ended {
            return;
        }
        let n = FADE.min(self.out.len() / CH);
        if tail.len() < n * CH {
            tail.resize(n * CH, 0.0);
        }
        for (i, s) in self.out[..n * CH].iter().enumerate() {
            tail[i] += s * self.gain * (1.0 - (i / CH) as f32 / n as f32);
        }
    }
}

pub struct Core {
    rate: u32,
    decks: Vec<Deck>,
    eq: Eq,
    spectrum: Option<Spectrum>,
    /// Ends of what was cut off, still to go out.
    tail: Vec<f32>,
    /// Frames made since the output began.
    frame: u64,
    marks: VecDeque<(u64, Event)>,
}

impl Core {
    pub fn new(rate: u32) -> Core {
        Core { rate, decks: Vec::new(), eq: Eq::new(rate), spectrum: None, tail: Vec::new(), frame: 0, marks: VecDeque::new() }
    }

    /// Another device: its rate, and its frames count from 0. What was made for the last one is lost.
    pub fn restart(&mut self, rate: u32, tell: &mut dyn FnMut(Event)) {
        for (_, e) in self.marks.drain(..) {
            tell(e);
        }
        self.frame = 0;
        if rate != self.rate {
            self.rate = rate;
            self.eq.set_rate(rate);
            for d in &mut self.decks {
                // A few milliseconds go with it.
                d.out.clear();
                d.spans.clear();
                d.resampler.reset();
            }
        }
    }

    fn deck(&mut self, id: u32) -> &mut Deck {
        let i = self.decks.iter().position(|d| d.id == id).unwrap_or_else(|| {
            self.decks.push(Deck::new(id));
            self.decks.len() - 1
        });
        &mut self.decks[i]
    }

    /// Fades the deck out and clears it; events of what was cut must not come after those of what follows.
    fn cut(&mut self, id: u32) {
        let mut tail = std::mem::take(&mut self.tail);
        let d = self.deck(id);
        d.fade(&mut tail);
        d.cut();
        self.tail = tail;
        self.marks.retain(
            |(_, e)| !matches!(e, Event::Playing { deck, .. } | Event::Waiting { deck } | Event::Time { deck, .. } | Event::Ended { deck, .. } if *deck == id),
        );
    }

    pub fn apply(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Load { deck, key, media, at } => {
                self.cut(deck);
                let d = self.deck(deck);
                d.tracks.clear();
                d.tracks.push_back(Track::new(key, media, at));
                d.playing = false;
                d.waiting = false;
            }
            Cmd::Chain { deck, key, media } => {
                let d = self.deck(deck);
                if d.tracks.is_empty() {
                    return;
                }
                d.tracks.push_back(Track::new(key, media, 0.0));
                // In the last moment before the end: all of the last track is out already, so it goes right on.
                // After it, the page hears `Ended` and comes for this one itself.
                d.flushed = d.ended;
            }
            Cmd::Unchain { deck, key } => {
                let d = self.deck(deck);
                match d.tracks.iter().position(|t| t.key == key) {
                    // Some of the next one may be in the filters already. That is a moment ago for the listener: cut there.
                    Some(i) if !d.spans.iter().any(|s| s.key != key) => d.tracks.truncate(i + 1),
                    Some(i) => {
                        d.tracks.truncate(i + 1);
                        d.out.truncate(d.spans.iter().take_while(|s| s.key == key).map(|s| s.frames * CH).sum());
                        d.spans.retain(|s| s.key == key);
                    }
                    None => {
                        self.cut(deck);
                        let d = self.deck(deck);
                        d.tracks.clear();
                        d.ended = true;
                    }
                }
            }
            Cmd::Seek { deck, key, at } => {
                if !self.deck(deck).tracks.iter().any(|t| t.key == key) {
                    self.marks.push_front((0, Event::Gone { deck, key }));
                    return;
                }
                self.cut(deck);
                let d = self.deck(deck);
                while d.tracks.front().is_some_and(|t| t.key != key) {
                    d.tracks.pop_front();
                }
                if let Some(t) = d.tracks.front_mut() {
                    t.seek(at);
                }
            }
            Cmd::Play { deck } => {
                let d = self.deck(deck);
                if !d.playing {
                    d.playing = true;
                    d.sounding = false; // say so when it is heard
                    d.gain = 0.0;
                }
            }
            Cmd::Pause { deck } => {
                let mut tail = std::mem::take(&mut self.tail);
                let d = self.deck(deck);
                d.fade(&mut tail);
                d.playing = false;
                d.waiting = false;
                self.tail = tail;
            }
            Cmd::Volume { deck, gain } => self.deck(deck).gain_to = gain.clamp(0.0, 1.0),
            Cmd::Speed { deck, speed, pitch } => {
                let d = self.deck(deck);
                d.speed = speed.clamp(0.25, 4.0);
                d.pitch = pitch;
            }
            Cmd::Close { deck } => {
                self.cut(deck);
                self.decks.retain(|d| d.id != deck);
            }
            Cmd::Reset => {
                self.decks.clear();
                self.marks.clear();
                self.spectrum = None;
            }
            Cmd::Eq { preamp, filters } => self.eq.set(preamp, &filters),
            Cmd::Spectrum { on } => {
                if on != self.spectrum.is_some() {
                    self.spectrum = on.then(Spectrum::new);
                }
            }
        }
    }

    /// Fills a block of interleaved stereo.
    pub fn render(&mut self, block: &mut [f32]) {
        block.fill(0.0);
        for d in &mut self.decks {
            d.render(block, self.rate, self.frame, &mut self.marks);
        }
        if !self.tail.is_empty() {
            let n = self.tail.len().min(block.len());
            for (b, t) in block.iter_mut().zip(self.tail.drain(..n)) {
                *b += t;
            }
        }
        self.eq.run(block);
        self.frame += (block.len() / CH) as u64;
        let sound = self.decks.iter().any(|d| d.playing && !d.ended);
        if sound && let Some(levels) = self.spectrum.as_mut().and_then(|s| s.hear(block, self.rate)) {
            self.marks.push_back((self.frame, Event::Spectrum { levels, rate: self.rate }));
        }
    }

    /// Tells what has been heard by frame `heard`, and what has come in.
    pub fn tell(&mut self, heard: u64, tell: &mut dyn FnMut(Event)) {
        // Decks put theirs in one after the other: in the order of time only within a block or two.
        self.marks.make_contiguous().sort_by_key(|(at, _)| *at);
        while self.marks.front().is_some_and(|(at, _)| *at <= heard) {
            if let Some((_, e)) = self.marks.pop_front() {
                tell(e);
            }
        }
        for d in &mut self.decks {
            let deck = d.id;
            let mut failed = None;
            for (i, t) in d.tracks.iter_mut().enumerate() {
                let key = t.key;
                if d.told_length.is_none_or(|k| k < key)
                    && let Some(seconds) = t.seconds()
                {
                    d.told_length = Some(key);
                    tell(Event::Length { deck, key, seconds });
                }
                if !t.told_loaded && t.loaded() {
                    t.told_loaded = true;
                    tell(Event::Loaded { deck, key });
                }
                if let Some(why) = t.error()
                    && !t.told_error
                    // One that broke off plays to its end first.
                    && (i > 0 || t.ready() == 0.0)
                {
                    t.told_error = true;
                    failed = Some(i);
                    tell(Event::Failed { deck, key, why });
                }
            }
            // One that can't follow is taken out of the line, and those behind it.
            if let Some(i) = failed.filter(|i| *i > 0) {
                d.tracks.truncate(i);
            }
        }
    }

    /// Something plays, or there is still something to be heard or told.
    pub fn busy(&self) -> bool {
        !self.marks.is_empty() || !self.tail.is_empty() || self.decks.iter().any(|d| d.playing && !d.ended)
    }

    /// Something is on its way that the page wants to hear about.
    pub fn expects(&self) -> bool {
        self.decks.iter().any(|d| d.tracks.iter().any(|t| !t.told_loaded && !t.told_error))
    }
}
