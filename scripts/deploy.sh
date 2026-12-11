#!/bin/sh
# Deploy a commit to the VPS, then rebuild there:
#   ./scripts/deploy.sh [ref]   (default HEAD; an older sha rolls back)
# Pushes to the `vps` remote, a checkout with receive.denyCurrentBranch=updateInstead.
# Before up.sh, it backs up the Navidrome DB and ./data/niche into /srv/backups.
set -eu
cd "$(dirname "$0")/.."

if ! git diff --quiet HEAD; then
  echo "Uncommitted changes. Commit or stash them first." >&2
  exit 1
fi
# Force: vps is a deploy target, never origin, so moving it back is how a rollback works.
git push --force vps "${1:-HEAD}:refs/heads/main"

# backups are never pruned; a DB copy is ~27 MB.
ssh vps 'set -eu
ts=$(date -u +%Y%m%dT%H%M%SZ)
data=/srv/niche/data
# .backup, not cp: the live DB is in WAL mode.
[ ! -f $data/navidrome/navidrome.db ] || sqlite3 $data/navidrome/navidrome.db ".backup /srv/backups/navidrome-$ts.db"
tar czf /srv/backups/niche-$ts.tgz -C $data niche
cd /srv/niche && ./up.sh /srv/music
# ./Caddyfile is a single-file bind mount: the push replaced the file (a new inode) and the
# running container still reads the old one. Recreate it so a CSP or route change goes live.
# every deploy, about a second of downtime; diff the Caddyfile first if that matters.
MUSIC_DIR=/srv/music docker compose up -d --no-deps --force-recreate caddy'
