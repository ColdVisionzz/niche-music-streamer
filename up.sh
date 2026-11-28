#!/bin/sh
# Boot the stack with a music folder:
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
exec docker compose up -d --build "$@"
