/* ipad-screen — pairing, frame display, touch gestures and keyboard input. */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const pairView = $("pair-view");
  const screenView = $("screen-view");
  const pairForm = $("pair-form");
  const pairButton = $("pair-button");
  const codeInput = $("code-input");
  const pairError = $("pair-error");
  const pairHost = $("pair-host");

  const canvas = $("screen");
  const ctx = canvas.getContext("2d", { alpha: false }) || canvas.getContext("2d");
  const wake = $("wake");
  const wakeText = $("wake-text");
  const hint = $("hint");
  const statusEl = $("status");
  const statusText = $("status-text");
  const viewOnlyBadge = $("view-only-badge");
  const ended = $("ended");
  const endedText = $("ended-text");
  const retryButton = $("retry-button");

  const toolbar = $("toolbar");
  const toolbarToggle = $("toolbar-toggle");
  const keysButton = $("keys-button");
  const escButton = $("esc-button");
  const tabButton = $("tab-button");
  const rightButton = $("right-button");
  const keyCatcher = $("key-catcher");
  const toastEl = $("toast");

  const MODIFIER_ONLY = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "OS", "Fn", "FnLock"]);

  const state = {
    ws: null,
    connected: false,
    viewOnly: false,
    rightMode: false,
    screen: null,
    frameW: 0,
    frameH: 0,
    keyboardOpen: false,
    hasFrame: false,
    hintShown: false,
    reconnectAttempt: 0,
    reconnectTimer: null,
    toolbarTimer: null,
    hintTimer: null,
    toastTimer: null,
  };

  const touches = new Map();
  const mouseButtons = new Set();
  let gesture = newGesture();
  let scrollAccum = { dx: 0, dy: 0, raf: 0 };
  let wheelTimer = null;
  let pendingFrame = null;
  let decoding = false;
  let resizeRaf = 0;

  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }

  function round(value, digits = 6) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function newGesture() {
    return {
      mode: "idle",
      startPoint: null,
      startX: 0,
      startY: 0,
      dragging: false,
      leftDown: false,
      consumed: false,
      longPressTimer: null,
      lastCentroid: null,
    };
  }

  /* ------------------------------------------------------------------ */
  /* auth + connection                                                   */

  async function fetchState() {
    try {
      const response = await fetch("/api/state", { cache: "no-store" });
      if (response.status === 401) return null;
      if (!response.ok) return undefined;
      return await response.json();
    } catch {
      return undefined;
    }
  }

  function closeSocket() {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    const ws = state.ws;
    state.ws = null;
    state.connected = false;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close(1000, "leaving");
      } catch {
        /* already closed */
      }
    }
  }

  function shakeForm() {
    pairForm.classList.remove("shake");
    void pairForm.offsetWidth;
    pairForm.classList.add("shake");
  }

  function showPair(message = "") {
    closeSocket();
    document.body.classList.remove("streaming");
    screenView.hidden = true;
    screenView.classList.remove("has-frame");
    pairView.hidden = false;
    ended.hidden = true;
    wake.hidden = false;
    setToolbar(false);
    blurKeyboard();
    state.hasFrame = false;
    state.hintShown = false;
    hint.hidden = true;
    pairError.textContent = message;
    pairButton.disabled = false;
    pairButton.textContent = "Connect";
    if (message) shakeForm();
  }

  function applyState(data) {
    if (!data || typeof data !== "object") return;
    state.viewOnly = Boolean(data.viewOnly);
    viewOnlyBadge.hidden = !state.viewOnly;
    toolbar.hidden = state.viewOnly;
    if (state.viewOnly) setRightMode(false);
    if (data.screen) state.screen = data.screen;
    fitCanvas();
  }

  function showScreen(data) {
    closeSocket();
    pairView.hidden = true;
    screenView.hidden = false;
    screenView.classList.remove("has-frame");
    document.body.classList.add("streaming");
    ended.hidden = true;
    wake.hidden = false;
    wakeText.textContent = "Connecting…";
    setStatus("connecting", "Connecting…");
    state.hasFrame = false;
    state.hintShown = false;
    state.reconnectAttempt = 0;
    hint.hidden = true;
    setToolbar(false);
    applyState(data);
    resetInputState();
    fitCanvas();
    connectSocket();
  }

  function connectSocket() {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    let ws;
    try {
      ws = new WebSocket(`${scheme}://${location.host}/ws`);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.binaryType = "blob";
    state.ws = ws;
    ws.onopen = () => {
      if (state.ws === ws) state.reconnectAttempt = 0;
    };
    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      if (typeof event.data === "string") handleServerMessage(event.data);
      else handleFrame(event.data);
    };
    ws.onclose = () => {
      if (state.ws !== ws) return;
      state.ws = null;
      state.connected = false;
      interruptInput();
      if (!screenView.hidden) scheduleReconnect();
    };
    ws.onerror = () => {};
  }

  function scheduleReconnect() {
    if (state.reconnectTimer || state.ws || screenView.hidden) return;
    state.connected = false;
    const first = state.reconnectAttempt === 0;
    setStatus("connecting", first ? "Reconnecting…" : "Waiting for laptop…");
    wake.hidden = false;
    wakeText.textContent = first ? "Reconnecting…" : "Waiting for the laptop…";
    const delay = Math.min(5000, Math.round(450 * 1.55 ** Math.min(state.reconnectAttempt, 5)));
    state.reconnectAttempt += 1;
    state.reconnectTimer = setTimeout(async () => {
      state.reconnectTimer = null;
      if (screenView.hidden || state.ws) return;
      const result = await fetchState();
      if (result === null) {
        showPair("The laptop started a new session. Type the new code from its terminal.");
        return;
      }
      if (result === undefined) {
        scheduleReconnect();
        return;
      }
      applyState(result);
      connectSocket();
    }, delay);
  }

  function handleServerMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "hello": {
        state.connected = true;
        state.reconnectAttempt = 0;
        applyState(message);
        const screen = message.screen || state.screen;
        const label = screen && screen.width ? `Connected · ${screen.width}×${screen.height}` : "Connected";
        setStatus("online", message.viewOnly ? `${label} · view only` : label);
        wake.hidden = true;
        ended.hidden = true;
        fitCanvas();
        break;
      }
      case "ping":
        sendRaw({ type: "pong" });
        break;
      case "pong":
        break;
      case "notice":
        if (message.message) toast(String(message.message));
        break;
      case "display-stopped":
        state.connected = false;
        interruptInput();
        setStatus("offline", "Display stopped");
        wake.hidden = true;
        endedText.textContent = message.message
          ? `The laptop stopped sending this screen: ${message.message}`
          : "The laptop stopped sending this screen.";
        ended.hidden = false;
        break;
      default:
        break;
    }
  }

  /* ------------------------------------------------------------------ */
  /* frames                                                              */

  function handleFrame(data) {
    pendingFrame = data instanceof Blob ? data : new Blob([data], { type: "image/jpeg" });
    if (!decoding) void drainFrames();
  }

  async function decodeImage(blob) {
    if (typeof createImageBitmap === "function") return await createImageBitmap(blob);
    return await new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(blob);
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("bad frame"));
      };
      image.src = url;
    });
  }

  async function drainFrames() {
    decoding = true;
    while (pendingFrame) {
      const blob = pendingFrame;
      pendingFrame = null;
      try {
        const image = await decodeImage(blob);
        const width = image.width || image.naturalWidth || 0;
        const height = image.height || image.naturalHeight || 0;
        if (width && height) {
          if (state.frameW !== width || state.frameH !== height || canvas.width !== width || canvas.height !== height) {
            state.frameW = width;
            state.frameH = height;
            canvas.width = width;
            canvas.height = height;
            fitCanvas();
          }
          if (ctx) ctx.drawImage(image, 0, 0, width, height);
          if (typeof image.close === "function") image.close();
          if (!state.hasFrame) {
            state.hasFrame = true;
            screenView.classList.add("has-frame");
            wake.hidden = true;
            showHintOnce();
          }
        }
      } catch {
        /* drop one damaged frame and keep the last good one */
      }
    }
    decoding = false;
  }

  function fitCanvas() {
    if (!state.frameW || !state.frameH) {
      canvas.style.width = "100vw";
      canvas.style.height = "100vh";
      return;
    }
    if (state.keyboardOpen) return;
    const scale = Math.min(window.innerWidth / state.frameW, window.innerHeight / state.frameH);
    const width = Math.max(1, Math.round(state.frameW * scale));
    const height = Math.max(1, Math.round(state.frameH * scale));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  function requestFit() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      fitCanvas();
    });
  }

  /* ------------------------------------------------------------------ */
  /* status, hint, toast, toolbar                                        */

  function setStatus(kind, text) {
    statusEl.dataset.state = kind;
    statusText.textContent = text;
  }

  function showHintOnce() {
    if (state.hintShown) return;
    state.hintShown = true;
    hint.hidden = false;
    clearTimeout(state.hintTimer);
    state.hintTimer = setTimeout(() => {
      hint.hidden = true;
    }, 6500);
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  function setToolbar(open) {
    toolbar.dataset.open = open ? "true" : "false";
    toolbarToggle.setAttribute("aria-expanded", open ? "true" : "false");
    toolbarToggle.setAttribute("aria-label", open ? "Hide controls" : "Show controls");
    clearTimeout(state.toolbarTimer);
    state.toolbarTimer = null;
    if (open) {
      state.toolbarTimer = setTimeout(() => setToolbar(false), 6500);
    }
  }

  function setRightMode(value) {
    state.rightMode = Boolean(value);
    rightButton.setAttribute("aria-pressed", state.rightMode ? "true" : "false");
    if (state.rightMode) toast("Right-click mode: tap the screen once");
  }

  /* ------------------------------------------------------------------ */
  /* keyboard                                                            */

  function sendRaw(payload) {
    const ws = state.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function send(payload) {
    if (!state.connected || state.viewOnly) return false;
    return sendRaw(payload);
  }

  function tapKey(key, code) {
    return send({ type: "key", key, code, shift: false, ctrl: false, alt: false, meta: false });
  }

  function setKeyboardOpen(open) {
    if (!open) {
      blurKeyboard();
      return;
    }
    state.keyboardOpen = true;
    keysButton.setAttribute("aria-pressed", "true");
    clearTimeout(state.toolbarTimer);
    try {
      keyCatcher.focus({ preventScroll: true });
    } catch {
      keyCatcher.focus();
    }
  }

  function blurKeyboard() {
    state.keyboardOpen = false;
    keysButton.setAttribute("aria-pressed", "false");
    if (document.activeElement === keyCatcher) keyCatcher.blur();
    keyCatcher.value = "";
    fitCanvas();
  }

  /* ------------------------------------------------------------------ */
  /* pointer + touch                                                     */

  function pointFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  }

  function sendPointer(point) {
    if (!point) return false;
    return send({ type: "pointer", x: round(point.x), y: round(point.y) });
  }

  function releaseLeft() {
    if (gesture.leftDown) {
      send({ type: "button", button: 0, down: false });
      gesture.leftDown = false;
    }
    gesture.dragging = false;
  }

  function releaseMouseButtons() {
    for (const button of mouseButtons) send({ type: "button", button, down: false });
    mouseButtons.clear();
  }

  function cancelLongPress() {
    if (gesture.longPressTimer) {
      clearTimeout(gesture.longPressTimer);
      gesture.longPressTimer = null;
    }
  }

  function resetInputState() {
    cancelLongPress();
    touches.clear();
    mouseButtons.clear();
    if (scrollAccum.raf) {
      cancelAnimationFrame(scrollAccum.raf);
      scrollAccum.raf = 0;
    }
    scrollAccum.dx = 0;
    scrollAccum.dy = 0;
    clearTimeout(wheelTimer);
    wheelTimer = null;
    gesture = newGesture();
    setRightMode(false);
    blurKeyboard();
  }

  function interruptInput() {
    cancelLongPress();
    if (gesture.leftDown) send({ type: "button", button: 0, down: false });
    releaseMouseButtons();
    if (gesture.mode === "scroll") flushScrollNow(true);
    touches.clear();
    if (scrollAccum.raf) {
      cancelAnimationFrame(scrollAccum.raf);
      scrollAccum.raf = 0;
    }
    scrollAccum.dx = 0;
    scrollAccum.dy = 0;
    gesture = newGesture();
  }

  function centroidOfTouches() {
    let x = 0;
    let y = 0;
    let count = 0;
    for (const touch of touches.values()) {
      x += touch.x;
      y += touch.y;
      count += 1;
    }
    return count ? { x: x / count, y: y / count } : null;
  }

  function scheduleScroll() {
    if (scrollAccum.raf) return;
    scrollAccum.raf = requestAnimationFrame(() => {
      scrollAccum.raf = 0;
      const dx = scrollAccum.dx;
      const dy = scrollAccum.dy;
      scrollAccum.dx = 0;
      scrollAccum.dy = 0;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
      send({ type: "scroll", dx: round(dx, 3), dy: round(dy, 3), source: "touch" });
    });
  }

  function flushScrollNow(end) {
    if (scrollAccum.raf) {
      cancelAnimationFrame(scrollAccum.raf);
      scrollAccum.raf = 0;
    }
    const dx = scrollAccum.dx;
    const dy = scrollAccum.dy;
    scrollAccum.dx = 0;
    scrollAccum.dy = 0;
    if (Math.abs(dx) >= 0.01 || Math.abs(dy) >= 0.01) {
      send({ type: "scroll", dx: round(dx, 3), dy: round(dy, 3), source: "touch" });
    }
    if (end) send({ type: "scrollEnd", source: "touch" });
  }

  function beginScroll() {
    gesture.mode = "scroll";
    gesture.lastCentroid = centroidOfTouches();
    gesture.startPoint = null;
  }

  function onTouchDown(event) {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is optional */
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size === 1) {
      gesture = newGesture();
      gesture.mode = "single";
      gesture.startX = event.clientX;
      gesture.startY = event.clientY;
      gesture.startPoint = pointFromClient(event.clientX, event.clientY);
      const pointerId = event.pointerId;
      gesture.longPressTimer = setTimeout(() => {
        if (gesture.mode !== "single" || gesture.dragging || touches.size !== 1 || !touches.has(pointerId)) return;
        gesture.consumed = true;
        gesture.longPressTimer = null;
        const point = gesture.startPoint;
        if (point) {
          sendPointer(point);
          send({ type: "button", button: 2, down: true });
          send({ type: "button", button: 2, down: false });
        }
      }, 600);
    } else if (touches.size === 2) {
      cancelLongPress();
      releaseLeft();
      beginScroll();
    }
  }

  function onTouchMove(event) {
    const touch = touches.get(event.pointerId);
    if (!touch) return;
    touch.x = event.clientX;
    touch.y = event.clientY;

    if (gesture.mode === "scroll") {
      const centroid = centroidOfTouches();
      if (centroid && gesture.lastCentroid) {
        const dx = centroid.x - gesture.lastCentroid.x;
        const dy = centroid.y - gesture.lastCentroid.y;
        if (dx || dy) {
          scrollAccum.dx += -dx * 0.3;
          scrollAccum.dy += -dy * 0.3;
          scheduleScroll();
        }
      }
      gesture.lastCentroid = centroid;
      return;
    }
    if (gesture.mode === "ignore" || gesture.consumed) return;

    if (touches.size === 1 && gesture.mode === "single") {
      const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
      if (!gesture.dragging && distance > 8) {
        cancelLongPress();
        const start = gesture.startPoint || pointFromClient(gesture.startX, gesture.startY);
        if (start) {
          sendPointer(start);
          send({ type: "button", button: 0, down: true });
          gesture.leftDown = true;
        }
        gesture.dragging = true;
      }
      if (gesture.dragging) sendPointer(pointFromClient(event.clientX, event.clientY));
    }
  }

  function onTouchEnd(event, cancelled) {
    if (!touches.has(event.pointerId)) return;
    touches.delete(event.pointerId);

    if (gesture.mode === "scroll") {
      if (touches.size < 2) {
        flushScrollNow(true);
        gesture.lastCentroid = null;
        if (touches.size === 0) {
          gesture = newGesture();
        } else {
          gesture.mode = "ignore";
        }
      } else {
        gesture.lastCentroid = centroidOfTouches();
      }
      return;
    }

    if (gesture.mode === "ignore") {
      if (touches.size === 0) gesture = newGesture();
      return;
    }

    if (gesture.mode === "single") {
      cancelLongPress();
      if (gesture.dragging || gesture.leftDown) {
        if (!cancelled) sendPointer(pointFromClient(event.clientX, event.clientY));
        releaseLeft();
      } else if (!gesture.consumed && !cancelled) {
        const point = pointFromClient(event.clientX, event.clientY) || gesture.startPoint;
        if (point) {
          const button = state.rightMode ? 2 : 0;
          sendPointer(point);
          send({ type: "button", button, down: true });
          send({ type: "button", button, down: false });
          if (state.rightMode) setRightMode(false);
        }
      }
      if (touches.size === 0) gesture = newGesture();
      else gesture.mode = "ignore";
    }
  }

  function mouseButtonNumber(button) {
    return button === 0 || button === 1 || button === 2 ? button : null;
  }

  function onMouseDown(event) {
    const button = mouseButtonNumber(event.button);
    if (button === null) return;
    const point = pointFromClient(event.clientX, event.clientY);
    if (!point) return;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* optional */
    }
    sendPointer(point);
    if (send({ type: "button", button, down: true })) mouseButtons.add(button);
  }

  function onMouseUp(event) {
    const button = mouseButtonNumber(event.button);
    if (button === null) return;
    sendPointer(pointFromClient(event.clientX, event.clientY));
    if (mouseButtons.has(button)) {
      mouseButtons.delete(button);
      send({ type: "button", button, down: false });
    }
  }

  /* ------------------------------------------------------------------ */
  /* browser events                                                      */

  canvas.addEventListener("pointerdown", (event) => {
    if (!screenView.hidden && state.keyboardOpen) blurKeyboard();
    if (screenView.hidden || state.viewOnly) return;
    if (!state.connected) return;
    if (toolbar.dataset.open === "true") setToolbar(false);
    event.preventDefault();
    if (event.pointerType === "mouse") onMouseDown(event);
    else onTouchDown(event);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (screenView.hidden || state.viewOnly || !state.connected) return;
    if (event.pointerType === "mouse") {
      event.preventDefault();
      sendPointer(pointFromClient(event.clientX, event.clientY));
      return;
    }
    if (!touches.has(event.pointerId)) return;
    event.preventDefault();
    onTouchMove(event);
  });

  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerType === "mouse") {
      if (state.connected && !state.viewOnly) onMouseUp(event);
      return;
    }
    if (touches.has(event.pointerId)) event.preventDefault();
    onTouchEnd(event, false);
  });

  canvas.addEventListener("pointercancel", (event) => {
    if (event.pointerType === "mouse") {
      releaseMouseButtons();
      return;
    }
    onTouchEnd(event, true);
  });

  canvas.addEventListener("wheel", (event) => {
    if (screenView.hidden || state.viewOnly || !state.connected) return;
    event.preventDefault();
    const dx = event.deltaX * 0.2;
    const dy = event.deltaY * 0.2;
    if (dx || dy) send({ type: "scroll", dx: round(dx, 3), dy: round(dy, 3), source: "wheel" });
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => {
      wheelTimer = null;
      send({ type: "scrollEnd", source: "wheel" });
    }, 180);
  }, { passive: false });

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  window.addEventListener("keydown", (event) => {
    if (pairView.hidden === false || screenView.hidden) return;
    if (!state.connected || state.viewOnly) return;
    const target = event.target;
    // Let a focused toolbar button handle its own Enter/Space activation
    // instead of sending those keys to the laptop.
    if (target instanceof Element && target.closest("button") && (event.key === "Enter" || event.key === " ")) return;
    if (event.target === codeInput) return;
    if (MODIFIER_ONLY.has(event.key) || event.key === "Dead" || event.key === "Compose") return;
    if (event.key === "Unidentified" || event.key === "Process" || event.isComposing || event.keyCode === 229) return;
    const sent = send({
      type: "key",
      key: event.key,
      code: event.code || "",
      shift: event.shiftKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey,
    });
    if (sent) event.preventDefault();
  }, { capture: true });

  keyCatcher.addEventListener("focus", () => {
    state.keyboardOpen = true;
    keysButton.setAttribute("aria-pressed", "true");
    clearTimeout(state.toolbarTimer);
  });

  keyCatcher.addEventListener("blur", () => {
    state.keyboardOpen = false;
    keysButton.setAttribute("aria-pressed", "false");
    keyCatcher.value = "";
    fitCanvas();
  });

  keyCatcher.addEventListener("beforeinput", (event) => {
    if (!state.connected || state.viewOnly) return;
    if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") {
      tapKey("Backspace", "Backspace");
      event.preventDefault();
    } else if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
      tapKey("Enter", "Enter");
      event.preventDefault();
    } else if (event.inputType === "insertTab") {
      tapKey("Tab", "Tab");
      event.preventDefault();
    }
  });

  keyCatcher.addEventListener("input", () => {
    const text = keyCatcher.value;
    keyCatcher.value = "";
    if (!text || !state.connected || state.viewOnly) return;
    for (const ch of text) {
      if (ch >= " " && ch <= "~") {
        send({ type: "key", key: ch, code: "", shift: false, ctrl: false, alt: false, meta: false });
      }
    }
  });

  /* ------------------------------------------------------------------ */
  /* toolbar buttons                                                     */

  toolbarToggle.addEventListener("click", () => {
    setToolbar(toolbar.dataset.open !== "true");
  });

  // Keep focus on the hidden key catcher while the Keys button is pressed so
  // its blur handler cannot flip the state before the click arrives.
  keysButton.addEventListener("mousedown", (event) => event.preventDefault());

  keysButton.addEventListener("click", () => {
    if (state.viewOnly || !state.connected) return;
    setKeyboardOpen(!state.keyboardOpen);
  });

  escButton.addEventListener("click", () => {
    tapKey("Escape", "Escape");
  });

  tabButton.addEventListener("click", () => {
    tapKey("Tab", "Tab");
  });

  rightButton.addEventListener("click", () => {
    if (state.viewOnly) return;
    setRightMode(!state.rightMode);
  });

  retryButton.addEventListener("click", () => location.reload());

  window.addEventListener("blur", interruptInput);
  window.addEventListener("pagehide", interruptInput);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) interruptInput();
  });

  document.addEventListener("touchmove", (event) => {
    if (!screenView.hidden) event.preventDefault();
  }, { passive: false });

  document.addEventListener("gesturestart", (event) => {
    if (!screenView.hidden) event.preventDefault();
  });

  window.addEventListener("resize", requestFit);
  window.addEventListener("orientationchange", () => setTimeout(fitCanvas, 180));
  if (window.visualViewport) window.visualViewport.addEventListener("resize", requestFit);

  /* ------------------------------------------------------------------ */
  /* pairing                                                             */

  function showPairError(message) {
    pairError.textContent = message;
    shakeForm();
  }

  codeInput.addEventListener("input", () => {
    const cleaned = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (codeInput.value !== cleaned) codeInput.value = cleaned;
    if (pairError.textContent) pairError.textContent = "";
  });

  pairForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = codeInput.value.trim();
    if (code.length !== 6) {
      showPairError("Type the six-character code from the laptop.");
      return;
    }
    pairButton.disabled = true;
    pairButton.textContent = "Connecting…";
    pairError.textContent = "";
    try {
      const response = await fetch("/api/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      if (!response.ok) {
        showPairError(data.error || "That code was not accepted.");
        pairButton.disabled = false;
        pairButton.textContent = "Connect";
        return;
      }
      pairButton.disabled = false;
      pairButton.textContent = "Connect";
      const snapshot = await fetchState();
      if (snapshot && snapshot.ok) showScreen(snapshot);
      else showPairError("Paired, but the screen is not ready yet. Try again.");
    } catch {
      showPairError("Cannot reach the laptop. Check Wi-Fi and the laptop terminal.");
      pairButton.disabled = false;
      pairButton.textContent = "Connect";
    }
  });

  /* ------------------------------------------------------------------ */
  /* start                                                               */

  async function boot() {
    try {
      const response = await fetch("/health", { cache: "no-store" });
      if (response.ok) {
        const health = await response.json();
        if (health.hostname) pairHost.textContent = health.hostname;
      }
    } catch {
      /* the state check below gives the useful message */
    }
    const initial = await fetchState();
    if (initial && initial.ok) {
      showScreen(initial);
      return;
    }
    if (initial === null) {
      showPair();
      return;
    }
    showPair("Cannot reach the laptop. Check that the screen is running and both devices are on the same Wi-Fi.");
  }

  void boot();
})();
