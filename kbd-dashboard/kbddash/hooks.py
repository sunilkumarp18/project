"""The shell hook that reports long commands.

The hook measures one command's run time and only speaks up when it exceeded
the same threshold the daemon configures (10 s by default). Bash has no
``preexec``; its DEBUG trap marks the start of a command and PROMPT_COMMAND
measures it afterwards. If another program already owns a DEBUG trap the hook
does not steal it, and long-command feedback is simply off in that shell.
"""

from __future__ import annotations

import os
import re
import shlex
from pathlib import Path

START = "# >>> kbd-dashboard >>>"
END = "# <<< kbd-dashboard <<<"
_BLOCK = re.compile(
    r"(?ms)^# >>> kbd-dashboard >>>\n.*?^# <<< kbd-dashboard <<<\n?"
)


def _send_function(socket: str, launcher: str) -> str:
    sock = shlex.quote(socket)
    launch = shlex.quote(launcher)
    return f"""\
    __kbd_dashboard_socket={sock}
    __kbd_dashboard_launcher={launch}
    __kbd_dashboard_send() {{
        if command -v nc >/dev/null 2>&1; then
            ( printf 'event command_finished %s %s\\n' "$1" "$2" |
                nc -U -w 1 "$__kbd_dashboard_socket" >/dev/null 2>&1 & )
        else
            ( command "$__kbd_dashboard_launcher" event command_finished "$1" "$2" \\
                >/dev/null 2>&1 & )
        fi
    }}"""


def bash_block(socket: str, launcher: str, slow: int) -> str:
    slow = max(1, int(slow))
    send = _send_function(socket, launcher)
    return f"""\
{START}
# Long command feedback for the kbd-dashboard daemon.
# Remove this block with: kbd-dashboard install-hooks --remove
if [[ $- == *i* ]]; then
{send}
    __kbd_dashboard_start=
    __kbd_dashboard_armed=
    if [[ -z $(trap -p DEBUG) ]]; then
        __kbd_dashboard_mark() {{
            # PROMPT_COMMAND below is itself a DEBUG command. Measuring it
            # would reset the start to now and hide every long command.
            if [[ $BASH_COMMAND == __kbd_dashboard_done* ||
                  $BASH_COMMAND == __kbd_dashboard_ready* ]]; then
                return 0
            fi
            if [[ -z ${{__kbd_dashboard_armed:-}} ]]; then
                __kbd_dashboard_armed=1
                __kbd_dashboard_start=${{EPOCHREALTIME//[.,]/}}
            fi
        }}
        trap '__kbd_dashboard_mark' DEBUG
    fi
    __kbd_dashboard_done() {{
        local status=$? now elapsed
        now=${{EPOCHREALTIME//[.,]/}}
        if [[ -n ${{__kbd_dashboard_armed:-}} &&
              -n ${{__kbd_dashboard_start:-}} && -n ${{now:-}} ]]; then
            elapsed=$(( (now - __kbd_dashboard_start) / 1000000 ))
            if (( elapsed >= {slow} )); then
                __kbd_dashboard_send "$status" "$elapsed"
            fi
        fi
        __kbd_dashboard_start=
        __kbd_dashboard_armed=
        return "$status"
    }}
    # Reset after every prompt hook. Without it the DEBUG trap marks the
    # first prompt command (e.g. starship) as the start, so time spent at
    # the prompt would count as command time.
    __kbd_dashboard_ready() {{
        __kbd_dashboard_start=
        __kbd_dashboard_armed=
    }}
    # Run before any existing prompt hooks: a prompt command would
    # overwrite $?, and the goal is to report the command that just
    # finished, not another prompt hook. Run the reset last so the next
    # command marks its own start. Sourcing the rc twice must not
    # install the prompt hooks twice.
    if [[ "${{PROMPT_COMMAND[*]:-}}" != *__kbd_dashboard_done* ]]; then
        if [[ -n ${{PROMPT_COMMAND:-}} ]]; then
            if [[ ${{PROMPT_COMMAND@a}} == *a* ]]; then
                PROMPT_COMMAND=(__kbd_dashboard_done "${{PROMPT_COMMAND[@]}}" __kbd_dashboard_ready)
            else
                PROMPT_COMMAND="__kbd_dashboard_done; ${{PROMPT_COMMAND}}; __kbd_dashboard_ready"
            fi
        else
            PROMPT_COMMAND="__kbd_dashboard_done; __kbd_dashboard_ready"
        fi
    elif [[ "${{PROMPT_COMMAND[*]:-}}" != *__kbd_dashboard_ready* ]]; then
        # Upgrade a block installed before the reset existed, so
        # `source ~/.bashrc` repairs the current shell too.
        if [[ ${{PROMPT_COMMAND@a}} == *a* ]]; then
            PROMPT_COMMAND=( "${{PROMPT_COMMAND[@]}}" __kbd_dashboard_ready )
        else
            PROMPT_COMMAND="${{PROMPT_COMMAND}}; __kbd_dashboard_ready"
        fi
    fi
fi
{END}
"""


def zsh_block(socket: str, launcher: str, slow: int) -> str:
    slow = max(1, int(slow))
    send = _send_function(socket, launcher)
    return f"""\
{START}
# Long command feedback for the kbd-dashboard daemon.
# Remove this block with: kbd-dashboard install-hooks --remove
if [[ -o interactive ]]; then
{send}
    zmodload zsh/datetime 2>/dev/null
    typeset -F __kbd_dashboard_start=0
    __kbd_dashboard_preexec() {{
        __kbd_dashboard_start=${{EPOCHREALTIME//,/.}}
    }}
    __kbd_dashboard_precmd() {{
        local status=$? elapsed=0
        if (( __kbd_dashboard_start > 0 )); then
            elapsed=$(( EPOCHREALTIME - __kbd_dashboard_start ))
            if (( elapsed >= {slow} )); then
                __kbd_dashboard_send "$status" "$(( elapsed ))"
            fi
        fi
        __kbd_dashboard_start=0
        return $status
    }}
    autoload -Uz add-zsh-hook
    add-zsh-hook preexec __kbd_dashboard_preexec
    add-zsh-hook precmd __kbd_dashboard_precmd
fi
{END}
"""


def block_for(shell: str, socket: str, launcher: str, slow: int) -> str:
    if shell == "zsh":
        return zsh_block(socket, launcher, slow)
    return bash_block(socket, launcher, slow)


def rc_path(shell: str) -> Path:
    home = Path.home()
    return home / (".zshrc" if shell == "zsh" else ".bashrc")


def shell_for_auto() -> str:
    return "zsh" if "zsh" in os.environ.get("SHELL", "") else "bash"


def strip_block(text: str) -> tuple[str, bool]:
    removed = bool(_BLOCK.search(text))
    cleaned = _BLOCK.sub("", text)
    return (cleaned.rstrip() + "\n" if cleaned.strip() else "", removed)


def apply(path: Path, block: str) -> bool:
    """Install or replace the block in ``path``. Returns True when changed."""
    try:
        text = path.read_text(encoding="utf-8") if path.exists() else ""
    except OSError:
        text = ""
    cleaned, _ = strip_block(text)
    body = block.rstrip()
    new = (cleaned.rstrip() + "\n\n" if cleaned.strip() else "") + body + "\n"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(new, encoding="utf-8")
        return True
    except OSError:
        return False


def remove(path: Path) -> bool:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return False
    cleaned, removed = strip_block(text)
    if not removed:
        return False
    try:
        path.write_text(cleaned, encoding="utf-8")
        return True
    except OSError:
        return False


def installed(path: Path) -> bool:
    try:
        return START in path.read_text(encoding="utf-8")
    except OSError:
        return False


def facts() -> dict:
    result = {}
    for shell in ("bash", "zsh"):
        path = rc_path(shell)
        result[shell] = {
            "path": str(path),
            "exists": path.exists(),
            "installed": installed(path),
        }
    return result
