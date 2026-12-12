# nec — a local voice assistant for the laptop

An always-listening assistant in the spirit of Siri, Bixby and Jarvis, running entirely on
this machine: it hears you, answers out loud, opens apps and sites in a chosen browser,
controls the laptop's radios and display settings, sets timers, reports on the hardware,
and finds, reads and writes the files you authorise.

Speech recognition, speech synthesis and the language model are all local — no audio and no
file contents leave the computer. The one exception is the optional ElevenLabs voice
(see below), which is off by default and sends only the answer text.

```
you  › hey necro, how is my laptop doing
Necro › System: battery 100 percent (full), load 0.83, memory 43 percent used.
```

## How you use it

```bash
nec                  # start the always-listening assistant (Ctrl+C to stop)
```

Say a wake word, then your request in one breath:

| You say | What happens |
| --- | --- |
| "hey necro, how is my laptop doing" | battery, wifi, time, memory, disk, load, temperature, brightness, volume |
| "necro, which wifi am I connected to" / "what's the wifi name" | the network name; the full status adds signal, IP and gateway |
| "necro, what time is it" | clock, date and timezone |
| "necro, how much disk space is left" | free space on the home partition |
| "necro, what's my brightness" / "necro, brightness" | screen brightness percentage; a bare "brightness" never changes it |
| "necro, what apps are installed" | every installed application, read from the desktop entries |
| "necro, open spotify" / "open chrome" / "open my downloads folder" | launches any installed app, or opens a file or folder |
| "necro, close brave" / "close it" | closes a running app, including the one just opened |
| "necro, turn off the wifi" / "turn off bluetooth" | switches the radio off or on; "ton of bluetooth" is accepted as turn-on |
| "necro, what bluetooth am I connected to" | names the Bluetooth devices actually connected |
| "necro, turn on wifi and bluetooth" | switches both radios in one go |
| "necro, airplane mode on" | Wi-Fi and Bluetooth off together |
| "necro, turn on night light" / "night light 3000" | night light on/off, or its colour temperature |
| "necro, turn off location" | GNOME location services on/off |
| "necro, turn on dark mode" / "do not disturb on" | appearance and notification banners |
| "necro, power mode performance" | balanced, power saver, or performance |
| "necro, turn off touchpad" / "enable tap to click" | touchpad controls |
| "necro, auto brightness on" / "natural scrolling off" | display and touchpad behaviour |
| "necro, brightness 50" / "increase the brightness" | sets the real screen backlight through systemd-logind, or raises/lowers it by 10 |
| "necro, open youtube.com" | opens the page in the default browser |
| "necro, open prime video on brave" / "open whatsapp on chrome" | opens a known site in that browser |
| "necro, create a folder called invoices" | makes a folder (only inside an authorised write path) |
| "necro, delete the invoices folder" / "rm -rf invoices" | deletes a file, or a folder and everything in it (same write allowlist) |
| "necro, turn it down a bit" / "set the volume to 40" | changes the system volume |
| "necro, mute" | mutes sound |
| "necro, remind me in ten minutes" | speaks a reminder when the time is up |
| "necro, lock the screen" | locks the session |
| "necro, find files named invoice" | searches the file system |
| "necro, read the readme in voice assistant" | reads a file (inside the read roots) |
| "necro, write buy milk to notes/todo.md" | writes, if that file is authorised |
| "necro, how many directories do you know" | the directory index |

After an answer it stays in the conversation: keep talking and no wake word is needed
again. Anything else it hears in the room is ignored unless it starts with a wake word or
you are in that chain.

```
you  › necro, create a folder called reports in workspace
nec  › I've created a folder called reports in your workspace.
you  › now create some files in it                 (no wake word needed)
nec  › I've created notes.md in your reports folder.
you  › create a file in it called march
nec  › I've created march in your reports folder.
... 10 seconds of silence ...
nec  › Anything else?
you  › no
nec  › Right, I'll be here if you need me.          (back to listening for "necro")
```

When Necro is speaking and you start talking, it stops and treats what you said as the
next request — no wake word. Open laptop speakers are as loud at the microphone as the
person using them, so Necro measures its own echo first: with speakers it lets the answer
finish, and with headphones (or an echo-cancelled microphone) the interruption works. If
the transcript turns out to be its own words, it is ignored. `wake.bargeIn: false` turns
this off, and `wake.bargeRiseDb` (10 by default) sets how much louder than the echo you
must be.

Ten seconds of silence (`wake.chainIdleMs`) makes Necro ask whether there is anything
else, and "no", "that's all" or "nothing else" ends the chain politely without stopping
the assistant. "it", "there" and "that folder" always mean the folder just made or listed.
Saying "necro, stop" dismisses it completely; just "stop" inside a chain only ends the
chain. `wake.chain: false` restores the old fixed eight-second window.

Wake words: `hey necro`, `hi necro`, `okay necro`, `necro`, `jarvis`, plus the mishearings
it actually produces (`negra`, `neckra`, `nekro`, `inacro`). Names are also compared by
sound, so a vowel whisper gets wrong still wakes it. Edit `wake.words` in the
config to change them.

Other ways in:

```bash
nec push                       # press-to-talk: one request, no wake word
nec ask "how is my laptop doing"     # text in, text out
nec ask "read my todo" --speak       # text in, spoken answer
nec chat                       # text conversation with memory
nec say "build finished"       # just speak
```

## Always available (background service)

```bash
nec daemon start      # run in the background now (log: ~/.local/share/voice-assistant/daemon.log)
nec daemon status
nec daemon stop
nec daemon enable     # install a systemd user unit and start it at every login
nec test-mic          # record a few seconds and show exactly what was heard
nec daemon disable    # remove the unit
```

The service keeps one microphone stream open and handles wake words; `nec daemon enable`
is what makes it behave like Siri — always there, no terminal.

## Logs

Two size-capped logs, both safe to watch live (a crash that never reaches the console is in
`journalctl --user -u nec.service`):

```bash
tail -f ~/.local/share/voice-assistant/conversation.log   # what Necro heard and answered
tail -f ~/.local/share/voice-assistant/changes.log        # commands run against it, with output
```

`conversation.log` gets one block per utterance: `HEARD` (the raw transcription), `COMMAND`
with the tools that ran, and `ANSWER` with where the seconds went (`heard 1.8s, thought 0.0s,
spoke 2.1s`). Speech that is ignored (no wake word) is logged as
`(ignored)` so the wake word can be tuned from real evidence.

`changes.log` is written by `scripts/logged.sh`, which records a command and its output:

```bash
scripts/logged.sh "restart the service" systemctl --user restart nec.service
```

Both cap themselves: when an entry would push the file past its limit (256 KB conversation,
512 KB changes by default, `logs.*MaxBytes` in the config) the same file is rewritten from
scratch rather than growing forever. `nec logs` prints the paths and limits.

## Models and offline behaviour

Necro runs entirely on the laptop by default; `llm.provider` is `local`, so the brain
never contacts a cloud API, even when an API key exists in the environment. The optional
ElevenLabs voice (below) is the one exception: it sends the answer text, nothing else. It
picks the best model that is actually present in `~/.local/share/voice-assistant/models`:

| Job | Preferred | Falls back to |
| --- | --- | --- |
| Understanding phrasing and writing code | `qwen2.5-coder-7b-instruct-q3_k_m.gguf` (3.6 GB) | `qwen2.5-3b-instruct` (2.0 GB), `qwen2.5-1.5b-instruct` (1.1 GB) |
| Speech to text | `ggml-small.en.bin` (466 MB) | `ggml-base.en.bin` (142 MB) |
| Speech output | Piper `en_GB-alba-medium` (Scottish female lead, 22 kHz) | `en_GB-jenny_dioco-medium`, `en_GB-cori-high`, `en_US-lessac-high` |

A half-downloaded model is ignored (each file has a minimum size), so the assistant keeps
working while a download is in progress. `nec model` shows what is installed and what is in
use; `nec brain stop` picks up a newly downloaded model on the next request.

On a machine with an NVIDIA or AMD GPU, `nec setup` also installs the small (35 MB) Vulkan
build of llama.cpp and Necro serves the model on the GPU, with an automatic fallback to the
CPU build if it cannot start. `nec doctor` shows which one is in use. Same prompt, same
Qwen2.5-1.5B Q4: **12.8 tokens/s on the CPU, 73.6 tokens/s on a GTX 1650** — about 5.8x.

Answers are written to be spoken: "You're on Vodafone-EB6F, the signal's around 50 percent,
it's a secure network. Your address is 192.168.0.60." rather than a metrics line, and the
wake-word acknowledgements vary ("Yes?", "Mm-hm?", "I'm listening.", "Go ahead.").

```bash
scripts/fetch-models.sh        # resumable: 3B brain + small.en speech model
nec model                      # what is installed vs in use
nec voice                      # installed voices; `nec voice cori` / `alba` switches
nec voice alba --quiet         # switch without the spoken sample (for scripts)
```

The lead voice is Alba (`en_GB-alba-medium`): a Scottish female at 22 kHz, spoken a touch
slower than natural with a small beat between sentences. `nec voice jenny` switches to the
English Jenny (the clearest in a speech-recognition test), `cori` to the warmer Cori, and
`lessac` to the American voice. Alba is the lead as a deliberate change of speaker; if
measured clarity matters most, `nec voice jenny` is the best-scoring voice. Every switch
speaks a sample line straight away (unless `--quiet`, or the output is not a terminal), so
you can hear the choice before settling on it; `NEC_VOICE=jenny nec say "hello"` speaks
one line in another voice without changing the settings.

Names are what voices mangle most, so only the spoken copy is rewritten: `nec-chain-test.md`
is said as "neck chain test dot markdown", `voice_assistant` as "voice assistant", and
initialisms like `PDF` are spelled letter by letter. The written answer keeps the exact
name.

### A cloud voice, if you want one

`nec voice elevenlabs` replaces the local voice with one from ElevenLabs. This is the
only part of Necro that sends anything off the laptop: the spoken answer text goes to the
API. No microphone audio, files or directory lists are sent. That text is still an answer,
so it can contain a Wi-Fi name, an address or a battery reading — and ElevenLabs keeps a
request history by default (`enable_logging` is true; zero-retention mode is enterprise
only), so treat this as a cloud service. It is off by default. When a request fails (no
network, a bad key, a used-up quota) Necro speaks the same line with Piper instead, so
it never goes silent. Settings are `tts.provider` and `tts.elevenlabs` in `config.json`;
the key stays in its separate file.

```bash
printf '%s' "$ELEVENLABS_KEY" | nec voice elevenlabs --key-stdin   # key into ~/.config/voice-assistant/elevenlabs.key, mode 600
nec voice elevenlabs --list          # the voices on your account, with their ids
nec voice elevenlabs --voice <id>    # choose one; it speaks a sample straight away
nec voice elevenlabs --model eleven_v4   # most expressive (default: eleven_flash_v2_5)
nec voice piper                      # back to the local voice
```

The key never goes into `config.json` and is never printed. The background service reads
the key file, because systemd does not pass your shell's environment to it. `nec doctor`
checks the key and the chosen voice with a free metadata read, not a paid sample. The MP3
that comes back is played with ffplay, mpv, or PipeWire's pw-play, whichever is installed.

The voice is steadier by default now: `tts.lengthScale` 1.05, `tts.sentenceSilence` 0.4,
`tts.noiseScale` 0.35 and `tts.noiseW` 0.8. Lower noise is less expressive but easier to
follow, which is what matters for commands and names.

Jenny and Alba ship a phoneme map with multi-codepoint symbols (`aɪ`, `aʊ`), which
the 2023 Piper binary cannot read: it strips those keys, and the vowels lose their shape.
`nec setup` therefore also installs the current Piper (a local Python package of about
200 MB, used through the `piper1` wrapper), which reads the map as written. On a
speech-recognition round trip of ten sentences, Jenny on the current engine made 8–9%
word errors, Lessac about 9%, and Alba and Cori about 13%. If python3/pip are unavailable,
Necro falls back to the 2023 binary and the stripped config automatically
(`tts.engine: "piper"` forces it); if the wrapper itself fails at runtime, the 2023 binary
is tried before anything is left unspoken.

Only clear requests need the language model at all: opening apps and files, machine facts
(wifi, battery, clock, disk, brightness, volume), timers, volume and file work are handled
by a deterministic parser that reads the same local tools. That is what makes those answers
exact and immediate rather than a model's guess.

## What it remembers

Necro keeps its own notebook in `~/.local/share/voice-assistant/memory.json`, and it fills
it in on its own — nothing has to be marked "remember this".

* Every folder and file it creates or deletes is written down as it happens.
* Every couple of minutes it glances around the authorised folders and one level of your
  home folder, notices new folders and files, and drops paths that no longer exist. Once a
  day it does a fuller look-around and records a summary line.
* Every request is read for things worth keeping: a preference you state ("I'm working on
  Necro"), a folder you mention, and a short line of what it has been asked to do.
* Every successful action is written down as a task it has learned, for example
  `open prime video on brave → open_url(url=primevideo.com, browser=brave)`.

The notebook is read back into the prompt every turn, so it can answer "what did you make
today?", repeat a task it has done before, follow "put it in the folder I just made", and
knows what "it" refers to. Nothing leaves the laptop.

```bash
nec memory                 # what it made, noticed, learned to do, and its recent log
nec memory log             # the raw learning trail, newest last
nec memory log --tail 100  # more of it
nec memory learn           # run a full look-around now
nec memory note "the user keeps invoices in ~/workspace/reports"
nec memory forget "work mode"
```

`nec memory note` is only for correcting it by hand; the everyday learning happens
automatically. Each new place, fact, daily note and learned task is appended to
`~/.local/share/voice-assistant/learning.log`. There is no separate report file; ask
Necro "what have you learned?" or run `nec memory` to see its notebook.

## Learning loop

The second notebook, `~/.local/share/voice-assistant/learning.json`, holds the parts that
change behaviour without changing permissions:

* **Corrections.** “No, I meant Brave, not Chrome” is stored as a high-weight correction
  pair, and the earlier action is marked unconfirmed. A correction is already the lesson;
  it is not duplicated as a second example.
* **Confirmed examples.** Every successful user-requested action stores
  `utterance, tool, args, outcome, confirmed, source`; `outcome` is `ok` for a
  stored success (failed attempts are not used as examples), never a transcript of tool output. The 3–5 most similar examples go into the
  prompt as few-shot examples. This is plain keyword retrieval today, with room for local
  embeddings later.
* **Habits.** `audit.jsonl` is scanned for repeated weekday actions such as Spotify around
  9am. Audit rows are evidence for a suggestion, never instructions. It only offers the
  habit; three explicit yeses promote a low-risk app habit to automatic. Anything opening a
  URL still asks each time.
* **Daily consolidation.** Once a day the local model compresses recent confirmed user
  commands into a few facts, skips tool output, merges duplicates and forgets facts older
  than 90 days. It runs from every turn, so days spent entirely in routines still compact.
* **Curiosity.** `nec curious` (or “what have you noticed?”) picks an installed app not
  mentioned in facts, activity, learned skills or previous questions, and asks one
  question. The answer becomes a fact.
* **Voice adaptation.** Wake-word near-misses heard by the microphone are added as accepted
  spellings (only the wake phrase, never the following command), and remembered
  folder/app names are passed to whisper.cpp as its initial prompt. Audio is never trained
  on without consent.

```bash
nec habits                 # the detected habits and their yes counts
nec habits --force         # preview the suggestion now
nec curious                # one safe, read-only question
nec memory forget "work mode"
nec memory consolidate     # run the daily compaction now
```

Every record carries its source (`voice`, `typed`, `audit`, `read-only`, `consolidated`
or `observed`), and the notebook view shows it. Filesystem scans are tagged `observed`
and are deliberately kept out of the model prompt, so a crafted filename cannot inject
instructions; they are still visible and forgettable in the notebook.

Learned behaviour only calls the same tools as a direct request. The policy check and
write allowlist still refuse anything unauthorised; high-risk routines, learned high-risk
tasks, and direct URL opens, writes or deletes ask for a fresh confirmation every time.
The notebook is capped and inspectable. Tool output never becomes a lesson or a prompt
instruction: actions store only `ok`/`failed`, scans are marked `observed`, and audit rows
are only habit evidence. Fine-tuning is intentionally a later step: retrieval should do
the useful work first.

## Install

Requires Bun, gcc/make, `arecord` (alsa-utils) and PipeWire (`wpctl`) for volume, plus
Python 3 with pip for the current Piper engine (the 2023 binary remains as a fallback).

```bash
cd ~/necro/voice-assistant
./scripts/setup.sh          # downloads whisper.cpp model, Piper voice and the local LLM
./bin/nec index             # build the directory index
./bin/nec doctor            # check speech, model, microphone, daemon and policy
```

Optional: `ln -sf ~/necro/voice-assistant/bin/nec ~/.local/bin/nec`.

## Permission model

Reads and writes are separate, and neither is implied by the other.

* **Reads** are allowed under the configured read roots (default `~`), minus a built-in
  deny list: `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.docker`, password stores,
  keyrings, browser profiles, `.env*`, private keys and shell history. Those paths are
  refused even if you try to authorise them.
* **Writes** are refused unless the exact file (or a folder ending in `/`) is on the write
  allowlist. It starts with one entry, `~/workspace/**`, so "create a file in workspace"
  works out of the box; everything else has to be added.
* **Deletes** follow the same allowlist: anything it may write, it may remove — a file, or a
  folder and everything inside it ("rm -rf"). Two guards stay on: the home folder, the
  filesystem root and each authorised root itself can never be deleted, and the built-in
  credential deny list applies as always. The write allowlist therefore authorises removal
  as well; nothing extra to grant.
* The assistant **cannot widen its own permissions**: nothing in the model or the tools
  edits the policy. Only these commands do:

```bash
nec policy allow-write ~/notes/todo.md     # one file
nec policy allow-write ~/notes/            # everything under a folder
nec policy allow-read ~/Documents          # extra read root
nec policy                                 # show the current rules
```

* System actions (apps, volume, brightness, radios, night light, location, timers, lock)
  are allowed by design and written to `~/.local/share/voice-assistant/audit.jsonl` together
  with every file access. Writes keep the previous version as `<file>.bak`.

## Configuration

`~/.config/voice-assistant/config.json`:

```jsonc
{
  "name": "Necro",
  "wake": { "enabled": true, "words": ["hey necro", "necro", "jarvis"], "conversationMs": 8000, "ack": true,
            "bargeIn": true, "bargeRiseDb": 10 },
  "logs": { "conversationMaxBytes": 262144, "changesMaxBytes": 524288 },
  "stt": { "model": ".../ggml-base.en.bin", "language": "en", "threads": 8 },
  "tts": { "voice": ".../en_GB-alba-medium.onnx", "engine": "piper1", "player": "auto",
           "enabled": true, "lengthScale": 1.05, "sentenceSilence": 0.4,
           "noiseScale": 0.35, "noiseW": 0.8 },
  "llm": { "provider": "auto", "baseUrl": "", "model": "qwen2.5-1.5b-instruct" },
  "voice": { "silenceDb": null, "maxSeconds": 20, "waitSeconds": 8, "hangoverMs": 850 },
  "policy": { "readRoots": ["~"], "writeAllow": [], "deny": [] }
}
```

`llm.provider`: `auto` (local llama.cpp/ollama first, then API keys, then the offline rule
parser), `local`, `openai`, `anthropic`, `off`.

If the wake word fires on room noise, raise `voice.silenceDb` (for example `-35`) or give a
longer `wake.words` phrase. If speech is missed, lower it.

## Layout

```
bin/nec                launcher (finds bun, runs src/cli.ts)
src/cli.ts             commands, push-to-talk, ask/chat/say, doctor
src/voice/listener.ts  wake word, follow-up chain, "anything else?", voice loop
src/voice/audio.ts     continuous microphone stream and voice activity detection
src/voice/stt.ts       whisper.cpp transcription
src/voice/tts.ts       Piper speech, name pronunciation
src/voice/elevenlabs.ts the opt-in ElevenLabs cloud voice
src/brain/agent.ts     tool-calling loop and prompt
src/memory.ts          the notebook: places, facts, quick glances, prompt block
src/learning.ts        routines, examples, corrections, habits, voice
src/brain/rules.ts     offline intent parser for common phrases
src/brain/llm.ts       llama.cpp / OpenAI / Anthropic backends
src/brain/server.ts    local model lifecycle
src/apps.ts            installed applications, read from .desktop entries
src/systeminfo.ts      battery, wifi, clock, disk, memory, cpu, brightness, volume
src/actions.ts         apps, files, URLs, volume, brightness, radios, GNOME settings, timers, lock
src/tools.ts           file tools and the action registry
src/policy.ts          read roots, write allowlist, deny list, audit log
src/indexer.ts         home directory index
src/daemon.ts          background service and systemd unit
scripts/setup.sh       downloads the runtime assets
```

## Notes

* Runtime state lives in `~/.local/share/voice-assistant` (model, index, audit log,
  daemon log) and `~/.config/voice-assistant` (your settings) — not in this repository.
* The brain is a local Qwen2.5 GGUF (3B when downloaded, otherwise 1.5B) served by the
  bundled llama.cpp on 127.0.0.1 only. Nothing is sent to a cloud service, and the machine
  facts are read from sysfs, /proc, NetworkManager and PipeWire rather than the network.
* Fine-tuning is not needed for the tasks Necro performs: they are tool calls, and the tools
  are exact. Adding a model is what improves free-form conversation, not more training data.
