# niche for Android

The web app in an app of its own. The screens are the same frontend, from the same source; the app adds what a browser tab can't do:

- Downloads (the ↓ on an album, or for your liked songs on the songs page) go on with the app closed, wait for a connection and pick up again by themselves. They work over plain `http://` too, where a browser has no offline mode.
- It opens at once, with or without a connection.
- Playing goes on with the screen off, with controls on the lock screen, in the notification and on a headset.

Needs Android 8 and a current Android System WebView (the Play Store updates it).

## Build

A JDK 17 or newer, the Android SDK (platform 37), and Node 24:

```
cd frontend && npm ci && npm run build
cd ../android && ./gradlew assembleRelease
```

The APK is `app/build/outputs/apk/release/app-release.apk`. Copy it to the phone and open it, or `adb install` it. On the first start it asks for your server's address.

### The key

Android takes an update only when it is signed with the same key as the app it replaces. Make one once, in this folder:

```
keytool -genkeypair -keystore release.jks -alias niche -keyalg RSA -keysize 4096 -validity 10950
```

and name it in `keystore.properties`:

```
storeFile=release.jks
storePassword=…
keyAlias=niche
```

Git ignores both. Keep a copy somewhere safe: without them, a new version means uninstalling first, and the downloads go with it. With no `keystore.properties` the release is signed with this machine's debug key, which is fine for trying it out.

Releases are built and numbered on GitHub, with this key from the repository's secrets: see [Releases and updates](../desktop/README.md#releases-and-updates).

## When the server gets a new version

Nothing to do. The app looks for a newer frontend on your server at each start, fetches it in the background and uses it from the next start. A new APK is needed only when the Kotlin code changes. If that change alters what the page and the app say to each other, raise `BRIDGE` in `WebFiles.kt` and `frontend/src/lib/native.ts`: an app then leaves a frontend alone that it wouldn't understand.

## When there is a new version of the app

At its start and every six hours the app reads `latest.json` from this repository's newest release on GitHub. If the version there is higher, the page says so, and its button opens the APK in the browser; Android asks before it installs. The question carries nothing about you or your server, and any failure is silent.

To try it, serve a `latest.json` such as `{"version":"9.9.9"}` and build with `./gradlew assembleDebug -Platest=http://10.0.2.2:8000/latest.json`. A release build ignores that setting.

## How it works

| File | What it does |
|---|---|
| `MainActivity.kt` | The WebView, and the app's end of the bridge (`NicheNative`). Only your server's own page can talk to it. |
| `WebFiles.kt` | The frontend's files: the ones in the APK, or a newer set from the server. |
| `Local.kt` | Answers the page's requests from this device: those files, kept songs (whole or by range) and their covers. The rest goes to the server. |
| `Downloads.kt` | The kept songs, the list of those to come, and the WorkManager job that fetches them. What to keep is decided in `frontend/src/lib/offline.ts`. |
| `Playback.kt` | The media session and the service that keeps it playing in the background. The sound is the page's. |
| `Updates.kt` | Looks for a newer APK. |
| `Server.kt` | Finds the server behind what was typed. HTTPS is tried first; plain HTTP is a guess only for an address at home. |

The page's end of all this is `frontend/src/lib/native.ts`.

Over plain `http://`, anyone on the same network can read what the app and the server say, sign-in included, as in a browser. Use HTTPS away from home ([remote access](../docs/remote-access.md)).

`./gradlew testDebugUnitTest lintDebug` runs the checks. A debug build can be inspected from Chrome at `chrome://inspect`.
