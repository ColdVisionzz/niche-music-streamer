# niche for Windows, Linux and macOS

The web app in a window of its own, with a player written in Rust behind it. The screens are the same frontend, from the same source; the app adds what a browser tab can't do:

- **Gapless for every format**, FLAC, Opus and M4A too, not only MP3 as in a browser. The equalizer, the spectrum and `>speed` run in the app as well.
- **Media keys** and the system's own controls: MPRIS on Linux (`playerctl`, the widgets of KDE and GNOME), the media flyout on Windows, Now Playing on a Mac.
- **A tray icon.** Closing the window while music plays leaves it playing; the icon, or starting niche again, brings the window back. When nothing plays, closing quits.
- **Offline over plain `http://` too**: the ↓ on an album, or beside **liked**, keeps the songs on this computer.
- It opens at once, with or without a connection, and the sign-in is kept by the system's keyring.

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

A pilot, for macOS 14 or newer: on an older one the music may stop some time after the window is closed. The job [Mac app](../.github/workflows/mac.yml) builds one `.dmg` for Apple Silicon and Intel, installs it and plays an album in it (`check/mac.sh`); the file is on the run's page for two weeks. On a Mac of your own, with Xcode's command line tools and CMake:

```
cd frontend && npm ci && npm run build
cd ../desktop/app
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npx @tauri-apps/cli@2 build --target universal-apple-darwin
```

It isn't signed by a developer Apple knows, so a downloaded copy is refused the first time: open it, then System Settings → Privacy & Security → Open Anyway. Closing the window leaves niche running, as Mac apps do; ⌘Q quits.

For a new version, raise `version` in `Cargo.toml` and `pkgver` in `arch/PKGBUILD`.

## When the server gets a new version

Nothing to do. The app looks for a newer frontend on your server at each start, fetches it in the background and uses it from the next start. A new app is needed only when the Rust code changes. If that change alters what the page and the app say to each other, raise `DESKTOP` in `app/src/web.rs` and `frontend/src/lib/desktop.ts` (or `BRIDGE`, for what the Android app says too): an app then leaves a frontend alone that it wouldn't understand.

## How it works

The page is served at an address of the app's own, `niche://localhost` (`http://niche.localhost` on Windows). It never plays anything itself: it tells the app what to play and hears back where it is.

| File | What it does |
|---|---|
| `app/src/main.rs` | The window, and what happens when it closes. |
| `app/src/pages.rs` | Answers the page's requests: the frontend's files, covers seen before; `/rest` and `/niche` go on to the server. |
| `app/src/bridge.rs` | The messages between the page and the app. |
| `app/src/web.rs` | The frontend's files: the ones in the app, or a newer set from the server. |
| `app/src/server.rs` | Finds the server behind what was typed. HTTPS is tried first; plain HTTP is a guess only for an address at home. |
| `app/src/downloads.rs` | The kept songs and covers. What to keep is decided in `frontend/src/lib/offline.ts`. |
| `app/src/session.rs` | The server's address, and the sign-in in the keyring. |
| `app/src/media.rs`, `mpris.rs`, `flyout.rs`, `tray.rs` | Media keys, the system's controls and the tray. |
| `audio/` | The sound, as a crate of its own that knows nothing of the rest: a song is fetched, decoded a few seconds ahead, joined to the next one sample for sample, and goes through speed, volume and equalizer to the system's default device. It follows when that changes. |

The page's end is `frontend/src/lib/desktop.ts` and `frontend/src/player/nativeAudio.ts`, which stands in for the `<audio>` element.

Files are in `~/.local/share/io.github.coldvisionzz.niche` and `~/.cache/io.github.coldvisionzz.niche`; on Windows in `%APPDATA%` and `%LOCALAPPDATA%` under the same name, on a Mac in `~/Library/Application Support` and `~/Library/Caches`. Without a keyring (no Secret Service running) the sign-in is in `session.json` there, which only your user can read. Signing out deletes the songs, the covers and the sign-in.

Over plain `http://`, anyone on the same network can read what the app and the server say, sign-in included, as in a browser. Use HTTPS away from home ([remote access](../docs/remote-access.md)).

## Checks

```
cd desktop
cargo test
cargo clippy --all-targets
```

The tests play files from `audio/fixtures` into memory and compare what comes out with the tone that went in, the joins between songs included. `NICHE_NO_SOUND=1` runs the app without a sound device.

## Known limitations

- A song is held in memory while it plays: about 30 MB for a FLAC of four minutes, up to a few hundred for an hour-long one.
- An M4A keeps the silence its encoder put at the ends, so between two of them there is a gap of some 50 ms.
- It has run on Arch Linux, on GitHub's Macs, and as the Windows build under Wine. Nobody has used it on a Windows PC or a Mac of their own yet.
