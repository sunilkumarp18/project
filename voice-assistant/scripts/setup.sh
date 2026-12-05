#!/usr/bin/env bash
# Install the local runtime: whisper.cpp (speech to text), Piper (text to speech)
# and llama.cpp + a small instruct model (the brain). Everything stays on this machine.
# Needs python3 + pip for the current Piper engine (falls back to the 2023 binary).
set -euo pipefail

RT="${VOICE_ASSISTANT_HOME:-$HOME/.local/share/voice-assistant}"
WHISPER_MODEL="${WHISPER_MODEL:-ggml-small.en.bin}"
WHISPER_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$WHISPER_MODEL"
# The Scottish female lead, 22 kHz. `VOICE_NAME=en_GB-jenny_dioco-medium
# VOICE_PATH=en/en_GB/jenny_dioco/medium` installs the English Jenny instead.
VOICE_NAME="${VOICE_NAME:-en_GB-alba-medium}"
VOICE_PATH="${VOICE_PATH:-en/en_GB/alba/medium}"
PIPER_URL="https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz"
LLM_MODEL="${LLM_MODEL:-qwen2.5-1.5b-instruct-q4_k_m.gguf}"
LLM_URL="https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/$LLM_MODEL"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

mkdir -p "$RT"/{bin,models,voices,llama,tmp}

# ---- cmake (only needed to build whisper.cpp / llama.cpp) ----
if ! have cmake; then
  say "installing cmake for the current user"
  python3 -m pip install --user --break-system-packages -q cmake
  export PATH="$HOME/.local/bin:$PATH"
fi

# ---- whisper.cpp ----
# The build links libwhisper/libggml shared objects. A plain cmake build records the
# build tree in its runpath, which a reboot wipes (/tmp), leaving the binary unable to
# start with "libwhisper.so.1: cannot open shared object file". Build with $ORIGIN so
# the libraries beside the binary are always found, and rebuild if they went missing.
whisper_broken() {
  [ -x "$RT/bin/whisper-cli" ] || return 0
  ldd "$RT/bin/whisper-cli" 2>/dev/null | grep -q "not found"
}
if whisper_broken; then
  say "building whisper.cpp"
  curl -fsSL -o "$WORK/whisper.tgz" https://github.com/ggerganov/whisper.cpp/archive/refs/heads/master.tar.gz
  tar xzf "$WORK/whisper.tgz" -C "$WORK"
  cmake -S "$WORK/whisper.cpp-master" -B "$WORK/wbuild" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF \
    -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON -DCMAKE_INSTALL_RPATH='$ORIGIN' >/dev/null
  cmake --build "$WORK/wbuild" -j "$(nproc)" --target whisper-cli >/dev/null
  rm -f "$RT/bin"/lib*.so*
  cp "$WORK/wbuild/bin/whisper-cli" "$RT/bin/"
  cp "$WORK/wbuild/bin"/lib*.so* "$RT/bin/" 2>/dev/null || true
  ldd "$RT/bin/whisper-cli" 2>/dev/null | grep -q "not found" && say "whisper-cli still cannot find its libraries"
fi

if [ ! -s "$RT/models/$WHISPER_MODEL" ]; then
  say "downloading whisper model $WHISPER_MODEL (~490 MB, the accurate one)"
  curl -fL --progress-bar -o "$RT/models/$WHISPER_MODEL" "$WHISPER_URL"
fi

# ---- Piper ----
if [ ! -x "$RT/piper/piper" ]; then
  say "installing Piper (text to speech)"
  curl -fsSL -o "$WORK/piper.tgz" "$PIPER_URL"
  tar xzf "$WORK/piper.tgz" -C "$WORK"
  rm -rf "$RT/piper"
  mv "$WORK/piper" "$RT/piper"
fi

# ---- Piper 1.9 (current engine) ----
# The 2023 binary cannot read the multi-codepoint phonemes (aɪ, aʊ, ɔɪ, eɪ, oʊ) that
# British voices ship, so it strips them and the vowels lose their shape. The current
# Piper is a small Python package; install it beside the binary and wrap it as piper1.
PIPER_ENGINE_OK=0
if [ -f "$RT/piper-pkg/piper_tts/__init__.py" ] && \
   PYTHONPATH="$RT/piper-pkg" python3 -m piper_tts --version >/dev/null 2>&1; then
  PIPER_ENGINE_OK=1
fi
if [ "$PIPER_ENGINE_OK" = 0 ] && have python3 && python3 -m pip --version >/dev/null 2>&1; then
  say "installing the current Piper engine (full pronunciation)"
  rm -rf "$RT/piper-pkg"
  # Pinned: a future release must not change the command line under us.
  if python3 -m pip install --quiet --target "$RT/piper-pkg" "piper-tts==1.9.0"; then
    if PYTHONPATH="$RT/piper-pkg" python3 -m piper_tts --version >/dev/null 2>&1; then
      PIPER_ENGINE_OK=1
    fi
  fi
  [ "$PIPER_ENGINE_OK" = 1 ] || say "piper-tts could not be installed; the 2023 engine will be used"
elif [ "$PIPER_ENGINE_OK" = 0 ]; then
  say "python3 + pip not found; using the 2023 Piper engine"
fi
if [ "$PIPER_ENGINE_OK" = 1 ] && [ ! -x "$RT/piper/piper1" ]; then
  cat > "$RT/piper/piper1" <<WRAP
#!/bin/sh
HERE=\$(CDPATH= cd -- "\$(dirname -- "\$0")" && pwd)
export PYTHONPATH="\$HERE/../piper-pkg\${PYTHONPATH:+:\$PYTHONPATH}"
exec python3 -m piper_tts "\$@"
WRAP
  chmod +x "$RT/piper/piper1"
fi

if [ ! -s "$RT/voices/$VOICE_NAME.onnx" ]; then
  say "downloading voice $VOICE_NAME (~63 MB)"
  curl -fL --progress-bar -o "$RT/voices/$VOICE_NAME.onnx.part" \
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/$VOICE_PATH/$VOICE_NAME.onnx"
  curl -fsSL -o "$RT/voices/$VOICE_NAME.onnx.json" \
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/$VOICE_PATH/$VOICE_NAME.onnx.json"
  mv "$RT/voices/$VOICE_NAME.onnx.part" "$RT/voices/$VOICE_NAME.onnx"
fi


# ---- llama.cpp + model ----
if [ ! -x "$RT/llama/llama-server" ] || ldd "$RT/llama/llama-server" 2>/dev/null | grep -q "not found"; then
  say "building llama.cpp (local language model server)"
  curl -fsSL -o "$WORK/llama.tgz" https://github.com/ggml-org/llama.cpp/archive/refs/heads/master.tar.gz
  tar xzf "$WORK/llama.tgz" -C "$WORK"
  cmake -S "$WORK/llama.cpp-master" -B "$WORK/lbuild" -DCMAKE_BUILD_TYPE=Release -DLLAMA_CURL=OFF -DGGML_NATIVE=ON \
    -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON -DCMAKE_INSTALL_RPATH='$ORIGIN' >/dev/null
  cmake --build "$WORK/lbuild" -j "$(nproc)" --target llama-server llama-cli >/dev/null
  cp "$WORK/lbuild/bin/llama-server" "$WORK/lbuild/bin/llama-cli" "$RT/llama/"
  cp "$WORK/lbuild/bin"/*.so* "$RT/llama/" 2>/dev/null || true
fi

# ---- GPU (Vulkan) llama.cpp ----
# The CPU build works everywhere; a Vulkan build uses the NVIDIA/AMD GPU when the
# machine has one. It is small (about 35 MB), so it is installed automatically
# when a GPU is present (skip with NEC_GPU=0).
LLAMA_BUILD="${LLAMA_BUILD:-b12966}"
if [ "${NEC_GPU:-auto}" != "0" ]; then
  if command -v nvidia-smi >/dev/null 2>&1 && [ ! -x "$RT/llama-vulkan/llama-server" ]; then
    say "installing the GPU (Vulkan) language model server"
    mkdir -p "$RT/llama-vulkan"
    if curl -fL --progress-bar -o "$WORK/llama-vulkan.tgz" \
      "https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA_BUILD/llama-$LLAMA_BUILD-bin-ubuntu-vulkan-x64.tar.gz"; then
      tar -xzf "$WORK/llama-vulkan.tgz" -C "$WORK" >/dev/null 2>&1
      cp -a "$WORK/llama-$LLAMA_BUILD/." "$RT/llama-vulkan/" 2>/dev/null || true
    fi
    [ -x "$RT/llama-vulkan/llama-server" ] || say "GPU build not installed (the CPU build is still used)"
  fi
fi

if [ ! -s "$RT/models/$LLM_MODEL" ]; then
  say "downloading brain model $LLM_MODEL (~1 GB)"
  curl -fL --progress-bar -o "$RT/models/$LLM_MODEL" "$LLM_URL"
fi

say "done"
echo "Runtime:  $RT"
echo "Next:     nec index && nec doctor && nec"
