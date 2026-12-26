# Using the player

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
| [ and ] | Loop: from here, to here; ] again ends it |
| \\ | Side panel: the playing track, its queue and lyrics beside the page (1280 px and wider; narrower, Now Playing). Also the player bar's queue button and the `panel` command |
| ? | Show every shortcut (also `? shortcuts` in the sidebar, or the `shortcuts` command) |
| Right-click (an album cover or a track row) | Its actions, at the pointer: play, shuffle, play next, add to queue, start radio, go to the artist, copy link. ↑ / ↓ or the letter at a row's end picks one; right-click elsewhere opens that one's instead. The player bar and the cover on Now Playing have it too. Shift + right-click keeps the browser's menu |
| ↑ / ↓, Enter, Shift + Enter, Ctrl / ⌘ + Enter (in search) | Move through results, open an album or artist or play a song, play a song or album next, add it to the queue (also the two buttons on its row). The `# top result` row comes first: the best match by name across artists, albums and songs, so Enter takes it |
| Esc | Close search, or leave a text field |
| Enter (on an album page) | Play the album |
| ← → ↑ ↓, Home / End (in an album grid; ← → in a home or album-page row) | Move between albums. Tab enters the grid at the album focused last and Tab again leaves it; Enter opens the album, Shift + Enter plays it, the menu key or Shift + F10 opens its actions. Space stays play / pause |
| Space / Enter, ↑ / ↓, Esc (on a queue row's `⋮⋮` handle) | Lift the row, move it, drop it or put it back. Seek and volume stay off while a row is lifted |
| Delete / Backspace (on a queue row or its handle) | Remove the row; focus moves to the next one, and **undo** on the toast puts it back |
| → / Space / Enter, ←, Esc (in wrapped) | Next card, previous card, leave. Or tap the card: its left third goes back, the rest on |

Shortcuts are ignored while you type in a field. On a phone, the `search` tab opens search. A button or slider that Tab brought focus to keeps its native Space and arrow behaviour; after a click, Space stays play / pause, except on a queue row's `⋮⋮` handle, which keeps Space for lift and drop.

**Screen readers and keyboard.** The first Tab stop skips to the page. Opening a page moves focus to its heading (not on first load or when only its `?query` changes). A track that starts playing is announced once you stop skipping, from one polite live region (`components/Announce.tsx`). Sheets and overlays are native modal dialogs, named by their title; closing one, or acting in it, returns focus to the control that opened it.

**Commands.** Search text that starts with `>` lists commands instead of results, fuzzy-matched like search (`lib/commands.ts`): `play / pause`, `next`, `previous`, `shuffle on|off`, `repeat off|all|one`, `clear queue` (drops what plays next; the playing track plays on, and **undo** on the toast puts the rest back after it), `sleep <minutes|end of track|end of album|cancel>`, `volume <0–100>`, `mute`, `like` / `unlike` (the playing track), `seek <1:30|+10|-10>`, `go home|albums|artists|songs|stats|wishlist|now`, `theme phosphor|amber|ice|paper|mono|pin|follow`, `radio`, `radio stop`, `radio tune <familiar|balanced|new>`, `journey <artist>`, `listen together` (again to close or leave the room), `join <user>`, `send this song`, `go blend`, `bring your history`, `back to <july 2019|summer 2016|a year ago>`, `pick up`, `note <a few words>`, `loop 1:10 1:40`, `speed 0.8 tape`, `equalizer`, `eq <preset|on|off>`, `panel`, `mini player`, `lyrics` (full screen), `random album` (opens one, weighted toward the unplayed and the not played in 180 days, never one of the last 10 picks; also **random album** in the albums header, Shift+click to play), `random album play` and `shortcuts`. Words after the command are its argument, so `>sle 30` then Enter starts a 30-minute sleep timer. ↑/↓ move, Tab completes, Enter runs.

**Search filters and recent picks** (`lib/query.ts`). Filters mix with free text: `year:1997`, `year:1990-1995`, `year:90s`, `genre:shoegaze` or `genre:"dream pop"` (a genre that starts with it, ignoring case and accents), `artist:slowdive`. Each shows as a chip under the field (× removes it). `search3` gets only the free text and its results are filtered: songs by their album, artists by any of their albums. Filters alone list the matching artists and albums, so `genre:rock year:80s` browses. A half-typed key (`ge`) completes with Tab, and the `# filters` row lists the keys. An empty search lists your last 8 picks (albums, artists and songs opened or played from search), each removable; they are kept per user in this browser and cleared on sign-out. When the server finds no album for three or more characters of free text, a last row offers **+ request "…" on the wishlist**: it opens the wishlist with the reply box filled in (`artist - album` splits on the dash, anything else is the album).

**Radio, journeys and skips.** **radio** on a song, an album or an artist plays on from there. Over its queue is a dial: `familiar` keeps mostly to songs you play, `new` mostly to ones you never have, `balanced` sits between; the next station starts where you left it. Each song it picked says why under its title (`↳ you play them together · 12 plays`). Pressing Next within half a minute counts as a skip: that song stays away for a while, two for one artist in three days hold back the rest of theirs, and the songs ahead are picked again. Hearing the song through forgives it. A **journey** (an artist's page while something plays, the menu of a song or an album, or `>journey`) queues a handful of songs that lead from the one playing to that artist, each close to the one before; **undo** on the toast puts the old queue back.

**What plays after.** Songs you queued by hand stay when you play something else: the ones set to play next still do, right after the first song, and what was added to the end goes to the end (the toast offers to drop them). Turning shuffle on leaves them next too. A song played on its own, from search, a menu or the stats, is followed by its radio.

**Listen together.** The two heads on the player bar (on a phone, **listen together** under `more`) open your room. Others see the same sign beside your name under listening now, or follow the link from the toast. Everyone hears your song, at your place in it, and pauses when you do, each at their own volume and with their own play history. What a guest queues, with play next or add to queue as always, goes to your queue, after the song playing. If the browser wants a tap before it plays, the guest is told to press play. A guest can pause for themselves and catches up on play; playing something else leaves the room. It closes when you close it, or 90 seconds after your app was last heard from.

**Sound.** The faders on the player bar (on a phone, **equalizer and loudness** under `more`) open it. Ten bands from 31 Hz to 16 kHz with presets, or paste a headphone profile: the *ParametricEQ* text from [AutoEq](https://github.com/jaakkopasanen/AutoEq) or Equalizer APO. **turn down for boosts** (on to begin with) brings the level down by as much as the curve lifts, so it doesn't clip; off keeps the volume where it was, and loud songs may distort. **even loudness** plays every song at about the same loudness from its ReplayGain tags; an album heard in order keeps its own quiet and loud songs. All of it is kept in this browser.

**Artists and songs.** Artists open with who you played most in the last two months, then the index: each name with its records and your plays. They sort by name, plays, last heard, albums and newest, and filter by name and genre. Songs filter by genre, decade and when you last heard them: `never`, `not for a year`, `in the last month`. The filters are in the address, so Back undoes one and a link keeps them. **shuffle** plays what is left.

**Back then.** Stats has a **back then** page: every month you have played anything in, a year a row, and the days inside one. Choose a day, month, season or year to see its albums and songs, the artists you first heard then and how much you have played them since, and the songs you left there and never played again. **play it again** queues it: a day in the order you heard it, anything longer mixed. A day in the stats calendar opens it too, as does `>back to 14 july 2019`, `>back to summer 2016` or `>back to a year ago`.

**Offline.** The ↓ on an album page (also in an album's menu, or `>keep offline` for the album playing) keeps it on this device; the one beside **liked** on the songs page keeps your liked songs, and each one you like from then on. **offline** in the menu shows what is here and how much room it takes. Without a connection the app still opens, kept music plays, the rest of a queue is passed over and its rows step back, and what you hear is counted once you are back. It needs HTTPS, the app has to be open while songs come in, and signing out removes them. On a phone, *add to home screen* (or *install* in a desktop browser) makes it an app of its own.

**Where you left off.** The queue is kept in this browser: after a reload or on your next visit it is back, paused where it was, and play carries on.

**Sleep timer** (`lib/sleep.ts`). It pauses after a number of minutes (`sleep 15`, `sleep 45`), at the end of the track, or at the end of the album (the album that was playing when it was set; it also stops if another album starts). The last 15 seconds fade the volume out; after the pause the volume from before the fade is restored, so the next play doesn't start silent. Changing the volume during the fade stops the fade. While a timer runs, `zz 29:41` shows on the player bar's top edge; a click cancels it. Without one, `zz` on the desktop bar opens the playing track's sheet, whose sleep row (`15 · 30 · 45 · 60 · end of track · end of album · off`) sets or ends one; on a phone the same sheet is ⋯ beside the heart on Now Playing.
