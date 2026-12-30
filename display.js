/* ==========================================================================
   MXScore — public display page logic
   Reads the shared league (Supabase lap_get) + this device's local MXScore
   state, then renders the racing leaderboard page.
   ========================================================================== */

"use strict";

const $ = (id) => document.getElementById(id);

// Only touch the DOM when rendered markup actually changes. The display refreshes
// every 1.5 s; skipping identical writes keeps taps from being interrupted on phones.
function setHtmlIfChanged(el, html) {
  if (!el) return false;
  if (el.__mxHtml === html) return false;
  el.__mxHtml = html;
  el.innerHTML = html;
  return true;
}

const LS_KEY = "mxscore.v1";
const VERSION_KEY = "mxscore.version";

// Shared league (Supabase). Publishable anon key — READ-ONLY here (lap_get only).
const DEFAULT_CLOUD = {
  url: "https://ekpggtabffphfsxnbyak.supabase.co",
  anonKey: "sb_publishable_9LjSdKB_mmjced4GhO7aJA_uQTC_xvY",
  leagueCode: "mxscore",
  syncKey: "",
};

const MOTO1_POINTS = [20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const MOTO2_POINTS = [25, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

// Featured track: the map pin shared for the league's home track.
const TRACK = {
  name: "Prasit MX Track",
  location: "Phnom Penh, Cambodia",
  latitude: 11.6472208,
  longitude: 104.7457575,
  timezone: "Asia/Phnom_Penh",
  utcOffset: "UTC+7",
  mapsUrl: "https://maps.app.goo.gl/Y28FkcdxV7QAEz8E6",
};

// Free, key-less weather API with CORS enabled (Open-Meteo).
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast"
  + `?latitude=${TRACK.latitude}&longitude=${TRACK.longitude}`
  + "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
  + "&hourly=temperature_2m,weather_code,precipitation_probability"
  + "&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset"
  + "&timezone=Asia%2FPhnom_Penh&forecast_days=2&wind_speed_unit=kmh";
const WEATHER_CACHE_KEY = "mxscore.weather.v1";
const WEATHER_TTL_MS = 5 * 60 * 1000;
const WEATHER_RETRY_MS = 60 * 1000;

const TRACK_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: TRACK.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const TRACK_DATE_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: TRACK.timezone, weekday: "short", month: "short", day: "numeric", year: "numeric",
});

/* ------------------------------- formatting ------------------------------- */

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmt(ms) {
  if (ms == null || isNaN(ms) || ms === "") return "—";
  ms = Math.round(ms);
  const neg = ms < 0;
  ms = Math.abs(ms);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const ss = String(s).padStart(2, "0");
  const ms3 = String(milli).padStart(3, "0");
  return (neg ? "-" : "") + (h > 0 ? h + ":" + String(mm).padStart(2, "0") : mm) + ":" + ss + "." + ms3;
}

function fmtClock(ms) {
  if (ms == null || isNaN(ms) || ms < 0) return "—";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function prettyDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function safeColor(value, fallback) {
  const v = String(value == null ? "" : value).trim();
  if (/^#[0-9a-fA-F]{3}$/.test(v) || /^#[0-9a-fA-F]{6}$/.test(v)) return v;
  return fallback || "#0055FF";
}

function classColor(cls) {
  const map = (state.settings && state.settings.classColors) || {};
  return safeColor(map[cls], "#0055FF");
}

function classChip(cls, text) {
  return `<span class="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle" style="background:${safeColor(classColor(cls))}"></span>${esc(text == null ? cls : text)}`;
}

/* ------------------------------- state shape ------------------------------- */

function ensureState(s) {
  s = s && typeof s === "object" ? s : {};
  s.settings = s.settings || {};
  if (!Array.isArray(s.settings.motoPoints) || s.settings.motoPoints.length < 2) {
    const old = Array.isArray(s.settings.points) && s.settings.points.length ? s.settings.points : MOTO1_POINTS;
    s.settings.motoPoints = [old.slice(), MOTO2_POINTS.slice()];
  }
  s.settings.classes = Array.isArray(s.settings.classes) ? s.settings.classes : [];
  s.settings.classColors = s.settings.classColors || {};
  s.settings.defaultLaps = s.settings.defaultLaps || 5;
  s.settings.leagueName = s.settings.leagueName || "Motocross League";
  if (!s.settings.cloud || !s.settings.cloud.url) s.settings.cloud = Object.assign({}, DEFAULT_CLOUD);
  s.riders = Array.isArray(s.riders) ? s.riders : [];
  s.events = Array.isArray(s.events) ? s.events : [];
  s.events.forEach(ev => {
    ev.races = Array.isArray(ev.races) ? ev.races : [];
    ev.races.forEach(r => {
      r.entries = r.entries || [];
      r.laps = r.laps || {};
      r.overrides = r.overrides || {};
      r.moto = r.moto || 1;
    });
  });
  return s;
}

function createDefaultState() {
  return ensureState({
    settings: {
      leagueName: "Motocross League",
      classes: ["Pro 250", "Semi Pro", "Pro 450", "Open"],
      classColors: {},
      motoPoints: [MOTO1_POINTS.slice(), MOTO2_POINTS.slice()],
      defaultLaps: 5,
      cloud: Object.assign({}, DEFAULT_CLOUD),
    },
    riders: [],
    events: [],
  });
}

let state = createDefaultState();

/* ------------------------------- results logic ------------------------------- */

function getRider(id) { return state.riders.find(r => r.id === id); }
function allRaces() { const out = []; state.events.forEach(ev => (ev.races || []).forEach(r => out.push(r))); return out; }

function availableClasses() {
  const set = new Set(state.settings.classes || []);
  allRaces().forEach(r => { if (r.className) set.add(r.className); });
  state.riders.forEach(r => { if (r.klass) set.add(r.klass); });
  return Array.from(set);
}

// Classes worth showing on the public display: only those with riders or races.
function displayClasses() {
  const races = allRaces();
  return availableClasses().filter(c =>
    state.riders.some(r => r.klass === c) || races.some(r => r.className === c)
  );
}

function raceRows(race) {
  const rows = [];
  (race.entries || []).forEach(id => {
    const rider = getRider(id);
    if (!rider) return;
    const laps = (race.laps && race.laps[id]) || [];
    const total = laps.reduce((a, b) => a + b, 0);
    const best = laps.length ? Math.min.apply(null, laps) : null;
    let status = (race.overrides && race.overrides[id]) || null;
    if (!status) {
      if (race.status === "upcoming") status = "dns";
      else status = laps.length >= race.lapsTarget ? "finished" : (laps.length > 0 ? "dnf" : "dns");
    }
    rows.push({ id, rider, laps: laps.length, lapsArr: laps, total, best, status });
  });
  return rows;
}

function autoOrder(race) {
  const rows = raceRows(race);
  const fin = rows.filter(r => r.status === "finished").sort((a, b) => a.total - b.total);
  const dnf = rows.filter(r => r.status === "dnf").sort((a, b) => (b.laps - a.laps) || (a.total - b.total));
  return fin.concat(dnf).map(r => r.id);
}

function currentOrder(race) {
  const auto = autoOrder(race);
  if (race.status === "finished" && Array.isArray(race.order)) {
    const list = race.order.filter(id => auto.includes(id));
    auto.forEach(id => { if (!list.includes(id)) list.push(id); });
    return list;
  }
  return auto;
}

function pointsFor(position, moto) {
  const tables = state.settings.motoPoints || [MOTO1_POINTS, MOTO2_POINTS];
  const table = tables[Math.max(0, (moto || 1) - 1)] || MOTO1_POINTS;
  return table[position - 1] || 0;
}

function computeStandings(raceClass) {
  const map = {};
  allRaces().forEach(race => {
    if (race.status !== "finished") return;
    if (raceClass !== "All" && race.className !== raceClass) return;
    const order = currentOrder(race);
    const byId = {};
    raceRows(race).forEach(r => { byId[r.id] = r; });
    order.forEach((id, i) => {
      const rider = getRider(id);
      if (!rider) return;
      const row = byId[id];
      const finished = row && row.status === "finished";
      const m = map[id] || (map[id] = { rider: rider, points: 0, wins: 0, podiums: 0, races: 0, bestLap: null });
      if (finished) {
        m.points += pointsFor(i + 1, race.moto);
        if (i === 0) m.wins++;
        if (i < 3) m.podiums++;
      }
      m.races++;
      const b = row && row.best;
      if (b != null && (m.bestLap == null || b < m.bestLap)) m.bestLap = b;
    });
  });
  return Object.values(map).sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums);
}

// Latest event that has races for this class (prefers one with a finished race).
function latestClassEvent(cls) {
  const events = state.events || [];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = events.length - 1; i >= 0; i--) {
      const races = events[i].races || [];
      const has = pass === 0
        ? races.some(r => r.className === cls && r.status === "finished")
        : races.some(r => r.className === cls);
      if (has) return events[i];
    }
  }
  return null;
}

// Points in the first two motos of the latest event for this class (Heat 1 / Heat 2).
function heatPointsForRider(riderId, cls) {
  const out = { heat1: null, heat2: null };
  const ev = latestClassEvent(cls);
  if (!ev) return out;
  const races = (ev.races || []).map((r, i) => ({ r, i }))
    .filter(x => x.r.className === cls)
    .sort((a, b) => ((a.r.moto || 1) - (b.r.moto || 1)) || (a.i - b.i))
    .map(x => x.r);
  for (let h = 0; h < 2; h++) {
    const race = races[h];
    if (!race || race.status !== "finished") continue;
    const order = currentOrder(race);
    const pos = order.indexOf(riderId);
    if (pos < 0) continue;
    const row = raceRows(race).find(x => x.id === riderId);
    out[h === 0 ? "heat1" : "heat2"] = row && row.status === "finished" ? pointsFor(pos + 1, race.moto) : 0;
  }
  return out;
}

function heatText(v) { return v == null ? "—" : String(v); }

// Enriched standings rows for one class (position, heat points, gap, formatted best lap).
function classStandings(cls) {
  if (!cls) return [];
  const base = computeStandings(cls);
  const leaderPts = base.length ? base[0].points : 0;
  return base.map((s, i) => {
    const h = heatPointsForRider(s.rider.id, cls);
    return {
      pos: i + 1,
      rider: s.rider,
      number: String(s.rider.number == null ? "" : s.rider.number),
      name: s.rider.name || "",
      team: s.rider.team || "",
      bike: s.rider.bike || "",
      heat1: h.heat1,
      heat2: h.heat2,
      totalPoints: s.points,
      bestLap: fmt(s.bestLap),
      bestLapSec: s.bestLap == null ? Infinity : s.bestLap,
      gap: i === 0 ? "LEADER" : (leaderPts - s.points > 0 ? `-${leaderPts - s.points} pts` : "—"),
      wins: s.wins,
      podiums: s.podiums,
      races: s.races,
    };
  });
}

function eventPointsForRider(ev, riderId, cls) {
  let pts = 0, counted = false;
  (ev.races || []).forEach(race => {
    if (race.className !== cls || race.status !== "finished") return;
    const order = currentOrder(race);
    const pos = order.indexOf(riderId);
    if (pos < 0) return;
    const row = raceRows(race).find(r => r.id === riderId);
    if (row && row.status === "finished") { pts += pointsFor(pos + 1, race.moto); counted = true; }
  });
  return counted ? pts : null;
}

function roundWinner(ev) {
  const pts = {};
  (ev.races || []).forEach(race => {
    if (race.status !== "finished") return;
    const order = currentOrder(race);
    const rows = raceRows(race);
    order.forEach((id, i) => {
      const row = rows.find(x => x.id === id);
      if (!row || row.status !== "finished") return;
      if (!getRider(id)) return;
      pts[id] = (pts[id] || 0) + pointsFor(i + 1, race.moto);
    });
  });
  let best = null;
  Object.keys(pts).forEach(id => {
    const rider = getRider(id);
    if (!rider) return;
    const cand = { rider, points: pts[id] };
    if (!best || cand.points > best.points ||
      (cand.points === best.points && (parseInt(cand.rider.number, 10) || 9999) < (parseInt(best.rider.number, 10) || 9999))) {
      best = cand;
    }
  });
  return best;
}

/* ------------------------------ data loading ------------------------------ */

let cloudSnapshot = null;
let cloudError = false;
let cloudInFlight = false;

function readLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const st = ensureState(JSON.parse(raw));
    const version = parseInt(localStorage.getItem(VERSION_KEY) || "0", 10) || 0;
    return { state: st, version };
  } catch (e) {
    return null;
  }
}

// Newest of: this device's local state and the shared cloud state.
function resolveState() {
  const local = readLocal();
  if (cloudSnapshot && (!local || cloudSnapshot.version > local.version)) return cloudSnapshot;
  return local || { state: createDefaultState(), version: 0 };
}

function cloudConfig() {
  const local = readLocal();
  const c = (local && local.state.settings.cloud) || {};
  if (c.url && c.anonKey && c.leagueCode) return c;
  return DEFAULT_CLOUD;
}

async function rpc(c, name, params, signal) {
  const url = String(c.url).replace(/\/+$/, "") + "/rest/v1/rpc/" + name;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": c.anonKey,
      "Authorization": "Bearer " + c.anonKey,
      "Accept": "application/json",
    },
    body: JSON.stringify(params),
    signal: signal,
  });
  if (!res.ok) {
    let msg = "Sync failed (" + res.status + ")";
    try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (e) {}
    throw new Error(msg);
  }
  return res.json();
}

function fetchCloud() {
  if (cloudInFlight) return cloudInFlight;
  cloudInFlight = (async () => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
    try {
      const c = cloudConfig();
      const res = await rpc(c, "lap_get", { p_id: c.leagueCode }, ctrl ? ctrl.signal : undefined);
      cloudError = false;
      if (res && res.exists && res.state) {
        cloudSnapshot = { state: ensureState(res.state), version: res.version || 0 };
      }
    } catch (e) {
      cloudError = true;
    } finally {
      if (timer) clearTimeout(timer);
      cloudInFlight = null;
    }
  })();
  return cloudInFlight;
}

/* ------------------------------ UI state ------------------------------ */

let currentClass = "";
let currentView = "leaderboard";
let searchQuery = "";
let sortKey = "pos";
let sortDir = "asc";
let riderFilter = "ALL";
let classSignature = null;
let modalRiderId = null;

// Live track conditions (Open-Meteo), cached so the last reading survives offline.
let weatherData = null;
let weatherError = false;
let weatherLoading = false;
let weatherInFlight = null;
let weatherLastAttempt = 0;

/* ------------------------------ header ------------------------------ */

function leagueTitleHtml(name) {
  const words = String(name || "Motocross League").trim().split(/\s+/);
  if (words.length === 1) return `<span class="text-mxBlue-bright">${esc(words[0])}</span>`;
  if (words.length === 2) return `${esc(words[0])} <span class="text-mxBlue-bright">${esc(words[1])}</span>`;
  const first = words[0];
  const last = words[words.length - 1];
  const mid = words.slice(1, -1).join(" ");
  return `${esc(first)} <span class="text-mxBlue-bright">${esc(mid)}</span> ${esc(last)}`;
}

function latestLiveRace() { return allRaces().find(r => r.status === "live") || null; }

function updateHeader() {
  const s = state.settings || {};
  const name = String(s.leagueName || "Motocross League").trim() || "Motocross League";
  const titleHtml = leagueTitleHtml(name);
  setHtmlIfChanged($("leagueTitle"), titleHtml);
  setHtmlIfChanged($("mobileLeagueTitle"), titleHtml);
  if (document.title !== `${name} — Live Leaderboard`) document.title = `${name} — Live Leaderboard`;

  const races = allRaces();
  const liveRace = races.find(r => r.status === "live");
  $("liveBadge").style.display = liveRace ? "inline-flex" : "none";

  const liveEvIdx = liveRace ? state.events.findIndex(ev => (ev.races || []).includes(liveRace)) : -1;
  let ev = null, evIdx = -1;
  if (liveEvIdx >= 0) { ev = state.events[liveEvIdx]; evIdx = liveEvIdx; }
  if (!ev && state.events.length) {
    evIdx = state.events.length - 1; ev = state.events[evIdx];
    for (let i = state.events.length - 1; i >= 0; i--) {
      if ((state.events[i].races || []).length) { evIdx = i; ev = state.events[i]; break; }
    }
  }

  $("headerEvent").textContent = ev ? `Round ${evIdx + 1} — ${ev.name}` : "No events yet";

  const finished = races.filter(r => r.status === "finished");
  const activeRiders = state.riders.filter(r => r.active !== false).length;
  const classes = displayClasses();
  let info;
  if (liveRace) {
    const maxLaps = raceRows(liveRace).reduce((m, r) => Math.max(m, r.laps), 0);
    info = `${liveRace.name} • Lap ${maxLaps} / ${liveRace.lapsTarget || 0}`;
  } else if (finished.length) {
    const last = finished[finished.length - 1];
    info = `${last.name} • Final • ${finished.length} Race${finished.length === 1 ? "" : "s"} Finished`;
  } else {
    info = `${activeRiders} Rider${activeRiders === 1 ? "" : "s"} • ${classes.length} Class${classes.length === 1 ? "" : "es"}`;
  }
  $("headerRaceInfo").textContent = info;
  if ($("headerRaceInfoMobile")) $("headerRaceInfoMobile").textContent = info;
  $("headerRiders").textContent = `${activeRiders} ACTIVE`;

  setHtmlIfChanged($("mobileLiveLine"), liveRace
    ? `<span class="font-bold text-white">Round ${evIdx + 1} Live</span> • ${esc(ev ? ev.name : liveRace.name)}`
    : (ev
      ? `<span class="font-bold text-white">${esc(ev.name)}</span> • ${esc(prettyDate(ev.date) || "Season " + new Date().getFullYear())}`
      : `<span class="font-bold text-white">No events yet</span>`));

  const year = new Date().getFullYear();
  setHtmlIfChanged($("footerCopy"), `© ${year} <span class="text-white">${esc(name.toUpperCase())}</span> • Official Live Timing`);
  const note = "Live timing data • Updated automatically";
  if ($("footerNote").textContent !== note) $("footerNote").textContent = note;
}

function tickClock() {
  const live = latestLiveRace();
  let txt = "—";
  if (live && live.startedAt) {
    txt = fmtClock(Math.max(0, Date.now() - live.startedAt));
  } else {
    const finished = allRaces().filter(r => r.status === "finished" && r.startedAt);
    const last = finished[finished.length - 1];
    if (last) txt = fmtClock(Math.max(0, (last.finishedAt || last.startedAt) - last.startedAt));
  }
  const el = $("raceClock");
  if (el) el.textContent = txt;
  const mobileEl = $("mobileRaceClock");
  if (mobileEl) mobileEl.textContent = txt;
  tickTrackClock();
}

/* ------------------------------ navigation ------------------------------ */

function switchView(viewId) {
  currentView = viewId;
  document.querySelectorAll(".app-view").forEach(el => el.classList.add("hidden"));
  const target = document.getElementById(`view-${viewId}`);
  if (target) target.classList.remove("hidden");

  // Update Desktop Nav active states
  document.querySelectorAll(".nav-btn").forEach(btn => {
    const active = btn.dataset.nav === viewId;
    btn.className = active
      ? 'nav-btn flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer bg-mxBlue text-white shadow-md shadow-mxBlue/30'
      : 'nav-btn flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer text-slate-300 hover:text-white hover:bg-slate-800/80';
  });

  // Update Mobile drawer active states
  document.querySelectorAll(".nav-btn-mobile").forEach(btn => {
    const active = btn.dataset.nav === viewId;
    btn.className = active
      ? 'nav-btn-mobile w-full flex items-center gap-3 px-4 min-h-[52px] rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition-all cursor-pointer bg-mxBlue text-white shadow-md shadow-mxBlue/30'
      : 'nav-btn-mobile w-full flex items-center gap-3 px-4 min-h-[52px] rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition-all cursor-pointer text-slate-300 hover:text-white hover:bg-slate-800 border border-mxBorder';
  });

  // Update phone bottom tab bar active states
  document.querySelectorAll(".mobile-tab").forEach(btn => {
    const active = btn.dataset.nav === viewId;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  const overlay = $("mobileMenuOverlay");
  if (overlay && !overlay.classList.contains("hidden")) toggleMobileMenu(false);

  renderCurrentView();
  const onPhone = !!(window.matchMedia && window.matchMedia("(max-width: 1023px)").matches);
  window.scrollTo({ top: 0, behavior: onPhone ? "auto" : "smooth" });
}

function toggleMobileMenu(forceState) {
  const overlay = document.getElementById("mobileMenuOverlay");
  const shouldOpen = typeof forceState === "boolean" ? forceState : overlay.classList.contains("hidden");
  overlay.classList.toggle("hidden", !shouldOpen);
  document.body.style.overflow = shouldOpen ? "hidden" : "";
}

/* ------------------------------ class tabs ------------------------------ */

function ensureClasses() {
  const classes = displayClasses();
  const sig = classes.map(c => c + ":" + classColor(c)).join("\u0001");
  if (sig !== classSignature) {
    classSignature = sig;
    if (!classes.includes(currentClass)) currentClass = classes[0] || "";
    renderClassTabs(classes);
    if (riderFilter !== "ALL" && !classes.includes(riderFilter)) riderFilter = "ALL";
    renderRiderFilters(classes);
  } else if (!classes.includes(currentClass)) {
    currentClass = classes[0] || "";
  }
  updateTabStyles();
}

function classTabClass(active) {
  const base = "tab-btn snap-start-item min-h-[44px] px-4 py-2.5 rounded-xl text-[13px] sm:text-sm font-extrabold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer";
  return active
    ? base + " bg-mxBlue text-white shadow-lg shadow-mxBlue/25"
    : base + " bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 border border-mxBorder";
}

function renderClassTabs(classes) {
  const wrap = $("classTabs");
  if (!wrap) return;
  setHtmlIfChanged(wrap, classes.map(cls => {
    const active = cls === currentClass;
    return `<button type="button" role="tab" aria-selected="${active}" data-class="${esc(cls)}" onclick="selectClass(this.dataset.class)" class="${classTabClass(active)}">${classChip(cls)}</button>`;
  }).join(""));
}

function updateTabStyles() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    const isActive = btn.dataset.class === currentClass;
    const next = classTabClass(isActive);
    if (btn.className !== next) btn.className = next;
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  });
  const label = $("podiumClassLabel");
  if (label) {
    setHtmlIfChanged(label, currentClass
      ? `<span class="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle" style="background:${safeColor(classColor(currentClass))}"></span>${esc(currentClass)} Class`
      : "No Class");
  }
}

function selectClass(cls) {
  currentClass = cls;
  updateTabStyles();
  if (currentView === "standings") { renderSeasonStandings(); renderRules(); }
  if (currentView === "tracks") renderTracks();
  renderAll();
}

function clearSearch() {
  searchQuery = "";
  const input = $("searchInput");
  if (input) input.value = "";
  $("clearSearchBtn").classList.add("hidden");
  renderTable();
}

/* ------------------------------ podium ------------------------------ */

function bikePill(r) {
  const color = safeColor(r.color, "#334155");
  const label = r.bike || r.klass || "Rider";
  return `<span class="text-xs font-bold text-slate-400 uppercase px-1.5 py-0.5 rounded bg-mxBlack border border-mxBorder whitespace-nowrap"><span class="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle" style="background:${color}"></span>${esc(label)}</span>`;
}

function placeLabel(pos) {
  const labels = ["1ST PLACE", "2ND PLACE", "3RD PLACE", "4TH PLACE", "5TH PLACE"];
  return labels[pos - 1] || `P${pos}`;
}

function initialsOf(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

// Profile picture for a podium card; falls back to the rider's initials.
function podiumAvatar(r, sizeClass, frameClass, textClass) {
  const initials = esc(initialsOf(r.name));
  const base = `relative inline-flex items-center justify-center ${sizeClass} rounded-xl overflow-hidden bg-mxBlack border-2 ${frameClass} shrink-0`;
  const fallback = `<span class="font-display font-black italic ${textClass} text-slate-400">${initials}</span>`;
  if (!r.photo) return `<span class="${base}">${fallback}</span>`;
  return `<span class="${base}">${fallback}<img src="${esc(r.photo)}" alt="${esc(r.name || "Rider")} profile picture" class="absolute inset-0 w-full h-full object-cover" onerror="this.style.display='none'"></span>`;
}

function renderPodium() {
  const container = $("podiumContainer");
  if (!container) return;
  const riders = classStandings(currentClass).slice(0, 5);

  if (!riders.length) {
    setHtmlIfChanged(container, `
      <div class="p-8 sm:p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No podium yet</p>
        <p class="text-slate-400 text-xs mt-1">Finish a race to crown the top five riders.</p>
      </div>`);
    return;
  }

  // ---- Phone layout: 1st place hero card + compact 2-column grid for 2nd–5th ----
  const p1 = riders[0];
  const rest = riders.slice(1, 5);

  const heroHtml = `
    <button type="button" onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(p1.rider.id)}" class="relative w-full text-left rounded-2xl p-4 transition-all duration-200 active:scale-[0.985] cursor-pointer overflow-hidden border-2 border-mxBlue shadow-xl shadow-mxBlue/25 bg-gradient-to-b from-mxBlue/25 via-mxCard to-mxBlack">
      <span class="pointer-events-none select-none absolute -right-2 -bottom-4 font-display font-black italic text-[96px] leading-none opacity-[0.08] text-white">${esc(p1.number)}</span>
      <div class="relative z-10 flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <span class="inline-flex items-center px-2.5 py-1 rounded slant-badge text-[11px] font-black uppercase tracking-widest bg-mxBlue text-white shadow-md shadow-mxBlue/40">${placeLabel(p1.pos)}</span>
          <div class="mt-3 flex items-center gap-3 min-w-0">
            ${podiumAvatar(p1.rider, "w-14 h-14", "border-mxBlue/80", "text-lg")}
            <div class="min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-display font-black italic text-2xl leading-none text-mxBlue-bright shrink-0">#${esc(p1.number)}</span>
                <h3 class="font-display font-black italic text-xl text-white leading-tight truncate">${esc(p1.name)}</h3>
              </div>
              <p class="text-[11px] font-semibold text-slate-300 mt-1 truncate">${esc(p1.bike || "—")}${p1.team ? ` • ${esc(p1.team)}` : ""}</p>
            </div>
          </div>
        </div>
        <div class="text-right shrink-0">
          <span class="block text-[10px] font-extrabold uppercase tracking-widest text-slate-400">Total Pts</span>
          <span class="font-display font-black text-5xl leading-none text-white tabular">${p1.totalPoints}</span>
          <span class="inline-flex items-center gap-1 mt-2 px-2 py-1 rounded-md bg-mxBlack/70 border border-mxBlue/40 text-[10px] font-extrabold tracking-wider text-mxBlue-bright tabular">
            <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>${esc(p1.bestLap)}
          </span>
        </div>
      </div>
    </button>`;

  const compactStyles = {
    2: { border: "border-slate-500/60 bg-gradient-to-b from-slate-800/60 via-mxCard to-mxBlack", badge: "bg-white text-mxBlack", frame: "border-slate-300/50", num: "text-slate-200" },
    3: { border: "border-mxRed/60 bg-gradient-to-b from-mxRed/15 via-mxCard to-mxBlack", badge: "bg-mxRed text-white", frame: "border-mxRed/60", num: "text-mxRed-bright" },
    4: { border: "border-slate-600/70 bg-gradient-to-b from-slate-700/40 via-mxCard to-mxBlack", badge: "bg-slate-700 text-slate-100 border border-slate-500/50", frame: "border-slate-500/70", num: "text-slate-200" },
    5: { border: "border-slate-700/80 bg-gradient-to-b from-slate-800/35 via-mxCard to-mxBlack", badge: "bg-slate-800 text-slate-300 border border-slate-600/60", frame: "border-slate-600/70", num: "text-slate-300" },
  };
  const compactCards = rest.map((rider) => {
    const st = compactStyles[rider.pos] || compactStyles[5];
    const avatarSize = rider.pos <= 3 ? "w-11 h-11" : "w-10 h-10";
    const avatarText = rider.pos <= 3 ? "text-sm" : "text-xs";
    return `
      <button type="button" onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="relative w-full text-left rounded-2xl p-3 transition-all duration-200 active:scale-[0.97] cursor-pointer overflow-hidden ${st.border}">
        <span class="pointer-events-none select-none absolute -right-1.5 -bottom-3 font-display font-black italic text-[64px] leading-none opacity-[0.07] text-white">${esc(rider.number)}</span>
        <div class="relative z-10">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center px-2 py-1 rounded slant-badge text-[9px] font-black uppercase tracking-widest ${st.badge}">${placeLabel(rider.pos)}</span>
            <span class="text-right leading-none whitespace-nowrap">
              <span class="font-display font-black text-3xl text-white tabular">${rider.totalPoints}</span><span class="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 ml-0.5">pts</span>
            </span>
          </div>
          <div class="mt-2.5 flex items-center gap-2.5 min-w-0">
            ${podiumAvatar(rider.rider, avatarSize, st.frame, avatarText)}
            <div class="min-w-0 flex-1">
              <h3 class="font-display font-black italic text-lg text-white leading-tight truncate">${esc(rider.name)}</h3>
              <p class="text-[10px] font-semibold text-slate-300 mt-0.5 truncate"><span class="${st.num} font-black tabular">#${esc(rider.number)}</span> • ${esc(rider.bike || "—")}</p>
              <p class="text-[10px] font-bold text-mxBlue-bright tabular mt-0.5 truncate">Best ${esc(rider.bestLap)}</p>
            </div>
          </div>
        </div>
      </button>`;
  }).join("");

  const mobileHtml = `
    <div class="md:hidden space-y-3">
      ${heroHtml}
      ${rest.length ? `<div class="grid ${rest.length === 1 ? "grid-cols-1" : "grid-cols-2"} gap-3 items-stretch">${compactCards}</div>` : ""}
    </div>`;

  // ---- Desktop layout (md+): top 3 reordered visually [P2, P1, P3] as large showcase cards ----
  const top = riders.slice(0, 3);
  const orderedTop = top.length === 3 ? [top[1], top[0], top[2]] : top;

  const topCards = orderedTop.map((rider) => {
    const isP1 = rider.pos === 1;
    const isP2 = rider.pos === 2;

    const borderClass = isP1
      ? 'border-2 border-mxBlue shadow-2xl shadow-mxBlue/25 md:-translate-y-2 bg-gradient-to-b from-mxBlue/25 via-mxCard to-mxBlack'
      : isP2
        ? 'border border-slate-500/60 bg-gradient-to-b from-slate-800/50 via-mxCard to-mxBlack'
        : 'border border-mxRed/60 bg-gradient-to-b from-mxRed/15 via-mxCard to-mxBlack';

    const badgeClass = isP1
      ? 'bg-mxBlue text-white shadow-md shadow-mxBlue/40'
      : isP2
        ? 'bg-white text-mxBlack'
        : 'bg-mxRed text-white';

    const numColor = isP1 ? 'text-mxBlue-bright' : isP2 ? 'text-slate-200' : 'text-mxRed-bright';
    const frameClass = isP1 ? 'border-mxBlue/80' : isP2 ? 'border-slate-300/50' : 'border-mxRed/60';

    return `
      <button onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="text-left group relative rounded-2xl p-5 sm:p-6 transition-all duration-200 md:hover:scale-[1.015] active:scale-[0.99] cursor-pointer overflow-hidden ${borderClass}">
        <!-- Giant background number watermark -->
        <span class="pointer-events-none select-none absolute -right-3 -bottom-5 font-display font-black italic text-[110px] leading-none opacity-[0.07] text-white group-hover:opacity-[0.12] transition-opacity">
          ${esc(rider.number)}
        </span>

        <div class="relative z-10 flex items-start justify-between gap-3">
          <div>
            <span class="inline-flex items-center px-2.5 py-1 rounded slant-badge text-xs font-black uppercase tracking-widest ${badgeClass}">
              ${placeLabel(rider.pos)}
            </span>
            <div class="mt-3 flex items-center gap-2.5">
              <span class="font-display font-black italic text-4xl leading-none ${numColor}">#${esc(rider.number)}</span>
              ${bikePill(rider.rider)}
            </div>
          </div>

          <div class="text-right">
            <span class="block text-[10px] font-extrabold uppercase tracking-widest text-slate-400">Total Pts</span>
            <span class="font-display font-black text-5xl leading-none text-white tabular">${rider.totalPoints}</span>
          </div>
        </div>

        <div class="relative z-10 mt-4 pt-4 border-t border-white/10 flex items-center gap-3.5">
          ${podiumAvatar(rider.rider, "w-16 h-16", frameClass, "text-xl")}
          <div class="min-w-0 flex-1">
            <h3 class="font-display font-black italic text-2xl text-white group-hover:text-mxBlue-bright transition-colors leading-tight truncate">
              ${esc(rider.name)}
            </h3>
            <p class="text-xs sm:text-sm font-semibold text-slate-300 mt-1 flex items-center justify-between gap-2">
              <span class="truncate">${esc(rider.bike || "—")}</span>
              <span class="text-xs font-bold tabular text-mxBlue-bright shrink-0">${esc(rider.bestLap)}</span>
            </p>
          </div>
        </div>
      </button>
    `;
  }).join("");

  // 4th & 5th: compact cards in a centered row, slightly smaller than the top 3.
  const extras = riders.slice(3, 5);
  const extraCards = extras.map((rider) => {
    const isP4 = rider.pos === 4;
    const borderClass = isP4
      ? 'border border-slate-600/70 bg-gradient-to-b from-slate-700/40 via-mxCard to-mxBlack'
      : 'border border-slate-700/80 bg-gradient-to-b from-slate-800/35 via-mxCard to-mxBlack';
    const badgeClass = isP4
      ? 'bg-slate-700 text-slate-100 border border-slate-500/50'
      : 'bg-slate-800 text-slate-300 border border-slate-600/60';
    const numColor = isP4 ? 'text-slate-200' : 'text-slate-300';
    const frameClass = isP4 ? 'border-slate-500/70' : 'border-slate-600/70';

    return `
      <button onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="text-left group relative w-full rounded-2xl p-4 sm:p-5 transition-all duration-200 md:hover:scale-[1.015] active:scale-[0.99] cursor-pointer overflow-hidden ${borderClass}">
        <span class="pointer-events-none select-none absolute -right-2 -bottom-4 font-display font-black italic text-[84px] leading-none opacity-[0.07] text-white group-hover:opacity-[0.12] transition-opacity">
          ${esc(rider.number)}
        </span>

        <div class="relative z-10 flex items-start justify-between gap-3">
          <span class="inline-flex items-center px-2.5 py-1 rounded slant-badge text-[10px] font-black uppercase tracking-widest ${badgeClass}">
            ${placeLabel(rider.pos)}
          </span>
          <div class="text-right">
            <span class="block text-[10px] font-extrabold uppercase tracking-widest text-slate-400">Total Pts</span>
            <span class="font-display font-black text-4xl leading-none text-white tabular">${rider.totalPoints}</span>
          </div>
        </div>

        <div class="relative z-10 mt-3 pt-3 border-t border-white/10 flex items-center gap-3">
          ${podiumAvatar(rider.rider, "w-12 h-12", frameClass, "text-base")}
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="font-display font-black italic text-2xl leading-none ${numColor}">#${esc(rider.number)}</span>
              ${bikePill(rider.rider)}
            </div>
            <h3 class="font-display font-black italic text-xl text-white group-hover:text-mxBlue-bright transition-colors leading-tight mt-1 truncate">
              ${esc(rider.name)}
            </h3>
            <p class="text-[11px] font-semibold text-slate-300 mt-0.5 flex items-center justify-between gap-2">
              <span class="truncate">${esc(rider.bike || "—")}</span>
              <span class="font-bold tabular text-mxBlue-bright shrink-0">${esc(rider.bestLap)}</span>
            </p>
          </div>
        </div>
      </button>
    `;
  }).join("");

  const extraWrap = extras.length
    ? `<div class="grid grid-cols-1 ${extras.length === 1 ? "sm:grid-cols-1 max-w-sm" : "sm:grid-cols-2 max-w-2xl"} gap-4 sm:gap-5 mx-auto">${extraCards}</div>`
    : "";

  const desktopHtml = `<div class="hidden md:block space-y-5"><div class="grid grid-cols-3 gap-5 items-stretch">${topCards}</div>${extraWrap}</div>`;
  setHtmlIfChanged(container, mobileHtml + desktopHtml);
}

/* ------------------------------ standings table ------------------------------ */

function handleSort(key) {
  if (sortKey === key) {
    sortDir = sortDir === "asc" ? "desc" : "asc";
  } else {
    sortKey = key;
    sortDir = (key === "heat1" || key === "heat2" || key === "totalPoints") ? "desc" : "asc";
  }
  renderTable();
}

function updateSortIcons() {
  const keys = ["pos", "number", "name", "heat1", "heat2", "bestLapSec", "totalPoints"];
  keys.forEach(k => {
    const el = document.getElementById(`sort-${k}`);
    if (!el) return;
    if (k === sortKey) {
      el.textContent = sortDir === "asc" ? "▲" : "▼";
      el.className = "text-mxBlue-bright";
    } else {
      el.textContent = "↕";
      el.className = "text-slate-600";
    }
  });
  renderMobileSortBar();
}

// Phone sort chips (mirrors the clickable desktop table headers).
function renderMobileSortBar() {
  const bar = $("mobileSortBar");
  if (!bar) return;
  const defs = [
    { key: "pos", label: "Pos" },
    { key: "number", label: "#" },
    { key: "name", label: "Name" },
    { key: "heat1", label: "H1" },
    { key: "heat2", label: "H2" },
    { key: "bestLapSec", label: "Best Lap" },
    { key: "totalPoints", label: "Pts" },
  ];
  const base = "sort-chip snap-start-item shrink-0 inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-4 rounded-full text-[11px] font-extrabold uppercase tracking-wider transition-all active:scale-95 cursor-pointer";
  const html = `<span class="text-[10px] font-extrabold uppercase tracking-widest text-slate-500 shrink-0 pr-0.5">Sort</span>` + defs.map(d => {
    const active = d.key === sortKey;
    const cls = active
      ? base + " bg-mxBlue text-white shadow-md shadow-mxBlue/25"
      : base + " bg-mxCard border border-mxBorder text-slate-300";
    const arrow = active ? `<span class="text-[9px] leading-none">${sortDir === "asc" ? "▲" : "▼"}</span>` : "";
    return `<button type="button" onclick="handleSort('${d.key}')" class="${cls}" aria-pressed="${active}">${esc(d.label)}${arrow}</button>`;
  }).join("");
  setHtmlIfChanged(bar, html);
}

function posBadgeClass(pos) {
  return pos === 1
    ? 'bg-mxBlue text-white font-black shadow shadow-mxBlue/40'
    : pos === 2
      ? 'bg-white text-mxBlack font-black'
      : pos === 3
        ? 'bg-mxRed text-white font-black'
        : 'bg-slate-800 text-slate-300 font-bold';
}

function riderMark(r) {
  if (r.photo) {
    return `<span class="inline-flex items-center justify-center w-7 h-7 rounded-md overflow-hidden bg-mxBlack border border-mxBorder shrink-0"><img src="${esc(r.photo)}" alt="" class="w-full h-full object-cover"></span>`;
  }
  const color = safeColor(r.color, "#334155");
  return `<span class="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-mxBlack border border-mxBorder shrink-0" title="Bike colour"><span class="inline-block w-3 h-3 rounded-sm" style="background:${color}"></span></span>`;
}

function sortValue(r, key) {
  switch (key) {
    case "number": return parseInt(r.number, 10) || 999999;
    case "name": return String(r.name || "").toLowerCase();
    case "heat1": return r.heat1 == null ? -1 : r.heat1;
    case "heat2": return r.heat2 == null ? -1 : r.heat2;
    case "bestLapSec": return r.bestLapSec == null ? Number.MAX_SAFE_INTEGER : r.bestLapSec;
    case "totalPoints": return r.totalPoints;
    default: return r.pos;
  }
}

function renderTable() {
  updateSortIcons();
  const tbody = $("leaderboardBody");
  const emptyState = $("emptyState");
  if (!tbody || !emptyState) return;

  let riders = classStandings(currentClass).filter(r => {
    if (!searchQuery) return true;
    return (
      r.name.toLowerCase().includes(searchQuery) ||
      r.number.toLowerCase().includes(searchQuery) ||
      r.bike.toLowerCase().includes(searchQuery) ||
      r.team.toLowerCase().includes(searchQuery)
    );
  });

  riders.sort((a, b) => {
    if (sortKey === "name") {
      const cmp = a.name.localeCompare(b.name);
      return sortDir === "asc" ? cmp : -cmp;
    }
    const valA = sortValue(a, sortKey);
    const valB = sortValue(b, sortKey);
    return sortDir === "asc" ? valA - valB : valB - valA;
  });

  $("riderCountBadge").textContent = `${riders.length} Rider${riders.length !== 1 ? "s" : ""}`;
  const cardsWrap = $("leaderboardCards");

  if (riders.length === 0) {
    setHtmlIfChanged(tbody, "");
    setHtmlIfChanged(cardsWrap, "");
    emptyState.classList.remove("hidden");
    const q = searchQuery.trim();
    $("emptyStateTitle").textContent = q ? "No riders match your search" : (currentClass ? "No results yet" : "No classes yet");
    $("emptyStateSub").textContent = q
      ? "Try searching a different rider name, bike manufacturer, or race number."
      : "Standings will appear here as soon as a race is finished.";
    $("emptyStateReset").classList.toggle("hidden", !q);
    return;
  }
  emptyState.classList.add("hidden");

  const rowHtml = riders.map((rider) => {
    const posBadge = posBadgeClass(rider.pos);

    const gapClass = rider.gap === 'LEADER'
      ? 'text-mxBlue-bright font-black'
      : 'text-slate-400 font-semibold';

    return `
      <tr onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="group hover:bg-mxBlue/10 transition-colors cursor-pointer">
        <td class="py-3.5 px-4">
          <span class="inline-flex items-center justify-center w-8 h-8 rounded-lg text-sm tabular ${posBadge}">
            ${rider.pos}
          </span>
        </td>
        <td class="py-3.5 px-4">
          <span class="font-display font-black italic text-xl text-white group-hover:text-mxBlue-bright transition-colors tabular">
            #${esc(rider.number)}
          </span>
        </td>
        <td class="py-3.5 px-4">
          <div class="flex items-center gap-2.5">
            ${riderMark(rider.rider)}
            <span class="font-bold text-white text-sm sm:text-base">${esc(rider.name)}</span>
          </div>
        </td>
        <td class="py-3.5 px-4">
          <div class="text-white font-semibold text-xs sm:text-sm">${esc(rider.bike || "—")}</div>
          <div class="text-slate-400 text-xs">${esc(rider.team || "")}</div>
        </td>
        <td class="py-3.5 px-4 text-right font-bold text-slate-300 tabular">${heatText(rider.heat1)}</td>
        <td class="py-3.5 px-4 text-right font-bold text-slate-300 tabular">${heatText(rider.heat2)}</td>
        <td class="py-3.5 px-4 text-right font-bold text-mxBlue-bright tabular">${esc(rider.bestLap)}</td>
        <td class="py-3.5 px-4 text-right text-xs tabular ${gapClass}">${esc(rider.gap)}</td>
        <td class="py-3.5 px-4 text-right">
          <span class="font-display font-black text-2xl text-white tabular">${rider.totalPoints}</span>
        </td>
        <td class="py-3.5 px-4 text-center">
          <span class="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-slate-900 group-hover:bg-mxBlue text-slate-300 group-hover:text-white border border-mxBorder group-hover:border-mxBlue text-[11px] font-extrabold uppercase tracking-wider transition-all">
            View
          </span>
        </td>
      </tr>
    `;
  }).join("");
  setHtmlIfChanged(tbody, rowHtml);

  // Phone cards: big tap targets with the same sorting and search as the table.
  const cardsHtml = riders.map((rider) => {
    const gapClass = rider.gap === "LEADER"
      ? "text-mxBlue-bright font-black"
      : "text-slate-400 font-semibold";
    const teamBit = rider.team ? ` <span class="text-slate-600">•</span> ${esc(rider.team)}` : "";
    return `
      <button type="button" onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="w-full text-left flex items-start gap-3 px-4 py-3.5 active:bg-mxBlue/10 transition-colors cursor-pointer">
        <span class="inline-flex items-center justify-center w-9 h-9 rounded-xl text-sm tabular shrink-0 mt-0.5 ${posBadgeClass(rider.pos)}">${rider.pos}</span>
        <span class="min-w-0 flex-1 block">
          <span class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-2 min-w-0">
              ${riderMark(rider.rider)}
              <span class="font-display font-black italic text-xl text-white leading-none tabular shrink-0">#${esc(rider.number)}</span>
              <span class="font-bold text-white text-[15px] leading-tight truncate">${esc(rider.name)}</span>
            </span>
            <span class="text-right shrink-0 leading-none whitespace-nowrap">
              <span class="font-display font-black text-2xl text-white tabular">${rider.totalPoints}</span><span class="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 ml-0.5">pts</span>
            </span>
          </span>
          <span class="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
            <span class="text-slate-400 font-semibold truncate">${esc(rider.bike || "—")}${teamBit}</span>
            <span class="inline-flex items-center gap-1 text-mxBlue-bright font-extrabold tabular shrink-0">
              <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>${esc(rider.bestLap)}
            </span>
          </span>
          <span class="mt-2 flex items-center gap-1.5 flex-wrap text-[10px] font-bold">
            <span class="px-2 py-1 rounded-md bg-mxBlack border border-mxBorder text-slate-400 tabular">H1 <span class="text-white ml-0.5">${heatText(rider.heat1)}</span></span>
            <span class="px-2 py-1 rounded-md bg-mxBlack border border-mxBorder text-slate-400 tabular">H2 <span class="text-white ml-0.5">${heatText(rider.heat2)}</span></span>
            ${rider.gap !== "—" ? `<span class="px-2 py-1 rounded-md bg-mxBlue/10 border border-mxBlue/30 ${gapClass} tabular">${esc(rider.gap)}</span>` : ""}
            <span class="ml-auto inline-flex items-center gap-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">View <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg></span>
          </span>
        </span>
      </button>`;
  }).join("");
  setHtmlIfChanged(cardsWrap, cardsHtml);
}

function renderAll() {
  renderPodium();
  renderTable();
}

/* ------------------------------ schedule & events ------------------------------ */

function renderSchedule() {
  const events = state.events || [];
  const year = new Date().getFullYear();
  $("scheduleYear").textContent = year;
  $("scheduleSub").textContent = `Official ${state.settings.leagueName || "League"} Calendar • ${events.length} Round${events.length === 1 ? "" : "s"}`;

  const all = allRaces();
  const fin = all.filter(r => r.status === "finished").length;
  const liveEvIdx = events.findIndex(ev => (ev.races || []).some(r => r.status === "live"));
  $("scheduleBadgeText").textContent = liveEvIdx >= 0
    ? `Round ${liveEvIdx + 1} Active Now`
    : (events.length ? `${events.length} Round${events.length === 1 ? "" : "s"} • ${fin}/${all.length} Races Finished` : "No Events Yet");

  const container = $("scheduleContainer");
  if (!events.length) {
    setHtmlIfChanged(container, `
      <div class="md:col-span-2 p-8 sm:p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No events yet</p>
        <p class="text-slate-400 text-xs mt-1">Create an event and races in the scorer app and they will appear here.</p>
      </div>`);
    return;
  }

  const eventsHtml = events.map((ev, idx) => {
    const races = ev.races || [];
    const liveRace = races.find(r => r.status === "live");
    const finishedRaces = races.filter(r => r.status === "finished");
    const allDone = races.length > 0 && races.every(r => r.status === "finished");
    const status = liveRace ? 'LIVE NOW' : allDone ? 'COMPLETED' : finishedRaces.length ? 'IN PROGRESS' : 'UPCOMING';
    const badgeStyle = liveRace
      ? 'bg-mxRed text-white animate-pulse-fast'
      : allDone
        ? 'bg-slate-800 text-slate-300 border border-slate-700'
        : 'bg-mxBlue/20 text-mxBlue-bright border border-mxBlue/40';
    const classes = Array.from(new Set(races.map(r => r.className).filter(Boolean)));
    const infoLine = races.length
      ? `${races.length} Race${races.length === 1 ? "" : "s"} • ${classes.length ? classes.join(", ") : "No class"}`
      : "No races scheduled";

    let prefix = "", resultHtml = "TBD", resultCls = "text-white";
    const winner = roundWinner(ev);
    if (liveRace) {
      const maxLaps = raceRows(liveRace).reduce((m, r) => Math.max(m, r.laps), 0);
      resultHtml = `${esc(liveRace.name)} • Lap ${maxLaps} / ${liveRace.lapsTarget || 0}`;
      resultCls = "text-mxRed-bright";
    } else if (winner && finishedRaces.length) {
      resultHtml = `${esc(winner.rider.name)} (#${esc(winner.rider.number)})`;
      resultCls = "text-white";
      prefix = allDone ? "Winner: " : "Latest winner: ";
    }

    return `
      <div class="p-4 sm:p-5 rounded-2xl bg-mxCard border ${liveRace ? 'border-2 border-mxBlue shadow-xl shadow-mxBlue/20' : 'border-mxBorder'} flex flex-col justify-between gap-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="text-[11px] font-extrabold uppercase tracking-widest text-mxBlue-bright">Round ${idx + 1} • ${esc(prettyDate(ev.date) || "Date TBD")}</span>
            <h3 class="font-display font-black italic text-xl sm:text-2xl text-white mt-0.5 break-words">${esc(ev.name || `Round ${idx + 1}`)}</h3>
            <p class="text-xs text-slate-400 mt-1">${esc(infoLine)}</p>
          </div>
          <span class="px-2.5 py-1 rounded text-[10px] font-black uppercase tracking-wider shrink-0 ${badgeStyle}">${status}</span>
        </div>
        <div class="pt-3 border-t border-mxBorder flex items-center justify-between gap-3 text-xs flex-wrap">
          <span class="text-slate-400">Races: <strong class="text-white tabular">${finishedRaces.length}/${races.length} finished</strong></span>
          <span class="text-slate-300 font-semibold">${prefix}<strong class="${resultCls}">${resultHtml}</strong></span>
        </div>
      </div>
    `;
  }).join("");
  setHtmlIfChanged(container, eventsHtml);
}

/* ------------------------------ riders directory ------------------------------ */

function rfilterClass(active) {
  const base = "rfilter-btn snap-start-item min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-extrabold uppercase cursor-pointer whitespace-nowrap transition-all";
  return active
    ? base + " bg-mxBlue text-white shadow-md shadow-mxBlue/25"
    : base + " bg-slate-900 text-slate-300 border border-mxBorder hover:text-white hover:bg-slate-800";
}

function renderRiderFilters(classes) {
  const wrap = $("riderFilters");
  if (!wrap) return;
  const list = ["ALL"].concat(classes || displayClasses());
  setHtmlIfChanged(wrap, list.map(c => {
    const active = c === riderFilter;
    const label = c === "ALL" ? "All" : c;
    return `<button type="button" onclick="renderRidersDirectory(this.dataset.rfilter)" data-rfilter="${esc(c)}" class="${rfilterClass(active)}" aria-pressed="${active}">${esc(label)}</button>`;
  }).join(""));
}

function updateRiderFilterStyles() {
  document.querySelectorAll(".rfilter-btn").forEach(btn => {
    const active = btn.dataset.rfilter === riderFilter;
    const next = rfilterClass(active);
    if (btn.className !== next) btn.className = next;
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderRidersDirectory(filterClass) {
  riderFilter = filterClass || "ALL";
  updateRiderFilterStyles();

  const list = [];
  state.riders.forEach(r => {
    const cls = r.klass || "Unassigned";
    if (riderFilter === "ALL" || riderFilter === r.klass) list.push(Object.assign({}, r, { raceClass: cls }));
  });

  const container = $("ridersDirectoryContainer");
  if (!list.length) {
    setHtmlIfChanged(container, `
      <div class="sm:col-span-2 lg:col-span-3 p-8 sm:p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No riders yet</p>
        <p class="text-slate-400 text-xs mt-1">Add riders in the scorer app and they will appear here.</p>
      </div>`);
    return;
  }

  const directoryHtml = list.map(r => `
    <button type="button" onclick="openModalFromDirectory(this.dataset.riderId, this.dataset.cls)" data-rider-id="${esc(r.id)}" data-cls="${esc(r.raceClass)}" class="text-left group p-4 sm:p-5 rounded-2xl bg-mxCard border border-mxBorder md:hover:border-mxBlue active:scale-[0.99] active:border-mxBlue transition-all cursor-pointer flex items-center justify-between gap-3 sm:gap-4">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <span class="px-2 py-0.5 rounded bg-mxBlack border border-mxBorder text-[10px] font-extrabold text-mxBlue-bright uppercase">${classChip(r.raceClass)}</span>
          <span class="text-[10px] font-bold text-slate-400 uppercase">${r.active === false ? 'INACTIVE' : 'ACTIVE'}</span>
        </div>
        <h3 class="font-display font-black italic text-xl text-white group-hover:text-mxBlue-bright transition-colors mt-1.5 truncate">${esc(r.name)}</h3>
        <p class="text-xs font-semibold text-slate-300 truncate">${esc(r.bike || "—")}</p>
        <p class="text-[11px] text-slate-500 truncate">${esc(r.team || "")}</p>
      </div>
      <div class="flex items-center gap-3 shrink-0">
        ${r.photo ? `<span class="w-12 h-12 rounded-xl overflow-hidden border border-mxBorder bg-mxBlack block"><img src="${esc(r.photo)}" alt="" class="w-full h-full object-cover"></span>` : ""}
        <div class="font-display font-black italic text-3xl sm:text-4xl text-white/90 group-hover:text-mxBlue-bright tabular">#${esc(r.number)}</div>
      </div>
    </button>
  `).join("");
  setHtmlIfChanged(container, directoryHtml);
}

function openModalFromDirectory(riderId, cls) {
  const valid = cls && displayClasses().includes(cls);
  if (valid) {
    currentClass = cls;
    updateTabStyles();
    renderAll();
  }
  openModalById(riderId, valid ? cls : currentClass);
}

/* ------------------------------ tracks & conditions ------------------------------ */

function timeOfIso(iso) {
  if (!iso) return "—";
  const s = String(iso);
  return s.length >= 16 ? s.slice(11, 16) : "—";
}

function trackClockParts() {
  const now = new Date();
  return { time: TRACK_TIME_FMT.format(now), date: TRACK_DATE_FMT.format(now) };
}

function tickTrackClock() {
  const timeEl = $("trackLocalTime");
  const dateEl = $("trackLocalDate");
  if (!timeEl && !dateEl) return;
  const p = trackClockParts();
  if (timeEl) timeEl.textContent = p.time;
  if (dateEl) dateEl.textContent = p.date;
}

function readWeatherCache() {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (!j || j.track !== TRACK.name || typeof j.temp !== "number" || !isFinite(j.temp)) return null;
    if (!Array.isArray(j.nextHours)) j.nextHours = [];
    return j;
  } catch (e) {
    return null;
  }
}

function fetchWeather(force) {
  if (weatherInFlight) return weatherInFlight;
  const now = Date.now();
  if (!force) {
    if (weatherError) {
      if (now - weatherLastAttempt < WEATHER_RETRY_MS) return Promise.resolve();
    } else if (weatherData && now - weatherLastAttempt < WEATHER_TTL_MS) {
      return Promise.resolve();
    }
  }
  weatherLastAttempt = now;
  weatherLoading = true;
  weatherInFlight = (async () => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 9000) : null;
    try {
      const res = await fetch(WEATHER_URL, { signal: ctrl ? ctrl.signal : undefined, cache: "no-store" });
      if (!res.ok) throw new Error("Weather request failed (" + res.status + ")");
      const j = await res.json();
      const cur = j && j.current;
      if (!cur || typeof cur.temperature_2m !== "number") throw new Error("Invalid weather response");
      const hourly = j.hourly || {};
      const daily = j.daily || {};
      const times = Array.isArray(hourly.time) ? hourly.time : [];
      const nowHour = String(cur.time || "").slice(0, 13) + ":00";
      let start = times.findIndex(t => t >= nowHour);
      if (start < 0) start = 0;
      const nextHours = times.slice(start, start + 6).map((t, offset) => {
        const i = start + offset;
        return {
          time: t,
          temp: hourly.temperature_2m && hourly.temperature_2m[i] != null ? hourly.temperature_2m[i] : null,
          code: hourly.weather_code && hourly.weather_code[i] != null ? hourly.weather_code[i] : 0,
          rain: hourly.precipitation_probability && hourly.precipitation_probability[i] != null ? hourly.precipitation_probability[i] : null,
        };
      });
      weatherData = {
        track: TRACK.name,
        temp: cur.temperature_2m,
        feels: cur.apparent_temperature != null ? cur.apparent_temperature : cur.temperature_2m,
        humidity: cur.relative_humidity_2m != null ? cur.relative_humidity_2m : null,
        wind: cur.wind_speed_10m != null ? cur.wind_speed_10m : null,
        gusts: cur.wind_gusts_10m != null ? cur.wind_gusts_10m : null,
        windDir: cur.wind_direction_10m != null ? cur.wind_direction_10m : null,
        code: cur.weather_code != null ? cur.weather_code : 0,
        isDay: cur.is_day != null ? cur.is_day : 1,
        cloud: cur.cloud_cover != null ? cur.cloud_cover : null,
        precip: cur.precipitation != null ? cur.precipitation : null,
        rain: cur.rain != null ? cur.rain : null,
        obsTime: cur.time || "",
        high: daily.temperature_2m_max && daily.temperature_2m_max[0] != null ? daily.temperature_2m_max[0] : null,
        low: daily.temperature_2m_min && daily.temperature_2m_min[0] != null ? daily.temperature_2m_min[0] : null,
        sunrise: daily.sunrise && daily.sunrise[0] ? daily.sunrise[0] : null,
        sunset: daily.sunset && daily.sunset[0] ? daily.sunset[0] : null,
        nextHours,
        fetchedAt: Date.now(),
      };
      weatherError = false;
      try { localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(weatherData)); } catch (e) {}
    } catch (e) {
      weatherError = true;
    } finally {
      weatherLoading = false;
      if (timer) clearTimeout(timer);
      weatherInFlight = null;
    }
  })();
  return weatherInFlight;
}

async function refreshWeather() {
  await fetchWeather(true);
  refreshAll();
  if (weatherError) showToast(weatherData ? "Weather refresh failed — showing cached data" : "Weather refresh failed — check connection");
  else showToast("Live track conditions updated");
}

function weatherAgeText(ts) {
  if (!ts) return "";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 1) return "Updated just now";
  if (mins === 1) return "Updated 1 min ago";
  if (mins < 60) return `Updated ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Updated ${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.floor(hrs / 24);
  return `Updated ${days} day${days === 1 ? "" : "s"} ago`;
}

function weatherCodeInfo(code) {
  code = Number(code);
  if (code === 0) return { label: "Clear Sky", short: "Clear", kind: "clear" };
  if (code === 1) return { label: "Mainly Clear", short: "Mostly Clear", kind: "partly" };
  if (code === 2) return { label: "Partly Cloudy", short: "Partly Cloudy", kind: "partly" };
  if (code === 3) return { label: "Overcast", short: "Overcast", kind: "cloud" };
  if (code === 45 || code === 48) return { label: "Fog", short: "Foggy", kind: "fog" };
  if (code === 51 || code === 53 || code === 55) return { label: "Drizzle", short: "Drizzle", kind: "rain" };
  if (code === 56 || code === 57) return { label: "Freezing Drizzle", short: "Drizzle", kind: "rain" };
  if (code === 61) return { label: "Light Rain", short: "Rainy", kind: "rain" };
  if (code === 63) return { label: "Moderate Rain", short: "Rainy", kind: "rain" };
  if (code === 65) return { label: "Heavy Rain", short: "Rainy", kind: "rain" };
  if (code === 66 || code === 67) return { label: "Freezing Rain", short: "Rainy", kind: "rain" };
  if (code === 71 || code === 73 || code === 75 || code === 77) return { label: "Snow", short: "Snowy", kind: "snow" };
  if (code === 80) return { label: "Light Showers", short: "Showers", kind: "rain" };
  if (code === 81) return { label: "Rain Showers", short: "Showers", kind: "rain" };
  if (code === 82) return { label: "Violent Rain Showers", short: "Showers", kind: "rain" };
  if (code === 85 || code === 86) return { label: "Snow Showers", short: "Snowy", kind: "snow" };
  if (code === 95) return { label: "Thunderstorm", short: "Stormy", kind: "storm" };
  if (code === 96 || code === 99) return { label: "Thunderstorm with Hail", short: "Stormy", kind: "storm" };
  return { label: "Mixed Conditions", short: "—", kind: "cloud" };
}

function tempBand(t) {
  if (t == null || isNaN(t)) return "";
  if (t >= 38) return "SCORCHING HOT";
  if (t >= 34) return "VERY HOT";
  if (t >= 29) return "HOT";
  if (t >= 24) return "WARM";
  if (t >= 20) return "MILD";
  if (t >= 15) return "COOL";
  if (t >= 10) return "CHILLY";
  if (t >= 5) return "COLD";
  return "FREEZING";
}

// Plain-language condition: combines temperature feel with wind / rain / storm.
function trackConditionLabel(w) {
  if (!w) return "—";
  const info = weatherCodeInfo(w.code);
  const base = tempBand(w.temp);
  let mod = "";
  if (info.kind === "storm") mod = "STORMY";
  else if (info.kind === "snow") mod = "SNOWY";
  else if (info.kind === "rain") mod = /drizzle/i.test(info.label) ? "DRIZZLE" : "RAINY";
  else if (info.kind === "fog") mod = "FOGGY";
  else if (w.wind != null && w.wind >= 25) mod = "WINDY";
  else if (w.wind != null && w.wind >= 15) mod = "BREEZY";
  if (base && mod) return `${base} & ${mod}`;
  return base || mod || "—";
}

function conditionTone(label) {
  const s = String(label || "");
  if (/STORM|RAIN|SNOW|DRIZZLE/.test(s)) return { text: "text-sky-300", border: "border-sky-500/40" };
  if (/HOT/.test(s)) return { text: "text-orange-400", border: "border-orange-500/40" };
  if (/COLD|FREEZING|CHILLY/.test(s)) return { text: "text-sky-300", border: "border-sky-500/40" };
  if (/WINDY|BREEZY/.test(s)) return { text: "text-teal-300", border: "border-teal-500/40" };
  return { text: "text-mxBlue-bright", border: "border-mxBlue/40" };
}

function windDirLabel(deg) {
  if (deg == null || isNaN(deg)) return "—";
  const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return dirs[Math.round((((Number(deg) % 360) + 360) % 360) / 22.5) % 16];
}

function weatherIcon(code, isDay, cls) {
  const info = weatherCodeInfo(code);
  const open = `<svg class="${cls || "w-6 h-6"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`;
  const close = "</svg>";
  const sun = '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>';
  const moon = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
  const cloud = '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"></path>';
  const partly = '<path d="M12 2v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="M20 12h2"></path><path d="m19.07 4.93-1.41 1.41"></path><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"></path><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"></path>';
  const rain = '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path><path d="M16 14v6"></path><path d="M8 14v6"></path><path d="M12 16v6"></path>';
  const snow = '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path><path d="M8 15h.01"></path><path d="M8 19h.01"></path><path d="M12 17h.01"></path><path d="M12 21h.01"></path><path d="M16 15h.01"></path><path d="M16 19h.01"></path>';
  const storm = '<path d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973"></path><path d="m13 12-3 5h4l-3 5"></path>';
  const fog = '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path><path d="M5 18h14"></path><path d="M7 22h10"></path>';
  if (info.kind === "clear") return open + (Number(isDay) === 0 ? moon : sun) + close;
  if (info.kind === "partly") return open + partly + close;
  if (info.kind === "fog") return open + fog + close;
  if (info.kind === "rain") return open + rain + close;
  if (info.kind === "snow") return open + snow + close;
  if (info.kind === "storm") return open + storm + close;
  return open + cloud + close;
}

function renderTracks() {
  const container = $("tracksContainer");
  if (!container) return;

  // Re-render only when the weather snapshot (or its age/error state) changes.
  // The live local clock keeps ticking independently through tickTrackClock().
  const sig = [
    weatherData ? weatherData.fetchedAt : "",
    weatherError ? "err" : "",
    weatherData ? weatherAgeText(weatherData.fetchedAt) : "",
  ].join("|");
  if (container.__mxSig === sig) { tickTrackClock(); return; }
  container.__mxSig = sig;

  const w = weatherData;
  const clock = trackClockParts();
  const info = w ? weatherCodeInfo(w.code) : null;
  const cond = w ? trackConditionLabel(w) : (weatherError ? "OFFLINE" : "LOADING");
  const tone = w ? conditionTone(cond) : { text: "text-mxBlue-bright", border: "border-mxBorder" };

  const tempStr = w ? Number(w.temp).toFixed(1) : "--";
  const feelsStr = w ? Number(w.feels).toFixed(1) : "--";
  const highLow = w && w.high != null && w.low != null
    ? `High ${Number(w.high).toFixed(1)}°C / Low ${Number(w.low).toFixed(1)}°C`
    : "Today's high / low unavailable";

  const humidityStr = w && w.humidity != null ? Math.round(w.humidity) + "%" : "—";
  const windStr = w && w.wind != null ? Number(w.wind).toFixed(1) + " km/h" : "—";
  const gustStr = w && w.gusts != null ? Number(w.gusts).toFixed(1) + " km/h" : "—";
  const windDir = w ? windDirLabel(w.windDir) : "—";
  let windFeel = "Calm";
  if (w && w.wind != null) {
    windFeel = w.wind >= 40 ? "Very windy" : w.wind >= 25 ? "Windy" : w.wind >= 15 ? "Breezy" : w.wind >= 5 ? "Light breeze" : "Calm";
  }
  const windSub = w ? `From ${windDir} • ${windFeel}` : "Wind direction";
  const cloudStr = w && w.cloud != null ? Math.round(w.cloud) + "%" : "—";
  const precipStr = w && w.precip != null ? Number(w.precip).toFixed(1) + " mm" : "—";
  const sunLine = w && (w.sunrise || w.sunset)
    ? `Sunrise ${timeOfIso(w.sunrise)} • Sunset ${timeOfIso(w.sunset)}`
    : `${TRACK.location} • Live clock`;

  const statusLabel = w ? (weatherError ? "CACHED" : "LIVE WEATHER") : (weatherError ? "OFFLINE" : "LOADING");
  const statusClass = weatherError
    ? "bg-amber-500/90 text-mxBlack"
    : w ? "bg-mxRed text-white" : "bg-slate-700 text-slate-200";
  const updatedText = w ? `${weatherError ? "Cached • " : ""}${weatherAgeText(w.fetchedAt)}` : "";

  const metricTiles = [
    { label: "Humidity", value: humidityStr, sub: "Relative humidity", accent: "text-white" },
    { label: "Wind", value: windStr, sub: windSub, accent: "text-teal-300" },
    { label: "Wind Gusts", value: gustStr, sub: "Peak gust speed", accent: "text-white" },
    { label: "Cloud / Rain", value: cloudStr, sub: `${precipStr} precipitation now`, accent: "text-sky-300" },
  ];

  const hourlyHtml = w && w.nextHours && w.nextHours.length ? `
    <div class="rounded-2xl bg-mxBlack border border-mxBorder p-3.5 sm:p-5">
      <div class="flex items-center justify-between gap-3 mb-3">
        <span class="text-[10px] uppercase font-extrabold tracking-widest text-slate-400">Next Hours at the Track</span>
        <span class="text-[10px] text-slate-500 hidden sm:inline">Local time • Rain chance</span>
      </div>
      <div class="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-2.5">
        ${w.nextHours.map((h, i) => {
          const hourLabel = i === 0 ? "NOW" : timeOfIso(h.time);
          return `<div class="rounded-xl border ${i === 0 ? "border-mxBlue/60 bg-mxBlue/10" : "border-mxBorder bg-mxCard/70"} px-2 py-2.5 sm:py-3 text-center">
            <span class="block text-[10px] font-extrabold uppercase tracking-wider ${i === 0 ? "text-mxBlue-bright" : "text-slate-400"}">${esc(hourLabel)}</span>
            <span class="flex items-center justify-center my-2 text-slate-200">${weatherIcon(h.code, 1, "w-6 h-6")}</span>
            <span class="block font-display font-black italic text-xl leading-none text-white tabular">${h.temp != null ? Number(h.temp).toFixed(1) + "°" : "—"}</span>
            <span class="block text-[10px] font-semibold text-sky-300 mt-1.5 tabular">${h.rain != null ? Math.round(h.rain) + "% rain" : "—"}</span>
          </div>`;
        }).join("")}
      </div>
    </div>` : "";

  container.innerHTML = `
    <div class="bg-mxCard border border-mxBorder rounded-2xl shadow-2xl overflow-hidden">
      <!-- Track header -->
      <div class="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-mxBorder bg-gradient-to-r from-mxBlue/15 via-transparent to-mxRed/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <span class="w-10 h-10 rounded-xl bg-mxBlue/20 border border-mxBlue/40 text-mxBlue-bright flex items-center justify-center shrink-0">
            <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
          </span>
          <div class="min-w-0">
            <a href="${TRACK.mapsUrl}" target="_blank" rel="noopener" class="font-display font-black italic text-2xl uppercase text-white hover:text-mxBlue-bright transition-colors inline-flex items-center gap-1.5 leading-none min-h-[44px] sm:min-h-0">
              ${esc(TRACK.name)}
              <svg class="w-3.5 h-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"></path><path d="M7 7h10v10"></path></svg>
            </a>
            <p class="text-[11px] sm:text-xs text-slate-400 -mt-1 sm:mt-1">${esc(TRACK.location)} • Live weather &amp; local time</p>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded ${statusClass} text-[10px] font-extrabold uppercase tracking-wider">
            ${w && !weatherError ? '<span class="w-1.5 h-1.5 rounded-full bg-white animate-pulse-fast"></span>' : ""}${statusLabel}
          </span>
          <span class="text-[10px] font-semibold text-slate-400">${esc(updatedText)}</span>
          <button type="button" id="weatherRefreshBtn" onclick="refreshWeather()" title="Refresh live conditions" class="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg bg-mxBlack border border-mxBorder hover:border-mxBlue active:scale-95 text-slate-300 hover:text-white text-[11px] sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-[10px] font-extrabold uppercase tracking-wider transition-all cursor-pointer">
            <svg class="w-3.5 h-3.5 sm:w-3 sm:h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path></svg>
            Refresh
          </button>
        </div>
      </div>

      <div class="p-4 sm:p-6 space-y-4 sm:space-y-5">
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
          <!-- Temperature & Condition -->
          <div class="lg:col-span-2 relative overflow-hidden rounded-2xl border ${tone.border} bg-gradient-to-br from-slate-900 via-mxCard to-mxBlack p-4 sm:p-6">
            <div class="relative z-10 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 sm:gap-5">
              <div>
                <span class="text-[10px] uppercase font-extrabold tracking-widest text-slate-400">Current Temperature</span>
                <div class="mt-2 flex items-start gap-1">
                  <span class="font-display font-black italic text-6xl sm:text-7xl leading-[0.9] text-white tabular">${tempStr}</span>
                  <span class="font-display font-black italic text-2xl sm:text-3xl ${tone.text} mt-1">°C</span>
                </div>
                <p class="text-xs font-semibold text-slate-400 mt-3">
                  Feels like <strong class="text-white">${feelsStr}°C</strong>${w ? ` • ${esc(highLow)}` : ""}
                </p>
              </div>
              <div class="flex flex-col items-start sm:items-end gap-2 shrink-0">
                <span class="text-[10px] uppercase font-extrabold tracking-widest text-slate-400">Condition</span>
                <div class="flex items-center gap-2.5">
                  ${w ? weatherIcon(w.code, w.isDay, "w-10 h-10 sm:w-11 sm:h-11 " + tone.text) : '<span class="w-10 h-10 sm:w-11 sm:h-11 rounded-full border-2 border-dashed border-slate-700"></span>'}
                  <span class="font-display font-black italic text-2xl sm:text-3xl leading-none uppercase ${tone.text}">${esc(cond)}</span>
                </div>
                <span class="text-xs font-semibold text-slate-300">${w ? esc(info.label) : (weatherError ? "Weather service unreachable" : "Loading live conditions…")}</span>
              </div>
            </div>
          </div>

          <!-- Local Time at the track -->
          <div class="rounded-2xl border border-mxBorder bg-mxBlack p-4 sm:p-6 flex flex-col justify-between">
            <span class="text-[10px] uppercase font-extrabold tracking-widest text-slate-400 flex items-center justify-between gap-2">
              <span>Local Time</span>
              <span class="text-mxBlue-bright">${TRACK.utcOffset}</span>
            </span>
            <div class="my-3">
              <div id="trackLocalTime" class="font-display font-black italic text-5xl sm:text-6xl leading-none text-white tabular tracking-tight">${esc(clock.time)}</div>
              <div id="trackLocalDate" class="text-xs font-semibold text-slate-300 mt-2">${esc(clock.date)}</div>
            </div>
            <p class="text-[11px] text-slate-500">${esc(sunLine)}</p>
          </div>
        </div>

        <!-- Supporting conditions -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          ${metricTiles.map(t => `
            <div class="p-3.5 sm:p-4 rounded-xl bg-mxBlack border border-mxBorder">
              <span class="text-slate-400 block text-[10px] uppercase font-extrabold tracking-widest">${esc(t.label)}</span>
              <strong class="block ${t.accent} font-display font-black italic text-2xl sm:text-3xl leading-none mt-1.5 tabular">${esc(t.value)}</strong>
              <span class="block text-[10px] sm:text-[11px] text-slate-500 font-semibold mt-1.5">${esc(t.sub)}</span>
            </div>`).join("")}
        </div>

        ${hourlyHtml}

        ${!w ? `
        <div class="rounded-2xl border ${weatherError ? "border-amber-500/40 bg-amber-500/10" : "border-mxBorder bg-mxBlack"} p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            ${weatherError
              ? '<span class="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center justify-center shrink-0"><svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"></path><path d="M12 17h.01"></path><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path></svg></span>'
              : '<span class="w-9 h-9 rounded-xl bg-mxBlue/15 border border-mxBlue/40 text-mxBlue-bright flex items-center justify-center shrink-0"><svg class="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg></span>'}
            <div>
              <p class="font-display font-black italic text-lg uppercase text-white leading-none">${weatherError ? "Live conditions unavailable" : "Loading live conditions"}</p>
              <p class="text-xs text-slate-400 mt-1">${weatherError ? "Could not reach the live weather service. It retries automatically, or tap Refresh." : "Fetching temperature, wind and sky conditions for Prasit MX Track."}</p>
            </div>
          </div>
          <button type="button" onclick="refreshWeather()" class="min-h-[44px] px-5 py-2 rounded-lg bg-mxBlue hover:bg-mxBlue-bright active:scale-95 text-white text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer shrink-0">${weatherError ? "Try Again" : "Refresh"}</button>
        </div>` : ""}

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[10px] text-slate-500 pt-1">
          <span>Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener" class="inline-flex items-center min-h-[44px] sm:min-h-0 -my-2 sm:my-0 px-0.5 text-slate-400 hover:text-mxBlue-bright underline underline-offset-2">Open-Meteo.com</a> • Refreshes every 5 minutes</span>
          <span>${w && w.obsTime ? `Data time: ${esc(String(w.obsTime).replace("T", " "))} local` : ""}</span>
        </div>
      </div>
    </div>
  `;
}

/* ------------------------------ standings & rules ------------------------------ */

function renderSeasonStandings() {
  const year = new Date().getFullYear();
  const events = state.events || [];
  const cls = currentClass;
  const rows = classStandings(cls).slice(0, 6);

  const roundLabel = events.length === 0 ? "" : events.length === 1 ? " (Round 1)" : ` (Rounds 1–${events.length})`;
  $("seasonTitle").textContent = `${cls || "Championship"} Season Points${roundLabel}`;
  $("standingsSub").textContent = `Cumulative ${year} season points (${cls || "—"} Top 6) and official scoring format`;

  setHtmlIfChanged($("seasonHead"), `
    <tr class="bg-mxBlack/80 border-b border-mxBorder text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
      <th class="py-3 px-3 sm:px-4 text-left">Pos</th>
      <th class="py-3 px-3 sm:px-4 text-left">Rider</th>
      ${events.map((_, i) => `<th class="py-3 px-2 sm:px-3 text-right">R${i + 1}</th>`).join("")}
      <th class="py-3 px-3 sm:px-4 text-right text-white">Total</th>
    </tr>`);

  const tbody = $("seasonStandingsBody");
  if (!rows.length) {
    setHtmlIfChanged(tbody, `<tr><td colspan="${events.length + 3}" class="py-8 px-4 text-center text-slate-400 text-xs font-semibold">No finished races yet — standings will appear once results are in.</td></tr>`);
    return;
  }

  setHtmlIfChanged(tbody, rows.map(s => `
    <tr class="hover:bg-mxBlue/10 transition-colors">
      <td class="py-3 px-3 sm:px-4 font-black text-white tabular">${s.pos}</td>
      <td class="py-3 px-3 sm:px-4 whitespace-nowrap"><span class="font-display font-black italic text-lg text-mxBlue-bright mr-1.5">#${esc(s.number)}</span><span class="font-bold text-white text-[13px] sm:text-sm">${esc(s.name)}</span></td>
      ${events.map(ev => {
        const pts = eventPointsForRider(ev, s.rider.id, cls);
        return `<td class="py-3 px-2 sm:px-3 text-right whitespace-nowrap ${pts == null ? "text-slate-600" : "text-slate-300"} tabular">${pts == null ? "—" : pts}</td>`;
      }).join("")}
      <td class="py-3 px-3 sm:px-4 text-right font-display font-black text-xl sm:text-2xl text-white tabular">${s.totalPoints}</td>
    </tr>
  `).join(""));
}

function renderRules() {
  const tables = state.settings.motoPoints || [MOTO1_POINTS, MOTO2_POINTS];
  const table = (tables[1] && tables[1].length ? tables[1] : tables[0]) || MOTO2_POINTS;
  const top = table.slice(0, 6);

  const rulesIntro = 'Each championship round consists of <strong class="text-white">one or more scored motos</strong>. Points from every finished moto are added to the championship total.';
  if ($("rulesText").innerHTML !== rulesIntro) $("rulesText").innerHTML = rulesIntro;
  setHtmlIfChanged($("rulesGrid"), top.map((pts, i) => {
    const n = i + 1;
    const ord = n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";
    const valCls = n === 1 ? "text-mxBlue-bright" : n === 2 ? "text-white" : n === 3 ? "text-mxRed-bright" : "text-slate-200";
    const weight = n <= 3 ? "font-black" : "font-bold";
    return `<div class="flex justify-between gap-2 px-3 py-2.5 rounded-lg bg-mxBlack border border-mxBorder"><span class="text-slate-400 font-bold">${n}${ord} Place</span><span class="${valCls} ${weight} tabular">${pts} pts</span></div>`;
  }).join(""));
  const tieLine = 'In the event of a points tie, the rider with more <strong class="text-white">race wins</strong> takes the higher position (then more podiums).';
  if ($("tieText").innerHTML !== tieLine) $("tieText").innerHTML = tieLine;
}

/* ------------------------------ rider telemetry modal ------------------------------ */

function latestLapsForRider(riderId, cls) {
  for (let ei = state.events.length - 1; ei >= 0; ei--) {
    const races = state.events[ei].races || [];
    for (let ri = races.length - 1; ri >= 0; ri--) {
      const race = races[ri];
      if (race.className !== cls) continue;
      const laps = (race.laps && race.laps[riderId]) || [];
      if (laps.length) return { race, laps };
    }
  }
  return null;
}

function modalStanding(rider, cls) {
  const list = classStandings(cls);
  const found = list.find(s => s.rider.id === rider.id);
  if (found) return found;

  const h = heatPointsForRider(rider.id, cls);
  let best = null;
  allRaces().forEach(race => {
    if (cls && race.className !== cls) return;
    const row = raceRows(race).find(r => r.id === rider.id);
    if (row && row.best != null && (best == null || row.best < best)) best = row.best;
  });
  return {
    pos: "–", rider, number: String(rider.number == null ? "" : rider.number),
    heat1: h.heat1, heat2: h.heat2, totalPoints: 0,
    bestLap: fmt(best), bestLapSec: best == null ? Infinity : best,
    gap: "—", wins: 0, podiums: 0, races: 0,
  };
}

function openModalById(riderId, clsOverride) {
  const cls = clsOverride || currentClass;
  const rider = getRider(riderId);
  if (!rider) return;
  modalRiderId = riderId;

  const st = modalStanding(rider, cls);
  $("modalRiderNumber").textContent = `#${st.number}`;
  const posEl = $("modalPosBadge");
  posEl.textContent = st.pos === "–" ? "—" : `P${st.pos}`;
  $("modalClassBadge").innerHTML = cls ? classChip(cls) : "—";
  $("modalRiderName").textContent = rider.name || "Rider";
  const tb = [rider.team, rider.bike].filter(Boolean).join(" • ");
  $("modalTeamBike").textContent = tb || "—";

  const photo = $("modalRiderPhoto");
  if (rider.photo) {
    photo.src = rider.photo;
    photo.classList.remove("hidden");
  } else {
    photo.removeAttribute("src");
    photo.classList.add("hidden");
  }

  $("modalTotalPts").textContent = st.totalPoints;
  $("modalBestLap").textContent = st.bestLap;
  $("modalHeats").textContent = `${heatText(st.heat1)} / ${heatText(st.heat2)}`;
  $("modalGap").textContent = st.gap;

  const info = latestLapsForRider(rider.id, cls);
  $("modalLapTitle").textContent = info ? `${info.race.name} Lap Times` : "Lap Times";

  const lapsContainer = $("modalLapsList");
  let avg = null, bestLap = null, consistency = null;
  if (info && info.laps.length) {
    bestLap = Math.min.apply(null, info.laps);
    avg = info.laps.reduce((a, b) => a + b, 0) / info.laps.length;
    if (info.laps.length > 1 && avg > 0) {
      const variance = info.laps.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / info.laps.length;
      const sd = Math.sqrt(variance);
      consistency = Math.max(0, 100 - (sd / avg) * 100);
    } else {
      consistency = 100;
    }
    lapsContainer.innerHTML = info.laps.map((lap, idx) => {
      const isBest = lap === bestLap;
      return `
        <div class="p-3 bg-mxBlack ${isBest ? 'ring-1 ring-inset ring-mxBlue bg-mxBlue/15' : ''}">
          <span class="block text-[10px] font-bold uppercase tracking-wider ${isBest ? 'text-mxBlue-bright' : 'text-slate-500'}">
            Lap ${idx + 1} ${isBest ? '★ PB' : ''}
          </span>
          <span class="block font-display font-black text-lg tabular mt-0.5 ${isBest ? 'text-white' : 'text-slate-300'}">
            ${fmt(lap)}
          </span>
        </div>`;
    }).join("");
  } else {
    lapsContainer.innerHTML = '<div class="p-4 bg-mxBlack col-span-full text-xs text-slate-400 font-medium">No lap times recorded for this rider yet.</div>';
  }

  $("modalAvgSpeed").textContent = info ? fmt(avg) : "—";
  let pct = 0;
  if (info && bestLap) pct = Math.min(100, Math.max(40, (bestLap / avg) * 100));
  $("modalSpeedBar").style.width = `${pct}%`;
  $("modalConsistency").textContent = info ? `${consistency.toFixed(1)}%` : "—";
  $("modalWins").textContent = st.wins;

  const modal = $("riderModal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  document.body.style.overflow = "hidden";
}

function closeModal() {
  const modal = $("riderModal");
  if (!modal) return;
  if (modal.classList.contains("hidden") && !modal.classList.contains("flex")) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  document.body.style.overflow = "";
  modalRiderId = null;
}

/* ------------------------------ sync + toast ------------------------------ */

function showToast(msg) {
  const toast = $("toast");
  $("toastText").textContent = msg;
  toast.classList.remove("hidden");
  toast.classList.add("flex");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toast.classList.add("hidden");
    toast.classList.remove("flex");
  }, 2400);
}

async function syncTiming() {
  const icon = $("refreshIcon");
  icon.classList.add("animate-spin");
  const started = Date.now();
  const weatherPromise = fetchWeather(true);
  await fetchCloud();
  refreshAll();
  weatherPromise.then(() => { if (currentView === "tracks") refreshAll(); });
  const wait = Math.max(0, 600 - (Date.now() - started));
  setTimeout(() => {
    icon.classList.remove("animate-spin");
    showToast(cloudError
      ? "Sync failed — showing cached data"
      : `${currentClass || "League"} live timing synchronized`);
  }, wait);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
}

/* ------------------------------ refresh loop ------------------------------ */

function renderCurrentView() {
  if (currentView === "leaderboard") renderAll();
  else if (currentView === "schedule") renderSchedule();
  else if (currentView === "riders") renderRidersDirectory(riderFilter);
  else if (currentView === "tracks") renderTracks();
  else if (currentView === "standings") { renderSeasonStandings(); renderRules(); }
}

function refreshAll() {
  const next = resolveState();
  state = next.state;
  ensureClasses();
  updateHeader();
  renderCurrentView();
}

function setupEventListeners() {
  const searchInput = $("searchInput");
  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    $("clearSearchBtn").classList.toggle("hidden", !searchQuery);
    renderTable();
  });

  // Close modal on backdrop click or Escape key; F toggles fullscreen.
  $("riderModal").addEventListener("click", (e) => {
    if (e.target.id === "riderModal") closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const modal = $("riderModal");
      if (modal && !modal.classList.contains("hidden")) { closeModal(); return; }
      const overlay = $("mobileMenuOverlay");
      if (overlay && !overlay.classList.contains("hidden")) { toggleMobileMenu(false); return; }
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      return;
    }
    if (e.key === "f" || e.key === "F") {
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      toggleFullscreen();
    }
  });
}

function init() {
  setupEventListeners();
  weatherData = readWeatherCache();
  refreshAll();
  tickClock();
  setInterval(tickClock, 1000);
  setInterval(refreshAll, 1500);
  fetchCloud().then(refreshAll);
  setInterval(fetchCloud, 2000);
  fetchWeather().then(refreshAll);
  setInterval(() => { fetchWeather().then(refreshAll); }, 60000);
}

init();
