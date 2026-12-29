# niche music streamer

A self-hosted music player for your own collection. It is a custom web app and a small Node service on top of [Navidrome](https://www.navidrome.org/), which indexes the files and provides the API. Everything runs from one Docker Compose file.

![Now playing: synced lyrics, a live spectrum, and a theme taken from the album cover](docs/screenshots/now-playing.png)

| | |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Albums](docs/screenshots/albums.png) |
| ![Artists: who you played lately, then the index](docs/screenshots/artists.png) | ![The equalizer over the live spectrum](docs/screenshots/equalizer.png) |
| ![The map: the library's artists as a graph, linked by songs together and by how you play them](docs/screenshots/map.png) | ![Back then: a month of your history, and what was on](docs/screenshots/back-then.png) |
| ![Listening stats](docs/screenshots/stats.png) | ![Guess: fifteen seconds of a song, four names](docs/screenshots/guess.png) |
| ![Settings: the theme, sound, shortcuts and account, with history and admin as tabs](docs/screenshots/settings.png) | ![Wrapped: the year as a full-screen story in the covers' colours](docs/screenshots/wrapped.png) |

<p align="center"><img src="docs/screenshots/phone-home.png" width="24%" alt="Home on a phone"> <img src="docs/screenshots/phone-now-playing.png" width="24%" alt="Now playing on a phone"></p>

The screenshots show made-up demo data from `scripts/ui-harness.mjs`.

## Why I built it

I wanted to stream my own music from anywhere and share it with a few friends, in an interface I actually enjoy using. Navidrome already does the server part well, so I kept it as the backend and wrote the player myself.

Some things did not fit in Navidrome's API, such as half-star album ratings and album requests. Last.fm also limited reading your listening history to Pro accounts in December 2026. A small service, called the sidecar, stores that data instead.

## What it does

- **Gapless playback** for MP3s in Chrome, Edge and Firefox, and for every format in the desktop app.
- **A theme from the album cover.** The whole app takes its colours from the playing cover, with contrast checks so text stays readable.
- **Listening history and stats**, stored on your server: top lists, a listening clock, charts and a yearly summary.
- **Radio** from who makes songs together and what you play together, not from tags as wide as "hip hop", with no outside service. **By scene:** hyperpop, hexd, underground rap, indie rap, shoegaze and some fifty more, each its own station when your library has enough of it; your **mixes** are built the same way. A dial goes from familiar to new, every pick says why it is there, and skips teach it.
- **Journeys** from the song playing to another artist, in small steps.
- **Listen together:** open a room, and friends hear what you play, in time with you, and can add to the queue.
- **A first listen:** a new account picks a few artists on home and a mix of them starts.
- **Bring your history:** drop your Spotify, Last.fm or ListenBrainz export on the page, and stats, wrapped, mixes and radio know you from the first day. It also lists what you played most that the library lacks.
- **Library check:** albums with tracks missing, albums split in two, artists and genres spelled two ways, no year, low quality: a list to take to a tag editor.
- **Guess:** fifteen seconds of a song, four names. Ten a day, the same for everyone on the server, with a table of scores; or as many as you like from what you've played.
- **For later:** put an album on your shelf with the hourglass; it waits on home and leaves by itself once you have heard most of it.
- **Map:** your artists as a graph: linked by songs together and by how often you play them together, with scenes for places. Pull at one and its neighbours follow. What you have heard is lit, what you haven't is there to find: *somewhere new* takes you to an unheard artist close to what you play most.
- **Back then:** go to any day, month, summer or year of your history, see what you played, who was new to you and what you left behind there, and play it again. `>back to summer 2016`
- **Pick up on another device:** leave the desk and the phone offers to go on from the same second; the desk falls silent.
- **Notes in the margin:** pin a few words to a moment of a song. Everyone here sees them on the seek bar, and as the song gets there.
- **Loop and speed:** `[` and `]` repeat a stretch of the song; `>speed 0.8 tape` slows it down, pitch and all.
- **Blend:** one mix from what two of you play, the same for both and new every day. Only once both say yes.
- **Send music to someone here:** an album or a song with a few words waits on their home; you hear back when they have played it or answered.
- **Downloads:** albums and your liked songs on your phone or laptop, marked wherever they are listed and with a page of their own. The app itself opens without a connection too, and installs to the home screen.
- **Android app**: the same screens as an APK. Downloads go on with the app closed, and the lock screen has the controls. [Download](https://github.com/ColdVisionzz/niche-music-streamer/releases/latest), or [build it](android/README.md).
- **Desktop app** for Windows, macOS and Arch Linux: the same screens with a player in Rust behind them. Gapless for FLAC and every other format, media keys, a tray icon, and offline without HTTPS. [Download](https://github.com/ColdVisionzz/niche-music-streamer/releases/latest), or [build it](desktop/README.md).
- **An equalizer** with ten bands, headphone profiles from AutoEq, and even loudness between songs.
- **Sort and filter** albums, artists and songs from one button, in either direction, by decade and by the map's scenes.
- **Search** that opens when you type, with filters such as `year:90s` and `genre:shoegaze`, and commands after `>`.
- **Synced lyrics**, a sleep timer, a queue you can reorder, and a mini player.
- **For friends:** separate accounts, "listening now", and album requests with votes.
- **One settings page** for the theme, sound, shortcuts and account, with your history as a tab. Admins also get accounts, server health, library scans and the library check there.
- **Right-click or hold** a song or album almost anywhere, the queue included, for everything you can do with it.
- **Every screen:** phones either way up, laptops, wide and standing monitors. Phones and keyboards both work fully. See [Using the player](docs/usage.md).

## Architecture

```
browser ──▶ Caddy ─┬─ /rest/*  ──▶ Navidrome   library, accounts, audio (Subsonic API)
                   ├─ /niche/* ──▶ sidecar     history, ratings, requests, audio relay
                   └─ /*       ──▶ the built web app
```

| Part | Built with | Role |
|---|---|---|
| `frontend/` | React, TypeScript, Vite | The player. No UI or chart library. |
| `server/` | Node 24, no dependencies | The sidecar. It stores plain JSON files and checks every request's login with Navidrome. |
| `Caddyfile`, `caddy/` | Caddy with a rate-limit plugin | The only public entry point: HTTPS, security headers and rate limits. |
| `docker-compose.yml` | Docker Compose | Runs it all, with optional public access through Tailscale Funnel. |

Navidrome's own web interface is not reachable from outside. The [architecture notes](docs/architecture.md) cover the code layout and the security model.

## Setup

You need Docker with Compose, git, and a folder of music.

```sh
git clone https://github.com/ColdVisionzz/niche-music-streamer.git
cd niche-music-streamer
cp .env.example .env
openssl rand -hex 32        # paste the result after ND_PASSWORDENCRYPTIONKEY= in .env
./up.sh /path/to/your/music
```

On Windows, run `up.cmd D:\Music` instead of `./up.sh`. The first build takes a few minutes. Your music is mounted read-only.

Then create your account. The command asks for a password:

```sh
docker compose exec navidrome /app/navidrome user create -u yourname --admin
```

Open <http://localhost:8080> and sign in. Add other people in **settings**, under **admin**.

Always start the stack with `up.sh` or `up.cmd` and your music folder. A plain `docker compose up` stops with an error, because it doesn't know where the music is.

## Configuration

Settings live in `.env`.

| Variable | Default | Meaning |
|---|---|---|
| `ND_PASSWORDENCRYPTIONKEY` | none, required | Encrypts stored passwords. Set it once and never change it, or logins stop working. |
| `HTTP_PORT`, `HTTPS_PORT` | `8080`, `8443` | Ports on the host. |
| `BIND_ADDRESS` | `127.0.0.1` | Who can reach those ports. The default is this computer only; `0.0.0.0` opens them to the network. |
| `SITE_ADDRESS` | `:80` | Set a domain here and Caddy gets an HTTPS certificate for it. |
| `PUID`, `PGID` | `1000` | The user that owns `./data` and can read your music (`id -u`, `id -g`). |
| `COMPOSE_PROFILES` | empty | `tailscale` turns on public access through Tailscale Funnel. |
| `TS_HOSTNAME`, `TS_AUTHKEY` | `music`, empty | Name in your tailnet, and an optional key to skip the login link. |
| `LASTFM_ENABLED`, `LASTFM_APIKEY`, `LASTFM_SECRET` | off | Lets Navidrome send your plays to Last.fm. |
| `DEPLOY_*` | see `.env.example` | Only for `scripts/deploy.sh`. |

- [Access from other networks](docs/remote-access.md): Tailscale Funnel or your own domain. Use HTTPS outside your home, because the app sends a login token with every request.
- [Running it](docs/operations.md): Last.fm, moving to another machine, deploying to a server, and testing.
- To serve other sites from the same Caddy, see [`caddy/sites`](caddy/sites/README.md).

## Backups and updates

Everything worth keeping is in `./data` and `.env`. The simplest backup is a copy made while the stack is stopped:

```sh
docker compose down
tar czf ../niche-backup.tgz data .env
./up.sh /path/to/your/music
```

Keep the archive private: it holds accounts, listening history and your encryption key. Your music is not included.

To update, make a backup, then run `git pull` and start the stack again with `up.sh`. Image versions are pinned, so read [Navidrome's release notes](https://github.com/navidrome/navidrome/releases) before you change its version. A newer Navidrome can upgrade the database in a way older versions can't read, so going back needs the backup.

## Known limitations

- In a browser, Safari, iOS and files other than MP3 have a short gap between tracks.
- There are no playlists in the app.
- The spectrum shows on desktop only, because it can stop background playback on phones. The equalizer works on phones too, but with it on, playback may stop when the screen locks.
- Even loudness needs ReplayGain tags in the files, and does nothing on iPhones and iPads, where a page can't set the volume.
- Rooms keep everyone within about a second and a half of each other: right for listening apart, not for two speakers in one room.
- Ratings are shared: only admins can set them, and everyone sees them.
- Sign-in attempts are limited to 10 a minute per address, but other API calls allow 600. Use long passwords.
- The Windows scripts have not been tested on a real Windows machine.

## Development

```sh
cd frontend && npm ci && npm test && npm run build
cd ../server && node --test      # needs Node 24
```

The Docker build runs both test suites too, so a failing test stops a deploy. `scripts/smoke-test.sh` checks a running stack from outside, including logins and permissions.

## Credits and license

The code in this repository is under the [MIT license](LICENSE). It builds on:

- [Navidrome](https://github.com/navidrome/navidrome) (GPL-3.0), run as an unmodified Docker image
- [Caddy](https://github.com/caddyserver/caddy) and [caddy-ratelimit](https://github.com/mholt/caddy-ratelimit) (Apache-2.0)
- [Tailscale](https://github.com/tailscale/tailscale) (BSD-3-Clause), optional
- [React](https://github.com/facebook/react) (MIT) and [SparkMD5](https://github.com/satazor/js-spark-md5) (WTFPL or MIT)
- [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) (OFL-1.1), through [Fontsource](https://fontsource.org/)

This project is not affiliated with Navidrome or Last.fm.
