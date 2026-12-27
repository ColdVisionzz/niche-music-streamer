//! The songs kept on this device and the covers (as android/…/Downloads.kt). The page decides what is
//! kept (frontend/src/lib/offline.ts) and hands over the list at every start; the files and the work are here.
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::SystemTime;

use niche_audio::FetchError;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use reqwest::{Client, header};
use serde::Deserialize;
use serde_json::json;
use tauri::async_runtime::block_on;

use crate::server;

#[derive(Clone, Deserialize)]
pub struct Wanted {
    pub id: String,
    pub url: String,
    #[serde(default)]
    pub covers: Vec<String>,
}

#[derive(Default)]
struct State {
    /// What is here: a song's file and its size.
    songs: HashMap<String, (PathBuf, u64)>,
    queue: Vec<Wanted>,
    /// Counts the lists: a new one is looked at from its top, broken ones too.
    list: u64,
}

pub struct Downloads {
    songs: PathBuf,
    covers: PathBuf,
    /// Covers that were only looked at. They can go when it gets too much.
    seen: PathBuf,
    state: Mutex<State>,
    changed: Condvar,
    client: Client,
    /// Hears how it goes.
    tell: Box<dyn Fn(serde_json::Value) + Send + Sync>,
}

enum Stop {
    /// Taken off the list while it came in.
    NotWanted,
    Refused,
    Full,
    Network(String),
}
impl From<io::Error> for Stop {
    fn from(e: io::Error) -> Stop {
        if matches!(e.kind(), io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded) { Stop::Full } else { Stop::Network(e.to_string()) }
    }
}

const SEEN_MAX: u64 = 300_000_000;
const NAME: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_');
fn encode(s: &str) -> String {
    utf8_percent_encode(s, NAME).to_string()
}
fn decode(s: &str) -> String {
    percent_decode_str(s).decode_utf8_lossy().into_owned()
}
fn files(dir: &Path) -> impl Iterator<Item = (String, PathBuf)> + use<> {
    fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|f| Some((f.file_name().into_string().ok()?, f.path())))
}
/// The id in a file's name.
fn id_of(name: &str) -> String {
    decode(name.split('~').next().unwrap_or(name))
}
fn cover_name(id: &str, size: &str) -> String {
    format!("{}~{}", encode(id), encode(size))
}

impl Downloads {
    pub fn new(data: &Path, cache: &Path, client: Client, tell: impl Fn(serde_json::Value) + Send + Sync + 'static) -> Arc<Downloads> {
        let d = Arc::new(Downloads {
            songs: data.join("songs"),
            covers: data.join("covers"),
            seen: cache.join("covers"),
            state: Mutex::default(),
            changed: Condvar::new(),
            client,
            tell: Box::new(tell),
        });
        for dir in [&d.songs, &d.covers, &d.seen] {
            if let Err(e) = fs::create_dir_all(dir) {
                eprintln!("niche: can't make {}: {e}", dir.display());
            }
        }
        // A song's file is named by its id, so the folder is the list. A .part left by a crash goes.
        let mut s = d.lock();
        for (name, path) in files(&d.songs) {
            if name.ends_with(".part") {
                let _ = fs::remove_file(path);
            } else if let Ok(m) = fs::metadata(&path) {
                s.songs.insert(decode(&name), (path, m.len()));
            }
        }
        drop(s);
        let own = d.clone();
        thread::Builder::new()
            .name("niche-downloads".into())
            .spawn(move || {
                own.tidy();
                own.work()
            })
            .expect("a thread");
        d
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn song(&self, id: &str) -> Option<PathBuf> {
        self.lock().songs.get(id).map(|s| s.0.clone()).filter(|p| p.exists())
    }

    pub fn sizes(&self) -> HashMap<String, u64> {
        self.lock().songs.iter().map(|(id, s)| (id.clone(), s.1)).collect()
    }

    /// Replaces the list; what is being fetched goes on if it is still on it.
    pub fn fetch(&self, list: Vec<Wanted>) {
        let mut s = self.lock();
        for w in &list {
            if let Some((_, bytes)) = s.songs.get(&w.id) {
                (self.tell)(json!({ "t": "done", "id": w.id, "bytes": bytes }));
            }
        }
        s.queue = list.into_iter().filter(|w| !s.songs.contains_key(&w.id)).collect();
        s.list += 1;
        drop(s);
        self.changed.notify_all();
    }

    pub fn drop_songs(&self, ids: &[String]) {
        let mut s = self.lock();
        for id in ids {
            if let Some((path, _)) = s.songs.remove(id) {
                let _ = fs::remove_file(path);
            }
        }
    }

    /// Deletes every song and cover that isn't in these lists.
    pub fn prune(&self, songs: &HashSet<String>, covers: &HashSet<String>) {
        let gone: Vec<String> = self.lock().songs.keys().filter(|id| !songs.contains(*id)).cloned().collect();
        self.drop_songs(&gone);
        for (name, path) in files(&self.covers) {
            if !covers.contains(&id_of(&name)) {
                let _ = fs::remove_file(path);
            }
        }
    }

    /// Sign-out: everything goes.
    pub fn clear(&self) {
        let mut s = self.lock();
        s.queue.clear();
        s.songs.clear();
        for (_, path) in [&self.songs, &self.covers, &self.seen].into_iter().flat_map(|d| files(d)) {
            let _ = fs::remove_file(path);
        }
    }

    // --- covers ---

    /// A cover that is here; with `any`, at another size when this one isn't.
    pub fn cover(&self, id: &str, size: &str, any: bool) -> Option<Vec<u8>> {
        let name = cover_name(id, size);
        let own = cover_name(id, "");
        [&self.covers, &self.seen]
            .into_iter()
            .find_map(|d| fs::read(d.join(&name)).ok())
            .or_else(|| any.then(|| [&self.covers, &self.seen].into_iter().flat_map(|d| files(d)).find(|(n, _)| n.starts_with(&own)))?.and_then(|(_, p)| fs::read(p).ok()))
    }

    /// Keeps a cover for the next time, when its id ends in a hash of the picture (see public/sw.js): only those never change.
    pub fn saw_cover(&self, id: &str, size: &str, bytes: &[u8]) {
        let versioned = id.rsplit_once('_').is_some_and(|(_, h)| h.len() == 16 && h.bytes().all(|b| b.is_ascii_hexdigit()));
        if versioned {
            let _ = put(&self.seen.join(cover_name(id, size)), bytes);
        }
    }

    /// Keeps the folder of covers seen to a size, the oldest going first.
    fn tidy(&self) {
        let mut all: Vec<(SystemTime, u64, PathBuf)> = files(&self.seen).filter_map(|(_, p)| fs::metadata(&p).ok().and_then(|m| Some((m.modified().ok()?, m.len(), p)))).collect();
        let mut size: u64 = all.iter().map(|x| x.1).sum();
        if size <= SEEN_MAX {
            return;
        }
        all.sort();
        for (_, bytes, path) in all {
            if size <= SEEN_MAX * 3 / 4 {
                break;
            }
            let _ = fs::remove_file(path);
            size -= bytes;
        }
    }

    // --- the work ---

    /// Goes through the list, one song at a time. One that broke off waits for the next list: the page
    /// sends it again after a while, or when the connection is back.
    fn work(&self) {
        let mut broken = HashSet::new();
        let mut list = 0;
        loop {
            let w = {
                let mut s = self.lock();
                loop {
                    if s.list != list {
                        list = s.list;
                        broken.clear();
                    }
                    match s.queue.iter().find(|w| !broken.contains(&w.id)) {
                        Some(w) => break w.clone(),
                        None => s = self.changed.wait(s).unwrap_or_else(|e| e.into_inner()),
                    }
                }
            };
            let failed = |why: &str| (self.tell)(json!({ "t": "failed", "id": w.id, "why": why }));
            let off = |this: &Self| this.lock().queue.retain(|x| x.id != w.id);
            match block_on(self.get(&w)) {
                Ok(bytes) => {
                    off(self);
                    (self.tell)(json!({ "t": "done", "id": w.id, "bytes": bytes }));
                    block_on(self.get_covers(&w));
                }
                Err(Stop::NotWanted) => {}
                Err(Stop::Refused) => {
                    off(self);
                    failed("refused");
                }
                Err(Stop::Full) => {
                    self.lock().queue.clear();
                    failed("full");
                }
                Err(Stop::Network(why)) => {
                    eprintln!("niche: a download broke off: {why}");
                    broken.insert(w.id.clone());
                    failed("network");
                }
            }
        }
    }

    fn wants(&self, id: &str) -> bool {
        self.lock().queue.iter().any(|w| w.id == id)
    }

    async fn get(&self, w: &Wanted) -> Result<u64, Stop> {
        let part = self.songs.join(encode(&w.id) + ".part");
        let done = self.get_into(w, &part).await;
        if done.is_err() {
            let _ = fs::remove_file(&part);
        }
        done
    }

    async fn get_into(&self, w: &Wanted, part: &Path) -> Result<u64, Stop> {
        let mut res = server::file(&self.client, &w.url, 0, None).await.map_err(|e| match e {
            FetchError::Refused(_) => Stop::Refused,
            FetchError::Broken(why) => Stop::Network(why),
        })?;
        let size = res.content_length().unwrap_or(0);
        let mut to = File::create(part)?;
        let (mut got, mut told) = (0, 0);
        while let Some(bytes) = res.chunk().await.map_err(|e| Stop::Network(e.without_url().to_string()))? {
            to.write_all(&bytes)?;
            got += bytes.len() as u64;
            if size > 0 && got - told > size / 20 {
                told = got;
                if !self.wants(&w.id) {
                    return Err(Stop::NotWanted);
                }
                (self.tell)(json!({ "t": "progress", "id": w.id, "part": got as f64 / size as f64 }));
            }
        }
        if got == 0 || (size > 0 && got != size) {
            return Err(Stop::Network(format!("{got} of {size} bytes")));
        }
        to.sync_all()?;
        drop(to);
        // Under the lock, so a sign-out in the same moment doesn't leave the song behind.
        let mut s = self.lock();
        if !s.queue.iter().any(|x| x.id == w.id) {
            return Err(Stop::NotWanted);
        }
        let file = self.songs.join(encode(&w.id));
        fs::rename(part, &file)?;
        s.songs.insert(w.id.clone(), (file, got));
        Ok(got)
    }

    async fn get_covers(&self, w: &Wanted) {
        for url in &w.covers {
            let Ok(u) = url::Url::parse(url) else { continue };
            let q = |k: &str| u.query_pairs().find(|(n, _)| n == k).map_or(String::new(), |(_, v)| v.into_owned());
            let to = self.covers.join(cover_name(&q("id"), &q("size")));
            if to.exists() {
                continue;
            }
            let Ok(res) = self.client.get(url).send().await else { continue };
            if res.status() == 200
                && is_image(&res)
                && let Ok(bytes) = res.bytes().await
                && self.lock().songs.contains_key(&w.id)
            {
                let _ = put(&to, &bytes);
            }
        }
    }
}

pub fn is_image(res: &reqwest::Response) -> bool {
    res.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.as_bytes().starts_with(b"image/"))
}

/// Writes a file whole or not at all.
pub fn put(to: &Path, bytes: &[u8]) -> io::Result<()> {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let part = to.with_file_name(format!("{}.part", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    fs::write(&part, bytes)?;
    fs::rename(&part, to).inspect_err(|_| {
        let _ = fs::remove_file(&part);
    })
}
