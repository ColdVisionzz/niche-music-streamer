# niche music streamer

A self-hosted music streaming web app for a personal mp3 collection. It runs as one Docker Compose stack:

- **Navidrome** indexes the library and serves the Subsonic/OpenSubsonic API.
- **niche music streamer** (the app) is a custom single-page app (React + TypeScript + Vite) that talks only to that API and to the sidecar.
- **niche** (the sidecar, `server/`) is a tiny Node service with no dependencies. It stores what Navidrome can't (listened state, half-star ratings) as JSON files in `./data/niche`, including every user's play history.
- **Caddy** serves the app, proxies `/rest/*` to Navidrome and `/niche/*` to the sidecar on the same origin, and rate-limits sign-in attempts.

Every image is multi-arch, so the same files run on x86_64 and arm64 (for example a Raspberry Pi 4/5 or an Apple Silicon Mac) with no changes.

---

## Quick start

1. Copy `.env.example` to `.env`.
2. Set `ND_PASSWORDENCRYPTIONKEY` in `.env` to a long random string. On Linux, `openssl rand -hex 32` makes one. Any password generator works on Windows.
3. Start the stack with the path to your music:

**Linux / macOS**

```sh
./up.sh /path/to/your/music
```

**Windows** (Docker Desktop; cmd or PowerShell)

```bat
up.cmd D:\Music
```

In PowerShell, type `.\up.cmd D:\Music`.

Both scripts run `docker compose up -d --build` with your music folder. Docker Compose itself cannot take a folder after `--build`, because it reads anything there as a service name, so the scripts exist to pass the folder in for you.

- **The music folder is not saved in `.env`.** Give it every time you start the stack. That lets you point the same stack at a different collection.
- **Paths:** relative paths, paths with spaces and a trailing slash all work. The folder must already exist. It is mounted **read-only** at `/music`.
- **Extra flags** after the folder go to `docker compose up`, for example `./up.sh ~/Music --force-recreate`.
- **Other commands do not need the folder:** `docker compose logs`, `exec`, `ps`, `down` and `restart`.
- **A plain `docker compose up` fails** with `bind source path does not exist: /MUSIC_DIR-not-set`. It never starts with an empty library. A stack that is already running keeps its current folder.
- **The encryption key is required.** The scripts stop with a clear message if `.env` or the key is missing.

When the stack is up, the script prints a summary like this:

```
  niche music streamer is running
  ------------------------------------------------------------
  Music folder   /home/you/Music  (read-only)
                 1000 audio files in 80 album folders, 8.0G total
                 Navidrome indexes in the background; albums appear as it goes.

  This computer  http://localhost:8080
  Any network    https://music.your-tailnet.ts.net

  Stop everything        docker compose down
  Stop public access     docker compose stop tailscale
  Follow the logs        docker compose logs -f
```

- **No account yet?** The summary tells you, and gives the command to create one. See below.
- **First start with Tailscale:** instead of the public address, the summary shows a one-time login link. See [Access from other networks](#access-from-other-networks-work-phone-data).
- **Counts:** they come from the files on disk. "Album folders" means folders that contain audio files.

The first build takes a few minutes because it compiles Caddy with the rate-limit plugin and builds the frontend. Navidrome scans the library on startup. For about 40 GB, expect the first scan to take a few minutes. Albums appear as they are indexed.

## `.env` variables

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `ND_PASSWORDENCRYPTIONKEY` | yes | | Key Navidrome uses to encrypt stored passwords. Set it once and keep it with `./data`. If you lose or change it, existing logins stop working. |
| `HTTP_PORT` | no | `8080` | Host port for HTTP. |
| `HTTPS_PORT` | no | `8443` | Host port for HTTPS. Used only when `SITE_ADDRESS` is a domain. |
| `BIND_ADDRESS` | no | `127.0.0.1` | Host address the ports listen on. The default means this computer only, which Tailscale Funnel does not need more than. `0.0.0.0` opens the ports to your local network over plain HTTP (anyone on that network can copy a login token, and Docker's port rules bypass the host firewall), and a real domain needs it so Caddy can get a certificate. |
| `SITE_ADDRESS` | no | `:80` | What Caddy serves. `:80` means plain HTTP on any hostname. Set a domain such as `music.example.com` with `HTTP_PORT=80` and `HTTPS_PORT=443`, and Caddy gets a TLS certificate automatically. |
| `PUID` / `PGID` | no | `1000` | User and group Navidrome and Caddy run as. This user must be able to read your music folder and write `./data`, so everything in `./data` stays owned by you and is easy to copy. Check yours with `id -u` / `id -g`. Leave the default on Windows. |
| `COMPOSE_PROFILES` | no | `tailscale` (in `.env.example`) | `tailscale` turns on public HTTPS access through Tailscale Funnel. Remove it to keep the server reachable only on your own network. |
| `TS_HOSTNAME` | no | `music` | This server's name in your tailnet. The public address becomes `https://<name>.<tailnet>.ts.net`. |
| `TS_AUTHKEY` | no | | Optional Tailscale auth key (<https://login.tailscale.com/admin/settings/keys>). Leave it empty to log in once through the link the start script prints. |
| `LASTFM_ENABLED` | no | `false` | Set to `true` to let Navidrome forward scrobbles to Last.fm. |
| `LASTFM_APIKEY` / `LASTFM_SECRET` | no | | Your Last.fm API account credentials (<https://www.last.fm/api/account/create>). Only Navidrome uses them, to forward scrobbles. |


## Creating the first user

Navidrome's own web UI is not exposed, so create the account with Navidrome's CLI inside the running container:

```sh
docker compose exec navidrome /app/navidrome user create -u yourname --admin
```

It prompts for the password twice. Run it from a real terminal, because the prompt needs a TTY. Then sign in at <http://localhost:8080> with that username and password.

Add everyone else on the `admin` tab, under users: a username, their password and your own password. Remove accounts there too.

To list users or change a password:

```sh
docker compose exec navidrome /app/navidrome user list
docker compose exec navidrome /app/navidrome user edit -u yourname --set-password
```

`user edit --help` shows the other options.

## Admin tasks (Last.fm, users, library settings)

Some settings exist only in Navidrome's own UI, for example linking your Last.fm account. To use that UI, publish it on this machine only (127.0.0.1):

Linux / macOS:

```sh
COMPOSE_FILE=docker-compose.yml:compose.admin.yml ./up.sh /path/to/your/music
# open http://localhost:4533 and sign in with the same account
./up.sh /path/to/your/music        # afterwards, removes the port again
```

Windows (cmd). Note that the file separator is `;` on Windows:

```bat
set COMPOSE_FILE=docker-compose.yml;compose.admin.yml
up.cmd D:\Music
rem open http://localhost:4533, then afterwards:
set COMPOSE_FILE=
up.cmd D:\Music
```

In PowerShell, use `$env:COMPOSE_FILE = "docker-compose.yml;compose.admin.yml"`, and `Remove-Item Env:COMPOSE_FILE` afterwards.

On a headless server, use an SSH tunnel: `ssh -L 4533:localhost:4533 server`.

**Last.fm scrobbling:**

1. Create an API account at <https://www.last.fm/api/account/create> (any name; the callback URL can stay empty).
2. In `.env` (in the project folder; the name starts with a dot, so it is hidden), set:
   ```
   LASTFM_ENABLED=true
   LASTFM_APIKEY=<API key>
   LASTFM_SECRET=<shared secret>
   ```
3. Start the stack with the admin override (above). The status summary should say `Last.fm  forwarding enabled`.
4. Open <http://localhost:4533>, sign in, open the user menu (top right), then **Personal**, and turn on **Scrobble to Last.fm**. Approve the access on the Last.fm page that opens. This is needed once.
5. Start the stack again without the override (`./up.sh /path/to/your/music`) to close port 4533.

From then on, every play reaches Last.fm through Navidrome: "now playing" when a track starts, and a scrobble with the track's start time once you have heard half of it or 4 minutes (tracks under 30 s never count, and a skip ahead is not counted as listening). The browser never talks to Last.fm, and nothing reads from it: since 2026-12-01 Last.fm answers API reads only for Pro accounts. The app keeps its own play history instead (`./data/niche/plays`).

## Access from other networks (work, phone data)

On your home network, set `BIND_ADDRESS=0.0.0.0` in `.env` and open `http://<server-LAN-IP>:8080`; by default the ports answer on this computer only. From anywhere else you need HTTPS: the app sends a login token with every request, and over plain HTTP anyone along the route could copy it. **Never forward port 8080 on your router.** Pick one of these.

### Option A: Tailscale Funnel (built in, recommended)

You get a public HTTPS address such as `https://music.your-tailnet.ts.net`. It opens in any browser, so nothing needs installing on the work machine. You don't need a domain or router changes, and it also works if your internet provider puts you behind CGNAT.

Tailscale runs as its own container (`tailscale` in `docker-compose.yml`), so you don't install it on the server. It works the same on Linux and under Docker Desktop on Windows. It is on when `.env` contains `COMPOSE_PROFILES=tailscale`, which is the default in `.env.example`.

**One-time setup:**

1. If you don't have one, create a free Tailscale account at <https://login.tailscale.com>.
2. Run the start script. On the first start, it prints a login link and waits up to 3 minutes. Open the link and approve the new machine (`music`).
3. Allow Funnel in your tailnet. Many accounts don't allow it by default. The start script tells you if it's missing.
   - **HTTPS certificates:** on the DNS page, <https://login.tailscale.com/admin/dns>, enable HTTPS Certificates.
   - **Funnel permission:** open <https://login.tailscale.com/admin/acls>.
     - Visual editor: go to **Node attributes**, then **Add node attribute**. Set target `autogroup:member` and attribute `funnel`.
     - JSON editor: add this block next to `"grants"` (or `"acls"`), not inside a rule:
       ```jsonc
       "nodeAttrs": [
         { "target": ["autogroup:member"], "attr": ["funnel"] },
       ],
       ```
   - Then run `docker compose restart tailscale`.
4. Run the start script again. The summary now shows `Any network  https://music.<tailnet>.ts.net`. Right after you allow Funnel, the address can take up to 10 minutes to appear in public DNS.

`tailscale funnel status` can say "Funnel on" even when the tailnet doesn't allow it. The start script checks the actual permission instead.

The very first visit can take about 30 seconds while Tailscale issues the HTTPS certificate.

- **Login is stored** in `./data/tailscale`, so it survives restarts and moves with the folder. To skip the login link, for example on a headless server, put an auth key in `TS_AUTHKEY`.
- **Turn public access off for now:** `docker compose stop tailscale`. The next start turns it back on.
- **Turn it off for good:** remove `COMPOSE_PROFILES=tailscale` from `.env`, then run `docker compose down --remove-orphans` and the start script.
- **Remove the machine from your tailnet:** delete it in the admin console's Machines page, and delete `./data/tailscale/*`.
- **Settings:** leave `SITE_ADDRESS=:80` as it is. Tailscale handles HTTPS and forwards to Caddy inside Docker.

With Funnel, every visitor reaches Caddy through the Tailscale container, which replaces `X-Forwarded-For` with the visitor's real address. Funnel connects to a separate Caddy listener, `:8081`, which is not published to the host and is the only one that trusts that header. So the rate limits stay per visitor: a stranger hammering the sign-in page blocks only themselves.

### Option B: your own domain, with Caddy's automatic HTTPS

Use this if you have a domain, or a free dynamic-DNS name such as DuckDNS, and can forward ports on your router.

1. Point the name (for example `music.example.com`) at your home's public IP. If that IP changes, use a dynamic-DNS updater.
2. On the router, forward TCP **80** and **443** to the home server.
3. In `.env`, set:
   ```
   SITE_ADDRESS=music.example.com
   HTTP_PORT=80
   HTTPS_PORT=443
   BIND_ADDRESS=0.0.0.0
   ```
4. Run `./up.sh /path/to/music` again. Caddy gets a Let's Encrypt certificate on the first request and renews it automatically. Plain HTTP redirects to HTTPS.

Port forwarding does not work behind CGNAT. One sign is that the WAN IP shown in your router differs from what `curl ifconfig.me` reports. In that case, use Option A.

### Either way

- **Password:** the sign-in page is now reachable from the internet. Use a long, unique password for your Navidrome account.
- **Work computers:** don't tick "Stay signed in" on a shared or managed work computer. Without it, the session ends when the tab closes.
- **Starting after a reboot:** the containers restart by themselves (`restart: unless-stopped`) as long as Docker starts at boot. On Linux, run `sudo systemctl enable docker`.
- **Blocked at work:** some company networks block unfamiliar domains, `*.ts.net` included. If the page won't load from work but loads on your phone's mobile data, the work network is blocking it.

## Moving to another machine

All state is in this folder:

- `./data/niche`: the sidecar's JSON files, pretty-printed so you can edit them by hand. `listened.json` lists the albums marked as listened (no longer shown in the app; the Unlistened sort now means unrated albums), and `ratings.json` holds album ratings from 0.5 to 5 stars. Only releases with 2 or more tracks take a rating; a rating stored on a single stays in the file but is not shown. A hand edit shows up after a page reload. To undo a batch import, copy a `ratings.backup-*.json` back over `ratings.json`. `plays/<user>.ndjson` holds each user's play history, one play per line (`{uts, artist, album, track}`), appended as plays count. `scrobbles.ndjson`, `scrobbles-state.json` and `lastfm-*.json` are what the sidecar read from Last.fm before then; nothing uses them now.
- `navidrome.toml` (versioned, mounted read-only into Navidrome): settings environment variables can't express. It limits artist credits to the artist tags (`TPE1`/`ARTIST`), because Navidrome's default also reads `author`, where Deezer downloads store the songwriter. After changing it, touch the affected files or run a full scan so Navidrome reads them again.
- `./data/navidrome`: the database (users, play counts, playlists, scrobble history) and the image cache (resized covers, capped at 1 GB by `ND_IMAGECACHESIZE`).
- `./data/caddy`: TLS certificates, if you use a domain.
- `./data/tailscale`: the Tailscale login for this server. The new machine keeps the same `….ts.net` address. Don't run two copies at once.
- `.env`, especially `ND_PASSWORDENCRYPTIONKEY`.

To move:

1. Run `docker compose down` on the old machine.
2. Copy the whole project folder, including `.env` and `data/`. For example: `rsync -a MusicServer/ newhost:MusicServer/`.
3. Copy or mount your music on the new machine. Change `PUID`/`PGID` in `.env` if the user IDs differ.
4. Run `./up.sh /new/path/to/music` (Linux / macOS) or `up.cmd D:\Music` (Windows).

Navidrome identifies tracks by their path relative to the music folder, so play counts and playlists survive as long as the folder layout inside the music folder stays the same. The CPU architecture can differ between machines.

## Updating

- Change the code or the Navidrome version: run `./up.sh /path/to/your/music` again (`up.cmd` on Windows). It rebuilds whatever changed.
- Navidrome is pinned to a specific version in `docker-compose.yml`. Read its release notes before you change the tag.
- Before an upgrade, back up with `docker compose exec navidrome /app/navidrome backup create`. You can also copy `./data/navidrome` while the stack is stopped.

## Deploying to the VPS

The public instance runs on a VPS from a checkout in `/srv/niche`, with the music in `/srv/music`. It is reached through the SSH alias `vps`. From your machine, run:

```
./scripts/deploy.sh          # deploy HEAD
./scripts/deploy.sh <sha>    # deploy (or roll back to) any other commit
```

The script refuses to run with uncommitted changes. It pushes the commit to the `vps` git remote, which updates the server's working tree directly (`receive.denyCurrentBranch updateInstead`), so the server needs no GitHub access. Over SSH it then saves `navidrome-<timestamp>.db` (a `sqlite3 .backup` copy) and `niche-<timestamp>.tgz` to `/srv/backups`, and runs `./up.sh /srv/music`. Old backups are not pruned.

To restore a backup: stop `navidrome` and `niche`, copy the `.db` over `data/navidrome/navidrome.db` after removing the old `navidrome.db-wal` and `-shm`, untar the niche archive into `data/`, then run `./up.sh /srv/music`.

## Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Seek back / forward 10 s |
| Shift + ← / → | Previous / next track |
| ↑ / ↓ | Volume up / down |
| Shift + L | Like or unlike the playing track |
| Shift + Y | Its lyrics, full screen |
| / | Open search |
| A letter or digit | Open search, starting with that character |
| > | Open search in command mode (see below) |
| \\ | Side panel: the playing track, its queue and lyrics beside the page (1280 px and wider; narrower, Now Playing). Also the player bar's queue button and the `panel` command |
| ? | Show every shortcut (also `? shortcuts` in the sidebar, or the `shortcuts` command) |
| Right-click (an album cover or a track row) | Its actions: play, play next, add to queue, start radio, go to the artist, copy link. Shift + right-click keeps the browser's menu |
| ↑ / ↓, Enter, Shift + Enter (in search) | Move through results, open an album or artist or play a song, queue a song. The `# top result` row comes first: the best match by name across artists, albums and songs, so Enter takes it |
| Esc | Close search, or leave a text field |
| Enter (on an album page) | Play the album |
| ← → ↑ ↓, Home / End (in an album grid; ← → in a home or album-page row) | Move between albums. Tab enters the grid at the album focused last and Tab again leaves it; Enter opens the album, Shift + Enter plays it, the menu key or Shift + F10 opens its actions. Space stays play / pause |
| Space / Enter, ↑ / ↓, Esc (on a queue row's `⋮⋮` handle) | Lift the row, move it, drop it or put it back. Seek and volume stay off while a row is lifted |
| Delete / Backspace (on a queue row or its handle) | Remove the row; focus moves to the next one, and `[ undo ]` on the toast puts it back |
| → / Space / Enter, ←, Esc (in wrapped) | Next card, previous card, leave. On a phone, tap the card's right or left half |

Shortcuts are ignored while you type in a field. On a phone, the `search` tab opens search. A button or slider that Tab brought focus to keeps its native Space and arrow behaviour; after a click, Space stays play / pause, except on a queue row's `⋮⋮` handle, which keeps Space for lift and drop.

**Screen readers and keyboard.** The first Tab stop skips to the page. Opening a page moves focus to its heading (not on first load or when only its `?query` changes). A track that starts playing is announced once you stop skipping, from one polite live region (`components/Announce.tsx`). Sheets and overlays are native modal dialogs, named by their title; closing one, or acting in it, returns focus to the control that opened it.

**Commands.** Search text that starts with `>` lists commands instead of results, fuzzy-matched like search (`lib/commands.ts`): `play / pause`, `next`, `previous`, `shuffle on|off`, `repeat off|all|one`, `clear queue` (drops what plays next; the playing track plays on, and `[ undo ]` on the toast puts the rest back after it), `sleep <minutes|end of track|end of album|cancel>`, `volume <0–100>`, `mute`, `like` / `unlike` (the playing track), `seek <1:30|+10|-10>`, `go home|albums|artists|songs|stats|wishlist|now`, `theme phosphor|amber|ice|paper|mono|pin|follow`, `panel`, `mini player`, `lyrics` (full screen), `random album` (opens one, weighted toward the unplayed and the not played in 180 days, never one of the last 10 picks; also `[ random album ]` in the albums header, Shift+click to play), `random album play` and `shortcuts`. Words after the command are its argument, so `>sle 30` then Enter starts a 30-minute sleep timer. ↑/↓ move, Tab completes, Enter runs.

**Search filters and recent picks** (`lib/query.ts`). Filters mix with free text: `year:1997`, `year:1990-1995`, `year:90s`, `genre:shoegaze` or `genre:"dream pop"` (a genre that starts with it, ignoring case and accents), `artist:slowdive`. Each shows as a chip under the field (× removes it). `search3` gets only the free text and its results are filtered: songs by their album, artists by any of their albums. Filters alone list the matching artists and albums, so `genre:rock year:80s` browses. A half-typed key (`ge`) completes with Tab, and the `# filters` row lists the keys. An empty search lists your last 8 picks (albums, artists and songs opened or played from search), each removable; they are kept per user in this browser and cleared on sign-out. When the server finds no album for three or more characters of free text, a last row offers `[ + request "…" on the wishlist ]`: it opens the wishlist with the reply box filled in (`artist - album` splits on the dash, anything else is the album).

**Sleep timer** (`lib/sleep.ts`). It pauses after a number of minutes (`sleep 15`, `sleep 45`), at the end of the track, or at the end of the album (the album that was playing when it was set; it also stops if another album starts). The last 15 seconds fade the volume out; after the pause the volume from before the fade is restored, so the next play doesn't start silent. Changing the volume during the fade stops the fade. While a timer runs, `zz 29:41` shows on the player bar's top edge; a click cancels it. Without one, `zz` on the desktop bar opens the playing track's sheet, whose sleep row (`15 · 30 · 45 · 60 · end of track · end of album · off`) sets or ends one; on a phone the same sheet is ⋯ beside the heart on Now Playing.

---

## Architecture

```
 browser ──HTTP(S)──▶ Caddy :80/:443 (Funnel: :8081)
                       ├─ /rest/*  ──▶ navidrome:4533  (rate-limited, Subsonic API only)
                       ├─ /niche/* ──▶ niche:3000      (rate-limited; checks credentials with a ping to Navidrome)
                       └─ /*       ──▶ /srv (built SPA, index.html fallback)

 frontend (build-only service): npm test && vite build ──▶ named volume "frontend_dist" ──▶ mounted by Caddy at /srv
 navidrome: /music (MUSIC_DIR, read-only), /data (./data/navidrome)
```

**Why the same origin:** the SPA and the API share one origin, so there is no CORS. `<img>` and `<audio>` can load cover art and streams directly. The cover-art canvas used for accent colour extraction is not tainted.

**Docker services**

- `navidrome`: has no published ports. Only Caddy can reach it.
- `frontend`: runs the unit tests, builds the app, copies `dist/` into a shared volume, then exits. Caddy waits for it to exit successfully. A failing test therefore stops the deploy.
- `niche`: the sidecar (`server/`). It has no published ports and no Navidrome credentials of its own. Every request must carry the same `u`, `t`, `s` parameters as `/rest`. The sidecar checks them with a `ping` to Navidrome and caches a success for 5 minutes. Its JSON files live in `./data/niche`, and every write goes to a temp file that is renamed over the target. Its Dockerfile runs `node --test` before the final stage, so a failing test stops the deploy. It never logs query strings. Endpoints: `GET /niche/health`; `GET /niche/listened`, `PUT` and `DELETE /niche/listened/<albumId>` (the `PUT` body is `{ artist, name, year }`); `GET /niche/ratings`, `PUT /niche/ratings/<albumId>` (body `{ rating, artist, name, year }`, where a rating of 0 clears it) and `PUT /niche/ratings` with a batch, which first writes a timestamped `ratings.backup-*.json`; `POST /niche/rekey` with `[{ from, to }]`, which applies to every file; `GET /niche/placeholders` (cover id to a data URI of that cover at 16 px, shown blurred while the cover loads; stored in `placeholders.json`) and `POST /niche/placeholders` with `{ ids }`, every cover id in the library, which drops entries for other ids and fetches up to 50 missing ones from Navidrome with the caller's credentials (an admin's app sends it in idle time after the library loads); `GET /niche/plays?since=<uts>` (the caller's own plays newer than `since`, dictionary-encoded as `{ user, artists, albums, tracks, rows: [[uts, artist, album, track]] }`) and `POST /niche/plays` with `{ uts, artist, album, track }` (any signed-in user, always into their own `plays/<user>.ndjson`; a retry of the same play is stored once); `GET /niche/wishlist`, `POST /niche/wishlist` with `{ artist, name, year?, note? }` and `PUT /niche/wishlist/<id>/vote` with `{ vote: 1 | -1 | 0 }` (any signed-in user; album requests in `wishlist.json`, each answering with the whole list: vote counts and the caller's own vote, never who voted what; a duplicate open request or a 21st open one from the same user is `409`). Admins only (`403` for other users): `GET /niche/admin/status` (one snapshot for the admin tab: sidecar process and event-loop delay, per-route request times from an in-memory ring buffer, host load, memory and free disk, Navidrome's ping, Prometheus metrics and scan status, the image cache's size against `ND_IMAGECACHESIZE`, sidecar file sizes; each source has a 2-second timeout and shows as unavailable on its own), `GET /niche/admin/history` (one sample every 10 seconds for the last hour, in memory only), `GET /niche/admin/listeners` (every user with a play log, with their play count) and `GET /niche/admin/plays?user=<name>&since=<uts>` (that user's plays), `POST /niche/admin/users` with `{ adminPassword, user, password }` and `DELETE /niche/admin/users` with `{ adminPassword, user }` (create a regular account or remove one, never your own; see Security) and `PUT /niche/admin/wishlist/<id>` with `{ outcome: 'added' | 'declined' | null }` (locks a request, or reopens it with `null`). Navidrome remains the only scrobbler.
- `caddy`: a custom build (`caddy/Dockerfile`) that adds `mholt/caddy-ratelimit`. All proxy settings are in `Caddyfile`.
- `tailscale` (optional, profile `tailscale`): runs in userspace mode, with no extra privileges. Its Funnel config (`tailscale/serve.json`) proxies `https://<name>.ts.net` to `http://caddy:8081`, the listener that trusts its `X-Forwarded-For` (see Rate limiting).
- `up.sh` / `up.cmd`: start the stack. They then run `scripts/status-library.sh` inside the navidrome container and `scripts/status-remote.sh` inside the tailscale container. The status logic is POSIX `sh` running in Linux containers, so it is the same on Linux and Windows.

**Frontend layout** (`frontend/src`)

| Path | What it does |
|---|---|
| `api/subsonic.ts` | **The only module that knows about the server.** It holds the typed models, token auth, URL building, error mapping and every endpoint the UI uses. To use a different backend, replace this file. |
| `lib/albumState.ts` | The shared store for per-album sidecar state, loaded once per sign-in. After the library loads, entries whose album id no longer exists (after a retag) are matched again by their `{ artist, name, year }` snapshot and moved with one `POST /niche/rekey`. |
| `lib/listened.ts`, `lib/ratings.ts` | Listened state (kept for re-keying only) and half-star ratings on that store (`isRatable`: 2 or more tracks; singles show no rating, sort last under Rating and are left out of Unlistened), with optimistic updates that roll back on error. The rating logic (glyphs, pointer halves, touch toggling, keys) is unit-tested; `components/Stars.tsx` is the ARIA-slider control. |
| `lib/normalise.ts` | The album-name normaliser and matcher shared by Last.fm and RYM matching. Unit-tested. |
| `api/niche.ts` | Client for the sidecar. It sends the same auth parameters as `subsonic.ts` and maps errors to the same `SubsonicError` kinds. |
| `session.ts` | Saves the token and salt to sessionStorage, or to localStorage when "stay signed in" is checked. Signing out also deletes the cached library index and covers. |
| `lib/lrc.ts`, `components/Lyrics.tsx`, `components/LyricsFull.tsx` | Lyrics from Navidrome's OpenSubsonic `getLyricsBySongId` (`.lrc` files and embedded tags alike). `pickLyrics` (unit-tested) prefers synced over plain, applies the offset and shows blank synced lines as `♪`; `activeLine` binary-searches the line playing. While playing, the line follows `audio.currentTime` every frame (timeupdate is only about 4 Hz). Fetched once per song per session, and the next queued song's in advance. |
| `player/queue.ts`, `components/QueueList.tsx` | Queue reordering: `moveInQueue` (unit-tested) keeps the current track playing while rows move, and the standby element follows the new next track. Rows drag by their handle with Pointer Events (touch works, the rest of the row still scrolls), by keyboard, or with the ↑/↓ buttons. `lib/queueOrigin.ts` labels where entries came from (`queueSections`, unit-tested): the player keeps the song objects it is given, so play next and add to queue go through `playNextFrom`/`enqueueFrom`, which queue marked copies. |
| `player/PlayerContext.tsx` | Two `<audio>` elements: the active one plays, and the standby one buffers the next track once the current one is playing. They swap roles when the track changes, so the next track starts with no new request. Also the queue, shuffle and repeat logic, Media Session, scrobble wiring, the cover theme and playback error recovery. |
| `player/analyser.ts`, `components/Visualizer.tsx`, `lib/spectrum.ts` | The Now Playing spectrum. On desktop browsers, both `<audio>` elements are routed through a Web Audio `AnalyserNode` inside the first play click, and a canvas draws block-character columns in the accent colour at 30 fps. The loop stops while paused, hidden or off screen; under reduced motion it is one level meter. **Phones and other touch devices get no visualizer:** routing audio through Web Audio can stop lock-screen and background playback (iOS Safari), so their playback keeps the plain path. That includes iPads with a trackpad and touchscreen laptops. |
| `lib/radio.ts`, `components/Radio.tsx` | Radio: endless play from a song (track sheet), an album or an artist (`[ radio ]` on their pages). `pickRadio` (pure, unit-tested) scores the library on the seed's artist, artists you play in the same sessions (plays under 30 minutes apart), genre, era, your plays and album ratings, plus Navidrome's `getSimilarSongs2` when it has any; songs played in the last two days sink. About 70 % are songs you play, 30 % ones you don't; at most two per artist in any ten, never one artist or album twice in a row. The keeper (mounted in `App.tsx`) plays the seed and 25 picks and adds 10 more when 3 tracks are left. Playing other music ends it; Now Playing shows `radio · seed` with a stop button. Under an album's tracks, `more by <artist>` (their other albums, newest first) and `if you like this` (`similarAlbums`, unit-tested: other artists' albums ranked by shared sessions, genre and era, with a nudge for plays and ratings; two per artist, eight in all), each hidden when empty, in the same sideways rows as home (`components/AlbumStrip.tsx`). |
| `lib/hearts.ts` | Hearts: Navidrome's own per-user stars (`star`, `unstar`, `getStarred2`), so every listener keeps their own and the sidecar stores nothing. Loaded once per sign-in; a heart changes at once and rolls back with a toast if the server refuses. A heart shows on track rows (on hover or focus on desktop, only once hearted on phones, where the track sheet has `♡ like`), in the player bar and on Now Playing; the songs page has a `♥ liked` filter, kept in the URL (`#/songs?liked=1`) with a `recently liked` sort, Shift + L likes the playing track, and home a `♥ liked songs · n · [ shuffle ]` line. |
| `player/schedule.ts` | The pure "what plays next" rule, shared by auto-advance, the next button and the preload. Unit-tested. |
| `player/scrobble.ts` | The pure scrobble timing logic. Unit-tested. |
| `lib/library.ts` | The library index: every album, loaded once (`getAlbumList2` in pages of 500), cached in IndexedDB (`lib/idb.ts`) and refreshed in the background. Album views sort it in memory (`lib/sort.ts`, unit-tested; artists by display name, ignoring case, accents and a leading "The"), so switching sort modes makes no request. The albums page filters it too (`lib/facets.ts`, unit-tested): fuzzy text over album, artist and genre, and a genre and a decade chip whose counts follow the other filters, kept in the URL (`#/albums?genre=shoegaze&decade=1990`) so Back and shared links keep them. The artists index and the first paint of an artist page are built from it too (`artistIndex`), so they don't wait for `getArtists` or `getArtist`. After a load it warms each album's grid-size cover in idle time, once per device, 4 at a time and starting with the grid on screen, in its sort order (`warmFirst`). |
| `components/Cover.tsx`, `lib/placeholders.ts`, `public/sw.js` | Covers. Navidrome encodes resized covers as WebP (`ND_ENABLEWEBPENCODING`), always re-encoded (`square`). Grid art is 220 px times the pixel ratio rounded up to 1x, 1.25x, 1.5x or 2x (220, 275, 330 or 440); lazy covers switch to eager two screens before they scroll into view; large art (Now Playing and album pages) is Now Playing's widest, 680 CSS px, times the pixel ratio rounded up to 1x, 1.25x, 1.5x or 2x (`largePx`): 680 px on a 1440p desktop, 850 on a 3200x2000 laptop at 1.25x, 1360 on a MacBook Pro. Until a cover has loaded it shows its 16 px placeholder from the sidecar, upscaled and so blurred, or fades in once loaded when there is none; it never paints top to bottom. `COVER_REV` in `api/subsonic.ts` is part of every cover URL: bump it, with the cache name in `sw.js` and `session.ts`, to make every browser fetch covers again. |
| `lib/playcounts.ts`, `lib/matchLibrary.ts` | "Most played" counts and per-track counts: the signed-in user's own play history, added up per album and per track and matched to the library in the browser. Editions of one album are added up, and played albums that aren't in the library are listed under the grid. While the history can't be loaded, Navidrome's own play counts are used, with a note. `trackKeys` in `lib/normalise.ts` drops guest credits and, only when the other side lacks it, a remaster or live suffix. `lib/matchLibrary.ts` is the four-pass matcher shared with the RYM import. |
| `views/ImportView.tsx`, `lib/rym.ts` | The RateYourMusic ratings import at `#/import`. It reads the JSON export (`artist`, `title`, `rating`), matches it to the library in four passes (exact, name variants, spelling, unique title), shows a preview, and writes one batch. The sidecar backs up `ratings.json` first. Matching is unit-tested with real pairs. |
| `components/SearchOverlay.tsx`, `lib/fuzzy.ts`, `lib/query.ts` | Type-to-search over any view. A unit-tested fuzzy scorer over the library index shows albums and artists at once. The server's `search3` results then take the lead, and local matches it missed are added after them. Typed filters (`year:`, `genre:`, `artist:`) are parsed and applied by `lib/query.ts` (unit-tested); an empty search lists recent picks from `localStorage`. |
| `views/HomeView.tsx`, `lib/home.ts` | The `home` tab at `#/home`, where the app opens (an empty hash and the wordmark land there): `> good evening, <user>`, the last 7 days in one line, then rows of covers that scroll sideways, each hidden when empty. Jump back in (the last distinct albums played), unfinished (started in the last 14 days, 2+ but under 60 % of the tracks played), on this day (this day of the month in earlier years, then months), new in the library (added in the last 90 days, unplayed), rediscover (played twice through or rated 4+, not in 90 days) and staff picks. After jump back in, `your mixes` (`lib/mixes.ts`, unit-tested, `components/MixCard.tsx`): up to four cards, each a group of your most played artists of the last 90 days that you play in the same sessions (the top artist left and its five closest, again), with a 2×2 collage of their newest covers; each named after the genre at least 60 % of its artists' albums share (`shoegaze mix`), else its lead artist (`Slowdive mix`), a genre an earlier card took falling back to the artist; one opens a radio of that name seeded by a few of each artist's most played songs. The last card, discovery (dashed, a `?` over the unheard covers), opens a radio named `discovery · <date>` seeded by an unplayed track from each of the first three unheard albums, then the mixes' artists' least played tracks (at most one play), unplayed first; shown when there are mixes or unheard albums. The day seeds a little jitter, so the mixes hold through a day and shift the next; hidden under 30 plays in the window. After the mixes, `you haven't heard` (`unheard`): albums with no plays from you, ranked by radio's album score (shared sessions, genre, era; an album by the same artist counts as close) against your five most played albums of the last 90 days (all time when those are empty), two per artist, twelve in all, steady through a day. Above listening now, `your request is in`: your wishlist requests an admin marked added since you last dismissed the line (the last 14 days before that; remembered per user in this browser and cleared on sign-out), each linking to its album when the library has it, else to the wishlist; the wishlist is fetched once per sign-in for it. Drawn from the cached library and play history, matched to albums once with the play counts. A hovered or focused card takes its album's own palette. The row rules are unit-tested. |
| `components/ListeningNow.tsx`, `lib/nowPlaying.ts` | Listening now: what the other users are playing, from Navidrome's `getNowPlaying`. One poll every 30 s, shared by home and the sidebar, and only while the tab is visible (coming back refreshes at once). Home shows a line per user (cover, `name ▶ title · artist`, how long ago, linked to the album and artist) under the greeting; the desktop sidebar a compact list of up to 4 under the nav. Your own entry is left out, each user shows their most recent player, and both hide when nobody else is listening. A failed poll keeps the last answer for 2 minutes. Each line has a ▶ to listen along: it plays their track and starts a radio from it (`alice's <title>`). |
| `views/StatsView.tsx`, `lib/stats.ts`, `lib/scrobbles.ts` | The `stats` tab at `#/stats` (`#/lastfm` redirects): the signed-in user's play history, cached in IndexedDB per user and topped up with only the new rows. The player reports each play to the sidecar once it counts (half the track or 4 minutes), and it shows at once. Aggregated in memory for a 7/30/90/180/365-day rolling window. Summary with the change against the previous window, top artists, albums and tracks matched to the library, the listening clock (weekday × hour, a 24-hour dial and month × hour, for the period, a calendar year or all time), a year of listening (the last 53 weeks day by day, shaded by minutes listened, with the current and longest streak), the over-time chart and the recent plays (`components/RecentScrobbles.tsx`). Its header links to wrapped (`views/WrappedView.tsx`, `lib/wrapped.ts`, `#/wrapped/<year>`): a calendar year as cards to step through, each coloured from its album's cover (hours, top artists with their top song, top 5 albums, the song looped most in one day, new artists, night owl or early bird, longest streak, the first song of the year) and a summary card that saves as a 1080×1350 PNG drawn on a canvas (`lib/wrappedImage.ts`; shared through the share sheet on phones); home links to it in December and January once the year has 50 plays. The aggregation is unit-tested, including local-time days across DST. |
| `components/StackedChart.tsx` | The over-time stacked area chart in plain SVG (no chart library): hover or tap tooltip built from text nodes, legend isolation, drag to zoom, arrow keys, and a hidden data table for screen readers. Series colours come from `seriesColors` in `lib/theme.ts` (3:1 on the background, neighbours 0.08 apart in OKLab; unit-tested). |
| `views/WishlistView.tsx` | The `wishlist` tab at `#/wishlist`: album requests as one old-style forum thread. Anyone posts a request (artist, album, year, a message) and votes it up or down; open requests sort by score ("top") or oldest first ("new"), and the choice is remembered. Admins get mod tools to lock a request as added or declined, or reopen it; locked ones move to the archive. A request already in the library links to its album. |
| `lib/perf.ts` | Always-on User Timing marks for playback and the album grid. Run `nichePerf()` in the browser console for a table with medians. It also summarises them, with resource timings, for the admin tab, and formats the plain-text report (no URLs, unit-tested). |
| `views/AdminView.tsx`, `lib/admin.ts` | The admin-only `admin` tab at `#/admin` (`#/perf` redirects), shown when Navidrome says the user has `adminRole` (loaded once per sign-in). Status indicators, uptime and versions (the app's build time and git commit come from Vite `define`; `up.sh` passes the commit as a build arg), sparklines of the last hour, the request table, storage, the library scan with `[ rescan ]` (Subsonic `startScan`; Navidrome itself refuses non-admins), users, and this browser's numbers with `[ copy as text ]`. Users is a dropdown of every account the sidecar knows (a play log, or seen in the app). Picking one shows when they were last online, their play count and last play, the same stats as the stats tab, and `[ remove ]`. Below it, a form creates a regular account. Both ask for your own password. It refreshes every 5 seconds while visible. |
| `lib/theme.ts` | The cover-driven theme: OKLab clustering, contrast rules and the final check, with unit tests. |
| `lib/` (rest) | Hash router, data-loading hooks and formatting. |
| `public/sw.js` | Service worker that keeps cover art across sign-ins (secure contexts only). |
| `components/`, `views/` | UI. Styles are CSS modules next to the components, plus `styles/global.css` for tokens and shared controls. |

**Playback.** Each track plays from `/rest/stream?id=…&format=raw` in a plain `<audio>` element. `format=raw` makes Navidrome serve the original file, which supports HTTP Range requests. When you seek, the browser fetches only the bytes it needs and does not download the whole file.

**Scrobbling** (`player/scrobble.ts`):

- When a track starts, the app sends "now playing" (`submission=false`).
- The app sends one full scrobble (`submission=true`, with the start time) after you have **actually listened** to half the track or 4 minutes, whichever comes first.
- Listening time counts only real playback. Skipping ahead with a seek does not count.
- Tracks of 30 seconds or less are never scrobbled. These are the Last.fm rules.
- Repeat-one starts a new play.

**Error handling**

- If the server says the credentials are no longer valid (Subsonic error 40–44, for example after a password change), the app clears the session and returns to the sign-in screen with a message.
- If the network drops, a banner appears. A stream that died can resume from its position when you press play.
- If a track fails to play, the app pings the server to find out why. If the server is fine, the file is the problem: the app shows a message and skips to the next track. After three failures in a row it stops.
- If cover art is missing, a neutral placeholder appears.

**Extending.** Add the endpoint to `api/subsonic.ts` (Navidrome's API reference: <https://opensubsonic.netlify.app/>). Then build the view in `views/` and register its route in `components/Shell.tsx` (`RouteView`).

## Security model

- **Credentials.**
  - The password is used once, at sign-in, to compute `token = md5(password + salt)` with a random salt. It is never stored and never sent.
  - Requests carry only `u`, `t` and `s`.
  - The token and salt work together like a password for this server. They live in sessionStorage, which is cleared when the tab closes, or in localStorage if you choose "stay signed in". Sign out clears both.
- **Nothing is public.**
  - Caddy proxies only `/rest/*` and `/niche/*`. Navidrome's own UI and its `/auth`, `/api`, `/share` and `/public` routes are not reachable through the proxy.
  - Sharing is disabled (`ND_ENABLESHARING=false`).
  - Navidrome rejects every `/rest` call without valid credentials, including `stream`, `download` and `getCoverArt`. The sidecar answers `401` to any `/niche` call whose credentials Navidrome does not accept.
  - Navidrome's Prometheus metrics (`ND_PROMETHEUS_ENABLED`, for the admin tab) stay on the internal Docker network: Caddy answers `404` for `/metrics`.
  - The `/niche/admin/*` endpoints (the admin tab) also require Navidrome's `adminRole`, checked by the sidecar with the caller's own credentials through `getUser` and cached for 5 minutes like the auth check. A valid non-admin gets `403`. Hiding the tab from non-admins is only a convenience. The endpoints report whether secrets are set, never their values, and pass error messages through the same redaction as the logs. The sidecar has no access to the Docker socket.
  - Creating and removing accounts on the admin tab uses Navidrome's native `/auth/login` and `/api/user` (its Subsonic `createUser` and `deleteUser` answer 501), which only the sidecar can reach. The sidecar still holds no credentials: each request carries the acting admin's own password, which signs in for that one call, and the token is dropped after. A wrong password is `400`. New accounts are never admins, and need a password of at least 8 characters. A removed account's play log is renamed to `plays/<user>.ndjson.removed-<time>`, not deleted. Its `/niche` credentials stay in the sidecar's 5-minute auth cache; Navidrome refuses its `/rest` calls at once.
  - **The sidecar's files belong to the owner.** `listened.json` and `ratings.json` are shared by every account, so only admins may change them: every `PUT`, `DELETE` and `POST` to `/niche` needs `adminRole` (`needsAdmin` in `server/auth.ts`), except `POST /niche/plays`, which writes only the caller's own play log, and the wishlist's `POST /niche/wishlist` and `PUT /niche/wishlist/<id>/vote`, where every write is tagged with the caller's own name. Other accounts can read your ratings but only their own play history (admins see everyone's on the admin tab), and the app shows them ratings without the stars control and no import link.
  - `scripts/smoke-test.sh` checks all of this. See below.
- **Rate limiting.**
  - Sign-in (`/rest/ping`) is limited to 10 requests per minute per IP. Through Funnel, "IP" is the visitor's real address (see Option A).
  - Cover art (`getCoverArt`) is capped at 1500 per minute per IP, because a long list loads one image per row. Caddy also lets the browser cache art for a year (cover IDs end in a hash of the image, so a cached URL never goes stale), so revisits do not count again.
  - Over HTTPS or on localhost, a service worker (`frontend/public/sw.js`) also keeps covers across sign-ins, keyed by cover ID and size without the auth parameters. It stores only `200` image responses for hash-versioned IDs. Signing out deletes that cache, because it serves covers without credentials. Plain-HTTP LAN access has no service worker (browsers allow one only in a secure context), so there the browser cache lasts one session.
  - All other `/rest` calls share a cap of 600 per minute per IP.
  - Subsonic sends credentials with every request, so an attacker could also guess passwords through other endpoints. These higher caps bound that, but they are not as strict as the sign-in limit. Use a long password.
  - For stronger protection, run fail2ban on Navidrome's `API: Invalid login` log lines.
- **HTTPS.** On a LAN, plain HTTP is convenient, but anyone on the network can see the token. For access from outside your home, use one of the HTTPS options in [Access from other networks](#access-from-other-networks-work-phone-data).
- **Logs.** Caddy's access log is off, and Caddy redacts `t`, `s` and `p` (a plaintext password some Subsonic clients send) from the URIs it logs in warnings.
- **Headers.** The app is served with a strict Content-Security-Policy, `Referrer-Policy: no-referrer` and `frame-ancestors 'none'`.
- **Docker networking.** If you run Caddy behind another reverse proxy, client IPs reach Caddy as the proxy's IP. Configure `trusted_proxies` so that rate limiting stays per-client.

## Testing

```sh
cd frontend && npm install
npm test            # unit tests (auth, scrobble timing, sorting, matching, ratings, search, theme, ...)
npm run typecheck   # strict TypeScript
npm run dev         # dev server on :5173, proxies /rest to the stack on :8080
```

**UI harness.** `scripts/ui-harness.mjs` runs the app in headless Chromium against a fake Navidrome and sidecar, with a rich made-up library, two years of plays, wishes, lyrics and friends listening. Use it for screenshots and checks without a backend. It needs Playwright, which is not a dependency: run `npx -y playwright@latest install chromium` once, and set `PLAYWRIGHT_DIR` to the `node_modules` that holds it if it can't be found. Every request outside localhost is blocked. Steps and env vars are listed at the top of the file:

```sh
cd frontend && npx vite --port 5190 &
BASE=http://localhost:5190 node scripts/ui-harness.mjs /tmp/out home albums album/al1 "@click:button:has-text('play')" now
DESKTOP=1 W=1280 H=900 BASE=http://localhost:5190 node scripts/ui-harness.mjs /tmp/out-desktop home stats
```

Smoke-test a running stack (bash; on Windows, run it from Git Bash or WSL). It checks auth, that no media is public, Range support and the sidecar's endpoints. Rate limiting and scrobbling are optional:

```sh
ML_USER=yourname ML_PASS='your password' ./scripts/smoke-test.sh http://localhost:8080
ML_USER=yourname ML_PASS='your password' ./scripts/smoke-test.sh http://localhost:8080 --rate-limit   # locks out sign-in for ~1 min
ML_USER=yourname ML_PASS='your password' ./scripts/smoke-test.sh http://localhost:8080 --scrobble     # submits a real play (and to Last.fm when forwarding is on)
# ML_USER should be an admin. To also check that a non-admin gets 403 from the admin tab and from writes:
ML_NONADMIN_USER=smoke ML_NONADMIN_PASS='its password' ML_USER=yourname ML_PASS='your password' ./scripts/smoke-test.sh
```

---

## Design notes

The brief is a monospace, terminal-like interface that stays album-art-forward. These are the decisions behind it:

- **One typeface.**
  - **JetBrains Mono** (weights 400 and 700) is used for everything. It is bundled at build time through Fontsource, so the app makes no third-party font requests (`font-src 'self'`).
  - Hierarchy comes from size and weight only. Titles are large and bold, and body text is 14px.
  - Durations, track numbers and tracklists line up for free, because every character is the same width. Ligatures are off, so `--` and `->` in titles stay as typed.
- **Terminal language.**
  - `>` prompts mark page titles, the wordmark and the current nav item. A blinking block cursor `▌` follows the wordmark, and text fields use a block caret where the browser supports `caret-shape`.
  - UI labels are lowercase and read like comments (`# now playing`). Album, artist and track names keep their own case.
  - Buttons are bracketed (`[ play ]`). In sort controls, the chosen option shows its brackets (`[album artist]`). Toggles read `[ ]` and `[x]`.
  - Covers, buttons and sheets have square corners. The slider thumb is a block, like a cursor on a line.
- **Every colour is a token.**
  - Colours are CSS custom properties in `styles/global.css`. The module CSS files contain no colour literals, so a theme can replace the values live.
  - The default theme is a near-black background, off-white text and one phosphor-green accent. Every text tier (`--text`, `--muted`, `--faint`) has at least 4.5:1 contrast against the background and both surfaces.
  - **Terminal palettes**: what shows when nothing plays is phosphor (the default), amber, ice, paper (a light one) or mono, picked in the shortcut sheet, the phone's `more` sheet or with `>theme <name>`, and remembered per device. `keep the palette` (`>theme pin`) keeps it while music plays too; `follow the cover` (`>theme follow`) brings the cover theme back. The palettes other than phosphor are built from a background and an accent by the cover builder, so they pass the same checks (unit-tested).
  - **While a track plays, the whole theme comes from its cover** (`lib/theme.ts`).
    - The grid-size cover (already cached) is sampled at 64×64 without smoothing and clustered in OKLab. Each cluster keeps its real chroma (median lightness, 80th-percentile chroma), not a greyed mean. The colour covering the most area becomes the background at its own lightness and chroma, so a mostly blue cover gives the same blue page.
    - The accent is the most vivid other colour (chroma × √area, from 1 % of the area). With none, it takes the background's own hue; a black-and-white cover gets a neutral accent. It never invents a hue. The accent colours titles, the active sort and nav item, the play button, counts, stars, fills and section rules (`--accent-line`); selected and hovered rows use `--accent-surface`.
    - Hard rules keep it readable:
      - Every text tier, and the accent, has at least 4.5:1 contrast on the background, both surfaces and `--accent-surface`. Line-strong and accent-line have 3:1, and text on an accent fill 4.5:1.
      - When the background leaves no room for three text tiers, muted and faint become the text colour and the hierarchy is carried by weight and size.
      - Text is light or dark, whichever contrasts more.
    - Every rule is checked once more on the final colours. Secondary tokens fall back to the text colour rather than rejecting the theme. The rules have unit tests, including 500 random palettes.
    - In a dev build, `#/debug/theme` shows every library cover with its theme and the tuning stats.
    - All colour tokens are registered custom properties (`@property`), so the page crossfades when the track changes.
- **Rules instead of boxes.**
  - Hairline 1px rules separate content. There are no cards, shadows or gradients (apart from the slider's hard-edged fill and the album grids' hover light).
  - The album grids' hover light: around the pointer, each card's cell turns its album's exact dominant colour (`theme.bg`, the background playing it would apply), so a pointer between albums shows every neighbour in its own colour, blended across the gaps in OKLab. A faint dot lattice, fixed to the grid, lies over the colour and the covers. Card text follows the light per pixel: a copy of the text in the album's own checked palette is masked by the light's shape, so inside the light the text reads on its album's colour, outside it on the page's, with no tile edges. The light stretches along fast motion and its edge softens while moving; nothing moves at rest. Hover devices only; no stretch or softening under reduced motion.
  - Track lists read like a printed tracklist.
- **Art first.**
  - Album grids are mostly cover art with two quiet lines of text.
  - Now Playing sizes the cover to the viewport height, so the art, title and controls all fit above the fold. The page keeps the plain `--bg`, the same colour as the album grid (no accent wash). On desktop, a block-character spectrum of the real audio sits under the controls. A facts line gives the format and bitrate, your plays of the track and the day you first played it. Below, `[ queue ] [ lyrics ]` switches the queue for the track's lyrics when it has some (none: no tab). Quiet labels in the queue say where the upcoming tracks come from: `# next up` for what you queued with play next or add to queue, `# next from <album>` for the rest of the album, `# radio · <station>` for the radio's picks; the played tracks fold under `# played (n) ▸`, folded by default and remembered for the session. Lyrics: synced lines follow the song in the accent colour, a click seeks to one, and the box keeps the line a third of the way down unless you have just scrolled it. `[ full ]` beside the tabs (or the `lyrics` command) opens them full screen over a wash of the cover: the line playing large in the accent colour, two either side fading out, the column gliding from line to line (no glide with reduced motion), a click on a line seeks; plain lyrics are a page of large text. Esc or Back closes it. At 1280 px and wider that panel fills the column beside the cover instead, under the controls and scrolling inside itself, so the page doesn't scroll; the spectrum becomes a strip beside the transport. Elsewhere on a wide screen the player bar's queue button (or `\`) opens a side panel instead: the cover small, title, heart and facts, and the same `[ queue ] [ lyrics ]`, while the page narrows beside it. It stays open or closed across reloads and hides on Now Playing itself. In Chrome and Edge, the bar's mini player button (or the `mini player` command) floats the player in a small always-on-top window, through the Document Picture-in-Picture API: the cover in the theme, title and artist, previous / play / next, the heart and a thin progress line; Space and ←/→ work in it too. Closing it, or the tab, puts things back; browsers without the API show no button.
- **Motion** is 150–250 ms. It covers colour and opacity changes, a 4px rise when content appears, and the play button on album covers. Compact buttons squash to 0.97 on hover and stretch to 1.03 when pressed, with a small overshoot; full-width rows don't scale. It is disabled under `prefers-reduced-motion`, and the cursor stops blinking.
- **Phones.**
  - The sidebar becomes a bottom tab bar: home, albums, artists, songs, search and more. "more" opens a sheet with stats, the wishlist, the admin pages and sign out.
  - The player shrinks to a mini bar with a 2px progress line. Tap it for the full Now Playing view, which scrolls as one page with its queue.
  - Swipe the mini bar, or Now Playing's cover, left for the next track and right for the previous one; the title or cover follows the finger and springs back short of a third of the way (a quick flick is enough). Swipe down on the cover from the top of the page to close Now Playing. Swipe a queue row left to remove it (`[ undo ]` on the toast; the playing row stays). Up and down elsewhere always scroll; under reduced motion nothing slides, but the swipes still work.
  - Back (button or swipe) closes search and the sheets instead of leaving the page under them.
  - The action menu becomes a bottom sheet. For a single track it also links to the album and the artist. A long press on an album cover or a track row opens it there and then (a light buzz where the phone supports it); moving or scrolling the row lets the press go.
  - Track rows show the artist and album under the title.

## Known limitations / next steps

- The queue is not saved across page reloads.
- Playback is gapless in Chrome, Edge and Firefox for MP3s. Safari and iOS still hand over between two elements, which leaves a gap of about 10–20 ms, and so do non-MP3 files.
- The app has no playlists (removed in FIXMAP-2 F12). Playlists stored in Navidrome stay on the server; manage them with Navidrome's UI through `compose.admin.yml`.
- The Songs view pages through `search3` with an empty query, which is Navidrome-specific behaviour.
- On Windows, Docker Desktop reaches `./data` and your music folder through file sharing. This is slower than native Linux, and Navidrome cannot get change notifications, so new music appears at the hourly scan or after a restart. The Windows setup has been checked under Wine with a stand-in for Docker, but not on a real Windows machine.
