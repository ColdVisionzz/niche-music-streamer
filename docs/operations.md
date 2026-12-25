# Running it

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

From then on, every play reaches Last.fm through Navidrome: "now playing" when a track starts, and a scrobble with the track's start time once you have heard half of it or 4 minutes (a skip ahead is not counted as listening; Last.fm itself doesn't take tracks of 30 s or less, the app's own history does). The browser never talks to Last.fm, and nothing reads from it: since 2026-12-01 Last.fm answers API reads only for Pro accounts. The app keeps its own play history instead (`./data/niche/plays`).

## Moving to another machine

All state is in this folder:

- `./data/niche`: the sidecar's JSON files, pretty-printed so you can edit them by hand. `listened.json` lists the albums marked as listened (no longer shown in the app; the Unlistened sort now means unrated albums), and `ratings.json` holds album ratings from 0.5 to 5 stars. Only releases with 2 or more tracks take a rating; a rating stored on a single stays in the file but is not shown. A hand edit shows up after a page reload. To undo a batch import, copy a `ratings.backup-*.json` back over `ratings.json`. `plays/<user>.ndjson` holds each user's play history, one play per line (`{uts, artist, album, track}`), appended as plays count.
- `navidrome.toml` (versioned, mounted read-only into Navidrome): settings environment variables can't express. It limits artist credits to the artist tags (`TPE1`/`ARTIST`), because Navidrome's default also reads `author`, where Deezer downloads store the songwriter. After changing it, touch the affected files or run a full scan so Navidrome reads them again.
- `./data/navidrome`: the database (users, play counts, playlists, scrobble history) and the image cache (resized covers, capped at 1 GB by `ND_IMAGECACHESIZE`).
- `./data/caddy`: TLS certificates, if you use a domain.
- `./data/tailscale`: the Tailscale login for this server. The new machine keeps the same `….ts.net` address. Don't run two copies at once.
- `.env`, especially `ND_PASSWORDENCRYPTIONKEY`.

To move:

1. Run `docker compose down` on the old machine.
2. Copy the whole project folder, including `.env` and `data/`. For example: `rsync -a niche-music-streamer/ newhost:niche-music-streamer/`.
3. Copy or mount your music on the new machine. Change `PUID`/`PGID` in `.env` if the user IDs differ.
4. Run `./up.sh /new/path/to/music` (Linux / macOS) or `up.cmd D:\Music` (Windows).

Navidrome identifies tracks by their path relative to the music folder, so play counts and playlists survive as long as the folder layout inside the music folder stays the same. The CPU architecture can differ between machines.

## Deploying to a server

`scripts/deploy.sh` updates a server from your own machine over SSH.

One-time setup, with an SSH host called `vps`:

1. On the server, install Docker, git and `sqlite3`, and create the folders. Then run `git init -b main /srv/niche` and `git -C /srv/niche config receive.denyCurrentBranch updateInstead`.
2. On your machine, run `git remote add vps vps:/srv/niche`.
3. Run `git push vps main`, then create `.env` in `/srv/niche` on the server.
4. If your host or folders have other names, set `DEPLOY_HOST`, `DEPLOY_DIR`, `DEPLOY_MUSIC` and `DEPLOY_BACKUPS` in your local `.env`. The git remote must have the same name as `DEPLOY_HOST`.

Then, for every deploy:

```sh
./scripts/deploy.sh          # deploy HEAD
./scripts/deploy.sh <sha>    # deploy (or roll back to) any other commit
```

The script refuses to run with uncommitted changes. It pushes the commit to the server's checkout, which updates the server's working tree directly (`receive.denyCurrentBranch updateInstead`), so the server needs no GitHub access. Over SSH it then saves `navidrome-<timestamp>.db` (a `sqlite3 .backup` copy) and `niche-<timestamp>.tgz` to `/srv/backups`, and runs `./up.sh /srv/music`. Old backups are not pruned.

Rolling back the code does not roll back the database: an older Navidrome may not read a database that a newer one has upgraded, so restore the matching backup too.

To restore a backup: stop `navidrome` and `niche`, copy the `.db` over `data/navidrome/navidrome.db` after removing the old `navidrome.db-wal` and `-shm`, untar the niche archive into `data/`, then run `./up.sh /srv/music`.

## Testing

```sh
cd frontend && npm install
npm test            # unit tests (auth, scrobble timing, sorting, matching, ratings, search, theme, ...)
npm run typecheck   # strict TypeScript
(cd ../server && node --test)   # needs Node 24; older versions find no tests
npm run dev         # dev server on :5173, proxies /rest to the stack on :8080
```

**UI harness.** `scripts/ui-harness.mjs` runs the app in headless Chromium against a fake Navidrome and sidecar, with a rich made-up library, two years of plays, wishes, lyrics and friends listening. Use it for screenshots and checks without a backend. It needs Playwright, which is not a dependency: run `npx -y playwright@latest install chromium` once, and set `PLAYWRIGHT_DIR` to the `node_modules` that holds it if it can't be found. `SIDECAR=http://localhost:3100` and `USER_=alice` let two of them listen together through a real sidecar. Every request outside localhost is blocked. Steps and env vars are listed at the top of the file:

```sh
cd frontend && npx vite --port 5190 &
BASE=http://localhost:5190 node scripts/ui-harness.mjs /tmp/out home albums album/al1 "@click:.play-button" now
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
