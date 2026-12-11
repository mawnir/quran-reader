#!/bin/sh
# Re-encode a surah's archive.org VBR MP3 (no Xing header) as local CBR MP3.
#
# Browsers estimate position/seeks in VBR files from bitrate assumptions, so
# seeks land seconds early and reported currentTime drifts from the actual
# content (worst in Safari). Uniform-size CBR frames make byte<->time mapping
# exact. ffmpeg's decode of the result aligns sample-exactly with the source
# (gapless priming is trimmed), so existing timings stay valid.
#
# Usage: sh scripts/normalize-audio.sh 18 [bitrate-kbps]
# Requires the source MP3 in .cache/rayan_audio/<NNN>.mp3 (downloaded by
# scripts/align-rayan-audio.ts). Writes public/audio/<NNN>.mp3 and prints the
# surah id to add to LOCAL_AUDIO_SURAH_IDS in src/utils/audioUtils.ts.
set -eu

ID=$1
BITRATE=${2:-192}
PADDED=$(printf "%03d" "$ID")
SRC=".cache/rayan_audio/${PADDED}.mp3"
DEST="public/audio/${PADDED}.mp3"

if [ ! -f "$SRC" ]; then
  echo "Missing $SRC — run scripts/align-rayan-audio.ts for surah $ID first (it caches the MP3)." >&2
  exit 1
fi

mkdir -p public/audio
ffmpeg -y -v error -i "$SRC" -c:a libmp3lame -b:a "${BITRATE}k" -ar 44100 -ac 2 "$DEST"
echo "Wrote $DEST (CBR ${BITRATE}k, duration $(ffprobe -v quiet -show_entries format=duration -of csv=p=0 "$DEST"))"
echo "Add $ID to LOCAL_AUDIO_SURAH_IDS in src/utils/audioUtils.ts"
