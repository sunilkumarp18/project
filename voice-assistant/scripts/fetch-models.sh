#!/usr/bin/env bash
# Download the local models Necro uses. Resumable: run it again after a drop.
# Nothing here runs at request time; the assistant is offline once this finishes.
set -euo pipefail

DEST="${VOICE_ASSISTANT_HOME:-$HOME/.local/share/voice-assistant}/models"
mkdir -p "$DEST"

fetch() {
  local name="$1" url="$2" min="$3"
  local out="$DEST/$name"
  local size=0
  [ -f "$out" ] && size=$(stat -c %s "$out" 2>/dev/null || echo 0)
  if [ "$size" -ge "$min" ]; then
    echo "have    $name ($((size / 1024 / 1024)) MB)"
    return 0
  fi
  echo "getting $name"
  # -C - resumes a partial file; --retry rides out a flaky connection.
  curl -L -C - --retry 5 --retry-delay 3 --progress-bar -o "$out" "$url"
  size=$(stat -c %s "$out" 2>/dev/null || echo 0)
  if [ "$size" -lt "$min" ]; then
    echo "! $name is only $size bytes (expected at least $min); run this script again" >&2
    return 1
  fi
  echo "done    $name ($((size / 1024 / 1024)) MB)"
}

fetch qwen2.5-3b-instruct-q4_k_m.gguf \
  "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf" \
  1700000000

fetch ggml-small.en.bin \
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin" \
  400000000

echo
echo "restart the brain to use a newly downloaded model:"
echo "  nec brain stop && nec brain start"
