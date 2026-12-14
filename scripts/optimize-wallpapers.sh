#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <input-directory> <output-directory>" >&2
  exit 2
fi

input_dir=$(realpath "$1")
output_dir=$(realpath -m "$2")
if [[ "$input_dir" == "$output_dir" ]]; then
  echo "Input and output directories must differ so originals are not overwritten." >&2
  exit 2
fi
[[ -d "$input_dir" ]] || { echo "Input path must be a directory." >&2; exit 2; }
mkdir -p "$output_dir"

while IFS= read -r -d '' input_file; do
  base=$(basename "$input_file")
  output="$output_dir/${base%.*}.jpg"
  ffmpeg -nostdin -hide_banner -loglevel error -y -i "$input_file" \
    -vf "scale=w='min(2560,iw)':h='min(2560,ih)':force_original_aspect_ratio=decrease" \
    -frames:v 1 -q:v 5 -map_metadata -1 "$output"
  printf '%s: %s -> %s bytes\n' "$base" "$(stat -c%s "$input_file")" "$(stat -c%s "$output")"
done < <(find "$input_dir" -maxdepth 1 -type f \( -iname '*.jpg' -o -iname '*.jpeg' \) -print0 | sort -z)
