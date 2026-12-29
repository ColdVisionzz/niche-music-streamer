# niche for Windows, Linux and macOS

The web app in a window of its own, with a player written in Rust behind it. The screens are the same frontend, from the same source; the app adds what a browser tab can't do:

- **Gapless for every format**, FLAC, Opus and M4A too, not only MP3 as in a browser. The equalizer, the spectrum and `>speed` run in the app as well.
- **Media keys** and the system's own controls: MPRIS on Linux (`playerctl`, the widgets of KDE and GNOME), the media flyout on Windows, Now Playing on a Mac.
- **A tray icon.** Closing the window while music plays leaves it playing; the icon, or starting niche again, brings the window back. When nothing plays, closing quits.
- **Offline over plain `http://` too**: the ↓ on an album, or beside **liked**, keeps the songs on this computer.
- It opens at once, with or without a connection, and you stay signed in.

## Install

[Download the newest version](https://github.com/ColdVisionzz/niche-music-streamer/releases/latest); its page says how to install it. It tells you about later ones by itself.

## Build

You need [Rust](https://rustup.rs) (1.92 or newer) and Node 24. On the first start the app asks for your server's address.

### Arch Linux

```
cd desktop/arch && makepkg -si
```

builds the last commit of this checkout and installs it as a package. To only try it:

```
sudo pacman -S --needed webkit2gtk-4.1 alsa-lib openssl cmake base-devel
cd frontend && npm ci && npm run build
cd ../desktop && cargo run --release -p niche
```

Sound goes through ALSA to whatever the system plays with: with PipeWire install `pipewire-alsa`, with PulseAudio `pulseaudio-alsa`. The tray icon speaks StatusNotifierItem, which KDE, Hyprland's and Sway's bars show by themselves and GNOME with the AppIndicator extension. Other distributions work the same way, with their names for those packages.

If the window stays blank with an NVIDIA card, start it with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

### Windows

With the [Visual Studio C++ build tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) and [CMake](https://cmake.org/download/) (the Opus decoder is built with it):

```
cd frontend && npm ci && npm run build
cd ..\desktop\app
cargo install tauri-cli --locked
cargo tauri build
```

The installer is in `desktop\target\release\bundle\nsis`; it installs for your user only and needs no administrator. It isn't signed, so SmartScreen asks once. Windows 11 has the WebView2 runtime it shows the pages with; on Windows 10 the installer fetches it.

### macOS

For macOS 14 or newer: on an older one the music may stop some time after the window is closed. With Xcode's command line tools and CMake:

```
cd frontend && npm ci && npm run build
cd ../desktop/app
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npx @tauri-apps/cli@2 build --target universal-apple-darwin
```

It isn't signed by a developer Apple knows, so a downloaded copy is refused the first time: open it, then System Settings → Privacy & Security → Open Anyway. Closing the window leaves niche running, as Mac apps do; ⌘Q quits.

## When the server gets a new version

Nothing to do. The app looks for a newer frontend on your server at each start, when the page is reloaded, when the window comes back from the tray and every six hours, and fetches it in the background. It is used from the next start, or at once with **reload** on the notice. A new app is needed only when the Rust code changes. If that change alters what the page and the app say to each other, raise `DESKTOP` in `app/src/web.rs` and `frontend/src/lib/desktop.ts` (or `BRIDGE`, for what the Android app says too): an app then leaves a frontend alone that it wouldn't understand.

## Releases and updates

Merging a change to an app (`desktop/app`, `desktop/audio`, `desktop/arch`, `android`) into `main` releases it: the workflow [Apps](../.github/workflows/apps.yml) gives it the next number, builds and tries all four apps, and publishes them together. If one fails, nothing is published. On a pull request it does the same without publishing, and the files are on the run's page for two weeks. The number is one above the last release's; for a new minor or major version run `node scripts/set-version.mjs 0.2.0` and commit that.

The apps read `latest.json` from the newest release at their start and every six hours. That asks GitHub, and says nothing about you or your server.

- **Windows and macOS** fetch the new version in the background, check its signature and show a notice. **restart** puts it in place; until then nothing changes. Everything stays: the sign-in, the downloads, the queue.
- **Arch Linux** shows the notice, and **get it** opens the page with the package: installing is pacman's work.
- **Android** opens the APK in the browser, and asks before it installs.

The workflow needs three secrets in the repository:

| Secret | What it is |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Signs the updates for Windows and macOS. The apps have the public half (`pubkey` in `app/tauri.conf.json`) and take nothing else. Made with `npx @tauri-apps/cli@2 signer generate`, without a password. |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PROPERTIES` | The two files of the [Android key](../android/README.md#the-key), the first as base64. |

Keep a copy of each outside GitHub, which never shows them again. Without the first, installed desktop apps can't update themselves any more; without the others, Android won't put a new version over the old one. In a fork, use keys and an address (`endpoints`) of your own.

## How it works

The page is served at an address of the app's own, `niche://localhost` (`http://niche.localhost` on Windows). It never plays anything itself: it tells the app what to play and hears back where it is.

| File | What it does |
|---|---|
| `app/src/main.rs` | The window, and what happens when it closes. |
| `app/src/pages.rs` | Answers the page's requests: the frontend's files, covers seen before; `/rest` and `/niche` go on to the server. |
| `app/src/bridge.rs` | The messages between the page and the app. |
| `app/src/web.rs` | The frontend's files: the ones in the app, or a newer set from the server. |
| `app/src/updates.rs` | Looks for newer versions of the app and the frontend, and installs them when asked. |
| `app/src/server.rs` | Finds the server behind what was typed. HTTPS is tried first; plain HTTP is a guess only for an address at home. |
| `app/src/downloads.rs` | The kept songs and covers. What to keep is decided in `frontend/src/lib/offline.ts`. |
| `app/src/session.rs` | The server's address, and the sign-in. |
| `app/src/media.rs`, `mpris.rs`, `flyout.rs`, `tray.rs` | Media keys, the system's controls and the tray. |
| `audio/` | The sound, as a crate of its own that knows nothing of the rest: a song is fetched, decoded a few seconds ahead, joined to the next one sample for sample, and goes through speed, volume and equalizer to the system's default device. It follows when that changes. |

The page's end is `frontend/src/lib/desktop.ts` and `frontend/src/player/nativeAudio.ts`, which stands in for the `<audio>` element.

Files are in `~/.local/share/io.github.coldvisionzz.niche` and `~/.cache/io.github.coldvisionzz.niche`; on Windows in `%APPDATA%` and `%LOCALAPPDATA%` under the same name, on a Mac in `~/Library/Application Support` and `~/Library/Caches`. The sign-in is in the system's keyring. On a Mac, and on Linux without a Secret Service, it is in `session.json` in the first of those folders, which only your user can read. Signing out deletes the songs, the covers and the sign-in.

Over plain `http://`, anyone on the same network can read what the app and the server say, sign-in included, as in a browser. Use HTTPS away from home ([remote access](../docs/remote-access.md)).

## Checks

```
cd desktop
cargo test
cargo clippy --all-targets
```

The tests play files from `audio/fixtures` into memory and compare what comes out with the tone that went in, the joins between songs included. `NICHE_NO_SOUND=1` runs the app without a sound device.

`check/` uses a finished app against a made-up server, as the workflow does on GitHub's machines: `mac.sh` installs a `.dmg`, plays an album, closes the window and comes back; `update.mjs` installs an older version on Windows or a Mac and lets it update itself. Both are for a throwaway machine.

## Known limitations

- A song is held in memory while it plays: about 30 MB for a FLAC of four minutes, up to a few hundred for an hour-long one.
- An M4A keeps the silence its encoder put at the ends, so between two of them there is a gap of some 50 ms.
- Nobody has used it on a Mac of their own yet, only on GitHub's.
- The apps aren't signed by a developer Microsoft or Apple knows, so the first install shows a warning.
