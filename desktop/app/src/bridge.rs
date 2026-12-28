//! What the page and the app say to each other: the messages of frontend/src/lib/native.ts, which the
//! Android app speaks too, and those of lib/desktop.ts for the sound.
use std::collections::HashSet;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use niche_audio::{Cmd, Event, Filter, Media, Shape, Stream};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::App;
use crate::downloads::Wanted;
use crate::media::{Say, Song as Playing};
use crate::server::{self, Song};
use crate::updates;

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum FromPage {
    // --- as on Android ---
    Downloads {
        id: u64,
    },
    Fetch {
        songs: Vec<Wanted>,
    },
    Drop {
        id: u64,
        ids: Vec<String>,
    },
    Prune {
        songs: HashSet<String>,
        covers: HashSet<String>,
    },
    Clear,
    Connect {
        id: u64,
        address: String,
    },
    ChangeServer,
    Metadata(Playing),
    Playback {
        state: String,
    },
    Position {
        duration: f64,
        position: f64,
        rate: f64,
    },
    Bars {
        light: bool,
    },
    /// A page is there to hear of a newer version (updates.rs).
    Updates,
    /// Yes to the one it was told of.
    Update,
    // --- only here ---
    /// Who is signed in, to keep; null for nobody.
    Session {
        session: Option<Value>,
    },
    Load {
        deck: u32,
        key: u64,
        url: String,
        #[serde(default)]
        at: f64,
    },
    Chain {
        deck: u32,
        key: u64,
        url: String,
    },
    Unchain {
        deck: u32,
        key: u64,
    },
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
    Speed {
        deck: u32,
        speed: f64,
        pitch: bool,
    },
    Close {
        deck: u32,
    },
    /// The first bytes of a song that may be next.
    Warm {
        url: String,
    },
    Eq {
        preamp: f64,
        filters: Vec<PageFilter>,
    },
    Spectrum {
        on: bool,
    },
}

#[derive(Deserialize)]
pub struct PageFilter {
    #[serde(rename = "type")]
    kind: Kind,
    freq: f64,
    gain: f64,
    q: f64,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Peaking,
    Lowshelf,
    Highshelf,
}
impl From<PageFilter> for Filter {
    fn from(f: PageFilter) -> Filter {
        let shape = match f.kind {
            Kind::Peaking => Shape::Peaking,
            Kind::Lowshelf => Shape::LowShelf,
            Kind::Highshelf => Shape::HighShelf,
        };
        Filter { shape, freq: f.freq, gain: f.gain, q: f.q }
    }
}

/// Songs whose first bytes are here, by id. The last few.
pub type Warmed = Vec<(String, Arc<Stream>)>;
const WARM_MAX: usize = 8;

/// The one command of the app: everything the page has to say, in order. Not on the window's own
/// thread (`async`): the keyring may ask for its password first.
#[tauri::command(async)]
pub fn hear(app: tauri::State<'_, App>, messages: Vec<Value>) {
    for m in messages {
        // One it doesn't know is from a newer page: the rest still counts.
        match serde_json::from_value(m) {
            Ok(m) => obey(&app, m),
            Err(e) => eprintln!("niche: the page said something odd: {e}"),
        }
    }
}

fn obey(app: &App, m: FromPage) {
    let engine = &app.engine;
    match m {
        FromPage::Downloads { id } => app.reply(id, Ok(json!(app.downloads.sizes()))),
        FromPage::Fetch { songs } => {
            let absolute = |url: &str| app.absolute(url);
            app.downloads.fetch(
                songs
                    .into_iter()
                    .filter_map(|w| Some(Wanted { url: absolute(&w.url)?, covers: w.covers.iter().filter_map(|c| absolute(c)).collect(), id: w.id }))
                    .collect(),
            );
        }
        FromPage::Drop { id, ids } => {
            app.downloads.drop_songs(&ids);
            app.reply(id, Ok(Value::Null));
        }
        FromPage::Prune { songs, covers } => app.downloads.prune(&songs, &covers),
        FromPage::Clear => app.downloads.clear(),
        FromPage::Connect { id, address } => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                match server::find(&app.client, &address).await {
                    Ok(origin) => {
                        app.set_server(Some(origin));
                        app.reload();
                        updates::screens(&app).await;
                    }
                    Err(why) => app.reply(id, Err(why)),
                }
            });
        }
        FromPage::ChangeServer => {
            app.downloads.clear();
            app.memory.set_sign_in(None);
            app.set_server(None);
            app.reload();
        }
        FromPage::Metadata(song) => {
            app.now(|n| n.song = song.clone());
            app.say(Say::Song(song));
        }
        FromPage::Playback { state } => {
            app.now(|n| n.playing = state == "playing");
            app.say(Say::State(state));
        }
        FromPage::Position { duration, position, rate } => app.say(Say::Position { duration, position, rate }),
        FromPage::Bars { light } => app.paint(light),
        FromPage::Updates => {
            updates::offer(app);
            updates::look_for_screens(app);
        }
        FromPage::Update => updates::take(app),
        FromPage::Session { session } => app.memory.set_sign_in(session.as_ref()),
        FromPage::Load { deck, key, url, at } => {
            if let Some(media) = song(app, &url) {
                engine.send(Cmd::Load { deck, key, media, at });
            }
        }
        FromPage::Chain { deck, key, url } => {
            if let Some(media) = song(app, &url) {
                engine.send(Cmd::Chain { deck, key, media });
            }
        }
        FromPage::Unchain { deck, key } => engine.send(Cmd::Unchain { deck, key }),
        FromPage::Seek { deck, key, at } => engine.send(Cmd::Seek { deck, key, at }),
        FromPage::Play { deck } => engine.send(Cmd::Play { deck }),
        FromPage::Pause { deck } => engine.send(Cmd::Pause { deck }),
        FromPage::Volume { deck, gain } => engine.send(Cmd::Volume { deck, gain }),
        FromPage::Speed { deck, speed, pitch } => engine.send(Cmd::Speed { deck, speed, pitch }),
        FromPage::Close { deck } => engine.send(Cmd::Close { deck }),
        FromPage::Warm { url } => {
            let Some(id) = id_of(&url) else { return };
            let mut warmed = app.warmed.lock().unwrap_or_else(|e| e.into_inner());
            if app.downloads.song(&id).is_some() || warmed.iter().any(|(w, _)| *w == id) {
                return;
            }
            if let Some(url) = app.absolute(&url) {
                if warmed.len() >= WARM_MAX {
                    warmed.remove(0).1.close();
                }
                warmed.push((id, Stream::open(Arc::new(Song { client: app.client.clone(), url }), false)));
            }
        }
        FromPage::Eq { preamp, filters } => engine.send(Cmd::Eq { preamp, filters: filters.into_iter().map(Filter::from).collect() }),
        FromPage::Spectrum { on } => engine.send(Cmd::Spectrum { on }),
    }
}

fn id_of(url: &str) -> Option<String> {
    let query = url.split_once('?')?.1;
    url::form_urlencoded::parse(query.as_bytes()).find(|(k, _)| k == "id").map(|(_, v)| v.into_owned())
}

/// The song at the page's address for it: the file kept here, the start that was fetched already, or the server's.
fn song(app: &App, url: &str) -> Option<Media> {
    let id = id_of(url)?;
    if let Some(file) = app.downloads.song(&id) {
        return Some(Media::File(file));
    }
    let mut warmed = app.warmed.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(i) = warmed.iter().position(|(w, _)| *w == id) {
        let (_, stream) = warmed.remove(i);
        if stream.error().is_none() {
            return Some(Media::Stream(stream));
        }
    }
    Some(Media::Stream(Stream::open(Arc::new(Song { client: app.client.clone(), url: app.absolute(url)? }), true)))
}

/// The engine's news as the page hears it.
pub fn event(e: Event) -> Value {
    match e {
        Event::Playing { deck, key, at } => json!({ "t": "audio", "e": "playing", "deck": deck, "key": key, "at": at }),
        Event::Waiting { deck } => json!({ "t": "audio", "e": "waiting", "deck": deck }),
        Event::Time { deck, key, at } => json!({ "t": "audio", "e": "time", "deck": deck, "key": key, "at": at }),
        Event::Ended { deck, key } => json!({ "t": "audio", "e": "ended", "deck": deck, "key": key }),
        Event::Length { deck, key, seconds } => json!({ "t": "audio", "e": "length", "deck": deck, "key": key, "at": seconds }),
        Event::Loaded { deck, key } => json!({ "t": "audio", "e": "loaded", "deck": deck, "key": key }),
        Event::Failed { deck, key, why } => {
            eprintln!("niche: a song failed: {why}");
            json!({ "t": "audio", "e": "failed", "deck": deck, "key": key, "why": why })
        }
        Event::Gone { deck, key } => json!({ "t": "audio", "e": "gone", "deck": deck, "key": key }),
        Event::Spectrum { levels, rate } => json!({ "t": "spectrum", "levels": BASE64.encode(levels), "rate": rate }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_the_page() {
        let read = |v: Value| serde_json::from_value::<FromPage>(v);
        assert!(matches!(read(json!({ "t": "changeServer" })), Ok(FromPage::ChangeServer)));
        assert!(matches!(read(json!({ "t": "metadata" })), Ok(FromPage::Metadata(p)) if p == Playing::default()));
        assert!(matches!(read(json!({ "t": "bars", "color": "#000", "light": false })), Ok(FromPage::Bars { light: false })));
        assert!(
            matches!(read(json!({ "t": "fetch", "songs": [{ "id": "a", "title": "A", "url": "/niche/stream?id=a", "covers": [] }] })), Ok(FromPage::Fetch { songs }) if songs[0].id == "a")
        );
        assert!(
            matches!(read(json!({ "t": "eq", "preamp": -3, "filters": [{ "type": "lowshelf", "freq": 100, "gain": 3, "q": 0.7 }] })), Ok(FromPage::Eq { filters, .. }) if matches!(filters[0].kind, Kind::Lowshelf))
        );
        assert!(read(json!({ "t": "somethingNew" })).is_err());
    }

    #[test]
    fn finds_the_song_in_its_address() {
        assert_eq!(id_of("/niche/stream?id=a%2Fb&u=me&t=1&s=2").as_deref(), Some("a/b"));
        assert_eq!(id_of("/niche/stream"), None);
    }
}
