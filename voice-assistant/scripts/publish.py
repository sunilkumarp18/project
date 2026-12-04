#!/usr/bin/env python3
"""Publish this repository to GitHub.

This machine has no git binary, so this script uses dulwich (a pure-Python git
implementation) to commit and push. Credentials are read from a token file or the
GITHUB_TOKEN environment variable and are never printed or stored in the repo.

    python3 scripts/publish.py --repo nec-voice --create --token-file ~/.github-token
    python3 scripts/publish.py --repo nec-voice            # repository already exists

The token needs the "repo" scope (classic) or Contents: read/write (fine-grained).
"""
from __future__ import annotations

import argparse
import getpass
import json
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request

try:
    from dulwich import porcelain
    from dulwich.repo import Repo
except ImportError:
    sys.exit("dulwich is missing: python3 -m pip install --user --break-system-packages dulwich")

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = "https://api.github.com"


def api(url: str, token: str, method: str = "GET", payload: dict | None = None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", "application/vnd.github+json")
    if data:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=30) as res:
        body = res.read()
        return json.loads(body) if body else {}


def read_token(path: str | None) -> str:
    if path:
        token_file = pathlib.Path(path).expanduser()
        if not token_file.is_file():
            sys.exit(
                f"token file not found: {token_file}\n"
                "Create it with:\n"
                "  printf '%s' 'ghp_xxxxxxxx' > ~/.github-token && chmod 600 ~/.github-token"
            )
        token = token_file.read_text().strip()
    else:
        import os

        token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        sys.exit("no token: pass --token-file or set GITHUB_TOKEN")
    return token


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True, help="repository name on GitHub")
    ap.add_argument("--owner", help="GitHub user/org (default: the token owner)")
    ap.add_argument("--token-file", help="file containing a personal access token")
    ap.add_argument("--create", action="store_true", help="create the repository if it does not exist")
    ap.add_argument("--private", action="store_true", help="create the repository as private")
    ap.add_argument("--branch", default="main")
    ap.add_argument("--message", default="Update voice assistant")
    args = ap.parse_args()

    token = read_token(args.token_file)
    user = api(f"{API}/user", token)
    owner = args.owner or user["login"]
    print(f"authenticated as {owner}")

    url = f"https://github.com/{owner}/{args.repo}.git"
    try:
        api(f"{API}/repos/{owner}/{args.repo}", token)
        print(f"repository exists: {owner}/{args.repo}")
    except urllib.error.HTTPError as err:
        if err.code != 404:
            sys.exit(f"cannot inspect repository: HTTP {err.code}")
        if not args.create:
            sys.exit(f"{owner}/{args.repo} does not exist; re-run with --create")
        api(
            f"{API}/user/repos",
            token,
            "POST",
            {
                "name": args.repo,
                "description": "Local AI voice assistant: offline speech, directory index, authorised file access",
                "private": bool(args.private),
                "has_issues": True,
            },
        )
        print(f"created {owner}/{args.repo}")

    repo = Repo(str(ROOT))
    status = porcelain.status(repo)
    changed = status.unstaged + status.staged
    if changed:
        porcelain.add(repo, paths=None)
        porcelain.commit(
            repo,
            message=(args.message + "\n").encode(),
            author=f"Sunil <{owner}@users.noreply.github.com>".encode(),
            committer=f"Sunil <{owner}@users.noreply.github.com>".encode(),
        )
        print(f"committed {len(changed)} file(s)")

    # Push the current branch to the requested branch. The old hard-coded master
    # ref failed on repositories whose default branch is main.
    result = porcelain.push(repo, url, f"refs/heads/{args.branch}:refs/heads/{args.branch}", username=owner, password=token)
    for ref, message in result.ref_status.items():
        print(f"{ref.decode()}: {'ok' if message is None else message.decode()}")

    config = repo.get_config()
    config.set(("remote", "origin"), "url", url)
    config.write_to_path()
    print(f"pushed to https://github.com/{owner}/{args.repo}/tree/{args.branch}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
