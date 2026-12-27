#!/bin/sh
# The test files: a 441 Hz tone, cut in two at a sample no codec has a frame border at, each half encoded by itself.
# Needs ffmpeg with libmp3lame and libopus.
cd "$(dirname "$0")" || exit 1
half() { # name, from, to, options...
  name=$1 from=$2 to=$3; shift 3
  ffmpeg -v error -y -f lavfi -i "aevalsrc=0.5*sin(2*PI*441*t)|0.5*sin(2*PI*441*t):s=44100:d=3" -af "atrim=start_sample=$from:end_sample=$to,asetpts=N/SR/TB" "$@" "$name"
}
half a.mp3 0 45001 -c:a libmp3lame -b:a 128k
half b.mp3 45001 90002 -c:a libmp3lame -b:a 128k
half vbr.mp3 0 45001 -c:a libmp3lame -q:a 4
half untagged.mp3 0 45001 -c:a libmp3lame -q:a 4 -write_xing 0 -id3v2_version 0
half a.flac 0 45001 -c:a flac
half b.flac 45001 90002 -c:a flac
half a.opus 0 45001 -c:a libopus -b:a 96k
half a.m4a 0 45001 -c:a aac -b:a 128k
half mono48.flac 0 45001 -ac 1 -ar 48000 -c:a flac
