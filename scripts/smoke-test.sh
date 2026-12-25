#!/usr/bin/env bash
# End-to-end checks against a running stack.
# Usage: ML_USER=me ML_PASS=secret ./scripts/smoke-test.sh [base-url] [--rate-limit] [--scrobble]
# ML_USER should be an admin (the admin tab's endpoints). Set ML_NONADMIN_USER and ML_NONADMIN_PASS
# to a throwaway non-admin account to also check that those endpoints, and writes, refuse it with 403.
# --scrobble also submits a real scrobble (counts as a play in Navidrome, and on Last.fm when forwarding is on).
# --rate-limit also hammers /rest/ping until Caddy returns 429 (locks you out of login for ~1 min).
set -u
BASE="${1:-http://localhost:8080}"
USER_NAME="${ML_USER:?set ML_USER}"
PASS="${ML_PASS:?set ML_PASS}"
fails=0
pass() { printf '  \033[32mok\033[0m   %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fails=$((fails + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

SALT=$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')
TOKEN=$(printf '%s%s' "$PASS" "$SALT" | md5sum | cut -d' ' -f1)
AUTH="u=$USER_NAME&t=$TOKEN&s=$SALT&v=1.16.1&c=smoke"
api() { curl -s "$BASE/rest/$1?$AUTH&f=json&${2:-}"; }
ctype() { curl -s -o /dev/null -w '%{content_type}' "$1"; }

echo "Unauthenticated requests"
for ep in ping getAlbumList2 getArtists search3 getSong; do
  body=$(curl -s "$BASE/rest/$ep?f=json&type=newest&query=a")
  check "$ep without auth is refused" '[[ $body == *"\"status\":\"failed\""* && $body != *"\"album\""* && $body != *"\"artist\""* ]]'
done
for ep in "getCoverArt?id=al-1&size=300" "stream?id=1" "download?id=1"; do
  ct=$(ctype "$BASE/rest/$ep")
  check "${ep%%\?*} without auth returns no media ($ct)" '[[ $ct != audio/* && $ct != image/* && $ct != application/octet-stream ]]'
done
bad=$(curl -s "$BASE/rest/ping?u=$USER_NAME&t=00000000000000000000000000000000&s=abc&v=1.16.1&c=smoke&f=json")
check "wrong password is refused (code 40)" '[[ $bad == *"\"code\":40"* ]]'
for path in /app/ /auth/login /api/song /share/abc /public/abc /metrics; do
  body=$(curl -s -X GET "$BASE$path")
  check "Navidrome route $path is not proxied" '[[ $body != *avidrome* ]]'
done
check "/metrics is 404 through Caddy" '[[ $(curl -s -o /dev/null -w "%{http_code}" "$BASE/metrics") == 404 ]]'
body=$(curl -s -X POST -H 'Content-Type: application/json' -d '{"username":"x","password":"y"}' "$BASE/auth/createAdmin")
check "POST /auth/createAdmin is not proxied" '[[ $body != *"\"id\""* && $body != *"token"* ]]'

echo "Authenticated requests"
check "ping succeeds" '[[ $(api ping) == *"\"status\":\"ok\""* ]]'
albums=$(api getAlbumList2 "type=alphabeticalByName&size=50")
check "album list is not empty" '[[ $albums == *"\"album\":["* ]]'
cover=$(grep -o '"coverArt":"[^"]*"' <<<"$albums" | head -1 | cut -d'"' -f4)
check "cover art is an image" '[[ $(ctype "$BASE/rest/getCoverArt?$AUTH&id=$cover&size=300") == image/* ]]'
song=$(api search3 "query=&songCount=1&artistCount=0&albumCount=0" | grep -o '"song":\[{"id":"[^"]*"' | cut -d'"' -f6)
check "found a song to stream ($song)" '[[ -n $song ]]'
range=$(curl -s -o /dev/null -D - -H 'Range: bytes=1000-1999' "$BASE/rest/stream?$AUTH&id=$song&format=raw")
# Lowercased: over HTTPS curl speaks HTTP/2, whose header names are lowercase.
check "stream honours Range (206 + Content-Range)" '[[ $range == *" 206"* && ${range,,} == *"content-range: bytes 1000-1999/"* ]]'
check "stream is audio" '[[ ${range,,} == *"content-type: audio/"* ]]'
check "Caddy does not compress /rest/stream" '[[ $(curl -s -r 0-99 -D - -o /dev/null -H "Accept-Encoding: gzip" "$BASE/rest/stream?$AUTH&id=$song&format=raw" | tr A-Z a-z) != *"content-encoding:"* ]]'
nstream=$(curl -s -D - -o /dev/null -H 'Range: bytes=0-3' "$BASE/niche/stream?$AUTH&id=$song")
check "/niche/stream honours Range (206, audio, no Content-Encoding)" '[[ $nstream == *" 206"* && ${nstream,,} == *"content-type: audio/"* && ${nstream,,} != *"content-encoding:"* ]]'
# An MP3 (most carry a tag), so the next check means something.
mp3=$(api search3 "query=&songCount=200&artistCount=0&albumCount=0" | python3 -c 'import json,sys; print(next((x["id"] for x in json.load(sys.stdin)["subsonic-response"]["searchResult3"].get("song",[]) if x.get("suffix")=="mp3"),""))')
check "/niche/stream starts an MP3 with audio, not an ID3 tag ($mp3)" '[[ -n $mp3 && $(curl -s -r 0-2 "$BASE/niche/stream?$AUTH&id=$mp3") != ID3 ]]'

# Scrobbling is opt-in: it adds a real play to Navidrome and, with Last.fm forwarding on, to Last.fm.
if [[ " $* " == *" --scrobble "* ]]; then
before=$(api getSong "id=$song" | grep -o '"playCount":[0-9]*' | cut -d: -f2)
api scrobble "id=$song&submission=false" >/dev/null
check "now playing is visible to the server" '[[ $(api getNowPlaying) == *"\"id\":\"$song\""* ]]'
api scrobble "id=$song&submission=true" >/dev/null
after=$(api getSong "id=$song" | grep -o '"playCount":[0-9]*' | cut -d: -f2)
check "submission scrobble increments playCount (${before:-0} -> ${after:-?})" '[[ ${after:-0} -gt ${before:-0} ]]'
fi

echo "Sidecar (/niche)"
code() { curl -s -o /dev/null -w '%{http_code}' "$1"; }
check "/niche/stream without auth returns no audio ($(ctype "$BASE/niche/stream?id=$song"))" '[[ $(ctype "$BASE/niche/stream?id=$song") != audio/* && $(code "$BASE/niche/stream?id=$song") == 401 ]]'
check "/niche/health without auth is 401" '[[ $(code "$BASE/niche/health") == 401 ]]'
check "/niche/health with a wrong password is 401" '[[ $(code "$BASE/niche/health?u=$USER_NAME&t=00000000000000000000000000000000&s=abc&v=1.16.1&c=smoke") == 401 ]]'
check "/niche/health with auth is ok" '[[ $(curl -s "$BASE/niche/health?$AUTH") == *"\"status\":\"ok\""* ]]'
check "unknown /niche path is 404" '[[ $(code "$BASE/niche/nope?$AUTH") == 404 ]]'
# A made-up album id, so a real listened entry is never touched.
fake=smoketest000000
put=$(curl -s -X PUT -H 'Content-Type: application/json' -d '{"artist":"smoke","name":"test","year":2000}' "$BASE/niche/listened/$fake?$AUTH")
check "marking an album as listened returns the entry" '[[ $put == *"\"name\":\"test\""* && $put == *"\"at\":"* ]]'
check "the listened list contains it" '[[ $(curl -s "$BASE/niche/listened?$AUTH") == *"\"$fake\""* ]]'
curl -s -o /dev/null -X DELETE "$BASE/niche/listened/$fake?$AUTH"
check "unmarking removes it" '[[ $(curl -s "$BASE/niche/listened?$AUTH") != *"\"$fake\""* ]]'
check "a bad album id is 400" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X PUT -d "{}" "$BASE/niche/listened/__proto__?$AUTH") == 400 ]]'
check "a body without artist/name is 400" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X PUT -d "{}" "$BASE/niche/listened/$fake?$AUTH") == 400 ]]'
check "listening state needs auth (401)" '[[ $(code "$BASE/niche/listened") == 401 ]]'
check "play history needs auth (401)" '[[ $(code "$BASE/niche/plays") == 401 ]]'
check "play history answers with auth" '[[ $(curl -s "$BASE/niche/plays?since=9999999999&$AUTH") == *"\"rows\":[]"* ]]'
# The admin status: always past the size Caddy starts compressing at, unlike a new user's history.
gz=$(curl -s -D - -o /dev/null -H 'Accept-Encoding: gzip' "$BASE/niche/admin/status?$AUTH")
check "/niche JSON is gzipped" '[[ ${gz,,} == *"content-encoding: gzip"* ]]'
check "reporting a play needs auth (401)" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST -d "{}" "$BASE/niche/plays") == 401 ]]'
# A body that can't be a play, so the history is never touched.
check "a play without artist and track is 400" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST -d "{\"uts\":1}" "$BASE/niche/plays?$AUTH") == 400 ]]'
put=$(curl -s -X PUT -d '{"rating":3.5,"artist":"smoke","name":"test"}' "$BASE/niche/ratings/$fake?$AUTH")
check "a half-star rating is stored" '[[ $put == *"\"rating\":3.5"* && $(curl -s "$BASE/niche/ratings?$AUTH") == *"\"$fake\""* ]]'
check "a rating off the half-star grid is 400" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X PUT -d "{\"rating\":3.3,\"artist\":\"a\",\"name\":\"b\"}" "$BASE/niche/ratings/$fake?$AUTH") == 400 ]]'
curl -s -o /dev/null -X PUT -d '{"rating":0,"artist":"smoke","name":"test"}' "$BASE/niche/ratings/$fake?$AUTH"
check "rating 0 clears it" '[[ $(curl -s "$BASE/niche/ratings?$AUTH") != *"\"$fake\""* ]]'

echo "Admin endpoints (admin tab)"
for ep in admin/status admin/history admin/listeners admin/plays; do
  check "/niche/$ep without credentials is 401" '[[ $(code "$BASE/niche/$ep") == 401 ]]'
  check "/niche/$ep with a wrong password is 401" '[[ $(code "$BASE/niche/$ep?u=$USER_NAME&t=00000000000000000000000000000000&s=abc&v=1.16.1&c=smoke") == 401 ]]'
done
status=$(curl -s "$BASE/niche/admin/status?$AUTH")
check "admin status answers for $USER_NAME (an admin)" '[[ $status == *"\"sidecar\":"* ]]'
key=$(grep -s '^LASTFM_APIKEY=' "$(dirname "$0")/../.env" | cut -d= -f2-)
check "admin status holds no token, salt, query string or API key" '[[ $status != *"$TOKEN"* && $status != *"$SALT"* && $status != *"t="* && $status != *"s="* && ( -z $key || $status != *"$key"* ) ]]'
check "admin history answers" '[[ $(curl -s "$BASE/niche/admin/history?$AUTH") == *"\"samples\":"* ]]'
check "admin listeners answers" '[[ $(curl -s "$BASE/niche/admin/listeners?$AUTH") == *"\"users\":"* ]]'
check "admin plays without a user is 400" '[[ $(code "$BASE/niche/admin/plays?$AUTH") == 400 ]]'
check "admin plays answers for $USER_NAME" '[[ $(curl -s "$BASE/niche/admin/plays?user=$USER_NAME&since=9999999999&$AUTH") == *"\"rows\":[]"* ]]'
check "creating an account without credentials is 401" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST -d "{}" "$BASE/niche/admin/users") == 401 ]]'
if [[ -n ${ML_NONADMIN_USER:-} ]]; then
  nsalt=$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')
  ntoken=$(printf '%s%s' "${ML_NONADMIN_PASS:?set ML_NONADMIN_PASS}" "$nsalt" | md5sum | cut -d' ' -f1)
  nauth="u=$ML_NONADMIN_USER&t=$ntoken&s=$nsalt&v=1.16.1&c=smoke"
  check "a non-admin can use the sidecar" '[[ $(code "$BASE/niche/health?$nauth") == 200 ]]'
  check "a non-admin gets 403 from /niche/admin/status" '[[ $(code "$BASE/niche/admin/status?$nauth") == 403 ]]'
  check "a non-admin gets 403 from /niche/admin/plays" '[[ $(code "$BASE/niche/admin/plays?user=$USER_NAME&$nauth") == 403 ]]'
  check "a non-admin gets 403 when creating an account" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST -H "content-type: application/json" -d "{}" "$BASE/niche/admin/users?$nauth") == 403 ]]'
  check "a non-admin gets 403 when removing an account" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X DELETE -H "content-type: application/json" -d "{}" "$BASE/niche/admin/users?$nauth") == 403 ]]'
  # 400, not 403: a non-admin may report plays. The body can't be a play, so nothing is stored.
  check "a non-admin may report a play (bad body is 400)" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X POST -d "{\"uts\":1}" "$BASE/niche/plays?$nauth") == 400 ]]'
  check "a non-admin can read ratings" '[[ $(code "$BASE/niche/ratings?$nauth") == 200 ]]'
  check "a non-admin gets 403 when changing a rating" '[[ $(curl -s -o /dev/null -w "%{http_code}" -X PUT -H "content-type: application/json" -d "{\"rating\":0,\"artist\":\"x\",\"name\":\"x\"}" "$BASE/niche/ratings/smoke0?$nauth") == 403 ]]'
fi

if [[ " $* " == *" --rate-limit "* ]]; then
  echo "Rate limiting"
  codes=$(for _ in $(seq 1 15); do curl -s -o /dev/null -w '%{http_code} ' "$BASE/rest/ping?u=$USER_NAME&t=bad&s=x&v=1.16.1&c=smoke"; done)
  check "repeated login attempts hit 429 ($codes)" '[[ $codes == *429* ]]'
fi

echo
if ((fails)); then echo "$fails check(s) failed"; exit 1; else echo "All checks passed"; fi
