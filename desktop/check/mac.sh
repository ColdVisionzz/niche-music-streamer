#!/bin/bash
# Installs a .dmg on this Mac and uses the app against mock.mjs: signs in, plays, closes the window,
# comes back, quits, starts again. For a throwaway machine: it writes to /Applications and the app's data.
# usage: check/mac.sh <niche.dmg> <folder for logs and screenshots>
set -u
here=$(cd "$(dirname "$0")" && pwd); dmg=$1; out=$2
app=/Applications/niche.app
data="$HOME/Library/Application Support/io.github.coldvisionzz.niche"
mkdir -p "$out"; bad=0
ok() { if [ "$2" = 0 ]; then echo "ok    $1"; else echo "FAIL  $1"; bad=1; fi; }
has() { grep -q -- "$1" "$out/mock.log"; }
wait_for() { for _ in $(seq 60); do has "$1" && return 0; sleep 1; done; return 1; }
songs() { grep '"now"' "$out/mock.log" | grep -c "$1"; }
running() { pgrep -x niche > /dev/null; }
start() { open --stdout "$out/app.log" --stderr "$out/app.log" "$app"; }
shot() { screencapture -x "$out/$1.png" || echo "      no picture"; }

hdiutil attach -nobrowse -readonly -mountpoint /tmp/niche-dmg "$dmg" > /dev/null; ok "the image opens" $?
ls -la /tmp/niche-dmg
cp -R /tmp/niche-dmg/niche.app /Applications/; ok "installs" $?
hdiutil detach /tmp/niche-dmg > /dev/null
codesign --verify --deep --strict "$app"; ok "the signature holds" $?
echo "      $(lipo -archs "$app/Contents/MacOS/niche"), macOS $(defaults read "$app/Contents/Info" LSMinimumSystemVersion) or newer; here $(sw_vers -productVersion)"

# The frontend of this build with page.js in it, as if the server had had a newer one; and the server's address.
mkdir -p "$data"; cp -R "$here/../../frontend/dist" "$data/web"; cp "$here/page.js" "$data/web/check.js"
sed -i '' 's#</body>#<script type="module" src="/check.js"></script></body>#' "$data/web/index.html"
sed -i '' 's/"built":"[^"]*"/"built":"2099-01-01T00:00:00.000Z"/' "$data/web/shell.json"
printf 'http://127.0.0.1:5197' > "$data/server"
node "$here/mock.mjs" > "$out/mock.log" 2>&1 & mock=$!
sleep 1

start
wait_for '"signed in"'; ok "signs in" $?
wait_for '"searched"'; ok "searches" $?
wait_for '"now".*"time":'; ok "plays" $?
sleep 20; shot playing
[ "$(grep '"now"' "$out/mock.log" | grep -o '"title":"[^"]*' | sort -u | wc -l)" -ge 2 ]; ok "goes on to the next song" $?

osascript -e 'tell application "System Events" to tell process "niche" to click (first button of window 1 whose subrole is "AXCloseButton")'; ok "a click on the close button" $?
sleep 3; running; ok "is still there without a window" $?; shot closed
before=$(grep '"now"' "$out/mock.log" | tail -1 | grep -o '"title":"[^"]*'); lines=$(wc -l < "$out/mock.log")
sleep "${HIDDEN:-100}"
after=$(tail -n +$((lines + 1)) "$out/mock.log" | grep '"now"' | grep -o '"title":"[^"]*' | sort -u | wc -l)
echo "      from $before: $((after)) titles in ${HIDDEN:-100} s, songs of 12 s"
[ "$after" -ge $((${HIDDEN:-100} / 12 - 1)) ]; ok "plays on without a window, song after song" $?

open "$app"; sleep 3; shot back
osascript -e 'tell application "System Events" to get visible of process "niche"' | grep -q true; ok "comes back when opened again" $?
osascript -e 'tell application "niche" to quit'; sleep 4; ! running; ok "quits" $?

start
wait_for '"asked":false'; ok "is still signed in after a restart" $?
sleep 5; shot again
! has ERROR; ok "no errors on the page" $?
osascript -e 'tell application "niche" to quit'; sleep 2
kill $mock
echo "--- what the page said"; cut -c1-330 "$out/mock.log"
echo "--- what the app said"; cat "$out/app.log"
ls ~/Library/Logs/DiagnosticReports 2> /dev/null | grep -i niche && bad=1
exit $bad
