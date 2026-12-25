#!/bin/sh
# Boot the stack with a music folder, then print how to reach it:
#   ./up.sh /path/to/music [extra `docker compose up` flags]
# Runs: docker compose up -d --build, with MUSIC_DIR set to that folder.
set -eu

if [ $# -lt 1 ] || [ ! -d "$1" ]; then
  echo "usage: $0 /path/to/music  (the folder must exist)" >&2
  exit 1
fi

# Absolute path, so relative paths work from any directory.
MUSIC_DIR=$(cd "$1" && pwd)
export MUSIC_DIR
shift

cd "$(dirname "$0")"
if ! grep -q '^ND_PASSWORDENCRYPTIONKEY=..*' .env 2>/dev/null; then
  echo "Missing .env or ND_PASSWORDENCRYPTIONKEY. Copy .env.example to .env and set the key" >&2
  echo "(generate one with: openssl rand -hex 32). Keep it: changing it later breaks logins." >&2
  exit 1
fi
# Docker creates missing bind-mount folders as root, which would lock Navidrome out of its cache.
mkdir -p data/navidrome/cache/images
# Shown on the admin tab. The frontend's build context has no .git, so it comes in as a build arg.
GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
export GIT_COMMIT
docker compose up -d --build "$@"

# LAN address of this machine (Linux, then macOS).
lan_ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
[ -n "$lan_ip" ] || lan_ip=$(ipconfig getifaddr en0 2>/dev/null || true)

docker compose exec -T -e MUSIC_DIR="$MUSIC_DIR" -e LAN_IP="$lan_ip" navidrome sh -s < scripts/status-library.sh || true

stop_public=""
if docker compose config --services | grep -qx tailscale; then
  stop_public="
  Stop public access     docker compose stop tailscale"
  docker compose exec -T tailscale sh -s < scripts/status-remote.sh ||
    echo "  Remote access  Tailscale container is not running. See: docker compose logs tailscale"
else
  echo
  echo "  Remote access  off. Add COMPOSE_PROFILES=tailscale to .env to reach it from any network."
fi

cat <<EOF

  Stop everything        docker compose down$stop_public
  Follow the logs        docker compose logs -f
  (run these in $(pwd))

EOF
