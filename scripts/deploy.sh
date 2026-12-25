#!/bin/sh
# Deploy a commit to your server over SSH, then rebuild there:
#   ./scripts/deploy.sh [ref]   (default HEAD; an older sha rolls back)
# DEPLOY_HOST is both an SSH host and a git remote. The remote is a checkout in DEPLOY_DIR with
# receive.denyCurrentBranch=updateInstead. Set these in the environment or in .env.
# Before up.sh, it backs up the Navidrome DB and ./data/niche into DEPLOY_BACKUPS.
set -eu
cd "$(dirname "$0")/.."

# The environment wins over .env; the last argument is the default.
setting() {
  eval "v=\${$1:-}"
  [ -n "$v" ] || v=$(sed -n "s/^$1=//p" .env 2>/dev/null | tail -n 1)
  v=${v:-$2}
  # These end up in a remote shell command, so allow plain names and paths only.
  case $v in *[!A-Za-z0-9@._/-]* | -*) echo "$1 has unsupported characters: $v" >&2; exit 1 ;; esac
  printf '%s' "$v"
}
host=$(setting DEPLOY_HOST vps)
dir=$(setting DEPLOY_DIR /srv/niche)
music=$(setting DEPLOY_MUSIC /srv/music)
backups=$(setting DEPLOY_BACKUPS /srv/backups)

if ! git diff --quiet HEAD; then
  echo "Uncommitted changes. Commit or stash them first." >&2
  exit 1
fi
# Force: the server is a deploy target, never origin, so moving it back is how a rollback works.
git push --force "$host" "${1:-HEAD}:refs/heads/main"

# Backups are never pruned.
ssh "$host" "DIR=$dir MUSIC=$music BACKUPS=$backups sh -s" <<'REMOTE'
set -eu
ts=$(date -u +%Y%m%dT%H%M%SZ)
# .backup, not cp: the live DB is in WAL mode.
[ ! -f "$DIR/data/navidrome/navidrome.db" ] || sqlite3 "$DIR/data/navidrome/navidrome.db" ".backup $BACKUPS/navidrome-$ts.db"
tar czf "$BACKUPS/niche-$ts.tgz" -C "$DIR/data" niche
cd "$DIR"
./up.sh "$MUSIC" </dev/null
# ./Caddyfile is a single-file bind mount: the push replaced the file (a new inode) and the
# running container still reads the old one. Recreate it so a CSP or route change goes live.
MUSIC_DIR=$MUSIC docker compose up -d --no-deps --force-recreate caddy </dev/null
REMOTE
