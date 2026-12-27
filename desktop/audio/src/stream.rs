//! A file that is still on its way: bytes come in on a thread of their own, a decoder reads them
//! through [`Reader`] and waits for those that aren't here. A read far from where the download is
//! moves the download there; the holes that leaves are filled at the end, so every song that plays
//! for long enough ends up here whole.
// the whole song is held in memory: about 10 MB for an MP3, a few hundred for an hour of hi-res FLAC.
use std::io::{self, Read, Seek, SeekFrom};
use std::ops::Range;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use symphonia::core::io::MediaSource;

/// What a request for a part of the file answers with.
pub struct Body {
    /// Bytes in the whole file, when the server says.
    pub total: Option<u64>,
    pub bytes: Box<dyn Read + Send>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum FetchError {
    /// Asking again won't help: the server said no.
    Refused(String),
    /// The connection.
    Broken(String),
}
impl std::fmt::Display for FetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (FetchError::Refused(why) | FetchError::Broken(why)) = self;
        f.write_str(why)
    }
}

/// Where the bytes come from. `to` is exclusive; None is up to the end.
pub trait Fetch: Send + Sync {
    fn open(&self, from: u64, to: Option<u64>) -> Result<Body, FetchError>;
}

/// Fetched ahead of a song that may be played next.
const HEAD: usize = 64 * 1024;
/// A read this far ahead of the download waits for it; further, and the download moves there.
const NEAR: usize = 256 * 1024;
/// Pauses between tries on a broken connection. The music goes on from what is here meanwhile.
const RETRIES: [u64; 5] = [250, 500, 1000, 2000, 4000];

#[derive(Default)]
struct State {
    buf: Vec<u8>,
    /// None until the first answer; then the size, if known.
    total: Option<Option<u64>>,
    /// What is here: sorted, never touching.
    have: Vec<Range<usize>>,
    /// Where a reader waits.
    want: Option<usize>,
    /// Someone plays it: fetch all of it, not just the head.
    wanted: bool,
    complete: bool,
    error: Option<FetchError>,
    closed: bool,
}

impl State {
    /// The end of the run of bytes that `at` is in.
    fn end_from(&self, at: usize) -> Option<usize> {
        self.have.iter().find(|r| r.contains(&at)).map(|r| r.end)
    }

    fn add(&mut self, new: Range<usize>) {
        let (mut start, mut end) = (new.start, new.end);
        self.have.retain(|r| {
            let apart = r.end < start || r.start > end;
            if !apart {
                start = start.min(r.start);
                end = end.max(r.end);
            }
            apart
        });
        let i = self.have.partition_point(|r| r.start < start);
        self.have.insert(i, start..end);
    }

    /// The first gap at or after `from`, or before it when there is none.
    fn hole(&self, from: usize) -> Option<usize> {
        let size = self.total.flatten().map_or(usize::MAX, |t| t as usize);
        let after = self.end_from(from).unwrap_or(from);
        if after < size {
            return Some(after);
        }
        let first = self.end_from(0).unwrap_or(0);
        (first < size).then_some(first)
    }
}

pub struct Stream {
    state: Mutex<State>,
    /// Woken by every change, for readers and for the download.
    changed: Condvar,
}

impl Stream {
    /// Starts fetching: all of it, or with `wanted` false the first bytes until somebody reads on.
    pub fn open(fetch: Arc<dyn Fetch>, wanted: bool) -> Arc<Stream> {
        let s = Arc::new(Stream { state: Mutex::new(State { wanted, ..State::default() }), changed: Condvar::new() });
        let own = Arc::downgrade(&s);
        thread::Builder::new()
            .name("niche-fetch".into())
            .spawn(move || {
                let mut at = 0;
                let mut tries = 0;
                // Only a weak hold between requests: a song nobody has any more stops coming in.
                while let Some(s) = own.upgrade() {
                    match s.fetch(&*fetch, at, &mut tries) {
                        Some(next) => at = next,
                        None => return,
                    }
                }
            })
            .expect("a thread");
        s
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// All of it is here.
    pub fn complete(&self) -> bool {
        self.lock().complete
    }

    /// It broke off for good.
    pub fn error(&self) -> Option<FetchError> {
        self.lock().error.clone()
    }

    /// Fetch the rest, too.
    pub fn want(&self) {
        self.lock().wanted = true;
        self.changed.notify_all();
    }

    /// Stops the download, and every read of it.
    pub fn close(&self) {
        self.lock().closed = true;
        self.changed.notify_all();
    }

    /// One request, from the first gap after `at`. The place to go on from, or None when there is nothing left to do.
    fn fetch(&self, fetch: &dyn Fetch, at: usize, tries: &mut usize) -> Option<usize> {
        let (from, to) = {
            let mut s = self.lock();
            loop {
                if s.closed {
                    return None;
                }
                if s.wanted || s.end_from(0).unwrap_or(0) < HEAD.min(s.total.flatten().map_or(HEAD, |t| t as usize)) {
                    break;
                }
                // Not for ever: the thread must see that nobody holds the stream any more.
                let (guard, waited) = self.changed.wait_timeout(s, Duration::from_millis(500)).unwrap_or_else(|e| e.into_inner());
                s = guard;
                if waited.timed_out() {
                    return Some(at);
                }
            }
            let at = s.want.unwrap_or(at);
            let Some(from) = s.hole(at) else {
                s.complete = true;
                drop(s);
                self.changed.notify_all();
                return None;
            };
            (from, (!s.wanted).then_some(HEAD))
        };
        let result = fetch.open(from as u64, to.map(|t| t as u64)).map_err(|e| (e, false)).and_then(|body| self.take(body, from, to));
        match result {
            Ok(next) => {
                *tries = 0;
                Some(next)
            }
            Err((FetchError::Broken(_), got)) if got || *tries < RETRIES.len() => {
                if got {
                    *tries = 0;
                }
                let pause = Duration::from_millis(RETRIES[*tries]);
                *tries += 1;
                let s = self.lock();
                let _ = self.changed.wait_timeout_while(s, pause, |s| !s.closed);
                Some(from)
            }
            Err((err, _)) => {
                self.lock().error = Some(err);
                self.changed.notify_all();
                None
            }
        }
    }

    /// Takes in a body that starts at `from`. An error says whether anything came before it.
    fn take(&self, mut body: Body, from: usize, to: Option<usize>) -> Result<usize, (FetchError, bool)> {
        {
            let mut s = self.lock();
            if s.total.is_none() {
                s.total = Some(body.total);
                s.buf = vec![0; body.total.unwrap_or(0) as usize];
            } else if body.total.is_some() && s.total != Some(body.total) {
                return Err((FetchError::Refused("the file changed on the server".into()), false));
            }
        }
        self.changed.notify_all();
        let mut chunk = vec![0; 32 * 1024];
        let mut at = from;
        loop {
            let n = body.bytes.read(&mut chunk).map_err(|e| (FetchError::Broken(e.to_string()), at > from))?;
            let mut s = self.lock();
            if s.closed {
                return Ok(at);
            }
            if n == 0 {
                match s.total.flatten() {
                    Some(t) if at < to.unwrap_or(usize::MAX).min(t as usize) => return Err((FetchError::Broken("it ended early".into()), at > from)),
                    None => s.total = Some(Some(at as u64)), // now it is known
                    _ => {}
                }
                drop(s);
                self.changed.notify_all();
                return Ok(at);
            }
            let end = at + n;
            if s.buf.len() < end {
                if s.total.flatten().is_some() {
                    return Err((FetchError::Refused("more than the server said".into()), true));
                }
                s.buf.resize(end, 0);
            }
            s.buf[at..end].copy_from_slice(&chunk[..n]);
            s.add(at..end);
            at = end;
            // From here on it is all here already, or a reader waits somewhere else.
            let met = s.end_from(at - 1) != Some(at);
            let elsewhere = s.want.is_some_and(|w| s.end_from(w).is_none() && (w < from || w > at + NEAR));
            drop(s);
            self.changed.notify_all();
            if met || elsewhere {
                return Ok(at);
            }
        }
    }
}

/// Reads a [`Stream`] like a file.
pub struct Reader {
    stream: Arc<Stream>,
    at: u64,
    /// Set to break off a read that waits: the listener is elsewhere already.
    stop: Arc<std::sync::atomic::AtomicBool>,
}

impl Reader {
    pub fn new(stream: Arc<Stream>, stop: Arc<std::sync::atomic::AtomicBool>) -> Reader {
        stream.want();
        Reader { stream, at: 0, stop }
    }

    /// Waits until `ready` says something about the state.
    fn wait<T>(&self, mut ready: impl FnMut(&mut State) -> Option<T>) -> io::Result<T> {
        let mut s = self.stream.lock();
        loop {
            if self.stop.load(std::sync::atomic::Ordering::Relaxed) || s.closed {
                return Err(io::Error::other(STOPPED));
            }
            if let Some(x) = ready(&mut s) {
                return Ok(x);
            }
            if let Some(FetchError::Refused(e) | FetchError::Broken(e)) = &s.error {
                return Err(io::Error::other(e.clone()));
            }
            s = self.stream.changed.wait_timeout(s, Duration::from_millis(50)).unwrap_or_else(|e| e.into_inner()).0;
        }
    }
}

pub const STOPPED: &str = "stopped";

impl Read for Reader {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let at = self.at as usize;
        let n = self.wait(|s| {
            if let Some(end) = s.end_from(at) {
                s.want = None;
                let n = out.len().min(end - at);
                out[..n].copy_from_slice(&s.buf[at..at + n]);
                return Some(n);
            }
            if s.total.flatten().is_some_and(|t| at as u64 >= t) {
                return Some(0);
            }
            if s.want != Some(at) {
                s.want = Some(at);
                self.stream.changed.notify_all();
            }
            None
        })?;
        self.at += n as u64;
        Ok(n)
    }
}

impl Seek for Reader {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let at = match to {
            SeekFrom::Start(x) => Some(x),
            SeekFrom::Current(d) => self.at.checked_add_signed(d),
            SeekFrom::End(d) => self.byte_len().and_then(|t| t.checked_add_signed(d)),
        };
        self.at = at.ok_or(io::ErrorKind::InvalidInput)?;
        Ok(self.at)
    }
}

impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        self.byte_len().is_some()
    }
    fn byte_len(&self) -> Option<u64> {
        self.wait(|s| s.total).ok().flatten()
    }
}
