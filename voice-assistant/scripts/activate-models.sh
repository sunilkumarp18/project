#!/usr/bin/env bash
# Wait for in-flight model downloads to finish, then switch the running
# assistant over to them. Safe to run when nothing is downloading: it exits
# immediately once the files are already complete.
set -uo pipefail

DEST="${VOICE_ASSISTANT_HOME:-$HOME/.local/share/voice-assistant}/models"
LOG="${VOICE_ASSISTANT_HOME:-$HOME/.local/share/voice-assistant}/model-switch.log"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
NEC="$HERE/bin/nec"

BIG="$DEST/qwen2.5-3b-instruct-q4_k_m.gguf"
SMALL="$DEST/ggml-small.en.bin"
BIG_MIN=1700000000
SMALL_MIN=400000000

size() { stat -c %s "$1" 2>/dev/null || echo 0; }
say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$LOG"; }

# Up to two hours, checked every 30 seconds.
for _ in $(seq 1 240); do
  big=$(size "$BIG"); small=$(size "$SMALL")
  if [ "$big" -ge "$BIG_MIN" ] && [ "$small" -ge "$SMALL_MIN" ]; then
    break
  fi
  sleep 30
done

big=$(size "$BIG"); small=$(size "$SMALL")
if [ "$big" -ge "$BIG_MIN" ]; then
  say "3B brain complete ($((big / 1024 / 1024)) MB): restarting the model server"
  "$NEC" brain stop >>"$LOG" 2>&1
  "$NEC" brain start >>"$LOG" 2>&1
else
  say "3B brain still incomplete ($((big / 1024 / 1024)) MB) - keeping the current model"
fi

if [ "$small" -ge "$SMALL_MIN" ]; then
  say "small.en speech model complete ($((small / 1024 / 1024)) MB): restarting the service"
  systemctl --user restart nec.service >>"$LOG" 2>&1
else
  say "small.en speech model still incomplete ($((small / 1024 / 1024)) MB) - keeping base.en"
fi

say "done: $( "$NEC" model 2>/dev/null | head -1 )"
