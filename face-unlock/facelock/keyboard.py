"""Best-effort keyboard feedback for a face scan.

The kbd-dashboard daemon listens on a Unix socket. Sending a scan state is a
nice-to-have: if the daemon is not running, or its socket belongs to another
user, the helper stays silent and face authentication is unaffected. Set
``KBD_DASHBOARD_SOCKET`` when the daemon uses a non-default socket.

The actual authentication runs inside Howdy's PAM module, which does not log
the moment it starts scanning; the CLI hooks here can send ``scanning`` while
it runs. The dashboard watches the journal for the approved/failed result, so
real PAM logins still get the green/red feedback.
"""

from __future__ import annotations

import os
import socket

DEFAULT_SOCKET = "/tmp/kbd.sock"
MAX_REPLY = 512


def line(state: str) -> str:
    """The exact protocol line for one face state."""
    return f"event face {state}"


def send(
    state: str,
    path: str | None = None,
    timeout: float = 0.4,
) -> bool:
    """Send one face state to the dashboard. Never raises."""
    target = path or os.environ.get("KBD_DASHBOARD_SOCKET", DEFAULT_SOCKET)
    if not target or state not in ("scanning", "success", "failure", "idle"):
        return False
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(max(0.1, float(timeout)))
    try:
        sock.connect(target)
        sock.sendall((line(state) + "\n").encode("utf-8"))
        try:
            sock.shutdown(socket.SHUT_WR)
        except OSError:
            pass
        try:
            sock.recv(MAX_REPLY)
        except OSError:
            pass
        return True
    except OSError:
        return False
    finally:
        sock.close()


def scanning(path: str | None = None) -> bool:
    return send("scanning", path)


def success(path: str | None = None) -> bool:
    return send("success", path)


def failure(path: str | None = None) -> bool:
    return send("failure", path)


__all__ = ["DEFAULT_SOCKET", "failure", "line", "scanning", "send", "success"]
