# nec — local AI voice assistant

A voice assistant that runs entirely on this laptop: it knows the directories on the
machine, finds files by name or content, reads files, and writes **only** the files you
explicitly authorise. Speech recognition, speech synthesis and the language model are all
local — no audio and no file contents leave the machine.

```
you  › find files named invoice
       ↳ ✓ find_files — Found 2 match(es) under ~:
Nova › I found ~/Documents/invoice-2026-03.pdf, ~/Downloads/invoice-2025-11.pdf.
```

## What it does

| Capability | How |
| --- | --- |
| Knows every directory | Indexes the home folder (depth 4, caches skipped); `list_all_directories` searches it |
| Finds files | `find_files` walks a subtree matching a name or glob |
| Searches contents | `search_text` greps text files (ripgrep when installed) |
| Reads files | `read_file`, inside the configured read roots |
| Writes files | `write_file`, only for paths on the write allowlist, atomic write + `.bak` |
| Talks and listens | whisper.cpp (STT) + Piper (TTS), both offline |
| Thinks | llama.cpp running a small Qwen model locally; optional cloud keys or a rule parser |

## Install

Requires Bun, gcc/make, and `arecord` (alsa-utils). Everything else is downloaded into
`~/.local/share/voice-assistant`:

```bash
cd ~/necro/voice-assistant/voice-assistant
./scripts/setup.sh          # or: nec setup
./bin/nec index             # build the directory index
./bin/nec doctor            # check speech, model and policy
```

Add `nec` to your PATH if you want to call it from anywhere:

```bash
ln -sf ~/necro/voice-assistant/voice-assistant/bin/nec ~/.local/bin/nec
```

## Use

```bash
nec                       # voice conversation loop (speak, it answers out loud)
nec ask "where are my notes?"     # one text request
nec ask "read notes/todo.md" --speak
nec chat                  # text conversation
nec say "the build finished"
nec index                 # refresh the directory index
nec doctor                # environment report
```

Voice mode records until ~0.85 s of silence, transcribes with whisper.cpp, runs the
request through the model, then answers with Piper.

## Permission model

Reads and writes are separate, and neither is implied by the other.

* **Reads** are allowed under the configured read roots (default `~`), minus a built-in
  deny list: `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.docker`, password stores,
  keyrings, browser profiles, `.env*`, private keys and shell history. Those paths are
  refused even if you try to authorise them.
* **Writes** are refused unless the exact file (or a folder ending in `/`) is on the
  write allowlist. The allowlist starts **empty**.
* The assistant **cannot widen its own permissions**: nothing in the model or the tools
  edits the policy. Only these commands do:

```bash
nec policy allow-write ~/notes/todo.md     # one file
nec policy allow-write ~/notes/            # everything under a folder
nec policy revoke-write ~/notes/todo.md
nec policy allow-read ~/Documents          # extra read root
nec policy                                # show the current rules
```

Every tool call is appended to `~/.local/share/voice-assistant/audit.jsonl` with a
timestamp, tool name, path and outcome. Writes keep the previous version as `<file>.bak`.
Relative paths resolve against `~`.

## Configuration

`~/.config/voice-assistant/config.json` (created on first run):

```jsonc
{
  "name": "Nova",
  "stt": { "model": ".../ggml-base.en.bin", "language": "en", "threads": 8 },
  "tts": { "voice": ".../en_US-lessac-medium.onnx", "player": "auto", "enabled": true },
  "llm": { "provider": "auto", "baseUrl": "", "model": "qwen2.5-1.5b-instruct" },
  "voice": { "silenceDb": null, "maxSeconds": 20, "waitSeconds": 8, "hangoverMs": 850 },
  "policy": { "readRoots": ["~"], "writeAllow": [], "deny": [] }
}
```

`llm.provider`:

* `auto` — a local llama.cpp/ollama server if one is running (started with `nec brain start`),
  otherwise `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GROQ_API_KEY` if present, otherwise
  the offline rule parser.
* `local` — only a local server (`http://127.0.0.1:8080/v1`).
* `openai` / `anthropic` — only that provider, key from the environment.
* `off` — never use a model; the built-in parser handles list/find/read/write/search.

Use a bigger local model by replacing the file in `~/.local/share/voice-assistant/models`
and pointing `llm.model` at it, or by running `ollama serve` (port 11434 is auto-detected).

## Layout

```
bin/nec              launcher
src/cli.ts           commands, voice loop
src/policy.ts        read roots, write allowlist, deny list, audit
src/tools.ts         list/find/read/write/search tools
src/indexer.ts       home directory index
src/brain/           model backends, offline parser, tool loop, llama-server lifecycle
src/voice/           microphone capture, whisper.cpp, Piper
scripts/setup.sh     installs the runtime assets
```

## Publish to GitHub

This machine has no `git` binary, so `scripts/publish.py` uses dulwich to commit and push.

```bash
# token with the "repo" scope, kept outside the repository
python3 scripts/publish.py --repo nec-voice --create --token-file ~/.github-token
```

If you install git later, the repository is a normal git repo and `git push` works:

```bash
git remote add origin git@github.com:<you>/nec-voice.git
git push -u origin master:main
```

## Notes

* Everything under `~/.local/share/voice-assistant` and `~/.config/voice-assistant` is
  runtime state, not part of this repository.
* No microphone or speech data is stored beyond the temporary wav in
  `~/.local/share/voice-assistant/tmp`.

Necro signing off
