# Prints where the music comes from, what's in it, and the local URLs.
# Runs inside the navidrome container (busybox sh); started by up.sh / up.cmd:
#   docker compose exec -T -e MUSIC_DIR=... -e LAN_IP=... navidrome sh -s < scripts/status-library.sh
# Output is plain ASCII so it renders in the Windows console too.

audio='\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|wma|aif|aiff|ape|wv|mpc|dsf|dff)$'
list=$(find /music -type f 2>/dev/null | grep -iE "$audio")
if [ -n "$list" ]; then
  files=$(printf '%s\n' "$list" | wc -l)
  albums=$(printf '%s\n' "$list" | sed 's#/[^/]*$##' | sort -u | wc -l)
else
  files=0
  albums=0
fi
size=$(du -sh /music 2>/dev/null | cut -f1)
users=$(/app/navidrome user list -n 2>/dev/null | tail -n +2 | grep -c .)

echo
echo "  niche music streamer is running"
echo "  ------------------------------------------------------------"
echo "  Music folder   ${MUSIC_DIR:-?}  (read-only)"
echo "                 $files audio files in $albums album folders, ${size:-?} total"
if [ "$files" -eq 0 ]; then
  echo "                 No audio files found. Check the folder path you started with."
else
  echo "                 Navidrome indexes in the background; albums appear as it goes."
fi
echo
if [ "${ND_LASTFM_ENABLED:-false}" = "true" ] && [ -n "${ND_LASTFM_APIKEY:-}" ]; then
  echo "  Last.fm        forwarding enabled (link your account once: README, Admin tasks)"
else
  echo "  Last.fm        not configured"
fi
echo
case "${NICHE_SITE_ADDRESS:-:80}" in
  :*)
    echo "  This computer  http://localhost:${NICHE_HTTP_PORT:-8080}"
    if [ "${NICHE_BIND_ADDRESS:-127.0.0.1}" = "127.0.0.1" ]; then
      echo "  Your network   off (set BIND_ADDRESS=0.0.0.0 in .env to open it)"
    elif [ -n "${LAN_IP:-}" ]; then
      echo "  Your network   http://$LAN_IP:${NICHE_HTTP_PORT:-8080}"
    fi
    ;;
  *)
    echo "  Your domain    https://$NICHE_SITE_ADDRESS"
    ;;
esac

if [ "$users" -eq 0 ]; then
  echo
  echo "  No account yet. Create one (it asks for a password):"
  echo "    docker compose exec navidrome /app/navidrome user create -u YOURNAME --admin"
fi
