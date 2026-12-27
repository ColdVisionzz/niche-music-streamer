//! The engine without a device: what comes out is compared with the tone that went in.
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::core::{Cmd, Core, Event};
use crate::eq::{Filter, Shape};
use crate::stream::{Body, Fetch, FetchError, Reader, Stream};
use crate::track::Media;

/// Frames in each half of the tone (fixtures/make.sh).
const HALF: usize = 45001;
const TONE: f64 = 441.0;

fn path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures").join(name)
}
fn file(name: &str) -> Media {
    Media::File(path(name))
}

struct Player {
    core: Core,
    out: Vec<f32>,
    events: Vec<(usize, Event)>,
}

impl Player {
    fn new(rate: u32) -> Player {
        Player { core: Core::new(rate), out: Vec::new(), events: Vec::new() }
    }
    fn send(&mut self, cmd: Cmd) -> &mut Self {
        self.core.apply(cmd);
        self
    }
    fn load(&mut self, names: &[&str]) -> &mut Self {
        for (i, n) in names.iter().enumerate() {
            let (key, media) = (i as u64 + 1, file(n));
            self.send(if i == 0 { Cmd::Load { deck: 0, key, media, at: 0.0 } } else { Cmd::Chain { deck: 0, key, media } });
        }
        self.settle();
        self.send(Cmd::Play { deck: 0 })
    }
    /// Lets the decoders get ahead, as they are in life.
    fn settle(&mut self) {
        std::thread::sleep(Duration::from_millis(120));
    }
    fn block(&mut self) {
        let mut b = [0.0; 512];
        self.core.render(&mut b);
        self.out.extend(b);
        let at = self.out.len() / 2;
        let events = &mut self.events;
        self.core.tell(at as u64, &mut |e| events.push((at, e)));
    }
    fn frames(&mut self, n: usize) -> &mut Self {
        let end = self.out.len() / 2 + n;
        while self.out.len() / 2 < end {
            self.block();
        }
        self
    }
    /// To the end; the frames of sound there were.
    fn finish(&mut self) -> usize {
        let start = Instant::now();
        while !self.events.iter().any(|(_, e)| matches!(e, Event::Ended { .. } | Event::Failed { .. })) {
            assert!(start.elapsed() < Duration::from_secs(20), "it never ends: {:?}", self.events);
            self.block();
        }
        self.out.chunks_exact(2).rposition(|f| f[0].abs() > 1e-4).map_or(0, |i| i + 1)
    }
    fn left(&self) -> Vec<f64> {
        self.out.chunks_exact(2).map(|f| f[0] as f64).collect()
    }
}

/// How far `x` is from a steady tone of `freq` Hz, and the tone's strength and phase (in radians, at x[0]).
fn against(x: &[f64], freq: f64, rate: f64) -> (f64, f64, f64) {
    let w = std::f64::consts::TAU * freq / rate;
    let n = x.len() as f64;
    let (mut s, mut c) = (0.0, 0.0);
    for (i, v) in x.iter().enumerate() {
        s += v * (w * i as f64).sin() * 2.0 / n;
        c += v * (w * i as f64).cos() * 2.0 / n;
    }
    let worst = x.iter().enumerate().map(|(i, v)| (v - s * (w * i as f64).sin() - c * (w * i as f64).cos()).abs()).fold(0.0, f64::max);
    (worst, s.hypot(c), c.atan2(s))
}

/// 100 periods of the tone around frame `at`: whole ones, so `against` measures them exactly.
fn around(x: &[f64], at: usize, rate: usize) -> &[f64] {
    let n = 100 * rate / TONE as usize;
    &x[at - n / 2..at - n / 2 + n]
}

#[test]
fn flac_joins_to_the_sample() {
    let mut p = Player::new(44100);
    let n = p.load(&["a.flac", "b.flac"]).finish();
    assert!((2 * HALF - 3..=2 * HALF).contains(&n), "{n} frames");
    let (worst, ..) = against(around(&p.left(), HALF, 44100), TONE, 44100.0);
    assert!(worst < 1e-3, "off by {worst} at the seam");
}

#[test]
fn mp3_joins_to_the_sample() {
    let mut p = Player::new(44100);
    let n = p.load(&["a.mp3", "b.mp3"]).finish();
    assert!((2 * HALF - 3..=2 * HALF).contains(&n), "{n} frames");
    // An encoder doesn't know what was before the cut, so it isn't perfect there; a gap would be off by 0.5.
    let (worst, ..) = against(around(&p.left(), HALF, 44100), TONE, 44100.0);
    assert!(worst < 0.05, "off by {worst} at the seam");
}

#[test]
fn another_sample_rate_keeps_the_join() {
    let mut p = Player::new(48000);
    let n = p.load(&["a.flac", "b.flac"]).finish();
    let want = (2 * HALF * 480).div_ceil(441);
    assert!(n.abs_diff(want) <= 3, "{n} frames, not {want}");
    let x = p.left();
    for at in [20000, HALF * 480 / 441, 70000] {
        // 48000 / 441 isn't whole: 147 periods are 16000 frames.
        let (worst, size, _) = against(&x[at - 8000..at + 8000], TONE, 48000.0);
        assert!(worst < 1e-3 && (size - 0.5).abs() < 1e-3, "off by {worst}, {size} loud at {at}");
    }
}

#[test]
fn files_of_two_kinds_follow_each_other() {
    let mut p = Player::new(44100);
    let n = p.load(&["a.flac", "mono48.flac", "a.opus", "a.m4a", "vbr.mp3"]).finish();
    // The AAC in an m4a has its encoder's padding still on it: up to three frames of 1024.
    assert!((5 * HALF - 200..5 * HALF + 3200).contains(&n), "{n} frames, not {}", 5 * HALF);
    let keys: Vec<u64> = p
        .events
        .iter()
        .filter_map(|(_, e)| match e {
            Event::Playing { key, .. } | Event::Time { key, .. } => Some(*key),
            _ => None,
        })
        .collect();
    assert!(keys.is_sorted() && (1..=5).all(|k| keys.contains(&k)), "{keys:?}");
    assert!(!p.events.iter().any(|(_, e)| matches!(e, Event::Waiting { .. })), "it waited: {:?}", p.events);
}

#[test]
fn an_mp3_that_does_not_tell_its_length_is_not_cut() {
    let n = Player::new(44100).load(&["untagged.mp3"]).finish();
    assert!(n >= HALF, "{n} frames");
}

#[test]
fn events_come_when_they_are_heard() {
    let mut p = Player::new(44100);
    p.load(&["a.flac", "b.flac"]).finish();
    let at = |want: &dyn Fn(&Event) -> bool| p.events.iter().find(|(_, e)| want(e)).map(|(at, _)| *at);
    assert_eq!(at(&|e| matches!(e, Event::Playing { key: 1, at, .. } if *at == 0.0)), Some(256));
    let next = at(&|e| matches!(e, Event::Time { key: 2, at, .. } if *at < 0.01)).expect("the second begins");
    assert!((HALF..HALF + 512).contains(&next), "told at {next}");
    let end = at(&|e| matches!(e, Event::Ended { key: 2, .. })).expect("the end");
    assert!((2 * HALF..2 * HALF + 512).contains(&end), "ended at {end}");
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Length { key: 1, seconds, .. } if (seconds - HALF as f64 / 44100.0).abs() < 1e-6)));
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Loaded { key: 2, .. })));
}

#[test]
fn a_jump_lands_on_the_sample() {
    for name in ["a.flac", "a.mp3", "vbr.mp3"] {
        let mut p = Player::new(44100);
        p.load(&[name]).frames(3000);
        p.send(Cmd::Seek { deck: 0, key: 1, at: 0.5 }).settle();
        let from = p.out.len() / 2;
        p.frames(12000);
        let x = &p.left()[from + 1000..from + 11000];
        let (worst, _, phase) = against(x, TONE, 44100.0);
        assert!(worst < 0.02, "{name}: off by {worst}");
        // 0.5 s and 1000 frames into the tone: 230.5 periods.
        let want = std::f64::consts::TAU * TONE * (0.5 + 1000.0 / 44100.0);
        let off = (phase - want).rem_euclid(std::f64::consts::TAU);
        let off = off.min(std::f64::consts::TAU - off) / std::f64::consts::TAU * 100.0;
        assert!(off < 0.1, "{name}: {off} samples away");
        assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Playing { at, .. } if (at - 0.5).abs() < 1e-4)), "{name}: {:?}", p.events);
    }
}

#[test]
fn a_jump_past_the_end_ends() {
    let mut p = Player::new(44100);
    p.load(&["a.mp3"]).frames(1000);
    p.send(Cmd::Seek { deck: 0, key: 1, at: 30.0 });
    p.finish();
    assert!(matches!(p.events.last(), Some((_, Event::Ended { key: 1, .. }))));
    // And from there back to the top.
    p.events.clear();
    p.send(Cmd::Seek { deck: 0, key: 1, at: 0.0 }).settle();
    let n = p.out.len() / 2;
    assert!(p.finish() - n >= HALF - 3);
}

#[test]
fn next_goes_to_the_one_that_waits() {
    let mut p = Player::new(44100);
    p.load(&["a.flac", "b.flac"]).frames(5000);
    p.send(Cmd::Seek { deck: 0, key: 2, at: 0.0 });
    let from = p.out.len() / 2;
    let n = p.finish() - from;
    assert!(n.abs_diff(HALF) < 4, "{n} frames");
}

#[test]
fn unchained_it_ends_after_the_first() {
    let mut p = Player::new(44100);
    p.load(&["a.flac", "b.flac"]).frames(20000);
    p.send(Cmd::Unchain { deck: 0, key: 1 });
    let n = p.finish();
    assert!(n.abs_diff(HALF) < 4, "{n} frames");
    // Told too late, with the second one on: it stops there.
    let mut p = Player::new(44100);
    p.load(&["a.flac", "b.flac"]).frames(HALF + 1000);
    p.send(Cmd::Unchain { deck: 0, key: 1 });
    p.frames(3000);
    assert!(p.left()[HALF + 2000..].iter().all(|s| *s == 0.0));
}

#[test]
fn chained_in_the_last_moment_it_still_joins() {
    let mut p = Player::new(44100);
    p.load(&["a.flac"]).frames(HALF - 300);
    p.send(Cmd::Chain { deck: 0, key: 2, media: file("b.flac") }).settle();
    let n = p.finish();
    assert!(n.abs_diff(2 * HALF) < 4, "{n} frames");
}

#[test]
fn pause_is_silent_and_goes_on_where_it_was() {
    let mut p = Player::new(44100);
    p.load(&["a.flac"]).frames(10000);
    p.send(Cmd::Pause { deck: 0 }).frames(1000);
    let quiet = p.left()[p.out.len() / 2 - 500..].iter().all(|s| *s == 0.0);
    assert!(quiet && !p.core.busy());
    p.events.clear();
    p.send(Cmd::Play { deck: 0 }).frames(1000);
    let Some((_, Event::Playing { at, .. })) = p.events.first() else { panic!("{:?}", p.events) };
    assert!((at - 10000.0 / 44100.0).abs() < 0.02, "at {at}");
}

#[test]
fn speed_keeps_the_pitch_or_takes_it_along() {
    for (speed, pitch, freq) in [(1.5, true, TONE), (0.7, true, TONE), (1.5, false, TONE * 1.5), (0.5, false, TONE * 0.5)] {
        let mut p = Player::new(44100);
        p.send(Cmd::Speed { deck: 0, speed, pitch }).load(&["a.flac"]);
        let n = p.finish() as f64;
        let want = HALF as f64 / speed;
        assert!((n - want).abs() < 2500.0, "{speed}: {n} frames, not {want}");
        let x = &p.left()[8000..18000];
        let (worst, size, _) = against(x, freq, 44100.0);
        assert!((size - 0.5).abs() < 0.03 && worst < 0.1, "{speed} {pitch}: {size} loud, off by {worst}");
        // The clock is the song's.
        let last = p
            .events
            .iter()
            .rev()
            .find_map(|(_, e)| match e {
                Event::Time { at, .. } => Some(*at),
                _ => None,
            })
            .unwrap();
        assert!((0.7..1.03).contains(&last), "{speed}: last told {last}");
    }
}

#[test]
fn the_equalizer_does_what_its_curve_says() {
    // A shelf's and a peak's gain at their own frequency: half of it in dB, and all of it.
    for (shape, gain, want) in [(Shape::Peaking, 6.0, 6.0), (Shape::Peaking, -12.0, -12.0), (Shape::LowShelf, 8.0, 4.0), (Shape::HighShelf, -8.0, -4.0)] {
        let mut p = Player::new(44100);
        p.send(Cmd::Eq { preamp: -3.0, filters: vec![Filter { shape, freq: TONE, gain, q: 1.0 }] });
        p.load(&["a.flac"]).finish();
        let (_, size, _) = against(&p.left()[20000..30000], TONE, 44100.0);
        let db = 20.0 * (size / 0.5).log10();
        assert!((db - want + 3.0).abs() < 0.02, "{shape:?} {gain}: {db} dB");
    }
}

#[test]
fn the_spectrum_peaks_at_the_tone() {
    let mut p = Player::new(44100);
    p.send(Cmd::Spectrum { on: true }).load(&["a.flac"]).finish();
    let all: Vec<&Vec<u8>> = p
        .events
        .iter()
        .filter_map(|(_, e)| match e {
            Event::Spectrum { levels, .. } => Some(levels),
            _ => None,
        })
        .collect();
    assert!((28..=32).contains(&all.len()), "{} in a second", all.len());
    // 441 Hz is bin 20.5; around it the scale is at its top.
    assert!(all[20][20] == 255 && all[20][21] == 255 && all[20][40] < 60 && all[20][800] < 10, "{:?}", all[20]);
}

#[test]
fn what_is_no_music_fails() {
    let mut p = Player::new(44100);
    p.send(Cmd::Load { deck: 0, key: 7, media: Media::File(path("make.sh")), at: 0.0 }).send(Cmd::Play { deck: 0 });
    p.finish();
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Failed { key: 7, .. })), "{:?}", p.events);
    let mut p = Player::new(44100);
    p.load(&["a.flac", "nothing.flac"]).frames(HALF + 1000);
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Failed { key: 2, .. })));
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Ended { key: 1, .. })));
}

// --- over a connection ---

/// A server with one file: slow, and it hangs up after `cut` bytes of each answer.
struct Server {
    data: Vec<u8>,
    asked: Mutex<Vec<(u64, Option<u64>)>>,
    cut: usize,
    pause: Duration,
    fail: AtomicUsize,
}
struct Slow(Vec<u8>, usize, Duration, usize);
impl Read for Slow {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        std::thread::sleep(self.2);
        if self.3 == 0 {
            return Err(std::io::Error::other("hung up"));
        }
        let n = out.len().min(4096).min(self.0.len() - self.1).min(self.3);
        out[..n].copy_from_slice(&self.0[self.1..self.1 + n]);
        self.1 += n;
        self.3 -= n;
        Ok(n)
    }
}
impl Fetch for Server {
    fn open(&self, from: u64, to: Option<u64>) -> Result<Body, FetchError> {
        self.asked.lock().unwrap().push((from, to));
        if self.fail.try_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_sub(1)).is_ok() {
            return Err(FetchError::Refused("no".into()));
        }
        let end = to.map_or(self.data.len(), |t| self.data.len().min(t as usize));
        Ok(Body { total: Some(self.data.len() as u64), bytes: Box::new(Slow(self.data[from as usize..end].to_vec(), 0, self.pause, self.cut)) })
    }
}
fn server(size: usize, cut: usize, pause: u64) -> Arc<Server> {
    Arc::new(Server {
        data: (0..size).map(|i| (i * 7 + i / 251) as u8).collect(),
        asked: Mutex::default(),
        cut,
        pause: Duration::from_micros(pause),
        fail: AtomicUsize::new(0),
    })
}
fn until(what: &str, f: impl Fn() -> bool) {
    let start = Instant::now();
    while !f() {
        assert!(start.elapsed() < Duration::from_secs(10), "never: {what}");
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn a_broken_connection_is_picked_up_where_it_was() {
    let s = server(300_000, 100_000, 0);
    let stream = Stream::open(s.clone(), true);
    let mut all = Vec::new();
    Reader::new(stream.clone(), Arc::default()).read_to_end(&mut all).unwrap();
    assert!(all == s.data);
    until("complete", || stream.complete());
    let asked = s.asked.lock().unwrap();
    assert_eq!(asked.iter().map(|a| a.0).collect::<Vec<_>>(), [0, 100_000, 200_000]);
}

#[test]
fn a_far_read_moves_the_download_and_the_gap_is_filled_later() {
    use std::io::{Seek, SeekFrom};
    let s = server(4_000_000, usize::MAX, 100);
    let stream = Stream::open(s.clone(), true);
    let mut r = Reader::new(stream.clone(), Arc::default());
    let mut some = [0; 1000];
    r.read_exact(&mut some).unwrap();
    r.seek(SeekFrom::Start(3_000_000)).unwrap();
    r.read_exact(&mut some).unwrap();
    assert!(some == s.data[3_000_000..3_001_000]);
    assert!(!stream.complete());
    until("complete", || stream.complete());
    let mut all = Vec::new();
    r.seek(SeekFrom::Start(0)).unwrap();
    r.read_to_end(&mut all).unwrap();
    assert!(all == s.data);
    let asked = s.asked.lock().unwrap();
    assert_eq!((asked.len(), asked[1].0), (3, 3_000_000), "{asked:?}");
}

#[test]
fn only_the_head_until_it_is_played() {
    let s = server(1_000_000, usize::MAX, 0);
    let stream = Stream::open(s.clone(), false);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(*s.asked.lock().unwrap(), [(0, Some(65536))]);
    let mut all = Vec::new();
    Reader::new(stream, Arc::default()).read_to_end(&mut all).unwrap();
    assert!(all == s.data);
    assert_eq!(*s.asked.lock().unwrap(), [(0, Some(65536)), (65536, None)]);
}

#[test]
fn a_read_that_waits_can_be_broken_off_and_a_refusal_is_told() {
    let s = server(1_000_000, usize::MAX, 1_000_000);
    let stop = Arc::new(AtomicBool::new(false));
    let mut r = Reader::new(Stream::open(s, true), stop.clone());
    let t = std::thread::spawn(move || r.read(&mut [0; 10]));
    std::thread::sleep(Duration::from_millis(20));
    stop.store(true, Ordering::Relaxed);
    assert!(t.join().unwrap().is_err());

    let s = server(1000, usize::MAX, 0);
    s.fail.store(1, Ordering::Relaxed);
    let stream = Stream::open(s, true);
    until("refused", || stream.error() == Some(FetchError::Refused("no".into())));
}

#[test]
fn a_song_plays_while_it_comes_in() {
    let mut s = Arc::into_inner(server(0, usize::MAX, 300)).unwrap();
    s.data = std::fs::read(path("a.flac")).unwrap();
    let mut p = Player::new(44100);
    p.send(Cmd::Load { deck: 0, key: 1, media: Media::Stream(Stream::open(Arc::new(s), true)), at: 0.4 }).send(Cmd::Play { deck: 0 });
    let start = Instant::now();
    while !p.events.iter().any(|(_, e)| matches!(e, Event::Playing { .. })) {
        assert!(start.elapsed() < Duration::from_secs(5), "{:?}", p.events);
        p.block();
        std::thread::sleep(Duration::from_millis(3));
    }
    assert!(matches!(p.events[0], (_, Event::Waiting { .. })), "{:?}", p.events);
    assert!(p.events.iter().any(|(_, e)| matches!(e, Event::Playing { at, .. } if (at - 0.4).abs() < 1e-3)), "{:?}", p.events);
}

#[test]
fn a_jump_in_a_song_it_has_left_is_told() {
    let mut p = Player::new(44100);
    p.load(&["a.flac", "b.flac"]).frames(HALF + 5000);
    p.send(Cmd::Seek { deck: 0, key: 1, at: 0.2 }).frames(256);
    assert!(p.events.iter().any(|(_, e)| *e == Event::Gone { deck: 0, key: 1 }), "{:?}", p.events);
}
