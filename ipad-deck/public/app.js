/* ipad-deck — the iPad side. No framework, no build step: the laptop serves
   this file, the iPad renders it, and every press is one POST. */

import { BRAND_ICONS } from "./brand-icons.js";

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
  unlock: { body: '<rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/><path d="M12 14v2"/>' },
  folder: { body: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 19 19H5.5A2.5 2.5 0 0 1 3 16.5z"/>' },
  power: { body: '<path d="M12 3v9"/><path d="M7.5 6.5a7 7 0 1 0 9 0"/>' },
  youtube: { body: '<rect x="2.5" y="5.5" width="19" height="13" rx="4.5"/><path d="m10.5 9.5 5 2.5-5 2.5z"/>' },
  message: { body: '<path d="M21 12a8.5 8.5 0 0 1-12.3 7.6L3 21l1.5-5.5A8.5 8.5 0 1 1 21 12z"/>' },
  mail: { body: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m3.5 7 8.5 6 8.5-6"/>' },
  github: { body: '<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="M13 5l-2 14"/>' },
  sparkles: { body: '<path d="m12 3 1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z"/><path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>' },
  film: { body: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="M7 4.5v15M17 4.5v15M2.5 9.5h19M2.5 14.5h19"/>' },
  "hard-drive": { body: '<rect x="3" y="5" width="18" height="6" rx="2"/><rect x="3" y="13" width="18" height="6" rx="2"/><path d="M7 8h.01M7 16h.01"/>' },
  grid: { body: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>' },
  settings: { body: '<path d="M4 6h8M18 6h2M4 12h4M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>' },
  calculator: { body: '<rect x="5" y="2.5" width="14" height="19" rx="3"/><path d="M8 7h8M8 12h2M12 12h2M16 12h.01M8 16h2M12 16h2M16 16h.01"/>' },
  globe: { body: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>' },
  terminal: { body: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/>' },
  battery: { body: '<rect x="2" y="7" width="17" height="10" rx="3"/><path d="M22 11v2"/>' },
  bolt: { body: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>', fill: true },
  check: { body: '<path d="m5 13 4 4L19 7"/>' },
  clock: { body: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' },
  keyboard: { body: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M9.5 13.5h.01M13 13.5h.01M16.5 13.5h.01M8 16.5h8"/>' },
  sliders: { body: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>' },
  gauge: { body: '<path d="M4 19a8 8 0 1 1 16 0"/><path d="M12 13l4-4"/><circle cx="12" cy="19" r="1.4"/>' },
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
const dimClockTime = document.getElementById("dim-clock-time");
const dimClockPeriod = document.getElementById("dim-clock-period");
const dimDate = document.getElementById("dim-date");
const fader = document.getElementById("fader");
const faderClose = document.getElementById("fader-close");
const faderVolume = document.getElementById("fader-volume");
const faderBrightness = document.getElementById("fader-brightness");
const faderVolumeValue = document.getElementById("fader-volume-value");
const faderBrightnessValue = document.getElementById("fader-brightness-value");
const dim = document.getElementById("dim");
const dimMedia = document.getElementById("dim-media");
const dimArt = document.getElementById("dim-art");
const dimArtFallback = document.getElementById("dim-art-fallback");
const dimWash = document.getElementById("dim-wash");
const dimMediaState = document.getElementById("dim-media-state");
const saverButton = document.getElementById("saver-button");
const dimTitle = document.getElementById("dim-title");
const dimArtist = document.getElementById("dim-artist");
dimArtFallback.textContent = "♪";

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
  statsTimer: 0,
  artKey: "",
  artFailed: "",
  artTrackKey: "",
  artAttempts: 0,
  artTimers: [],
  lastPoll: 0,
  statePolling: false,
  saver: false,
};

/* -- small helpers ------------------------------------------------------ */

function icon(name) {
  const brand = BRAND_ICONS[name];
  if (brand) {
    return `<svg viewBox="${brand.viewBox}" aria-hidden="true" fill="none" stroke="none">${brand.body}</svg>`;
  }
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

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

let toastTimer = 0;
function toast(message, bad = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("bad", bad);
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2300);
}

/* -- light under the finger --------------------------------------------- */

/** Move a key's soft light to the point that was touched. */
function aimTile(button, x, y) {
  const rect = button.getBoundingClientRect();
  button.style.setProperty("--spot-x", `${((x - rect.left) / Math.max(1, rect.width)) * 100}%`);
  button.style.setProperty("--spot-y", `${((y - rect.top) / Math.max(1, rect.height)) * 100}%`);
}

function lightTile(button, x, y) {
  aimTile(button, x, y);
  button.classList.add("lit");
  clearTimeout(button._litTimer);
  button._litTimer = setTimeout(() => button.classList.remove("lit"), 560);
}

function setLed(state) {
  led.dataset.state = state;
}

function timeText(date) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function clockParts(date) {
  const parts = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).formatToParts(date);
  const period = parts.find((part) => part.type === "dayPeriod")?.value ?? "";
  const time = parts
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
  return { time: time || timeText(date), period };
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
    renderDimMedia();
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
  if (S.deck.pages[S.page]?.kind !== "stats") stopStats();
  if (direction) {
    grid.classList.remove("swap-left", "swap-right");
    void grid.offsetWidth;
    grid.classList.add(direction > 0 ? "swap-left" : "swap-right");
  }
}

function effectiveColumns(page) {
  const portrait = window.innerHeight > window.innerWidth;
  // A wide desk can carry six keys in landscape, but four is the most a
  // portrait iPad should show without shrinking the labels.
  if (portrait) return Math.min(page.columns ?? 4, 4);
  if (page.columns) return page.columns;
  return 5;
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
    <span class="tile-anim" aria-hidden="true"><span class="anim-shape"></span><span class="anim-ghost"></span></span>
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
  if (!page || page.kind === "stats") return;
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
  const statsPage = page.kind === "stats";
  grid.classList.toggle("stats-view", statsPage);
  if (statsPage) {
    renderStatsPage();
    startStats();
    return;
  }
  stopStats();
  layoutGrid();
  grid.replaceChildren(...page.tiles.map(makeTile));
  renderTileValues();
}

function sparkline(values, ceiling = 100) {
  const width = 240;
  const height = 44;
  const numbers = values.map(Number).filter(Number.isFinite);
  if (numbers.length < 2) return `<svg viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="M0 ${height - 1}h${width}" class="spark-base"/></svg>`;
  const max = Math.max(ceiling, ...numbers) * 1.08;
  const step = width / (numbers.length - 1);
  const points = numbers.map((value, index) => `${(index * step).toFixed(1)},${(height - (value / max) * (height - 4) - 2).toFixed(1)}`);
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><path class="spark-base" d="M0 ${height - 1}h${width}"/><polyline points="${points.join(" ")}"/></svg>`;
}

function minutesText(minutes) {
  if (!Number.isFinite(minutes)) return "—";
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole}m`;
  return `${Math.floor(whole / 60)}h ${whole % 60}m`;
}

function uptimeText(seconds) {
  const whole = Math.max(0, Math.round(seconds || 0));
  const days = Math.floor(whole / 86400);
  const hours = Math.floor((whole % 86400) / 3600);
  return `${days ? `${days}d ` : ""}${hours}h`;
}

function renderStatsPage() {
  grid.innerHTML = `
    <section class="stats-board">
      <header class="stats-head">
        <div><p class="eyebrow">live laptop</p><h2>Health</h2></div>
        <span class="stats-live"><i></i>refreshes every 2 seconds</span>
      </header>
      <div class="stat-grid">
        <article class="stat-card" style="--stat-color:#6cb6ff">
          <span class="stat-kicker">CPU</span>
          <div class="stat-big"><span data-stat="cpu-temp">—</span><small>°C</small></div>
          <div class="stat-detail">load <strong data-stat="cpu-load">—</strong>%</div>
          <div class="spark" data-spark="cpuLoad"></div>
        </article>
        <article class="stat-card" style="--stat-color:#ffb454">
          <span class="stat-kicker">GPU</span>
          <div class="stat-big"><span data-stat="gpu-temp">—</span><small>°C</small></div>
          <div class="stat-detail" data-stat="gpu-note">sensor</div>
          <div class="spark" data-spark="gpuTemp"></div>
        </article>
        <article class="stat-card" style="--stat-color:#3ddc97">
          <span class="stat-kicker">Memory</span>
          <div class="stat-big"><span data-stat="ram-used">—</span><small>GB</small></div>
          <div class="stat-detail">of <strong data-stat="ram-total">—</strong> GB · <strong data-stat="ram-percent">—</strong>%</div>
          <div class="spark" data-spark="ramPercent"></div>
        </article>
        <article class="stat-card" style="--stat-color:#a684ff">
          <span class="stat-kicker">Battery</span>
          <div class="stat-big"><span data-stat="battery-percent">—</span><small>%</small></div>
          <div class="stat-detail" data-stat="battery-time">—</div>
          <div class="spark" data-spark="batteryPercent"></div>
        </article>
      </div>
      <footer class="stats-foot"><span>uptime <strong data-stat="uptime">—</strong></span><span>local sensors · live</span></footer>
    </section>`;
}

/** Count a number up or down from the value already on screen. */
function countTo(node, value, decimals = 0) {
  if (!node) return;
  cancelAnimationFrame(node._countFrame);
  const next = value == null ? NaN : Number(value);
  if (!Number.isFinite(next)) {
    node.textContent = "—";
    delete node.dataset.value;
    return;
  }
  const format = (number) => String(Number(number.toFixed(decimals)));
  const from = Number(node.dataset.value);
  node.dataset.value = String(next);
  if (!Number.isFinite(from) || reducedMotion() || Math.abs(next - from) < 0.05) {
    node.textContent = format(next);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - start) / 450);
    const eased = 1 - (1 - progress) ** 3;
    node.textContent = format(from + (next - from) * eased);
    if (progress < 1) node._countFrame = requestAnimationFrame(step);
  };
  node._countFrame = requestAnimationFrame(step);
}

function paintStats(data) {
  if (!data?.ok || !data.stats) return;
  const stats = data.stats;
  const set = (name, value) => {
    const node = grid.querySelector(`[data-stat="${name}"]`);
    if (node) node.textContent = value;
  };
  const count = (name, value, decimals = 0) => {
    countTo(grid.querySelector(`[data-stat="${name}"]`), value, decimals);
  };
  count("cpu-temp", stats.cpuTemp);
  count("cpu-load", stats.cpuLoad ?? 0);
  count("gpu-temp", stats.gpuTemp);
  const gpuNote = grid.querySelector('[data-stat="gpu-note"]');
  if (gpuNote) {
    gpuNote.textContent = stats.gpuTemp == null
      ? stats.gpuOff
        ? "GPU is off"
        : "no GPU sensor"
      : stats.gpuTempSource === "acer"
        ? "Acer sensor"
        : stats.gpuTempSource === "nvidia"
          ? "NVIDIA driver"
          : stats.gpuTempSource === "hwmon"
            ? "driver sensor"
            : "thermal sensor";
  }
  count("ram-used", stats.ramUsedGb ?? 0, 1);
  count("ram-total", stats.ramTotalGb ?? 0, 1);
  count("ram-percent", stats.ramPercent ?? 0);
  count("battery-percent", stats.battery?.percent);
  const batteryTime = grid.querySelector('[data-stat="battery-time"]');
  if (batteryTime) {
    batteryTime.textContent = stats.battery?.charging ? "charging" : stats.battery?.minutes != null ? `${minutesText(stats.battery.minutes)} left` : "time unavailable";
  }
  set("uptime", uptimeText(stats.uptimeSec));
  const history = Array.isArray(data.history) ? data.history : [];
  const spark = (name, key, ceiling) => {
    const box = grid.querySelector(`[data-spark="${name}"]`);
    if (box) box.innerHTML = sparkline(history.map((sample) => sample[key]).filter((value) => Number.isFinite(value)), ceiling);
  };
  spark("cpuLoad", "cpuLoad", 100);
  spark("gpuTemp", "gpuTemp", 100);
  spark("ramPercent", "ramPercent", 100);
  spark("batteryPercent", "batteryPercent", 100);
}

async function refreshStats() {
  if (S.deck?.pages[S.page]?.kind !== "stats") return;
  try {
    const response = await fetch("/api/stats", { cache: "no-store" });
    if (!response.ok) return;
    paintStats(await response.json());
  } catch {
    /* the next tick retries */
  }
}

function startStats() {
  clearInterval(S.statsTimer);
  void refreshStats();
  S.statsTimer = setInterval(() => void refreshStats(), 2000);
}

function stopStats() {
  clearInterval(S.statsTimer);
  S.statsTimer = 0;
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
      if (!status.media.playing) return "paused";
      return truncate(status.media.artist ? `${status.media.artist} · ${status.media.title}` : status.media.title || "playing", 24);
    case "wifi":
      if (!status.wifi) return "";
      return status.wifi.enabled ? truncate(status.wifi.ssid || "on", 16) : "off";
    case "toggle":
      return status.toggles ? (status.toggles[tile.arg] ? "on" : "off") : "";
    case "bluetooth":
      return status.bluetooth ? (status.bluetooth.enabled ? "on" : "off") : "";
    case "keyboard":
      if (!status.keyboard) return "";
      return status.keyboard.on ? `${status.keyboard.brightness}%` : "off";
    case "performance":
      return status.performance?.label || "n/a";
    case "fader":
      return "touch";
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
  if (tile.action === "toggle" && tile.arg === "dark_mode") {
    return status.toggles?.dark_mode ? "moon" : "sun";
  }
  if (tile.action === "performance") return "gauge";
  if (tile.action === "fader") return "sliders";
  if (tile.action === "lock") return "unlock";
  return tile.icon || "";
}

function tileIsOn(tile, status) {
  if (tile.action === "toggle") return Boolean(status.toggles?.[tile.arg]);
  if (tile.action === "wifi") return Boolean(status.wifi?.enabled) && Boolean(status.wifi?.ssid);
  if (tile.action === "bluetooth") return Boolean(status.bluetooth?.enabled);
  if (tile.action === "keyboard") return Boolean(status.keyboard?.on);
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
    const track = status.media.artist ? `${status.media.artist} · ${status.media.title}` : status.media.title || status.media.player;
    chips.push(meter("media", status.media.playing ? "play" : "pause", truncate(track, 30)));
  }
  meters.replaceChildren(S.clockEl, ...chips);
}

/* -- touch faders ------------------------------------------------------- */

function openFaders() {
  const status = S.status || {};
  faderVolume.value = String(status.volume?.percent ?? 50);
  faderBrightness.value = String(status.brightness?.percent ?? 50);
  faderVolumeValue.textContent = `${faderVolume.value}%`;
  faderBrightnessValue.textContent = `${faderBrightness.value}%`;
  fader.hidden = false;
  touch();
}

function closeFaders() {
  fader.hidden = true;
}

async function setFader(kind, percent) {
  try {
    const response = await fetch("/api/set", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, percent: Number(percent) }),
    });
    const data = await response.json().catch(() => ({ ok: false, message: `HTTP ${response.status}` }));
    if (data.status) {
      S.status = data.status;
      renderMeters();
      renderTileValues();
    }
    toast(data.message || (data.ok ? "Set" : "Could not set that"), !data.ok);
  } catch {
    toast("The laptop did not answer", true);
  }
}

function cleanPlayerName(name) {
  return String(name || "").replace(/\.instance\d+$/i, "").trim();
}

const SERVICE_PREFIX = /^(Prime Video|Netflix|YouTube(?: Music)?|Disney\+|Apple TV\+?|JioCinema|Hotstar|Hulu|Max):\s*/i;

function mediaService(title) {
  return String(title || "").match(SERVICE_PREFIX)?.[1] ?? "";
}

function cleanMediaTitle(title) {
  const raw = String(title || "").trim();
  return raw.replace(SERVICE_PREFIX, "").trim() || raw;
}

function mediaSubtitle(media, rawTitle) {
  const artist = String(media.artist || "").trim();
  if (artist) return artist;
  const album = String(media.album || "").trim();
  if (album) return album;
  const service = mediaService(rawTitle);
  if (service) return service;
  if (/^(Brave|Chrome|Chromium|Firefox)$/i.test(cleanPlayerName(media.player))) return "";
  return cleanPlayerName(media.player || "");
}

function clearArtTimers() {
  for (const timer of S.artTimers) clearTimeout(timer);
  S.artTimers = [];
}

function artSource(trackKey, stamp = 0) {
  return `/api/art?v=${encodeURIComponent(trackKey)}${stamp ? `&r=${encodeURIComponent(String(stamp))}` : ""}`;
}

function loadArt(trackKey, stamp = 0) {
  S.artFailed = "";
  const src = artSource(trackKey, stamp);
  dimArt.src = src;
  dimWash.src = src;
  dimArt.hidden = false;
  dimArtFallback.hidden = true;
  dimWash.hidden = false;
}

/** Chromium writes a cover after it changes the track; check again for it. */
function scheduleArtRefresh(key) {
  clearArtTimers();
  for (const delay of [2200, 6000]) {
    const timer = setTimeout(() => {
      if (S.artKey !== key) return;
      const media = S.status?.media;
      if (!media?.artUrl) return;
      loadArt(S.artTrackKey, Date.now());
    }, delay);
    S.artTimers.push(timer);
  }
}

function browserIconOnly(media) {
  if (!media || String(media.artist || "").trim()) return false;
  if (!/^(Brave|Chrome|Chromium|Firefox)$/i.test(cleanPlayerName(media.player))) return false;
  return dimArt.naturalWidth > 0 && dimArt.naturalWidth === dimArt.naturalHeight;
}

function renderDimMedia() {
  const media = S.status?.media;
  const rawTitle = String(media?.title || "").trim();
  const title = cleanMediaTitle(rawTitle);
  // A closed tab can leave empty MPRIS metadata behind. Show the clock alone
  // instead of a card that says "Unknown track".
  dimMedia.hidden = !title;
  dim.classList.toggle("has-media", Boolean(title));
  if (!media || !title) {
    clearArtTimers();
    dimArt.removeAttribute("src");
    dimWash.removeAttribute("src");
    dimWash.hidden = true;
    S.artKey = "";
    S.artTrackKey = "";
    return;
  }
  dimTitle.textContent = title;
  const service = mediaService(rawTitle);
  const subtitle = mediaSubtitle(media, rawTitle);
  dimArtist.textContent = subtitle;
  dimArtist.hidden = !subtitle;
  dimArtFallback.textContent = service ? "▶" : "♪";
  dimMedia.dataset.playing = String(Boolean(media.playing));
  dimMediaState.textContent = media.playing ? "now playing" : "paused";

  const trackKey = media.trackId || `${title}|${media.artist || ""}`;
  // Every track asks the server for art. A streaming title always uses a
  // poster key, so a browser icon in MPRIS cannot hide the show poster. Other
  // tracks keep the art URL in the key so a late cover change reloads it.
  const artKey = service
    ? `show|${trackKey}`
    : media.artUrl
      ? `${media.artUrl}|${trackKey}`
      : `server|${trackKey}`;
  if (artKey !== S.artKey) {
    S.artKey = artKey;
    S.artTrackKey = trackKey;
    S.artAttempts = 0;
    S.artFailed = "";
    if (artKey) {
      loadArt(trackKey);
      // A poster does not need the late-cover refresh; only MPRIS art does.
      if (!service) scheduleArtRefresh(artKey);
    } else {
      clearArtTimers();
      dimArt.removeAttribute("src");
      dimWash.removeAttribute("src");
    }
  }
  const browserIcon = browserIconOnly(media);
  const showArt = artKey !== "" && S.artFailed !== artKey && !browserIcon;
  dimArt.hidden = !showArt;
  dimArtFallback.hidden = showArt;
  dimWash.hidden = !showArt;
}

/* -- pressing ----------------------------------------------------------- */

const ANIM_MS = 1100;
const STORY_TIMEOUT = 1500;

/** Resolve when every part of the tile's drawing is finished, pseudo-elements included. */
function storyFinished(button) {
  if (reducedMotion()) return Promise.resolve();
  const shape = button.querySelector(".anim-shape");
  if (!shape || !button.classList.contains("animating")) return Promise.resolve();
  return new Promise((resolve) => {
    let finished = false;
    let timer = 0;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      shape.removeEventListener("animationend", done);
      resolve();
    };
    const readAnimations = () => {
      // Let the class change create the animations, then read their real end
      // times. Sleep's delayed pseudo-elements end at 1050 ms, not 900.
      const animations = shape.getAnimations?.({ subtree: true }) ?? [];
      let end = 0;
      for (const animation of animations) {
        const timing = animation.effect?.getComputedTiming();
        if (typeof timing?.endTime === "number" && Number.isFinite(timing.endTime)) {
          end = Math.max(end, timing.endTime);
        }
      }
      if (end > 0) {
        timer = setTimeout(done, Math.min(end + 50, STORY_TIMEOUT));
        return;
      }
      // No readable CSS animation: use the last end event, then a short quiet
      // gap so a delayed pseudo-element can still finish first.
      shape.addEventListener("animationend", () => setTimeout(done, 120), { once: true });
      timer = setTimeout(done, STORY_TIMEOUT);
    };
    // One frame is enough for the style change to become a running animation;
    // the timeout keeps a hidden tab from trapping the action.
    Promise.race([
      new Promise((next) => requestAnimationFrame(() => next(null))),
      new Promise((next) => setTimeout(next, 80)),
    ]).then(readAnimations);
  });
}

/** The story that matches the state the press actually produced. */
function storyForState(tile, status) {
  const on = (value) => value === true;
  switch (tile.action) {
    case "toggle":
      if (tile.arg === "dark_mode") return on(status.toggles?.dark_mode) ? "moon-rise" : "sun-rise";
      if (tile.arg === "night_light") return on(status.toggles?.night_light) ? "night-on" : "night-off";
      return on(status.toggles?.dnd) ? "focus-on" : "focus-off";
    case "keyboard":
      return on(status.keyboard?.on) ? "keys-on" : "keys-off";
    case "volume":
      if (tile.arg === "mute" || tile.arg === "toggle" || tile.arg === "unmute") {
        return on(status.volume?.muted) ? "sound-off" : "sound-on";
      }
      return null;
    case "media":
      if (tile.arg === "play_pause" || tile.arg === "stop") {
        return on(status.media?.playing) ? "play-swap" : "pause-swap";
      }
      return null;
    default:
      return null;
  }
}

const APP_STORIES = {
  chrome: "app-chrome",
  brave: "app-brave",
  firefox: "app-firefox",
  code: "app-code",
  editor: "app-editor",
  terminal: "app-terminal",
  settings: "app-settings",
  calculator: "app-calculator",
  vlc: "app-vlc",
  claude: "app-claude",
  freebuff: "app-freebuff",
};

const WEB_STORIES = {
  youtube: "web-youtube",
  prime: "web-prime",
  spotify: "web-spotify",
  whatsapp: "web-whatsapp",
  github: "web-github",
  chatgpt: "web-chatgpt",
  "claude-web": "web-claude",
  gemini: "web-gemini",
  gmail: "web-gmail",
  drive: "web-drive",
  moodle: "web-moodle",
};

/** Pick the little story the key tells before the laptop does the work. */
function animationFor(tile) {
  const status = S.status || {};
  switch (tile.action) {
    case "volume": {
      if (tile.arg === "unmute") return "sound-on";
      if (tile.arg === "mute" || tile.arg === "toggle") return status.volume?.muted ? "sound-on" : "sound-off";
      return tile.arg === "down" ? "level-down" : "level-up";
    }
    case "brightness":
      return tile.arg === "down" ? "dim" : "bright";
    case "media":
      if (tile.arg === "previous") return "track-prev";
      if (tile.arg === "next") return "track-next";
      if (tile.arg === "stop") return "pause-swap";
      return status.media?.playing ? "pause-swap" : "play-swap";
    case "toggle":
      if (tile.arg === "dark_mode") return status.toggles?.dark_mode ? "sun-rise" : "moon-rise";
      if (tile.arg === "night_light") return status.toggles?.night_light ? "night-off" : "night-on";
      return status.toggles?.dnd ? "focus-off" : "focus-on";
    case "keyboard":
      return status.keyboard?.on ? "keys-off" : "keys-on";
    case "lock":
      return "lock-close";
    case "sleep":
      return "sleep";
    case "app":
      if (/nautilus|files/i.test(tile.app || "")) return "folder-open";
      return APP_STORIES[tile.id] || "app-launch";
    case "url":
      return WEB_STORIES[tile.id] || "link-launch";
    case "page":
      return "page-slide";
    case "bluetooth":
      return "app-launch";
    case "wifi":
      return "signal";
    default:
      return "tap-ring";
  }
}

function playTileAnimation(button, name) {
  if (!name || !button) return;
  const layer = button.querySelector(".tile-anim");
  if (!layer) return;
  button.dataset.anim = name;
  button.classList.remove("animating");
  // Restart the story even when the same key is tapped twice.
  void layer.offsetWidth;
  button.classList.add("animating");
  clearTimeout(button._animTimer);
  button._animTimer = setTimeout(() => {
    button.classList.remove("animating");
    delete button.dataset.anim;
  }, ANIM_MS);
}

function pulse(button, kind) {
  button.classList.remove("ok", "fail");
  void button.offsetWidth;
  button.classList.add(kind);
}

async function fire(tile, button) {
  if (tile.action === "fader") {
    openFaders();
    return;
  }
  if (S.inflight.has(tile.id)) return;
  S.inflight.add(tile.id);
  button.classList.add("pressed");
  // A tap springs back at once. Opening a browser can take a second, and the
  // key must not stay small while the laptop works. A held key keeps its
  // pressed look until the finger lifts.
  if (!button.classList.contains("holding")) {
    clearTimeout(button._pressTimer);
    button._pressTimer = setTimeout(() => button.classList.remove("pressed"), 90);
  }
  vibrate(8);
  const waitsForStory = tile.action === "lock" || tile.action === "sleep";
  // Stateful keys draw after the result, so a stale two-second status cannot
  // show the moon while the laptop is actually switching to light mode.
  const stateful = tile.action === "toggle" || tile.action === "keyboard" ||
    (tile.action === "volume" && ["mute", "toggle", "unmute"].includes(tile.arg ?? "")) ||
    (tile.action === "media" && ["play_pause", "stop"].includes(tile.arg ?? ""));
  if (waitsForStory || !stateful) playTileAnimation(button, animationFor(tile));
  // The lock and sleep stories run to their last frame before the screen goes away.
  if (waitsForStory) {
    button.classList.remove("pressed");
    try {
      await storyFinished(button);
    } catch {
      // An animation problem must not stop the lock or sleep.
    }
  }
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
      renderDimMedia();
      if (data.ok && stateful) {
        playTileAnimation(button, storyForState(tile, data.status) || animationFor(tile));
      }
    } else if (data.ok && stateful) {
      // No status to read: show only a neutral ring, never the wrong direction.
      playTileAnimation(button, "tap-ring");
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

function startRepeat(tile, button, origin) {
  const startX = origin?.clientX ?? 0;
  const startY = origin?.clientY ?? 0;
  let timer = 0;
  let interval = 0;
  let fired = false;
  let finished = false;
  const stop = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    clearInterval(interval);
    button.classList.remove("pressed", "holding");
    button.removeEventListener("pointerup", stop);
    button.removeEventListener("pointercancel", stop);
    button.removeEventListener("pointerleave", stop);
    button.removeEventListener("pointermove", moved);
    if (fired) S.suppressClickUntil = Date.now() + 450;
  };
  const moved = (event) => {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 14) stop();
  };
  const begin = () => {
    fired = true;
    button.classList.add("pressed", "holding");
    void fire(tile, button);
    interval = setInterval(() => void fire(tile, button), 160);
  };
  button.addEventListener("pointerup", stop);
  button.addEventListener("pointercancel", stop);
  button.addEventListener("pointerleave", stop);
  button.addEventListener("pointermove", moved);
  timer = setTimeout(begin, 360);
}

grid.addEventListener("pointerdown", (event) => {
  const button = event.target.closest(".tile");
  if (!button) return;
  const tile = S.tiles.get(button.dataset.id);
  if (!tile) return;
  lightTile(button, event.clientX, event.clientY);
  if ((tile.action === "volume" || tile.action === "brightness") && (tile.arg === "up" || tile.arg === "down")) {
    startRepeat(tile, button, event);
    return;
  }
  if (!tile.confirm) return;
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

grid.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse") return;
  const button = event.target.closest(".tile");
  if (button) aimTile(button, event.clientX, event.clientY);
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
    renderDimMedia();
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
    const parts = clockParts(now);
    if (S.clockEl) S.clockEl.textContent = clock;
    dimClockTime.textContent = parts.time;
    dimClockPeriod.textContent = parts.period;
    dimClockPeriod.hidden = !parts.period;
    dimClock.setAttribute("aria-label", clock);
    dimDate.textContent = dateText(now);
    renderDimMedia();
    if (app.dataset.idle === "dim" && document.visibilityState === "visible" && Date.now() - S.lastPoll > 2000) {
      S.lastPoll = Date.now();
      void refreshState();
    }

    if (app.dataset.view !== "deck" || !S.idleRules) return;
    if (S.saver) {
      if (app.dataset.idle !== "dim") {
        app.dataset.idle = "dim";
        sendPresence("idle");
      }
      return;
    }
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

async function refreshState() {
  if (S.statePolling) return;
  S.statePolling = true;
  try {
    const response = await fetch("/api/state", {
      cache: "no-store",
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(4000) : undefined,
    });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.ok || !data.status) return;
    S.status = data.status;
    S.presence = data.presence || S.presence;
    renderMeters();
    renderTileValues();
    renderDimMedia();
  } catch {
    /* the next tick retries */
  } finally {
    S.statePolling = false;
  }
}

function showScreensaver() {
  closeFaders();
  S.saver = true;
  S.lastTouch = 0;
  app.dataset.idle = "dim";
  renderDimMedia();
  sendPresence("idle");
  keepAwake();
  vibrate(5);
}

function touch(event) {
  if (event?.target?.closest?.("[data-no-wake]")) return;
  S.saver = false;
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

saverButton.addEventListener("click", showScreensaver);

faderClose.addEventListener("click", closeFaders);
fader.addEventListener("click", (event) => {
  if (event.target === fader) closeFaders();
});
for (const [input, output] of [[faderVolume, faderVolumeValue], [faderBrightness, faderBrightnessValue]]) {
  input.addEventListener("input", () => {
    output.textContent = `${input.value}%`;
  });
  input.addEventListener("change", () => {
    const kind = input === faderVolume ? "volume" : "brightness";
    void setFader(kind, input.value);
  });
}

function artFailed() {
  if (!S.artKey) {
    dimArt.hidden = true;
    dimArtFallback.hidden = false;
    dimWash.hidden = true;
    return;
  }
  S.artFailed = S.artKey;
  dimArt.hidden = true;
  dimArtFallback.hidden = false;
  dimWash.hidden = true;
  if (S.artAttempts >= 2) return;
  S.artAttempts += 1;
  const key = S.artKey;
  const attempt = S.artAttempts;
  setTimeout(() => {
    if (S.artKey !== key) return;
    if (!S.status?.media?.artUrl && !mediaService(S.status?.media?.title || "")) return;
    loadArt(S.artTrackKey, `retry-${attempt}`);
  }, 1200 * attempt);
}
dimArt.addEventListener("error", artFailed);
dimArt.addEventListener("load", () => {
  if (!S.artKey) return;
  if (browserIconOnly(S.status?.media)) {
    dimArt.hidden = true;
    dimArtFallback.hidden = false;
    dimWash.hidden = true;
    return;
  }
  dimArt.hidden = false;
  dimArtFallback.hidden = true;
  if (!S.artFailed) dimWash.hidden = false;
});
dimWash.addEventListener("error", () => {
  dimWash.hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !fader.hidden) closeFaders();
});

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
