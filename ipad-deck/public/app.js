/* ipad-deck — the iPad side. No framework, no build step: the laptop serves
   this file, the iPad renders it, and every press is one POST. */

const HOLD_MS = 700;

const ICONS = {
  "volume-1": { body: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M16 9.5a4 4 0 0 1 0 5"/>' },
  "volume-2": { body: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M16 9.5a4 4 0 0 1 0 5"/><path d="M19.5 7a7.5 7.5 0 0 1 0 10"/>' },
  "volume-x": { body: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>' },
  sun: { body: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>' },
  "sun-down": { body: '<circle cx="12" cy="10" r="3.5"/><path d="M12 2v2M4.9 4.9l1.4 1.4M19.1 4.9l-1.4 1.4M2 10h2M20 10h2M5 17h14M9 21h6"/>' },
  "skip-back": { body: '<path d="M18 5v14L8 12z"/><path d="M6 5v14"/>' },
  play: { body: '<path d="M8 5.5v13l11-6.5z"/>', fill: true },
  pause: { body: '<rect x="7" y="5" width="3.6" height="14" rx="1.1"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.1"/>', fill: true },
  "skip-forward": { body: '<path d="M6 5v14l10-7z"/><path d="M18 5v14"/>' },
  moon: { body: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>' },
  sunset: { body: '<path d="M12 3v5M9 6l3 2.5L15 6"/><path d="M5 17h14M7 21h10"/><path d="M7 13a5 5 0 0 1 10 0"/>' },
  "bell-off": { body: '<path d="m3 3 18 18"/><path d="M18 8a6 6 0 0 0-9.3-5"/><path d="M6 8a6 6 0 0 1 .8-2.9"/><path d="M6 8c0 6-2 7-2 7h12"/><path d="M9.5 20a2.7 2.7 0 0 0 5 0"/>' },
  wifi: { body: '<path d="M2.5 9a15 15 0 0 1 19 0"/><path d="M5.5 12.5a10.5 10.5 0 0 1 13 0"/><path d="M8.5 16a6 6 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>' },
  "wifi-off": { body: '<path d="m3 3 18 18"/><path d="M2.5 9a15 15 0 0 1 5.4-2.6"/><path d="M14.5 6.6A15 15 0 0 1 21.5 9"/><path d="M8.5 16a6 6 0 0 1 6-1"/><circle cx="12" cy="19.5" r="1"/>' },
  lock: { body: '<rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v2"/>' },
  folder: { body: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 19 19H5.5A2.5 2.5 0 0 1 3 16.5z"/>' },
  power: { body: '<path d="M12 3v9"/><path d="M7.5 6.5a7 7 0 1 0 9 0"/>' },
  youtube: { body: '<rect x="2.5" y="5.5" width="19" height="13" rx="4.5"/><path d="m10.5 9.5 5 2.5-5 2.5z"/>' },
  message: { body: '<path d="M21 12a8.5 8.5 0 0 1-12.3 7.6L3 21l1.5-5.5A8.5 8.5 0 1 1 21 12z"/>' },
  mail: { body: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m3.5 7 8.5 6 8.5-6"/>' },
  github: { body: '<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="M13 5l-2 14"/>' },
  sparkles: { body: '<path d="m12 3 1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z"/><path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>' },
  film: { body: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M7 4.5v15M17 4.5v15M2.5 9.5h19M2.5 14.5h19"/>' },
  "hard-drive": { body: '<rect x="3" y="5" width="18" height="6" rx="2"/><rect x="3" y="13" width="18" height="6" rx="2"/><path d="M7 8h.01M7 16h.01"/>' },
  calendar: { body: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>' },
  "map-pin": { body: '<path d="M12 21s7-5.3 7-11a7 7 0 1 0-14 0c0 5.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>' },
  grid: { body: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>' },
  settings: { body: '<path d="M4 6h8M18 6h2M4 12h4M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>' },
  calculator: { body: '<rect x="5" y="2.5" width="14" height="19" rx="3"/><path d="M8 7h8M8 12h2M12 12h2M16 12h.01M8 16h2M12 16h2M16 16h.01"/>' },
  globe: { body: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>' },
  terminal: { body: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/>' },
  battery: { body: '<rect x="2" y="7" width="17" height="10" rx="3"/><path d="M22 11v2"/>' },
  bolt: { body: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>', fill: true },
  check: { body: '<path d="m5 13 4 4L19 7"/>' },
  clock: { body: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
};

const app = document.getElementById("app");
const grid = document.getElementById("grid");
const tabs = document.getElementById("tabs");
const stage = document.getElementById("stage");
const meters = document.getElementById("meters");
const pairView = document.getElementById("pair");
const pairForm = document.getElementById("pair-form");
const pairInput = document.getElementById("pair-code");
const pairError = document.getElementById("pair-error");
const pairSubmit = document.getElementById("pair-submit");
const pairRetry = document.getElementById("pair-retry");
const hostLabel = document.getElementById("host");
const build = document.getElementById("build");
const toastEl = document.getElementById("toast");
const led = document.getElementById("led");
const dimClock = document.getElementById("dim-clock");
const dimDate = document.getElementById("dim-date");

const S = {
  deck: null,
  status: null,
  presence: null,
  server: null,
  idleRules: null,
  page: 0,
  tiles: new Map(),
  ws: null,
  backoff: 1000,
  reconnect: null,
  lastTouch: Date.now(),
  lastPresenceAt: 0,
  lastPresenceState: "",
  suppressClickUntil: 0,
  inflight: new Set(),
  wakeLock: null,
  clockEl: null,
};

/* -- small helpers ------------------------------------------------------ */

function icon(name) {
  const def = ICONS[name] || ICONS.grid;
  const paint = def.fill
    ? 'fill="currentColor" stroke="none"'
    : 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg viewBox="0 0 24 24" aria-hidden="true" ${paint}>${def.body}</svg>`;
}

function truncate(text, limit) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > limit ? clean.slice(0, limit - 1) + "…" : clean;
}

function vibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* iOS has no haptics for the web */
  }
}

let toastTimer = 0;
function toast(message, bad = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("bad", bad);
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2300);
}

function setLed(state) {
  led.dataset.state = state;
}

function timeText(date) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function dateText(date) {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(date);
}

/* -- state from the laptop --------------------------------------------- */

async function boot() {
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (response.status === 401) {
      const data = await response.json().catch(() => ({}));
      if (data.hostname) hostLabel.textContent = data.hostname;
      showPair("", false);
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || "the laptop sent no deck");

    S.deck = data.deck;
    S.status = data.status || {};
    S.presence = data.presence || null;
    S.server = data.server || {};
    S.idleRules = data.idle || { dimAfter: 60, sleepAfter: 300 };
    S.tiles = new Map();
    for (const page of S.deck.pages) for (const tile of page.tiles) S.tiles.set(tile.id, tile);

    app.dataset.view = "deck";
    pairView.hidden = true;
    grid.hidden = false;
    hostLabel.textContent = S.server.hostname || "";
    build.textContent = `v${S.server.version || ""}`;
    document.title = S.server.hostname ? `Deck · ${S.server.hostname}` : "ipad deck";

    if (!S.clockEl) {
      S.clockEl = document.createElement("span");
      S.clockEl.className = "meter clock-meter";
      S.clockEl.id = "clock";
    }
    renderTabs();
    goPage(0, 0);
    renderMeters();
    startClock();
    connect();
  } catch (error) {
    showPair(`The laptop is not answering: ${error.message}`, true);
  }
}

function showPair(message, retry) {
  app.dataset.view = "pair";
  pairView.hidden = false;
  grid.hidden = true;
  pairError.textContent = message || "";
  pairRetry.hidden = !retry;
  setLed("off");
  if (S.ws) {
    try {
      S.ws.close();
    } catch {
      /* already closed */
    }
    S.ws = null;
  }
  if (!message) setTimeout(() => pairInput.focus({ preventScroll: true }), 250);
}

async function submitPair() {
  const code = pairInput.value.trim();
  if (!code) return;
  pairSubmit.disabled = true;
  pairError.textContent = "";
  try {
    const response = await fetch("/api/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      pairError.textContent = data.error || `The laptop refused the code (HTTP ${response.status})`;
      pairInput.select();
      return;
    }
    pairInput.value = "";
    await boot();
  } catch (error) {
    pairError.textContent = `Could not reach the laptop: ${error.message}`;
  } finally {
    pairSubmit.disabled = false;
  }
}

/* -- rendering ---------------------------------------------------------- */

function renderTabs() {
  tabs.replaceChildren(
    ...S.deck.pages.map((page, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab";
      button.textContent = page.title;
      button.dataset.page = page.id;
      button.setAttribute("role", "tab");
      button.addEventListener("click", () => goPage(index, 0));
      return button;
    }),
  );
}

function goPage(index, direction) {
  const count = S.deck.pages.length;
  S.page = ((index % count) + count) % count;
  for (const [position, tab] of [...tabs.children].entries()) {
    tab.setAttribute("aria-selected", String(position === S.page));
  }
  renderGrid();
  if (direction) {
    grid.classList.remove("swap-left", "swap-right");
    void grid.offsetWidth;
    grid.classList.add(direction > 0 ? "swap-left" : "swap-right");
  }
}

function effectiveColumns(page) {
  if (page.columns) return page.columns;
  return window.innerHeight > window.innerWidth ? 4 : 5;
}

function makeTile(tile) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tile";
  button.dataset.id = tile.id;
  button.dataset.accent = tile.accent || "slate";
  button.setAttribute("aria-label", tile.label);
  button.innerHTML = `
    <span class="tile-top"><span class="tile-icon"></span><span class="tile-led"></span></span>
    <span class="tile-bottom"><span class="tile-label"></span><span class="tile-value"></span></span>
    <span class="hold"><span class="hold-bar"></span></span>`;
  button.querySelector(".tile-label").textContent = tile.label;

  const iconHost = button.querySelector(".tile-icon");
  if (tile.app) {
    const image = document.createElement("img");
    image.className = "app-icon";
    image.alt = "";
    image.draggable = false;
    image.src = `/api/icon/${encodeURIComponent(tile.id)}`;
    image.addEventListener("error", () => {
      image.remove();
      iconHost.innerHTML = icon(tile.icon || "grid");
    });
    iconHost.append(image);
  } else {
    iconHost.innerHTML = icon(tile.icon || "grid");
  }
  button.dataset.liveIcon = tile.icon || "";
  return button;
}

function layoutGrid() {
  const page = S.deck.pages[S.page];
  if (!page) return;
  const columns = effectiveColumns(page);
  const rows = Math.max(1, Math.ceil(page.tiles.length / columns));
  const reference = Math.max(3, rows);
  const gap = Number.parseFloat(getComputedStyle(grid).rowGap) || 12;
  const height = stage.clientHeight || grid.clientHeight || 620;
  const rowHeight = Math.max(88, Math.floor((height - gap * (reference - 1)) / reference));
  grid.style.setProperty("--cols", String(columns));
  grid.style.setProperty("--rows", String(rows));
  grid.style.setProperty("--row-h", `${rowHeight}px`);
}

function renderGrid() {
  const page = S.deck.pages[S.page];
  if (!page) return;
  layoutGrid();
  grid.replaceChildren(...page.tiles.map(makeTile));
  renderTileValues();
}

function tileValue(tile, status) {
  switch (tile.action) {
    case "volume":
      if (!status.volume) return "";
      return status.volume.muted ? "muted" : `${status.volume.percent}%`;
    case "brightness":
      return status.brightness ? `${status.brightness.percent}%` : "";
    case "media":
      if (tile.arg !== "play_pause") return "";
      if (!status.media) return "";
      return status.media.playing ? truncate(status.media.title || "playing", 22) : "paused";
    case "wifi":
      if (!status.wifi) return "";
      return status.wifi.enabled ? truncate(status.wifi.ssid || "on", 16) : "off";
    case "toggle":
      return status.toggles ? (status.toggles[tile.arg] ? "on" : "off") : "";
    case "bluetooth":
      return status.bluetooth ? (status.bluetooth.enabled ? "on" : "off") : "";
    case "app":
    case "url":
    case "command":
    case "keys":
    case "page":
      return "";
    default:
      return "";
  }
}

function tileIcon(tile, status) {
  if (tile.action === "media" && tile.arg === "play_pause") {
    return status.media?.playing ? "pause" : "play";
  }
  if (tile.action === "volume") {
    if (status.volume?.muted) return "volume-x";
    return tile.icon || "volume-2";
  }
  if (tile.action === "wifi") {
    return status.wifi?.enabled === false ? "wifi-off" : "wifi";
  }
  return tile.icon || "";
}

function tileIsOn(tile, status) {
  if (tile.action === "toggle") return Boolean(status.toggles?.[tile.arg]);
  if (tile.action === "wifi") return Boolean(status.wifi?.enabled) && Boolean(status.wifi?.ssid);
  if (tile.action === "bluetooth") return Boolean(status.bluetooth?.enabled);
  if (tile.action === "media" && tile.arg === "play_pause") return Boolean(status.media?.playing);
  // Only the mute key lights up while muted; the volume keys still work.
  if (tile.action === "volume" && status.volume?.muted) return tile.arg === "mute" || tile.arg === "toggle";
  return false;
}

function renderTileValues() {
  const status = S.status || {};
  for (const button of grid.querySelectorAll(".tile")) {
    const tile = S.tiles.get(button.dataset.id);
    if (!tile) continue;
    const on = tileIsOn(tile, status);
    button.querySelector(".tile-value").textContent = tileValue(tile, status);
    button.classList.toggle("on", on);
    button.classList.toggle("muted", tile.action === "volume" && Boolean(status.volume?.muted));
    if (["toggle", "wifi", "bluetooth", "media", "volume"].includes(tile.action)) {
      button.setAttribute("aria-pressed", String(on));
    }
    if (!tile.app) {
      const next = tileIcon(tile, status);
      if (next && next !== button.dataset.liveIcon) {
        button.dataset.liveIcon = next;
        button.querySelector(".tile-icon").innerHTML = icon(next);
      }
    }
  }
}

function meter(kind, iconName, text, extraIcon) {
  const element = document.createElement("span");
  element.className = "meter";
  element.dataset.kind = kind;
  element.insertAdjacentHTML("beforeend", icon(iconName));
  const label = document.createElement("span");
  label.textContent = text;
  element.append(label);
  if (extraIcon) element.insertAdjacentHTML("beforeend", icon(extraIcon));
  return element;
}

function renderMeters() {
  if (!S.clockEl) return;
  const status = S.status || {};
  const chips = [];
  if (status.battery) {
    chips.push(meter("battery", status.battery.charging ? "bolt" : "battery", `${status.battery.percent}%`));
  }
  if (status.volume) {
    chips.push(meter("volume", status.volume.muted ? "volume-x" : "volume-2", `${status.volume.percent}%`));
  }
  if (status.wifi) {
    chips.push(meter("wifi", status.wifi.enabled ? "wifi" : "wifi-off", status.wifi.enabled ? truncate(status.wifi.ssid || "Wi-Fi", 18) : "Wi-Fi off"));
  }
  if (status.media) {
    chips.push(meter("media", status.media.playing ? "play" : "pause", truncate(status.media.title || status.media.player, 26)));
  }
  meters.replaceChildren(S.clockEl, ...chips);
}

/* -- pressing ----------------------------------------------------------- */

function pulse(button, kind) {
  button.classList.remove("ok", "fail");
  void button.offsetWidth;
  button.classList.add(kind);
}

async function fire(tile, button) {
  if (S.inflight.has(tile.id)) return;
  S.inflight.add(tile.id);
  button.classList.add("pressed");
  vibrate(8);
  try {
    const response = await fetch("/api/press", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tile: tile.id }),
    });
    const data = await response.json().catch(() => ({ ok: false, message: `HTTP ${response.status}` }));
    if (data.ok) {
      pulse(button, "ok");
      toast(data.message || tile.label, false);
    } else {
      pulse(button, "fail");
      toast(data.message || data.error || "That did not work", true);
      vibrate([18, 26, 18]);
    }
    if (data.page) {
      const index = S.deck.pages.findIndex((page) => page.id === data.page);
      if (index >= 0) goPage(index, 1);
    }
    if (data.status) {
      S.status = data.status;
      renderMeters();
      renderTileValues();
    }
  } catch {
    pulse(button, "fail");
    toast("The laptop did not answer", true);
  } finally {
    button.classList.remove("pressed");
    setTimeout(() => button.classList.remove("ok", "fail"), 700);
    S.inflight.delete(tile.id);
  }
}

function startHold(tile, button, origin) {
  const bar = button.querySelector(".hold-bar");
  const start = performance.now();
  const startX = origin?.clientX ?? 0;
  const startY = origin?.clientY ?? 0;
  let frame = 0;
  let finished = false;

  const stop = (fired) => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(frame);
    button.classList.remove("pressed", "holding");
    bar.style.transform = "scaleX(0)";
    button.removeEventListener("pointerup", cancel);
    button.removeEventListener("pointercancel", cancel);
    button.removeEventListener("pointerleave", cancel);
    button.removeEventListener("pointermove", moved);
    if (fired) fire(tile, button);
  };
  const cancel = () => stop(false);
  const moved = (event) => {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 14) stop(false);
  };
  const step = () => {
    const progress = Math.min(1, (performance.now() - start) / HOLD_MS);
    bar.style.transform = `scaleX(${progress})`;
    if (progress >= 1) {
      stop(true);
      return;
    }
    frame = requestAnimationFrame(step);
  };

  button.classList.add("pressed", "holding");
  frame = requestAnimationFrame(step);
  button.addEventListener("pointerup", cancel);
  button.addEventListener("pointercancel", cancel);
  button.addEventListener("pointerleave", cancel);
  button.addEventListener("pointermove", moved);
  vibrate(4);
}

grid.addEventListener("pointerdown", (event) => {
  const button = event.target.closest(".tile");
  if (!button) return;
  const tile = S.tiles.get(button.dataset.id);
  if (!tile?.confirm) return;
  event.preventDefault();
  startHold(tile, button, event);
});

grid.addEventListener("click", (event) => {
  const button = event.target.closest(".tile");
  if (!button) return;
  if (Date.now() < S.suppressClickUntil) return;
  const tile = S.tiles.get(button.dataset.id);
  if (!tile || tile.confirm) return;
  fire(tile, button);
});

grid.addEventListener("contextmenu", (event) => event.preventDefault());

/* -- swipe between pages ------------------------------------------------ */

let drag = null;
stage.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY, page: S.page, active: true };
});
stage.addEventListener("pointermove", (event) => {
  if (!drag?.active) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) {
    drag.active = false;
    S.suppressClickUntil = Date.now() + 320;
    goPage(drag.page + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
    vibrate(5);
  }
});
stage.addEventListener("pointerup", () => {
  drag = null;
});
stage.addEventListener("pointercancel", () => {
  drag = null;
});

/* -- live connection ---------------------------------------------------- */

function sendPresence(state) {
  if (!S.ws || S.ws.readyState !== WebSocket.OPEN) return;
  if (state === S.lastPresenceState && Date.now() - S.lastPresenceAt < 5000) return;
  S.lastPresenceAt = Date.now();
  S.lastPresenceState = state;
  S.ws.send(JSON.stringify({ type: "presence", state }));
}

function currentPresence() {
  if (document.visibilityState === "hidden") return "away";
  return app.dataset.idle === "awake" ? "active" : "idle";
}

function connect() {
  if (S.ws) {
    try {
      S.ws.close();
    } catch {
      /* already closed */
    }
  }
  setLed("connecting");
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  let socket;
  try {
    socket = new WebSocket(`${scheme}://${location.host}/ws`);
  } catch {
    setLed("offline");
    scheduleReconnect();
    return;
  }
  S.ws = socket;

  socket.addEventListener("open", () => {
    S.backoff = 1000;
    setLed("online");
    S.lastPresenceState = "";
    sendPresence(currentPresence());
  });

  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type !== "state") return;
    S.status = message.status || {};
    S.presence = message.presence || null;
    renderMeters();
    renderTileValues();
  });

  socket.addEventListener("close", () => {
    if (S.ws === socket) S.ws = null;
    if (app.dataset.view !== "deck") return;
    setLed("offline");
    scheduleReconnect();
  });

  socket.addEventListener("error", () => {
    try {
      socket.close();
    } catch {
      /* ignore */
    }
  });
}

function scheduleReconnect() {
  clearTimeout(S.reconnect);
  S.reconnect = setTimeout(() => {
    if (app.dataset.view === "deck" && !S.ws) void reconnect();
  }, S.backoff);
  S.backoff = Math.min(Math.round(S.backoff * 1.7), 10000);
}

async function reconnect() {
  // A rotated session would leave the socket retrying forever with no way
  // back in, so check the session before opening another socket.
  try {
    const response = await fetch("/api/state", { cache: "no-store" });
    if (response.status === 401) {
      showPair("This iPad is no longer paired. Type the new code from the laptop.", false);
      return;
    }
  } catch {
    /* still offline: keep retrying */
  }
  connect();
}

/* -- idle clock and presence ------------------------------------------- */

let clockTimer = 0;
function startClock() {
  if (clockTimer) return;
  const tick = () => {
    const now = new Date();
    const clock = timeText(now);
    if (S.clockEl) S.clockEl.textContent = clock;
    dimClock.textContent = clock;
    dimDate.textContent = dateText(now);

    if (app.dataset.view !== "deck" || !S.idleRules) return;
    const idle = Date.now() - S.lastTouch;
    let next = "awake";
    if (idle > S.idleRules.sleepAfter * 1000) next = "sleep";
    else if (idle > S.idleRules.dimAfter * 1000) next = "dim";
    if (next !== app.dataset.idle) {
      app.dataset.idle = next;
      sendPresence(currentPresence());
    }
  };
  tick();
  clockTimer = setInterval(tick, 1000);
}

function touch() {
  S.lastTouch = Date.now();
  if (app.dataset.idle !== "awake") app.dataset.idle = "awake";
  sendPresence("active");
  keepAwake();
}

document.addEventListener("pointerdown", touch, { capture: true, passive: true });
document.addEventListener("keydown", touch);
document.addEventListener("visibilitychange", () => {
  sendPresence(currentPresence());
  if (document.visibilityState === "visible") {
    S.lastTouch = Date.now();
    if (app.dataset.view === "deck" && !S.ws) {
      S.backoff = 800;
      connect();
    }
  }
});

async function keepAwake() {
  if (!("wakeLock" in navigator) || S.wakeLock) return;
  try {
    S.wakeLock = await navigator.wakeLock.request("screen");
    S.wakeLock.addEventListener("release", () => {
      S.wakeLock = null;
    });
  } catch {
    /* plain HTTP is not a secure context on iOS; the iPad setting covers it */
  }
}

/* -- keyboard (handy on a desktop browser) ----------------------------- */

document.addEventListener("keydown", (event) => {
  if (app.dataset.view !== "deck" || !S.deck) return;
  if (event.target.closest("input, textarea")) return;
  if (event.key === "ArrowRight") return goPage(S.page + 1, 1);
  if (event.key === "ArrowLeft") return goPage(S.page - 1, -1);
  const number = Number(event.key);
  if (Number.isInteger(number) && number >= 1 && number <= 9) {
    const button = grid.querySelectorAll(".tile")[number - 1];
    if (!button) return;
    const tile = S.tiles.get(button.dataset.id);
    if (tile && !tile.confirm) fire(tile, button);
  }
});

/* -- boot --------------------------------------------------------------- */

pairForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void submitPair();
});

pairInput.addEventListener("input", () => {
  pairInput.value = pairInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  if (pairInput.value.length === 6) void submitPair();
});

pairRetry.addEventListener("click", () => {
  pairError.textContent = "";
  void boot();
});

window.addEventListener("orientationchange", () => {
  if (app.dataset.view === "deck") setTimeout(renderGrid, 120);
});

window.addEventListener("resize", () => {
  if (app.dataset.view === "deck" && S.deck) layoutGrid();
});

window.addEventListener("beforeunload", () => {
  try {
    S.ws?.close();
  } catch {
    /* nothing to do */
  }
});

void boot();
