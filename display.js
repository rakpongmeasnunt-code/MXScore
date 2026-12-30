/* ==========================================================================
   MXScore — public display page logic
   Reads the shared league (Supabase lap_get) + this device's local MXScore
   state, then renders the racing leaderboard page.
   ========================================================================== */

"use strict";

const $ = (id) => document.getElementById(id);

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
  $("leagueTitle").innerHTML = titleHtml;
  $("mobileLeagueTitle").innerHTML = titleHtml;
  document.title = `${name} — Live Leaderboard`;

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
  $("headerRiders").textContent = `${activeRiders} ACTIVE`;

  $("mobileLiveLine").innerHTML = liveRace
    ? `<span class="font-bold text-white">Round ${evIdx + 1} Live</span> • ${esc(ev ? ev.name : liveRace.name)}`
    : (ev
      ? `<span class="font-bold text-white">${esc(ev.name)}</span> • ${esc(prettyDate(ev.date) || "Season " + new Date().getFullYear())}`
      : `<span class="font-bold text-white">No events yet</span>`);

  const year = new Date().getFullYear();
  $("footerCopy").innerHTML = `© ${year} <span class="text-white">${esc(name.toUpperCase())}</span> • Official Live Timing`;
  $("footerNote").textContent = "Live timing data • Updated automatically";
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

  // Update Mobile Nav active states
  document.querySelectorAll(".nav-btn-mobile").forEach(btn => {
    const active = btn.dataset.nav === viewId;
    btn.className = active
      ? 'nav-btn-mobile w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer bg-mxBlue text-white shadow-md shadow-mxBlue/30'
      : 'nav-btn-mobile w-full flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer text-slate-300 hover:text-white hover:bg-slate-800';
  });

  renderCurrentView();
  window.scrollTo({ top: 0, behavior: "smooth" });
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

function renderClassTabs(classes) {
  const wrap = $("classTabs");
  if (!wrap) return;
  wrap.innerHTML = classes.map(cls => {
    const active = cls === currentClass;
    const clsName = active
      ? 'tab-btn px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer bg-mxBlue text-white shadow-lg shadow-mxBlue/30'
      : 'tab-btn px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 border border-mxBorder';
    return `<button type="button" data-class="${esc(cls)}" onclick="selectClass(this.dataset.class)" class="${clsName}">${classChip(cls)}</button>`;
  }).join("");
}

function updateTabStyles() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    const isActive = btn.dataset.class === currentClass;
    if (isActive) {
      btn.className = 'tab-btn px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer bg-mxBlue text-white shadow-lg shadow-mxBlue/30';
    } else {
      btn.className = 'tab-btn px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition-all whitespace-nowrap cursor-pointer bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 border border-mxBorder';
    }
  });
  const label = $("podiumClassLabel");
  if (label) {
    label.innerHTML = currentClass
      ? `<span class="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle" style="background:${safeColor(classColor(currentClass))}"></span>${esc(currentClass)} Class`
      : "No Class";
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
    container.innerHTML = `
      <div class="p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No podium yet</p>
        <p class="text-slate-400 text-xs mt-1">Finish a race to crown the top five riders.</p>
      </div>`;
    return;
  }

  // Top 3: reorder visually on desktop [P2, P1, P3] and keep the large showcase cards.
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
      <button onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="text-left group relative rounded-2xl p-5 sm:p-6 transition-all duration-200 hover:scale-[1.015] cursor-pointer overflow-hidden ${borderClass}">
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
      <button onclick="openModalById(this.dataset.riderId)" data-rider-id="${esc(rider.rider.id)}" class="text-left group relative w-full rounded-2xl p-4 sm:p-5 transition-all duration-200 hover:scale-[1.015] cursor-pointer overflow-hidden ${borderClass}">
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

  container.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5 items-stretch">${topCards}</div>${extraWrap}`;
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

  if (riders.length === 0) {
    tbody.innerHTML = "";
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

  tbody.innerHTML = riders.map((rider) => {
    const posBadge = rider.pos === 1
      ? 'bg-mxBlue text-white font-black shadow shadow-mxBlue/40'
      : rider.pos === 2
        ? 'bg-white text-mxBlack font-black'
        : rider.pos === 3
          ? 'bg-mxRed text-white font-black'
          : 'bg-slate-800 text-slate-300 font-bold';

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
    container.innerHTML = `
      <div class="md:col-span-2 p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No events yet</p>
        <p class="text-slate-400 text-xs mt-1">Create an event and races in the scorer app and they will appear here.</p>
      </div>`;
    return;
  }

  container.innerHTML = events.map((ev, idx) => {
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
      <div class="p-5 rounded-2xl bg-mxCard border ${liveRace ? 'border-2 border-mxBlue shadow-xl shadow-mxBlue/20' : 'border-mxBorder'} flex flex-col justify-between gap-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <span class="text-[11px] font-extrabold uppercase tracking-widest text-mxBlue-bright">Round ${idx + 1} • ${esc(prettyDate(ev.date) || "Date TBD")}</span>
            <h3 class="font-display font-black italic text-2xl text-white mt-0.5">${esc(ev.name || `Round ${idx + 1}`)}</h3>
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
}

/* ------------------------------ riders directory ------------------------------ */

function renderRiderFilters(classes) {
  const wrap = $("riderFilters");
  if (!wrap) return;
  const list = ["ALL"].concat(classes || displayClasses());
  wrap.innerHTML = list.map(c => {
    const active = c === riderFilter;
    const clsName = active
      ? 'rfilter-btn px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase bg-mxBlue text-white cursor-pointer whitespace-nowrap'
      : 'rfilter-btn px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase bg-mxCard text-slate-300 border border-mxBorder hover:text-white cursor-pointer whitespace-nowrap';
    const label = c === "ALL" ? "All" : c;
    return `<button type="button" onclick="renderRidersDirectory(this.dataset.rfilter)" data-rfilter="${esc(c)}" class="${clsName}">${esc(label)}</button>`;
  }).join("");
}

function updateRiderFilterStyles() {
  document.querySelectorAll(".rfilter-btn").forEach(btn => {
    const active = btn.dataset.rfilter === riderFilter;
    btn.className = active
      ? 'rfilter-btn px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase bg-mxBlue text-white cursor-pointer whitespace-nowrap'
      : 'rfilter-btn px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase bg-mxCard text-slate-300 border border-mxBorder hover:text-white cursor-pointer whitespace-nowrap';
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
    container.innerHTML = `
      <div class="sm:col-span-2 lg:col-span-3 p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No riders yet</p>
        <p class="text-slate-400 text-xs mt-1">Add riders in the scorer app and they will appear here.</p>
      </div>`;
    return;
  }

  container.innerHTML = list.map(r => `
    <button onclick="openModalFromDirectory(this.dataset.riderId, this.dataset.cls)" data-rider-id="${esc(r.id)}" data-cls="${esc(r.raceClass)}" class="text-left group p-5 rounded-2xl bg-mxCard border border-mxBorder hover:border-mxBlue transition-all cursor-pointer flex items-center justify-between gap-4">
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
        <div class="font-display font-black italic text-4xl text-white/90 group-hover:text-mxBlue-bright tabular">#${esc(r.number)}</div>
      </div>
    </button>
  `).join("");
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

/* ------------------------------ tracks & records ------------------------------ */

function renderTracks() {
  const container = $("tracksContainer");
  if (!container) return;
  const classes = displayClasses();

  if (!classes.length) {
    container.innerHTML = `
      <div class="md:col-span-2 p-10 rounded-2xl bg-mxCard border border-dashed border-mxBorder text-center">
        <p class="font-display font-black italic text-2xl uppercase text-white">No records yet</p>
        <p class="text-slate-400 text-xs mt-1">Add classes, riders and races in the scorer app and class records will appear here.</p>
      </div>`;
    return;
  }

  container.innerHTML = classes.map(cls => {
    const riders = state.riders.filter(r => r.klass === cls);
    const races = allRaces().filter(r => r.className === cls);
    const finishedCount = races.filter(r => r.status === "finished").length;
    let best = null, bestRider = null;
    races.forEach(race => {
      raceRows(race).forEach(row => {
        if (row.best != null && (best == null || row.best < best)) { best = row.best; bestRider = row.rider; }
      });
    });
    const standings = computeStandings(cls);
    const leader = standings[0];
    const status = races.length && finishedCount === races.length ? "COMPLETED" : races.length ? "IN PROGRESS" : "SCHEDULED";
    return `
      <div class="p-5 rounded-2xl bg-mxCard border border-mxBorder space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <span class="text-[11px] font-extrabold uppercase tracking-widest text-mxBlue-bright">${riders.length} Rider${riders.length === 1 ? "" : "s"} • ${races.length} Race${races.length === 1 ? "" : "s"}</span>
            <h3 class="font-display font-black italic text-2xl text-white mt-0.5">${classChip(cls)}</h3>
          </div>
          <span class="px-2.5 py-1 rounded bg-mxBlack border border-mxBorder text-[10px] font-extrabold uppercase tracking-wider text-slate-300 shrink-0">${status}</span>
        </div>
        <div class="grid grid-cols-2 gap-3 text-xs">
          <div class="p-3 rounded-xl bg-mxBlack border border-mxBorder">
            <span class="text-slate-400 block text-[10px] uppercase font-bold">Lap Record</span>
            <strong class="text-mxBlue-bright text-sm tabular">${best != null ? fmt(best) : "—"}</strong>
            <span class="block text-[10px] text-slate-500">${bestRider ? esc(bestRider.name) + " (#" + esc(bestRider.number) + ")" : "No laps yet"}</span>
          </div>
          <div class="p-3 rounded-xl bg-mxBlack border border-mxBorder">
            <span class="text-slate-400 block text-[10px] uppercase font-bold">Championship Leader</span>
            <strong class="text-white text-sm">${leader ? esc(leader.rider.name) : "—"}</strong>
            <span class="block text-[10px] text-slate-500">${leader ? leader.points + " pts" : "No results yet"}</span>
          </div>
          <div class="p-3 rounded-xl bg-mxBlack border border-mxBorder">
            <span class="text-slate-400 block text-[10px] uppercase font-bold">Riders</span>
            <strong class="text-white text-sm tabular">${riders.length} entered</strong>
          </div>
          <div class="p-3 rounded-xl bg-mxBlack border border-mxBorder">
            <span class="text-slate-400 block text-[10px] uppercase font-bold">Races</span>
            <strong class="text-white text-sm tabular">${finishedCount} / ${races.length} finished</strong>
          </div>
        </div>
      </div>
    `;
  }).join("");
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

  $("seasonHead").innerHTML = `
    <tr class="bg-mxBlack/80 border-b border-mxBorder text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
      <th class="py-3 px-4">Pos</th>
      <th class="py-3 px-4">Rider</th>
      ${events.map((_, i) => `<th class="py-3 px-3 text-right">R${i + 1}</th>`).join("")}
      <th class="py-3 px-4 text-right text-white">Total</th>
    </tr>`;

  const tbody = $("seasonStandingsBody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${events.length + 3}" class="py-8 px-4 text-center text-slate-400 text-xs font-semibold">No finished races yet — standings will appear once results are in.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map(s => `
    <tr class="hover:bg-mxBlue/10 transition-colors">
      <td class="py-3 px-4 font-black text-white tabular">${s.pos}</td>
      <td class="py-3 px-4"><span class="font-display font-black italic text-lg text-mxBlue-bright mr-2">#${esc(s.number)}</span><span class="font-bold text-white">${esc(s.name)}</span></td>
      ${events.map(ev => {
        const pts = eventPointsForRider(ev, s.rider.id, cls);
        return `<td class="py-3 px-3 text-right ${pts == null ? "text-slate-600" : "text-slate-300"} tabular">${pts == null ? "—" : pts}</td>`;
      }).join("")}
      <td class="py-3 px-4 text-right font-display font-black text-2xl text-white tabular">${s.totalPoints}</td>
    </tr>
  `).join("");
}

function renderRules() {
  const tables = state.settings.motoPoints || [MOTO1_POINTS, MOTO2_POINTS];
  const table = (tables[1] && tables[1].length ? tables[1] : tables[0]) || MOTO2_POINTS;
  const top = table.slice(0, 6);

  $("rulesText").innerHTML = 'Each championship round consists of <strong class="text-white">one or more scored motos</strong>. Points from every finished moto are added to the championship total.';
  $("rulesGrid").innerHTML = top.map((pts, i) => {
    const n = i + 1;
    const ord = n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";
    const valCls = n === 1 ? "text-mxBlue-bright" : n === 2 ? "text-white" : n === 3 ? "text-mxRed-bright" : "text-slate-200";
    const weight = n <= 3 ? "font-black" : "font-bold";
    return `<div class="flex justify-between px-3 py-2 rounded-lg bg-mxBlack border border-mxBorder"><span class="text-slate-400 font-bold">${n}${ord} Place</span><span class="${valCls} ${weight} tabular">${pts} pts</span></div>`;
  }).join("");
  $("tieText").innerHTML = 'In the event of a points tie, the rider with more <strong class="text-white">race wins</strong> takes the higher position (then more podiums).';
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
  await fetchCloud();
  refreshAll();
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
  refreshAll();
  tickClock();
  setInterval(tickClock, 1000);
  setInterval(refreshAll, 1500);
  fetchCloud().then(refreshAll);
  setInterval(fetchCloud, 2000);
}

init();
