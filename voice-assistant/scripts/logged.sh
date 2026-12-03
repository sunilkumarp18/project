#!/usr/bin/env bash
# Run a command and append the command and its output to the Necro change log,
# so the log can be watched with:  tail -f ~/.local/share/voice-assistant/changes.log
#
#   scripts/logged.sh "restart the service" systemctl --user restart nec.service
#
# The log is size-capped: when an entry would push it past NEC_LOG_MAX bytes the
# same file is rewritten from scratch.
set -uo pipefail

RT="${VOICE_ASSISTANT_HOME:-$HOME/.local/share/voice-assistant}"
LOG="$RT/changes.log"
MAX="${NEC_LOG_MAX:-524288}"
SUMMARY="${1:-command}"
shift || true

if [ "$#" -eq 0 ]; then
  echo "usage: scripts/logged.sh \"summary\" <command> [args...]" >&2
  exit 2
fi

mkdir -p "$RT"
output="$("$@" 2>&1)"
status=$?

stamp="$(date '+%Y-%m-%d %H:%M:%S')"
entry="$(printf '%s ===== %s\n$ %s\n--- output ---\n%s\n--- end ---\n' \
  "$stamp" "$SUMMARY" "$*" "$output")"

size=0
[ -f "$LOG" ] && size=$(stat -c %s "$LOG" 2>/dev/null || echo 0)
if [ $(( size + ${#entry} )) -gt "$MAX" ]; then
  printf -- '--- log rewritten at %s (size limit %s bytes) ---\n' "$stamp" "$MAX" > "$LOG"
fi
printf '%s' "$entry" >> "$LOG"

printf '%s\n' "$output"
exit "$status"
