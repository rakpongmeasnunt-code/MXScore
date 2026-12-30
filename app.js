/* ==========================================================================
   MXScore — application logic
   Offline-first motocross lap recorder + league leaderboard.
   ========================================================================== */

"use strict";

/* ------------------------------- helpers ------------------------------- */

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const LS_KEY = "mxscore.v1";

function uid(prefix) {
  return (prefix || "id") + "_" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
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

function fmtShort(ms) {
  if (ms == null || isNaN(ms)) return "—";
  return fmt(ms);
}

function parseTime(str) {
  str = String(str == null ? "" : str).trim().replace(",", ".");
  if (!str) return null;
  const parts = str.split(":");
  if (parts.length > 3) return null;
  let ms = 0;
  if (parts.length === 1) {
    const sec = parseFloat(parts[0]);
    if (isNaN(sec) || sec < 0) return null;
    ms = Math.round(sec * 1000);
  } else {
    const sec = parseFloat(parts[parts.length - 1]);
    if (isNaN(sec) || sec < 0) return null;
    ms = Math.round(sec * 1000);
    let mult = 60;
    for (let i = parts.length - 2; i >= 0; i--) {
      const v = parseInt(parts[i], 10);
      if (isNaN(v) || v < 0) return null;
      ms += v * mult * 1000;
      mult *= 60;
    }
  }
  return ms;
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function toast(msg, type) {
  const el = document.createElement("div");
  el.className = "toast " + (type || "");
  el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; el.style.transition = "opacity .3s"; setTimeout(() => el.remove(), 300); }, 2600);
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function prettyDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/* ------------------------------ colour helpers ------------------------------ */

const BIKE_COLORS = {
  "Yamaha": "#2563eb",
  "Honda": "#dc2626",
  "KTM": "#f97316",
  "Kawasaki": "#22c55e",
  "Husqvarna": "#f1f5f9",
};
const BIKE_BRANDS = Object.keys(BIKE_COLORS);

const CLASS_PALETTE = ["#f97316", "#2563eb", "#dc2626", "#22c55e", "#a855f7", "#06b6d4", "#eab308", "#ec4899", "#14b8a6", "#f43f5e"];

function contrastText(hex) {
  hex = String(hex || "").replace("#", "");
  if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return "#fff";
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#0f172a" : "#fff";
}

function classColor(name) {
  if (!name) return "#64748b";
  const map = state.settings.classColors || {};
  if (map[name]) return map[name];
  const classes = state.settings.classes || [];
  const idx = classes.indexOf(name);
  return idx < 0 ? "#64748b" : CLASS_PALETTE[idx % CLASS_PALETTE.length];
}

/* ------------------------------ modal ------------------------------ */

function openModal(html) {
  $("#modalRoot").hidden = false;
  $("#modalBox").innerHTML = html;
}
function closeModal() {
  $("#modalRoot").hidden = true;
  $("#modalBox").innerHTML = "";
}

/* ------------------------------ state ------------------------------ */

const MOTO1_POINTS = [20, 17, 15, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const MOTO2_POINTS = [25, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

// Shared league (Supabase). The anon key is publishable and safe to include.
// syncKey is left blank so the public site is READ-ONLY; the scorer enters the
// key in Settings → Shared league to unlock writing.
const CLOUD_CONFIG = {
  url: "https://ekpggtabffphfsxnbyak.supabase.co",
  anonKey: "sb_publishable_9LjSdKB_mmjced4GhO7aJA_uQTC_xvY",
  leagueCode: "mxscore",
  syncKey: "",
};

function seedState() {
  return {
    settings: {
      leagueName: "Spring Series",
      motoPoints: [MOTO1_POINTS.slice(), MOTO2_POINTS.slice()],
      classes: ["Pro 250", "Semi Pro", "Pro 450", "Open"],
      classColors: {},
      defaultLaps: 5,
      pin: "1234",
      requirePin: true,
      theme: "light",
      cloud: Object.assign({}, CLOUD_CONFIG),
    },
    riders: [],
    events: [],
  };
}

let state = null;

function ensureState(s) {
  s.settings = s.settings || {};
  if (!Array.isArray(s.settings.motoPoints) || s.settings.motoPoints.length < 2) {
    // Migrate the old single points table (if any) into Moto 1, and add Moto 2.
    const old = Array.isArray(s.settings.points) && s.settings.points.length ? s.settings.points : MOTO1_POINTS;
    s.settings.motoPoints = [old.slice(), MOTO2_POINTS.slice()];
  }
  s.settings.classes = Array.isArray(s.settings.classes) ? s.settings.classes : [];
  s.settings.defaultLaps = s.settings.defaultLaps || 5;
  s.settings.pin = s.settings.pin || "1234";
  s.settings.requirePin = s.settings.requirePin !== false;
  s.settings.theme = s.settings.theme || "light";
  s.settings.leagueName = s.settings.leagueName || "Motocross League";
  s.settings.cloud = (s.settings.cloud && s.settings.cloud.url) ? s.settings.cloud : Object.assign({}, CLOUD_CONFIG);
  s.settings.classColors = s.settings.classColors || {};
  s.riders = Array.isArray(s.riders) ? s.riders : [];
  s.events = Array.isArray(s.events) ? s.events : [];
  s.events.forEach(ev => {
    ev.races = Array.isArray(ev.races) ? ev.races : [];
    ev.races.forEach(r => { r.entries = r.entries || []; r.laps = r.laps || {}; r.overrides = r.overrides || {}; r.moto = r.moto || 1; });
  });
  return s;
}

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) { state = ensureState(JSON.parse(raw)); return; }
  } catch (e) { console.warn("load failed", e); }
  state = seedState();
  save();
}

function persistLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch (e) { toast("Could not save — storage may be full or blocked.", "error"); }
}

function save() {
  persistLocal();
  queuePush();
}

function getRider(id) { return state.riders.find(r => r.id === id); }
function allRaces() { const out = []; state.events.forEach(ev => (ev.races || []).forEach(r => out.push(r))); return out; }
function findEvent(evId) { return state.events.find(e => e.id === evId); }
function findRace(raceId) { return allRaces().find(r => r.id === raceId); }

function availableClasses() {
  const set = new Set(state.settings.classes || []);
  allRaces().forEach(r => { if (r.className) set.add(r.className); });
  state.riders.forEach(r => { if (r.klass) set.add(r.klass); });
  return Array.from(set);
}
function classOptions(selected) {
  return availableClasses().map(c => `<option value="${esc(c)}"${c === selected ? " selected" : ""}>${esc(c)}</option>`).join("");
}

/* ------------------------------ results ------------------------------ */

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

/* ------------------------------ login ------------------------------ */

let pinEntry = "";

function renderPinDots() {
  $$("#pinDots span").forEach((s, i) => s.classList.toggle("filled", i < pinEntry.length));
}

function loginKey(key) {
  if (key === "clear") { pinEntry = ""; $("#pinError").textContent = ""; }
  else if (key === "back") { pinEntry = pinEntry.slice(0, -1); $("#pinError").textContent = ""; }
  else if (/^\d$/.test(key)) {
    if (pinEntry.length < 4) pinEntry += key;
    if (pinEntry.length === 4) {
      if (pinEntry === state.settings.pin) { enterApp(); return; }
      $("#pinError").textContent = "Incorrect PIN. Try again.";
      pinEntry = "";
    }
  }
  renderPinDots();
}

function enterApp() {
  $("#loginScreen").hidden = true;
  $("#app").hidden = false;
  $("#loginStoreName").textContent = state.settings.leagueName || "MXScore";
  $("#loginStoreBadge").textContent = (state.settings.leagueName || "M").charAt(0).toUpperCase();
  showView("leaderboard");
}

function signOut() {
  $("#app").hidden = true;
  $("#loginScreen").hidden = false;
  pinEntry = "";
  renderPinDots();
  $("#pinError").textContent = "";
  stopRaceClock();
}

/* ------------------------------ navigation ------------------------------ */

let currentView = "leaderboard";
let lbClass = "All";

const TITLES = {
  leaderboard: ["Leaderboard", "Championship standings"],
  riders: ["Riders", "Registered riders"],
  races: ["Races", "Events & motos"],
  settings: ["Settings", "League, points & data"],
};

function showView(name) {
  currentView = name;
  $$(".view").forEach(s => { s.hidden = s.dataset.view !== name; });
  $$(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.nav === (name === "race" ? "races" : name)));
  if (name === "race") { $("#pageTitle").textContent = "Race"; $("#pageSubtitle").textContent = "Live timing & results"; }
  else { $("#pageTitle").textContent = TITLES[name][0]; $("#pageSubtitle").textContent = TITLES[name][1]; }
  $("#leagueLabel").textContent = state.settings.leagueName || "Motocross League";

  if (name === "leaderboard") renderLeaderboard();
  else if (name === "riders") renderRiders();
  else if (name === "races") { stopRaceClock(); renderRaces(); }
  else if (name === "settings") renderSettings();
}

/* ------------------------------ leaderboard ------------------------------ */

function renderLeaderboard() {
  const races = allRaces();
  const finished = races.filter(r => r.status === "finished").length;
  const activeRiders = state.riders.filter(r => r.active).length;
  const classes = availableClasses();
  const overall = computeStandings("All");
  const overallLeader = overall[0];

  const chips = ['<button class="chip' + (lbClass === "All" ? " active" : "") + '" data-action="lb-class" data-value="All">All classes</button>']
    .concat(classes.map(c => '<button class="chip' + (lbClass === c ? " active" : "") + '" data-action="lb-class" data-value="' + esc(c) + '">' + esc(c) + "</button>"))
    .join("");

  const showClasses = lbClass === "All" ? classes : [lbClass];
  const blocks = showClasses.map(c => {
    const s = computeStandings(c);
    return s.length ? classBlockHtml(c, s) : "";
  }).join("");

  $("#leaderboardPage").innerHTML = `
    <div class="lb-hero">
      <div class="lb-checker" aria-hidden="true"></div>
      <div class="lb-hero-inner">
        <div class="lb-hero-main">
          <p class="lb-eyebrow">🏁 ${esc(state.settings.leagueName)}</p>
          <h2>Championship Standings</h2>
          <p class="lb-sub">${finished} race${finished === 1 ? "" : "s"} finished · ${activeRiders} rider${activeRiders === 1 ? "" : "s"}</p>
        </div>
        <div class="lb-hero-side">
          <div class="lb-champ">
            <span class="lb-champ-label">Points leader</span>
            ${overallLeader
              ? `<span class="lb-champ-name">${esc(overallLeader.rider.name)}</span><span class="lb-champ-pts">${overallLeader.points} pts</span>`
              : '<span class="muted">—</span>'}
          </div>
          <button class="btn btn-sm" data-action="lb-export">Export CSV</button>
        </div>
      </div>
    </div>
    <div class="chips" style="margin-top:0">${chips}</div>
    ${blocks || `<div class="card"><div class="empty"><div class="big">🏁</div><p>No results yet.</p><p>Finish a race to build the leaderboard.</p></div></div>`}`;
}

function classBlockHtml(c, standings) {
  const cc = classColor(c);
  const top = standings.slice(0, 3);

  const rows = standings.map((s, i) => {
    const medal = i === 0 ? "#f59e0b" : i === 1 ? "#94a3b8" : i === 2 ? "#b45309" : null;
    const pos = medal
      ? `<span class="pos-medal" style="background:${medal}">${i + 1}</span>`
      : `<span class="pos-num">${i + 1}</span>`;
    const avatar = s.rider.photo
      ? `<span class="lb-avatar"><img src="${esc(s.rider.photo)}" alt="" /></span>`
      : `<span class="lb-plate" style="background:${esc(s.rider.color || "#64748b")};color:${contrastText(s.rider.color)}">${esc(s.rider.number)}</span>`;
    return `<tr class="${i === 0 ? "row-leader" : ""}">
      <td class="center">${pos}</td>
      <td>${avatar}<span class="lb-rider"><span class="lb-name">${esc(s.rider.name)}</span><span class="lb-meta">#${esc(s.rider.number)} · ${esc(s.rider.team || "—")}</span></span></td>
      <td class="right"><span class="lb-pts">${s.points}</span></td>
      <td class="center num">${s.wins}</td>
      <td class="center num">${s.podiums}</td>
      <td class="right mono">${fmt(s.bestLap)}</td>
    </tr>`;
  }).join("");

  const podium = top.length ? `
    <div class="lb-podium">
      ${podiumSlot(top[1], 2)}
      ${podiumSlot(top[0], 1)}
      ${podiumSlot(top[2], 3)}
    </div>` : "";

  return `
    <div class="class-block">
      <div class="class-block-head">
        <span class="class-block-badge" style="background:${cc};color:${contrastText(cc)}">${esc(c)}</span>
        <div class="class-block-title">
          <h2>${esc(c)} <span class="muted">Championship</span></h2>
          <p>${standings.length} rider${standings.length === 1 ? "" : "s"} · leader ${esc(standings[0].rider.name)}</p>
        </div>
      </div>
      ${podium}
      <div class="table-wrap"><table class="grid lb-table">
        <thead><tr><th class="center">Pos</th><th>Rider</th><th class="right">Pts</th><th class="center">W</th><th class="center">Podiums</th><th class="right">Best lap</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
}

function podiumSlot(s, place) {
  if (!s) return `<div class="lb-podium-card place-${place} empty"></div>`;
  const medal = place === 1 ? "#f59e0b" : place === 2 ? "#94a3b8" : "#b45309";
  const avatar = s.rider.photo
    ? `<div class="lb-podium-avatar"><img src="${esc(s.rider.photo)}" alt="" /></div>`
    : `<div class="lb-podium-avatar" style="background:${esc(s.rider.color || "#64748b")};color:${contrastText(s.rider.color)}">${esc(s.rider.number)}</div>`;
  return `<div class="lb-podium-card place-${place}">
    <div class="lb-podium-top" style="background:${medal}"></div>
    ${avatar}
    <div class="lb-podium-name">${esc(s.rider.name)}</div>
    <div class="lb-podium-meta">#${esc(s.rider.number)}</div>
    <div class="lb-podium-pts">${s.points} pts</div>
  </div>`;
}

function exportLeaderboard() {
  const standings = computeStandings(lbClass);
  if (!standings.length) { toast("Nothing to export yet.", "error"); return; }
  const header = ["Pos", "Number", "Name", "Class", "Team", "Points", "Wins", "Podiums", "Races", "Best lap"];
  const lines = standings.map((s, i) => [i + 1, s.rider.number, s.rider.name, s.rider.klass, s.rider.team, s.points, s.wins, s.podiums, s.races, fmt(s.bestLap)].join(","));
  downloadCSV((lbClass || "overall") + "-standings", header.join(",") + "\n" + lines.join("\n"));
}

function downloadCSV(name, content) {
  const blob = new Blob(["\ufeff" + content], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ------------------------------ riders ------------------------------ */

let ridersClass = "All";

function renderRiders() {
  const riders = state.riders;
  const classes = availableClasses();
  const chips = ['<button class="chip' + (ridersClass === "All" ? " active" : "") + '" data-action="riders-class" data-value="All">All</button>']
    .concat(classes.map(c => '<button class="chip' + (ridersClass === c ? " active" : "") + '" data-action="riders-class" data-value="' + esc(c) + '">' + esc(c) + "</button>"))
    .join("");

  const visible = ridersClass === "All" ? riders : riders.filter(r => r.klass === ridersClass);

  const cards = visible.map(r => {
    const cc = classColor(r.klass);
    const plate = r.photo
      ? `<div class="rider-photo"><img src="${esc(r.photo)}" alt="" /><span class="dot" style="background:${r.active ? "#22c55e" : "#94a3b8"}"></span></div>`
      : `<div class="plate" style="background:${esc(r.color || "#94a3b8")};color:${contrastText(r.color)}">${esc(r.number)}<span class="dot" style="background:${r.active ? "#22c55e" : "#94a3b8"}"></span></div>`;
    return `
    <div class="card rider-card${r.active ? "" : " inactive"}">
      ${plate}
      <div>
        <h3>${esc(r.name)} ${r.klass ? `<span class="class-tag" style="background:${cc};color:${contrastText(cc)}">${esc(r.klass)}</span>` : ""}</h3>
        <div class="meta">#${esc(r.number)} · ${esc(r.team || "No team")} · ${esc(r.bike || "—")}</div>
      </div>
      <div class="actions">
        <button class="icon-btn" data-action="rider-edit" data-id="${r.id}" title="Edit"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></button>
        <button class="icon-btn" data-action="rider-delete" data-id="${r.id}" title="Delete"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
      </div>
    </div>`;
  }).join("");

  $("#ridersPage").innerHTML = `
    <div class="toolbar">
      <h2>Riders <span class="muted">(${visible.length})</span></h2>
      <div class="spacer"></div>
      <div class="toolbar-actions">
        <button class="btn btn-primary" data-action="rider-add"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Add rider</button>
      </div>
    </div>
    <div class="chips" style="margin-top:0">${chips}</div>
    ${visible.length ? `<div class="rider-grid">${cards}</div>` : `<div class="card"><div class="empty"><div class="big">🏍️</div><p>No riders${ridersClass !== "All" ? " in this class" : ""} yet.</p><p>Add riders to start scoring.</p></div></div>`}`;
}

let pendingPhoto = "";

function riderForm(rider) {
  const r = rider || { number: "", name: "", klass: "", team: "", bike: "", color: "#f97316", active: true, photo: "" };
  pendingPhoto = r.photo || "";
  const isOther = !!r.bike && !BIKE_BRANDS.includes(r.bike);
  const bikeOptions = BIKE_BRANDS.map(b => `<option value="${b}"${r.bike === b ? " selected" : ""}>${b}</option>`).join("");
  return `
    <h2>${rider ? "Edit rider" : "Add rider"}</h2>
    <p class="modal-sub">${rider ? "Update this rider's details." : "Register a rider for the league."}</p>
    <form data-form="rider" novalidate>
      <input type="hidden" name="id" value="${esc(r.id || "")}" />
      <div class="field-row">
        <div class="field"><label>Race number</label><input class="input" name="number" value="${esc(r.number)}" placeholder="22" required /></div>
        <div class="field"><label>Class</label>
          <select class="input" name="klass">${classOptions(r.klass)}</select>
        </div>
      </div>
      <div class="field"><label>Full name</label><input class="input" name="name" value="${esc(r.name)}" placeholder="Jake Torres" required /></div>
      <div class="field-row">
        <div class="field"><label>Team</label><input class="input" name="team" value="${esc(r.team)}" placeholder="Torres Racing" /></div>
        <div class="field"><label>Bike</label>
          <select class="input" name="bike">
            <option value="">—</option>
            ${bikeOptions}
            <option value="__other"${isOther ? " selected" : ""}>Other…</option>
          </select>
          <input class="input" name="bikeOther" placeholder="e.g. GasGas" value="${esc(isOther ? r.bike : "")}" style="margin-top:8px;${isOther ? "" : "display:none"}" />
        </div>
      </div>
      <div class="field"><label>Profile picture</label>
        <div class="photo-picker">
          <div class="photo-preview" id="riderPhotoPreview">${pendingPhoto ? `<img src="${esc(pendingPhoto)}" alt="" />` : '<span class="photo-empty">#</span>'}</div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="button" class="btn btn-sm" data-action="photo-upload">Upload photo</button>
            <button type="button" class="btn btn-sm" data-action="photo-remove">Remove</button>
          </div>
        </div>
        <input type="file" id="riderPhotoFile" accept="image/*" hidden />
      </div>
      <div class="field-row">
        <div class="field"><label>Plate colour</label><input class="input" type="color" name="color" value="${esc(r.color || "#f97316")}" style="height:42px;padding:4px" /></div>
        <div class="field"><label>Status</label><select class="input" name="active"><option value="1"${r.active ? " selected" : ""}>Active</option><option value="0"${!r.active ? " selected" : ""}>Inactive</option></select></div>
      </div>
      <p class="form-error" data-role="error"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary">${rider ? "Save" : "Add rider"}</button>
      </div>
    </form>`;
}

function updatePhotoPreview() {
  const el = $("#riderPhotoPreview");
  if (!el) return;
  el.innerHTML = pendingPhoto ? `<img src="${esc(pendingPhoto)}" alt="" />` : '<span class="photo-empty">#</span>';
}

function fileToDataUrl(file, cb) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 320;
      let w = img.width, h = img.height;
      if (w > h) { if (w > max) { h = h * max / w; w = max; } }
      else { if (h > max) { w = w * max / h; h = max; } }
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w));
      canvas.height = Math.max(1, Math.round(h));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      cb(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function handlePhotoFile(file) {
  if (!file) return;
  if (!file.type || !file.type.startsWith("image/")) { toast("Choose an image file.", "error"); return; }
  fileToDataUrl(file, url => { pendingPhoto = url; updatePhotoPreview(); });
}

function onBikeChange(select) {
  const form = select.closest("form");
  const other = form.querySelector('[name="bikeOther"]');
  const color = form.querySelector('[name="color"]');
  if (other) other.style.display = select.value === "__other" ? "" : "none";
  if (color && BIKE_COLORS[select.value]) color.value = BIKE_COLORS[select.value];
}

function saveRider(form) {
  const data = new FormData(form);
  const id = data.get("id");
  const number = String(data.get("number") || "").trim();
  const name = String(data.get("name") || "").trim();
  if (!number || !name) { setFormError(form, "Number and name are required."); return; }
  let bike = data.get("bike") || "";
  if (bike === "__other") bike = String(data.get("bikeOther") || "").trim();
  const obj = {
    number: number, name: name,
    klass: data.get("klass") || "",
    team: data.get("team") || "",
    bike: bike,
    color: data.get("color") || "#f97316",
    active: data.get("active") === "1",
    photo: pendingPhoto || "",
  };
  if (id) {
    const idx = state.riders.findIndex(r => r.id === id);
    if (idx >= 0) state.riders[idx] = Object.assign({}, state.riders[idx], obj);
  } else {
    state.riders.push(Object.assign({ id: uid("r") }, obj));
  }
  save(); closeModal(); renderRiders();
  toast("Rider saved.", "ok");
}

function deleteRider(id) {
  const rider = getRider(id);
  if (!rider) return;
  if (!confirm('Delete rider "' + rider.name + '"? Past results keep working.')) return;
  state.riders = state.riders.filter(r => r.id !== id);
  save(); renderRiders();
  toast("Rider deleted.");
}

function setFormError(form, msg) {
  const el = form.querySelector('[data-role="error"]');
  if (el) el.textContent = msg || "";
}

/* ------------------------------ races / events ------------------------------ */

function renderRaces() {
  const events = state.events;
  const blocks = events.map(ev => {
    const races = (ev.races || []).map(race => {
      const badge = race.status === "live"
        ? '<span class="badge badge-live">LIVE</span>'
        : race.status === "finished" ? '<span class="badge badge-finished">Finished</span>' : '<span class="badge badge-upcoming">Upcoming</span>';
      const lapsDone = Object.keys(race.laps || {}).length ? Object.values(race.laps).reduce((a, b) => a + (Array.isArray(b) ? b.length : 0), 0) : 0;
      return `
        <div class="race-row">
          <div class="class-pill" style="background:${classColor(race.className)};color:${contrastText(classColor(race.className))}">${esc(race.className || "—")}</div>
          <div>
            <h4>${esc(race.name)} ${badge}</h4>
            <div class="sub">Moto ${race.moto || 1} · ${race.entries.length} riders · ${race.lapsTarget} laps · ${lapsDone} laps recorded</div>
          </div>
          <div class="actions">
            ${race.status === "upcoming" ? `<button class="btn btn-sm btn-primary" data-action="race-open" data-id="${race.id}">Start timing</button>` : `<button class="btn btn-sm" data-action="race-open" data-id="${race.id}">Open</button>`}
            <button class="icon-btn" data-action="race-edit" data-id="${race.id}" title="Edit"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></button>
            <button class="icon-btn" data-action="race-delete" data-id="${race.id}" title="Delete"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
          </div>
        </div>`;
    }).join("");
    return `
      <div class="card event-block">
        <div class="event-head">
          <div><h2>${esc(ev.name)}</h2><p class="sub">${prettyDate(ev.date)} · ${(ev.races || []).length} races</p></div>
          <div class="date"></div>
          <div class="toolbar-actions">
            <button class="btn btn-sm" data-action="race-add" data-event="${ev.id}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Add race</button>
            <button class="icon-btn" data-action="event-edit" data-id="${ev.id}" title="Edit event"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></button>
            <button class="icon-btn" data-action="event-delete" data-id="${ev.id}" title="Delete event"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>
          </div>
        </div>
        <div class="race-list">${races.length ? races : '<div class="muted" style="padding:8px 4px">No races in this event yet.</div>'}</div>
      </div>`;
  }).join("");

  $("#racesPage").innerHTML = `
    <div class="toolbar">
      <h2>Events</h2>
      <div class="spacer"></div>
      <div class="toolbar-actions">
        <button class="btn btn-primary" data-action="event-add"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Add event</button>
      </div>
    </div>
    ${events.length ? blocks : `<div class="card"><div class="empty"><div class="big">🗓️</div><p>No events yet.</p><p>Add an event (race day) to organise your motos.</p></div></div>`}`;
}

function eventForm(ev) {
  const e = ev || { name: "", date: todayStr() };
  return `
    <h2>${ev ? "Edit event" : "Add event"}</h2>
    <p class="modal-sub">A race day that groups several motos.</p>
    <form data-form="event" novalidate>
      <input type="hidden" name="id" value="${esc(e.id || "")}" />
      <div class="field"><label>Event name</label><input class="input" name="name" value="${esc(e.name)}" placeholder="Round 1 — Spring Series" required /></div>
      <div class="field"><label>Date</label><input class="input" type="date" name="date" value="${esc(e.date || todayStr())}" /></div>
      <p class="form-error" data-role="error"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary">${ev ? "Save" : "Add event"}</button>
      </div>
    </form>`;
}

function saveEvent(form) {
  const data = new FormData(form);
  const id = data.get("id");
  const name = String(data.get("name") || "").trim();
  if (!name) { setFormError(form, "Name is required."); return; }
  if (id) {
    const ev = findEvent(id);
    if (ev) { ev.name = name; ev.date = data.get("date") || todayStr(); }
  } else {
    state.events.push({ id: uid("ev"), name: name, date: data.get("date") || todayStr(), races: [] });
  }
  save(); closeModal(); renderRaces();
  toast("Event saved.", "ok");
}

function deleteEvent(id) {
  const ev = findEvent(id);
  if (!ev) return;
  const n = (ev.races || []).length;
  if (!confirm('Delete event "' + ev.name + '"' + (n ? " and its " + n + " race(s)" : "") + "? This cannot be undone.")) return;
  state.events = state.events.filter(e => e.id !== id);
  save(); renderRaces();
  toast("Event deleted.");
}

let raceFormEntries = [];

function raceForm(race, eventId) {
  const r = race || { name: "", className: state.settings.classes[0] || "", lapsTarget: state.settings.defaultLaps, moto: 1, entries: [] };
  raceFormEntries = (r.entries || []).slice();
  return `
    <h2>${race ? "Edit race" : "Add race"}</h2>
    <p class="modal-sub">A single moto within the event.</p>
    <form data-form="race" novalidate>
      <input type="hidden" name="id" value="${esc(r.id || "")}" />
      <input type="hidden" name="eventId" value="${esc(eventId || "")}" />
      <div class="field-row">
        <div class="field"><label>Race name</label><input class="input" name="name" value="${esc(r.name)}" placeholder="Moto 1" required /></div>
        <div class="field"><label>Class</label><select class="input" name="className">${classOptions(r.className)}</select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Moto</label>
          <select class="input" name="moto">
            <option value="1"${(r.moto || 1) === 1 ? " selected" : ""}>Moto 1 (fewer points)</option>
            <option value="2"${(r.moto || 1) === 2 ? " selected" : ""}>Moto 2 (more points)</option>
          </select>
        </div>
        <div class="field"><label>Laps (to finish)</label><input class="input" type="number" min="1" max="99" name="lapsTarget" value="${esc(r.lapsTarget)}" /></div>
      </div>
      <div class="field"><label>Riders entered <span class="muted" id="raceEntryClassLabel"></span></label>
        <div class="checklist" data-role="race-entries"></div>
      </div>
      <p class="form-error" data-role="error"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary">${race ? "Save" : "Add race"}</button>
      </div>
    </form>`;
}

function renderRaceEntries() {
  const container = $('[data-role="race-entries"]');
  if (!container) return;
  const form = container.closest("form");
  const className = form.querySelector('select[name="className"]').value;
  const label = $("#raceEntryClassLabel");
  if (label) label.textContent = className ? "(" + className + ")" : "";
  const active = state.riders.filter(x => x.active && x.klass === className);
  raceFormEntries = raceFormEntries.filter(id => active.some(x => x.id === id));
  const cc = classColor(className);
  container.innerHTML = active.length
    ? active.map(x => `
      <label class="check-item">
        <input type="checkbox" data-entry="${x.id}" ${raceFormEntries.includes(x.id) ? "checked" : ""} />
        <span class="rider-color" style="background:${esc(x.color || "#94a3b8")}"></span>
        <span class="rider-num">${esc(x.number)}</span>
        <span>${esc(x.name)}</span>
        <span class="class-tag" style="margin-left:auto;background:${cc};color:${contrastText(cc)}">${esc(x.klass || "")}</span>
      </label>`).join("")
    : '<p class="muted">No riders in this class yet. Add riders to this class first.</p>';
}

function saveRace(form) {
  const data = new FormData(form);
  const id = data.get("id");
  const name = String(data.get("name") || "").trim();
  if (!name) { setFormError(form, "Name is required."); return; }
  const obj = {
    name: name,
    className: data.get("className") || "",
    moto: parseInt(data.get("moto"), 10) || 1,
    lapsTarget: Math.max(1, parseInt(data.get("lapsTarget"), 10) || state.settings.defaultLaps),
    entries: raceFormEntries.slice(),
  };
  if (id) {
    const race = findRace(id);
    if (race) {
      const prevEntries = race.entries || [];
      Object.assign(race, obj);
      // keep laps only for riders still entered
      const keep = {};
      Object.keys(race.laps || {}).forEach(rid => { if (obj.entries.includes(rid)) keep[rid] = race.laps[rid]; });
      race.laps = keep;
      const keepOv = {};
      Object.keys(race.overrides || {}).forEach(rid => { if (obj.entries.includes(rid)) keepOv[rid] = race.overrides[rid]; });
      race.overrides = keepOv;
      if (race.status === "finished") race.order = autoOrder(race);
      // ensure new entries get empty lap arrays
      obj.entries.forEach(rid => { if (!race.laps[rid]) race.laps[rid] = []; });
    }
  } else {
    const eventId = data.get("eventId");
    const race = {
      id: uid("ra"), name: name, className: obj.className, moto: obj.moto, lapsTarget: obj.lapsTarget,
      status: "upcoming", startedAt: null, finishedAt: null,
      entries: obj.entries, laps: {}, order: null, overrides: {},
    };
    obj.entries.forEach(rid => { race.laps[rid] = []; });
    const ev = findEvent(eventId);
    if (ev) ev.races.push(race);
    else if (state.events.length) state.events[0].races.push(race);
    else state.events.push({ id: uid("ev"), name: "Race day", date: todayStr(), races: [race] });
  }
  save(); closeModal(); renderRaces();
  toast("Race saved.", "ok");
}

function deleteRace(id) {
  const race = findRace(id);
  if (!race) return;
  if (!confirm('Delete race "' + race.name + '"? Its lap times will be lost.')) return;
  state.events.forEach(ev => { ev.races = (ev.races || []).filter(r => r.id !== id); });
  save(); renderRaces();
  toast("Race deleted.");
}

/* ------------------------------ race / live timing ------------------------------ */

let raceId = null;
let raceSelectedId = null;
let raceTab = "timing";
let raceClockTimer = null;
let resultsExpanded = {};

function openRace(id) {
  raceId = id;
  raceTab = "timing";
  const race = findRace(id);
  if (race) {
    raceSelectedId = raceSelectedId && race.entries.includes(raceSelectedId) ? raceSelectedId : race.entries[0];
  }
  showView("race");
  renderRace();
  if (race && race.status === "live") { startRaceClock(); focusQuickEntry(); }
}

function renderRace() {
  const race = findRace(raceId);
  if (!race) { showView("races"); return; }
  const ev = state.events.find(e => (e.races || []).some(r => r.id === raceId));

  const statusLabel = race.status === "live" ? "Live" : race.status === "finished" ? "Finished" : "Not started";
  const clockCls = race.status === "live" ? "race-clock live" : "race-clock";
  let clockTime = "—";
  if (race.status === "live") clockTime = fmt(Date.now() - race.startedAt);
  else if (race.status === "finished" && race.startedAt) clockTime = fmt((race.finishedAt || race.startedAt) - race.startedAt);
  const clockHint = race.status === "live" ? "Gate dropped — tap riders" : race.status === "finished" ? "Final time" : "Gate not dropped";

  let controls = "";
  if (race.status === "upcoming") {
    controls = `<button class="btn btn-primary" data-action="race-start"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> Drop the gate</button>`;
  } else if (race.status === "live") {
    controls = `<button class="btn btn-primary" data-action="race-finish"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5v14l7-7-7-7zm16 2v10"/></svg> Finish race</button>
                <button class="btn" data-action="race-undo">Undo last lap</button>`;
  } else {
    controls = `<button class="btn" data-action="race-reopen">Reopen race</button>`;
  }

  $("#racePage").innerHTML = `
    <div class="race-top">
      <button class="btn btn-sm" data-action="race-back"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg> Back</button>
      <div>
        <h1 style="margin:0;font-size:22px">${esc(race.name)}</h1>
        <p class="muted" style="margin:2px 0 0">Moto ${race.moto || 1} · ${esc(race.className || "—")} · ${esc(ev ? ev.name : "")} · ${race.lapsTarget} laps</p>
      </div>
      <div style="flex:1"></div>
      ${controls}
    </div>
    <div class="race-tabs">
      <button data-action="race-tab" data-tab="timing" class="${raceTab === "timing" ? "active" : ""}">Timing</button>
      <button data-action="race-tab" data-tab="results" class="${raceTab === "results" ? "active" : ""}">Results</button>
      <button data-action="race-tab" data-tab="entries" class="${raceTab === "entries" ? "active" : ""}">Entries</button>
    </div>
    <div id="raceTabBody"></div>`;

  if (raceTab === "timing") renderTimingTab(race, clockCls, clockTime, clockHint, statusLabel);
  else if (raceTab === "results") renderResultsTab(race);
  else renderEntriesTab(race);
}

function renderTimingTab(race, clockCls, clockTime, clockHint, statusLabel) {
  const rows = raceRows(race);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });

  const cards = rows.map(r => {
    const done = r.laps >= race.lapsTarget;
    const sel = r.id === raceSelectedId ? " selected" : "";
    const fin = done ? " finished" : "";
    return `
      <button class="tap-card${sel}${fin}" data-action="tap" data-id="${r.id}">
        <span class="colorbar" style="background:${esc(r.rider.color || "#94a3b8")}"></span>
        ${done ? '<span class="finish-flag">✓</span>' : ""}
        <div class="num">${esc(r.rider.number)}</div>
        <div class="name">${esc(r.rider.name)}</div>
        <div class="laps">Laps <b>${r.laps}</b>/${race.lapsTarget}</div>
      </button>`;
  }).join("");

  const sel = raceSelectedId && byId[raceSelectedId] ? byId[raceSelectedId] : null;
  const lapRows = sel ? sel.lapsArr.map((t, i) => `
    <div class="lap-row">
      <span class="idx">${i + 1}</span>
      <span class="time${t === sel.best ? " best" : ""}">${fmt(t)}</span>
      <button class="del" data-action="lap-del" data-id="${sel.id}" data-i="${i}" title="Delete lap">×</button>
    </div>`).join("") : '<div class="muted" style="padding:10px">No rider selected.</div>';

  const selSummary = sel ? `
    <div class="lap-rows">${lapRows}</div>
    <div style="padding:10px 10px 14px;display:grid;gap:6px">
      <div style="display:flex;justify-content:space-between"><span class="muted">Best lap</span><strong class="mono">${fmt(sel.best)}</strong></div>
      <div style="display:flex;justify-content:space-between"><span class="muted">Total</span><strong class="mono">${fmt(sel.total)}</strong></div>
      <button class="btn btn-sm btn-block" data-action="lap-add">Add lap time manually</button>
    </div>` : "";

  $("#raceTabBody").innerHTML = `
    <div class="race-top" style="margin-bottom:16px">
      <div class="${clockCls}">
        <span class="label">Race clock · ${statusLabel}</span>
        <span class="time" id="raceClockTime">${clockTime}</span>
        <span class="hint">${clockHint}</span>
      </div>
    </div>
    <div class="timing-layout">
      <div>
        ${race.status === "live" ? `
        <div class="quick-entry">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input id="quickEntry" inputmode="numeric" autocomplete="off" placeholder="Type rider number + Enter…" />
          <span class="hint">tap a rider, or type their number <kbd>Enter</kbd></span>
        </div>
        <p class="muted" style="margin:0 0 10px">Tap a rider each time they cross the line, or type their number and press Enter. First entry records lap 1 from the gate.</p>` : (race.status === "upcoming" ? '<p class="muted" style="margin:0 0 10px">Drop the gate to start recording.</p>' : '<p class="muted" style="margin:0 0 10px">Race finished. Reopen to keep timing, or view Results.</p>')}
        <div class="rider-tap-grid">${cards || '<div class="muted">No riders entered.</div>'}</div>
      </div>
      <div class="card rider-panel">
        <div class="card-head">
          <div>
            <h2>${sel ? esc(sel.rider.number) + " · " + esc(sel.rider.name) : "Rider"}</h2>
            <p>${sel ? sel.laps + " lap" + (sel.laps === 1 ? "" : "s") : "Select a rider"}</p>
          </div>
        </div>
        ${selSummary}
      </div>
    </div>`;
}

function renderResultsTab(race) {
  const rows = raceRows(race);
  const order = currentOrder(race);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const placed = order.map(id => byId[id]).filter(Boolean);
  const dns = rows.filter(r => r.status === "dns");

  const statusOptions = (r) => `
    <select class="input" data-action="status-set" data-id="${r.id}" style="width:110px;padding:6px 8px;font-size:13px">
      <option value="auto"${!race.overrides[r.id] ? " selected" : ""}>Auto</option>
      <option value="finished"${race.overrides[r.id] === "finished" ? " selected" : ""}>Finished</option>
      <option value="dnf"${race.overrides[r.id] === "dnf" ? " selected" : ""}>DNF</option>
      <option value="dns"${race.overrides[r.id] === "dns" ? " selected" : ""}>DNS</option>
    </select>`;

  const lapChips = (r) => {
    if (!r.lapsArr || !r.lapsArr.length) return '<span class="muted">No laps recorded</span>';
    let cum = 0;
    return r.lapsArr.map((t, i) => {
      cum += t;
      const best = t === r.best;
      return `<div class="lap-chip${best ? " best" : ""}" title="Cumulative ${fmt(cum)}">
        <span class="lap-chip-n">L${i + 1}</span>
        <span class="lap-chip-t">${fmt(t)}</span>
        <span class="lap-chip-cum">${fmt(cum)}</span>
      </div>`;
    }).join("");
  };

  const lapToggle = (r) => {
    const open = resultsExpanded[r.id];
    return `<button class="lap-toggle" data-action="result-toggle" data-id="${r.id}" title="${open ? "Hide" : "Show"} lap-by-lap times">
      <b>${r.laps}</b>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="${open ? "open" : ""}"><path d="m6 9 6 6 6-6"/></svg>
    </button>`;
  };

  const subRow = (r) => resultsExpanded[r.id] ? `
    <tr class="laps-subrow"><td colspan="8">
      <div class="lap-sub-head">${esc(r.rider.number)} · ${esc(r.rider.name)} — every lap</div>
      <div class="lap-list">${lapChips(r)}</div>
    </td></tr>` : "";

  const trs = placed.map((r, i) => `
    <tr>
      <td class="center"><span class="podium" style="background:${i === 0 ? "#f59e0b" : i === 1 ? "#94a3b8" : i === 2 ? "#b45309" : "#64748b"}">${i + 1}</span></td>
      <td><span class="rider-color" style="background:${esc(r.rider.color || "#94a3b8")}"></span><span class="rider-num">${esc(r.rider.number)}</span><strong>${esc(r.rider.name)}</strong></td>
      <td class="center num">${lapToggle(r)}</td>
      <td class="right mono">${fmt(r.total)}</td>
      <td class="right mono">${fmt(r.best)}</td>
      <td class="right">${r.status === "finished" ? `<span class="points-badge">${pointsFor(i + 1, race.moto)}</span>` : '<span class="muted">0</span>'}</td>
      <td class="center">${race.status === "finished" ? `
        <button class="icon-btn" data-action="order-up" data-id="${r.id}" title="Move up" ${i === 0 ? "disabled" : ""}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg></button>
        <button class="icon-btn" data-action="order-down" data-id="${r.id}" title="Move down" ${i === placed.length - 1 ? "disabled" : ""}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>` : '<span class="muted">—</span>'}</td>
      <td class="center">${statusOptions(r)}</td>
    </tr>${subRow(r)}`).join("");

  const dnsTrs = dns.map(r => `
    <tr>
      <td class="center muted">—</td>
      <td><span class="rider-color" style="background:${esc(r.rider.color || "#94a3b8")}"></span><span class="rider-num">${esc(r.rider.number)}</span><strong>${esc(r.rider.name)}</strong></td>
      <td class="center num muted">${lapToggle(r)}</td>
      <td class="right mono muted">${fmt(r.total)}</td>
      <td class="right mono muted">${fmt(r.best)}</td>
      <td class="right muted">0</td>
      <td class="center muted">—</td>
      <td class="center">${statusOptions(r)}</td>
    </tr>${subRow(r)}`).join("");

  $("#raceTabBody").innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Results</h2><p>${race.status === "finished" ? "Final classification" : "Provisional (race not finished)"}</p></div>
        <button class="btn btn-sm" data-action="results-export">Export CSV</button>
      </div>
      <div class="card-body">
        <div class="table-wrap"><table class="grid">
          <thead><tr><th class="center">Pos</th><th>Rider</th><th class="center">Laps</th><th class="right">Total</th><th class="right">Best</th><th class="right">Points</th><th class="center">Order</th><th class="center">Status</th></tr></thead>
          <tbody>${trs}${dnsTrs}</tbody>
        </table></div>
        ${race.status === "finished" ? '<p class="muted" style="margin:12px 0 0">Use the arrows to adjust finishing order and the status menu to mark DNF / DNS. Tap a lap count to see every lap time.</p>' : '<p class="muted" style="margin:12px 0 0">Tap a lap count to see every recorded lap time.</p>'}
      </div>
    </div>`;
}

function renderEntriesTab(race) {
  const rows = raceRows(race);
  const list = rows.map(r => `
    <div class="race-row" style="margin-bottom:8px">
      <span class="rider-color" style="background:${esc(r.rider.color || "#94a3b8")}"></span>
      <span class="rider-num">${esc(r.rider.number)}</span>
      <h4 style="font-size:14px">${esc(r.rider.name)}</h4>
      <span class="muted" style="font-size:12.5px">${esc(r.rider.klass || "")}</span>
      <div class="actions"><button class="icon-btn" data-action="race-entry-remove" data-id="${r.id}" title="Remove"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
    </div>`).join("");

  $("#raceTabBody").innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Riders entered</h2><p>${rows.length} rider(s)</p></div>
        <button class="btn btn-sm btn-primary" data-action="race-entries-add">Add riders</button>
      </div>
      <div class="card-body">${list || '<div class="muted">No riders entered.</div>'}</div>
    </div>`;
}

function startRaceClock() {
  stopRaceClock();
  raceClockTimer = setInterval(() => {
    const el = $("#raceClockTime");
    if (!el) { stopRaceClock(); return; }
    const race = findRace(raceId);
    if (!race || race.status !== "live") { stopRaceClock(); return; }
    el.textContent = fmt(Date.now() - race.startedAt);
  }, 31);
}
function stopRaceClock() { if (raceClockTimer) { clearInterval(raceClockTimer); raceClockTimer = null; } }

function recordLap(race, riderId, fromKeyboard) {
  if (race.status !== "live") {
    if (race.status === "upcoming") toast("Drop the gate first.", "error");
    else toast("Race already finished.", "error");
    return;
  }
  if (!race.laps[riderId]) race.laps[riderId] = [];
  if (race.laps[riderId].length >= race.lapsTarget) { toast("Rider already finished.", "error"); return; }
  const prev = race.laps[riderId].reduce((a, b) => a + b, 0);
  const lap = Date.now() - (race.startedAt + prev);
  race.laps[riderId].push(Math.max(0, Math.round(lap)));
  raceSelectedId = riderId;
  save();
  renderRace();
  if (fromKeyboard) focusQuickEntry();
  if (race.laps[riderId].length >= race.lapsTarget) toast(getRider(riderId).number + " finished!", "ok");
}

function focusQuickEntry() {
  const input = $("#quickEntry");
  if (input) { input.focus(); input.select(); }
}

function quickLap() {
  const input = $("#quickEntry");
  if (!input) return;
  const race = findRace(raceId);
  if (!race) return;
  const val = input.value.trim();
  input.value = "";
  if (!val) return;
  if (race.status !== "live") { toast("Race is not live.", "error"); return; }
  const rider = (race.entries || []).map(getRider).find(r => r && String(r.number) === val);
  if (!rider) { toast("No rider #" + val + " in this race.", "error"); return; }
  recordLap(race, rider.id, true);
}

function undoLastLap(race) {
  // Lap arrays store each lap's duration. The most recent lap is the one whose
  // cumulative finish time (start + sum) is greatest — i.e. the latest crossing.
  let best = null, bestTime = -1;
  for (const rid in race.laps) {
    const arr = race.laps[rid];
    if (!arr || !arr.length) continue;
    const lastCross = (race.startedAt || 0) + arr.reduce((a, b) => a + b, 0);
    if (lastCross > bestTime) { bestTime = lastCross; best = rid; }
  }
  if (!best) { toast("No laps to undo.", "error"); return; }
  race.laps[best].pop();
  save();
  renderRace();
  toast("Undid last lap for #" + getRider(best).number);
}

function finishRace(race) {
  if (race.status !== "live") return;
  const recorded = Object.values(race.laps || {}).some(a => a.length > 0);
  if (!recorded && !confirm("No laps recorded. Finish the race anyway?")) return;
  race.status = "finished";
  race.finishedAt = Date.now();
  race.order = autoOrder(race);
  stopRaceClock();
  save();
  renderRace();
  toast("Race finished. Results saved.", "ok");
}

function reopenRace(race) {
  race.status = "live";
  race.finishedAt = null;
  if (!race.startedAt) race.startedAt = Date.now();
  race.order = null;
  save();
  renderRace();
  startRaceClock();
  toast("Race reopened.");
}

function startRace(race) {
  race.status = "live";
  race.startedAt = Date.now();
  race.finishedAt = null;
  save();
  renderRace();
  startRaceClock();
  focusQuickEntry();
  toast("Gate dropped — go!", "ok");
}

function setStatus(race, riderId, val) {
  if (val === "auto") delete race.overrides[riderId];
  else race.overrides[riderId] = val;
  if (race.status === "finished") race.order = autoOrder(race);
  save();
  renderRace();
}

function moveOrder(race, riderId, dir) {
  if (race.status !== "finished") return;
  const order = currentOrder(race);
  const i = order.indexOf(riderId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
  race.order = order;
  save();
  renderRace();
}

function deleteLap(race, riderId, i) {
  const arr = race.laps[riderId] || [];
  if (i < 0 || i >= arr.length) return;
  arr.splice(i, 1);
  if (race.status === "finished") race.order = autoOrder(race);
  save();
  renderRace();
}

function exportRaceResults(race) {
  const rows = raceRows(race);
  const order = currentOrder(race);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const header = ["Pos", "Number", "Name", "Class", "Laps", "Total", "Best lap", "Points", "Status"];
  const lines = [];
  order.forEach((id, i) => {
    const r = byId[id]; if (!r) return;
    const finished = r.status === "finished";
    lines.push([i + 1, r.rider.number, r.rider.name, r.rider.klass, r.laps, fmt(r.total), fmt(r.best), finished ? pointsFor(i + 1, race.moto) : 0, finished ? "Finished" : (r.status === "dnf" ? "DNF" : "DNS")].join(","));
  });
  rows.filter(r => r.status === "dns").forEach(r => lines.push(["", r.rider.number, r.rider.name, r.rider.klass, r.laps, fmt(r.total), fmt(r.best), 0, "DNS"].join(",")));
  downloadCSV(race.name.replace(/[^a-z0-9]+/gi, "-"), header.join(",") + "\n" + lines.join("\n"));
}

function lapModal(race) {
  const sel = raceSelectedId;
  return `
    <h2>Add lap time</h2>
    <p class="modal-sub">Record a manual lap time for a rider.</p>
    <form data-form="lap" novalidate>
      <div class="field"><label>Rider</label>
        <select class="input" name="riderId">${raceRows(race).map(r => `<option value="${r.id}"${r.id === sel ? " selected" : ""}>#${esc(r.rider.number)} — ${esc(r.rider.name)}</option>`).join("")}</select>
      </div>
      <div class="field"><label>Lap time</label><input class="input" name="time" placeholder="1:45.200  or  45.2" inputmode="text" required /></div>
      <p class="form-error" data-role="error"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary">Add lap</button>
      </div>
    </form>`;
}

function saveLap(form) {
  const race = findRace(raceId);
  if (!race) return;
  const data = new FormData(form);
  const riderId = data.get("riderId");
  const ms = parseTime(data.get("time"));
  if (ms == null || ms <= 0) { setFormError(form, "Enter a valid time (e.g. 1:45.200)."); return; }
  if (!race.laps[riderId]) race.laps[riderId] = [];
  race.laps[riderId].push(ms);
  raceSelectedId = riderId;
  if (race.status === "finished") race.order = autoOrder(race);
  save(); closeModal(); renderRace();
  toast("Lap added.");
}

function entriesModal(race) {
  const current = (race.entries || []).slice();
  const cc = classColor(race.className);
  const active = state.riders.filter(x => x.active && x.klass === race.className);
  return `
    <h2>Add riders</h2>
    <p class="modal-sub">Riders in ${esc(race.className || "this class")}.</p>
    <form data-form="entries" novalidate>
      <div class="checklist">
        ${active.map(x => `
          <label class="check-item">
            <input type="checkbox" data-entry="${x.id}" ${current.includes(x.id) ? "checked" : ""} />
            <span class="rider-color" style="background:${esc(x.color || "#94a3b8")}"></span>
            <span class="rider-num">${esc(x.number)}</span>
            <span>${esc(x.name)}</span>
            <span class="class-tag" style="margin-left:auto;background:${cc};color:${contrastText(cc)}">${esc(x.klass || "")}</span>
          </label>`).join("") || '<p class="muted">No riders in this class.</p>'}
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-action="modal-close">Cancel</button>
        <button type="submit" class="btn btn-primary">Save entries</button>
      </div>
    </form>`;
}

function saveEntries(form, race) {
  const ids = $$('input[data-entry]', form).filter(c => c.checked).map(c => c.dataset.entry);
  race.entries = ids;
  ids.forEach(id => { if (!race.laps[id]) race.laps[id] = []; });
  if (race.status === "finished") race.order = autoOrder(race);
  save(); closeModal(); renderRace();
  toast("Entries saved.", "ok");
}

function removeEntry(race, riderId) {
  race.entries = race.entries.filter(id => id !== riderId);
  if (raceSelectedId === riderId) raceSelectedId = race.entries[0] || null;
  if (race.status === "finished") race.order = autoOrder(race);
  save(); renderRace();
  toast("Rider removed from race.");
}

/* ------------------------------ settings ------------------------------ */

function renderSettings() {
  const s = state.settings;
  const c = s.cloud || {};
  const motoEditor = (moto) => {
    const table = (s.motoPoints || [MOTO1_POINTS, MOTO2_POINTS])[moto - 1] || [];
    return `<div class="points-editor" data-moto="${moto}">${table.map((p, i) => `
      <div class="pt">
        <input type="number" inputmode="numeric" data-pt-index="${i}" data-moto="${moto}" value="${p}" />
        <span class="pos">P${i + 1}</span>
      </div>`).join("")}</div>`;
  };

  $("#settingsPage").innerHTML = `
    <div class="card settings-section">
      <div class="card-head"><h2>League</h2></div>
      <div class="card-body" style="max-width:560px">
        <div class="field"><label>League / series name</label><input class="input" id="setLeague" value="${esc(s.leagueName)}" placeholder="Spring Series" /></div>
        <div class="field"><label>Default laps per race</label><input class="input" id="setLaps" type="number" min="1" max="99" value="${s.defaultLaps}" /></div>
      </div>
    </div>

    <div class="card settings-section">
      <div class="card-head"><h2>Classes &amp; colours</h2><p>Colour-code each class</p></div>
      <div class="card-body">
        <p class="desc">Give each class its own colour so it's easy to spot on rider cards and races. Changes apply immediately.</p>
        <div id="classManager"></div>
        <div style="display:flex;gap:8px;margin-top:14px">
          <input class="input" id="newClassName" placeholder="e.g. 250cc" style="flex:1" />
          <button class="btn btn-sm" data-action="class-add">Add class</button>
        </div>
      </div>
    </div>

    <div class="card settings-section">
      <div class="card-head"><h2>Championship points</h2><p>Points per finishing position, per moto</p></div>
      <div class="card-body">
        <h4 style="margin:0 0 10px">Moto 1 <span class="muted">(fewer points)</span></h4>
        ${motoEditor(1)}
        <div style="display:flex;gap:8px;margin:12px 0 22px">
          <button class="btn btn-sm" data-action="points-add" data-moto="1">+ Add position</button>
          <button class="btn btn-sm btn-danger" data-action="points-remove" data-moto="1">− Remove last</button>
        </div>
        <h4 style="margin:0 0 10px">Moto 2 <span class="muted">(more points)</span></h4>
        ${motoEditor(2)}
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="btn btn-sm" data-action="points-add" data-moto="2">+ Add position</button>
          <button class="btn btn-sm btn-danger" data-action="points-remove" data-moto="2">− Remove last</button>
        </div>
      </div>
    </div>

    <div class="card settings-section">
      <div class="card-head"><h2>Scorer sign-in</h2></div>
      <div class="card-body" style="max-width:560px">
        <div class="field"><label>4-digit PIN</label><input class="input" id="setPin" type="text" inputmode="numeric" maxlength="4" value="${esc(s.pin)}" /></div>
        <label class="check-item" style="margin-bottom:12px"><input type="checkbox" id="setRequirePin" ${s.requirePin ? "checked" : ""} /><span>Require PIN when opening the app</span></label>
        <div class="field"><label>Theme</label><select class="input" id="setTheme"><option value="light"${s.theme === "light" ? " selected" : ""}>Light</option><option value="dark"${s.theme === "dark" ? " selected" : ""}>Dark</option></select></div>
      </div>
    </div>

    <div class="card settings-section">
      <div class="card-head"><h2>Shared league (cloud)</h2><p>Sync across devices with Supabase</p></div>
      <div class="card-body" style="max-width:560px">
        <p class="desc">This site is ${cloudWritable() ? "connected as the <b>scorer</b> (read &amp; write)" : "connected <b>read-only</b> (viewers can see the leaderboard but not edit)"}. The scorer enters the sync key to unlock writing.</p>
        <div class="field"><label>Supabase project URL</label><input class="input" id="cloudUrl" value="${esc(c.url)}" placeholder="https://xxxx.supabase.co" autocomplete="off" /></div>
        <div class="field"><label>Supabase anon (publishable) key</label><input class="input" id="cloudAnon" value="${esc(c.anonKey)}" placeholder="eyJhbGci…" autocomplete="off" /></div>
        <div class="field-row">
          <div class="field"><label>League code</label><input class="input" id="cloudLeague" value="${esc(c.leagueCode)}" placeholder="spring-series" autocomplete="off" /></div>
          <div class="field"><label>Sync key <span class="muted">(blank = read-only)</span></label><input class="input" id="cloudKey" value="${esc(c.syncKey)}" placeholder="leave blank to view only" autocomplete="off" /></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" data-action="cloud-connect">${cloudWritable() ? "Reconnect" : "Connect"}</button>
          ${cloudWritable() ? '<button class="btn btn-danger" data-action="cloud-disconnect">Switch to read-only</button>' : ""}
        </div>
      </div>
    </div>

    <div class="card settings-section">
      <div class="card-head"><h2>Data</h2></div>
      <div class="card-body" style="max-width:560px">
        <p class="desc">Your data is saved in this browser only. Back it up regularly.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" data-action="export">Export backup</button>
          <button class="btn" data-action="import-trigger">Import backup</button>
          <button class="btn btn-danger" data-action="reset">Clear all data</button>
        </div>
      </div>
    </div>

    <div style="display:flex;justify-content:flex-end;margin-top:18px">
      <button class="btn btn-primary" data-action="settings-save">Save settings</button>
    </div>`;
  renderClassManager();
}

function renderClassManager() {
  const el = $("#classManager");
  if (!el) return;
  const classes = state.settings.classes || [];
  el.innerHTML = classes.length
    ? `<div class="class-editor-list">${classes.map(name => `
        <div class="class-editor-row">
          <input type="color" data-class-color="${esc(name)}" value="${classColor(name)}" title="Class colour" />
          <span class="class-editor-name">${esc(name)}</span>
          <button class="icon-btn" data-action="class-remove" data-name="${esc(name)}" title="Remove class"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>`).join("")}</div>`
    : '<p class="muted">No classes yet. Add one below.</p>';
}

function addClass() {
  const input = $("#newClassName");
  const name = input.value.trim();
  if (!name) { toast("Enter a class name.", "error"); return; }
  if (state.settings.classes.includes(name)) { toast("Class already exists.", "error"); return; }
  state.settings.classes.push(name);
  state.settings.classColors = state.settings.classColors || {};
  state.settings.classColors[name] = CLASS_PALETTE[(state.settings.classes.length - 1) % CLASS_PALETTE.length];
  save();
  input.value = "";
  renderClassManager();
  toast("Class added.", "ok");
}

function removeClass(name) {
  if (!confirm('Remove class "' + name + '"? Riders already in this class keep their class, but it will no longer appear in the pickers.')) return;
  state.settings.classes = state.settings.classes.filter(c => c !== name);
  if (state.settings.classColors) delete state.settings.classColors[name];
  save();
  renderClassManager();
  toast("Class removed.");
}

function saveSettings() {
  const s = state.settings;
  const leagueName = $("#setLeague").value.trim();
  const laps = parseInt($("#setLaps").value, 10);
  const pin = $("#setPin").value.trim();
  const requirePin = $("#setRequirePin").checked;
  const theme = $("#setTheme").value;

  if (requirePin && !/^\d{4}$/.test(pin)) { toast("PIN must be exactly 4 digits.", "error"); return; }

  const readMoto = (moto) => $$('input[data-pt-index][data-moto="' + moto + '"]').map(i => parseInt(i.value, 10) || 0);

  s.leagueName = leagueName || "Motocross League";
  s.defaultLaps = Math.max(1, laps || 5);
  s.pin = requirePin ? pin : s.pin;
  s.requirePin = requirePin;
  s.theme = theme;
  s.motoPoints = [readMoto(1), readMoto(2)];

  applyTheme();
  save();
  $("#leagueLabel").textContent = s.leagueName;
  $("#loginStoreName").textContent = s.leagueName;
  $("#loginStoreBadge").textContent = s.leagueName.charAt(0).toUpperCase();
  renderSettings();
  toast("Settings saved.", "ok");
}

function addPointPosition(moto) {
  const idx = Math.max(0, (moto || 1) - 1);
  state.settings.motoPoints = state.settings.motoPoints || [MOTO1_POINTS.slice(), MOTO2_POINTS.slice()];
  if (state.settings.motoPoints[idx].length >= 40) { toast("That's plenty of positions.", "error"); return; }
  state.settings.motoPoints[idx].push(0);
  save();
  renderSettings();
}
function removePointPosition(moto) {
  const idx = Math.max(0, (moto || 1) - 1);
  state.settings.motoPoints = state.settings.motoPoints || [MOTO1_POINTS.slice(), MOTO2_POINTS.slice()];
  if (state.settings.motoPoints[idx].length <= 1) { toast("Need at least one position.", "error"); return; }
  state.settings.motoPoints[idx].pop();
  save();
  renderSettings();
}

function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.settings.theme || "light");
}
function toggleTheme() {
  state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
  applyTheme(); save();
  if (currentView === "settings") renderSettings();
}

/* ------------------------------ export / import / reset ------------------------------ */

function exportBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "mx-lap-backup-" + todayStr() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Backup downloaded.", "ok");
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || !Array.isArray(data.riders) || !data.settings) throw new Error("bad");
      const cloud = state.settings.cloud; // keep this device's connection
      state = ensureState(data);
      state.settings.cloud = cloud;
      persistLocal();
      applyTheme();
      showView("leaderboard");
      replaceCloud();
      toast("Backup restored and pushed to the shared league.", "ok");
    } catch (e) {
      toast("That file is not a valid MXScore backup.", "error");
    }
  };
  reader.readAsText(file);
}

function resetDemo() {
  if (!confirm("Clear all riders, events and results? This cannot be undone.")) return;
  const cloud = state.settings.cloud; // keep this device's connection
  state = seedState();
  state.settings.cloud = cloud;
  persistLocal();
  applyTheme();
  showView("leaderboard");
  replaceCloud();
  toast("All data cleared.");
}

/* ------------------------------ cloud sync ------------------------------ */

const VERSION_KEY = "mxscore.version";
let localVersion = 0;
let pushTimer = null;
let syncTimer = null;

function cloudConfigured() {
  const c = state.settings.cloud || {};
  return !!(c.url && c.anonKey && c.leagueCode);
}

function cloudWritable() {
  const c = state.settings.cloud || {};
  return !!(c.url && c.anonKey && c.leagueCode && c.syncKey);
}

function setSyncStatus(status) {
  const chip = $("#syncChip");
  if (!chip) return;
  chip.dataset.state = status;
  const txt = $("#syncChipText");
  if (txt) txt.textContent =
    status === "synced" ? "Synced" :
    status === "syncing" ? "Syncing…" :
    status === "error" ? "Sync error" :
    status === "readonly" ? "Read-only" : "This device only";
}

async function rpc(name, params) {
  const c = state.settings.cloud;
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
  });
  if (!res.ok) {
    let msg = "Sync failed (" + res.status + ")";
    try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (e) {}
    throw new Error(msg);
  }
  return res.json();
}

function persistVersion() {
  try { localStorage.setItem(VERSION_KEY, String(localVersion)); } catch (e) {}
}

function queuePush() {
  if (!cloudWritable()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 900);
}

async function pushNow() {
  if (!cloudWritable()) return;
  const c = state.settings.cloud;
  setSyncStatus("syncing");
  try {
    const res = await rpc("lap_push", { p_id: c.leagueCode, p_key: c.syncKey, p_base_version: localVersion, p_state: state });
    if (res.ok) {
      localVersion = res.version; persistVersion();
      setSyncStatus("synced");
    } else if (res.conflict) {
      state = ensureState(res.state); localVersion = res.version; persistLocal(); persistVersion(); applyTheme(); refreshAfterSync();
      setSyncStatus("synced");
      toast("Synced — merged with server.");
    }
  } catch (e) {
    setSyncStatus("error");
  }
}

async function pullNow() {
  if (!cloudConfigured()) return;
  const c = state.settings.cloud;
  try {
    const res = await rpc("lap_get", { p_id: c.leagueCode });
    if (!res.exists) {
      if (cloudWritable()) {
        const b = await rpc("lap_bootstrap", { p_id: c.leagueCode, p_key: c.syncKey, p_name: state.settings.leagueName, p_state: state });
        localVersion = b.version; persistVersion();
        setSyncStatus("synced");
      } else {
        setSyncStatus("readonly");
      }
      return;
    }
    if (res.version > localVersion) {
      state = ensureState(res.state); localVersion = res.version; persistLocal(); persistVersion(); applyTheme(); refreshAfterSync();
    }
    setSyncStatus(cloudWritable() ? "synced" : "readonly");
  } catch (e) {
    setSyncStatus("error");
  }
}

function refreshAfterSync() {
  $("#leagueLabel").textContent = state.settings.leagueName;
  $("#loginStoreName").textContent = state.settings.leagueName;
  $("#loginStoreBadge").textContent = state.settings.leagueName.charAt(0).toUpperCase();
  if (currentView === "race") renderRace();
  else showView(currentView);
}

function startSyncPolling() {
  stopSyncPolling();
  if (!cloudConfigured()) return;
  pullNow();
  syncTimer = setInterval(pullNow, 5000);
}

function stopSyncPolling() {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
}

async function syncNow() {
  if (!cloudConfigured()) { toast("Not connected. Set up the shared league in Settings.", "error"); return; }
  setSyncStatus("syncing");
  await pullNow();
  await pushNow();
}

function slugify(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

async function connectCloud() {
  const url = $("#cloudUrl").value.trim();
  const anonKey = $("#cloudAnon").value.trim();
  const leagueCode = slugify($("#cloudLeague").value);
  const syncKey = $("#cloudKey").value.trim();
  if (!url || !anonKey || !leagueCode) { toast("Fill in URL, anon key and league code.", "error"); return; }
  state.settings.cloud = { url: url, anonKey: anonKey, leagueCode: leagueCode, syncKey: syncKey };
  persistLocal();
  setSyncStatus("syncing");
  try {
    const res = await rpc("lap_get", { p_id: leagueCode });
    if (res.exists) {
      state = ensureState(res.state); localVersion = res.version; persistLocal(); persistVersion(); applyTheme(); refreshAfterSync();
      toast(syncKey ? "Connected — league downloaded." : "Connected — read-only view.", "ok");
      setSyncStatus(syncKey ? "synced" : "readonly");
    } else if (syncKey) {
      const b = await rpc("lap_bootstrap", { p_id: leagueCode, p_key: syncKey, p_name: state.settings.leagueName, p_state: state });
      localVersion = b.version; persistVersion();
      toast("Connected — league created.", "ok");
      setSyncStatus("synced");
    } else {
      toast("No league yet — ask the scorer to create it first.", "error");
      setSyncStatus("readonly");
      startSyncPolling();
      renderSettings();
      return;
    }
    startSyncPolling();
    renderSettings();
  } catch (e) {
    setSyncStatus("error");
    toast("Could not connect: " + e.message, "error");
  }
}

function disconnectCloud() {
  if (!confirm("Switch this device to read-only? It will keep viewing the league but can no longer write.")) return;
  state.settings.cloud.syncKey = "";
  persistLocal();
  setSyncStatus("readonly");
  renderSettings();
  toast("Now read-only — viewing only.");
}

// Force-replace the cloud state (used by backup import / reset to demo).
async function replaceCloud() {
  if (!cloudWritable()) return;
  const c = state.settings.cloud;
  try {
    const res = await rpc("lap_replace", { p_id: c.leagueCode, p_key: c.syncKey, p_state: state });
    if (res.ok) { localVersion = res.version; persistVersion(); }
  } catch (e) { /* keep local; a normal push will retry on next save */ }
}

/* ------------------------------ public display ------------------------------ */

let displayTimer = null;
let displayMode = "race";
let displayClass = "All";
let displaySearch = "";
let displaySortKey = "pos";
let displaySortDir = 1;
let displayBodyKey = "";

function openDisplay() {
  $("#displayMode").hidden = false;
  renderDisplay();
  clearInterval(displayTimer);
  displayTimer = setInterval(renderDisplay, 1500);
}

function openPublicDisplay() {
  displayMode = "standings";
  openDisplay();
}

function closeDisplay() {
  $("#displayMode").hidden = true;
  clearInterval(displayTimer);
  displayTimer = null;
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
}

function renderDisplay() {
  const name = String(state.settings.leagueName || "Motocross League").trim();
  const words = name.split(/\s+/);
  const leagueEl = $("#displayLeague");
  if (words.length > 1) {
    const last = words.pop();
    leagueEl.innerHTML = esc(words.join(" ")) + ` <span class="disp-league-accent">${esc(last)}</span>`;
  } else {
    leagueEl.textContent = name;
  }

  $$(".display-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === displayMode));

  const liveRace = allRaces().find(r => r.status === "live");
  $("#displayLive").hidden = !liveRace;

  if (displayMode === "race") {
    $("#displaySub").textContent = liveRace
      ? `Live now · ${liveRace.name}${liveRace.className ? " · " + liveRace.className : ""}`
      : "Live race timing & results";
    renderDisplayRace();
  } else {
    const finished = allRaces().filter(r => r.status === "finished").length;
    const active = state.riders.filter(r => r.active).length;
    const nClasses = displayClasses().length;
    $("#displaySub").textContent = `${nClasses} class${nClasses === 1 ? "" : "es"} · ${active} rider${active === 1 ? "" : "s"} · ${finished} race${finished === 1 ? "" : "s"} finished`;
    renderDisplayStandings();
  }
}

// Classes worth showing on the public display: only those with riders or races.
function displayClasses() {
  const races = allRaces();
  return availableClasses().filter(c =>
    state.riders.some(r => r.klass === c) || races.some(r => r.className === c)
  );
}

function displayRace() {
  const races = allRaces();
  let race = races.find(r => r.status === "live");
  if (!race) {
    const finished = races.filter(r => r.status === "finished");
    race = finished.length ? finished[finished.length - 1] : races[races.length - 1];
  }
  return race || null;
}

function renderDisplayRace() {
  const race = displayRace();
  const body = $("#displayBody");
  if (!race) {
    displayBodyKey = "race|empty";
    body.innerHTML = `<div class="disp-wrap"><div class="disp-empty disp-empty-card">
      <div class="disp-empty-icon">🏁</div>
      <p class="disp-empty-title">No races yet</p>
      <p class="disp-empty-sub">Create an event and a race in the scorer app and it will show up here.</p>
    </div></div>`;
    return;
  }
  displayBodyKey = "race|" + race.id;

  const rows = raceRows(race);
  const order = currentOrder(race);
  const byId = {}; rows.forEach(r => { byId[r.id] = r; });
  const placed = order.map(id => byId[id]).filter(Boolean);
  const leader = placed[0];
  const statusLabel = race.status === "live" ? "LIVE" : race.status === "finished" ? "FINAL" : "UPCOMING";
  const statusClass = race.status === "live" ? "live" : race.status === "finished" ? "final" : "upcoming";
  const tableTitle = race.status === "finished" ? "Final Classification" : race.status === "live" ? "Live Timing" : "Entry List";
  const hint = `${race.lapsTarget || 0} laps · Moto ${race.moto || 1}${race.status === "live" ? " · Race in progress" : ""}`;

  const raceOver = race.status === "finished";
  const titleHasClass = race.className && String(race.name || "").toLowerCase().includes(String(race.className).toLowerCase());

  const trs = placed.map((r, i) => {
    const gap = r.status !== "finished" || !leader
      ? '<span class="disp-gap">—</span>'
      : i === 0
        ? '<span class="disp-gap leader">LEADER</span>'
        : `<span class="disp-gap">+${fmt(r.total - leader.total)}</span>`;
    const posCls = i === 0 ? "p1" : i === 1 ? "p2" : i === 2 ? "p3" : "";
    const avatar = r.rider.photo
      ? `<span class="disp-avatar"><img src="${esc(r.rider.photo)}" alt="" /></span>`
      : `<span class="disp-avatar" style="background:${esc(r.rider.color || "#334155")};color:${contrastText(r.rider.color)}">${esc(r.rider.number)}</span>`;
    // Only call out DNF/DNS once the race is over — while it is live, riders still on track are not DNF.
    const tag = !raceOver ? ""
      : r.status === "dnf" ? '<span class="disp-tag red">DNF</span>'
      : r.status === "dns" ? '<span class="disp-tag">DNS</span>' : "";
    return `<tr>
      <td class="pos-cell"><span class="disp-pos ${posCls}">${i + 1}</span></td>
      <td><span class="disp-rider-num">#${esc(r.rider.number)}</span></td>
      <td><div class="disp-rider-cell">${avatar}<span class="disp-rider-name">${esc(r.rider.name)}</span>${tag}</div></td>
      <td class="right disp-stat">${r.laps}</td>
      <td class="right disp-time">${r.laps ? fmt(r.total) : "—"}</td>
      <td class="right">${gap}</td>
      <td class="right disp-best">${fmt(r.best)}</td>
    </tr>`;
  }).join("");

  body.innerHTML = `<div class="disp-wrap">
    <div class="disp-section-head">
      <span class="disp-bar-mark"></span>
      <h2 class="disp-h2">${esc(race.name)}${race.className && !titleHasClass ? ` <span>${esc(race.className)}</span>` : ""}</h2>
      <span class="disp-status ${statusClass}">${statusLabel}</span>
    </div>
    <section class="disp-table-card">
      <div class="disp-table-head">
        <div class="disp-table-title">
          <h2 class="disp-h2">${tableTitle}</h2>
          <span class="disp-count">${placed.length} Rider${placed.length === 1 ? "" : "s"}</span>
        </div>
        <p class="disp-hint">${esc(hint)}</p>
      </div>
      <div class="disp-table-wrap">
        <table class="disp-table disp-race-table">
          <thead><tr><th>Pos</th><th>Rider #</th><th>Rider Name</th><th class="right">Laps</th><th class="right">Total Time</th><th class="right">Gap</th><th class="right">Best Lap</th></tr></thead>
          <tbody>${trs || '<tr class="disp-empty-row"><td colspan="7">No riders entered in this race yet.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  </div>`;
}

function renderDisplayStandings() {
  const classes = displayClasses();
  if (displayClass !== "All" && !classes.includes(displayClass)) displayClass = "All";
  const key = "standings|" + displayClass + "|" + classes.join(",");
  if (displayBodyKey !== key) {
    displayBodyKey = key;
    $("#displayBody").innerHTML = displayStandingsScaffold(classes);
  }
  updateDisplayStandings();
}

function displayStandingsScaffold(classes) {
  const tabs = ["All"].concat(classes).map(c => {
    const active = c === displayClass;
    const label = c === "All" ? "All classes" : c;
    return `<button type="button" class="disp-tab${active ? " active" : ""}" data-action="display-class" data-value="${esc(c)}">${esc(label)}</button>`;
  }).join("");
  return `<div class="disp-wrap">
    <div class="disp-controls">
      <div class="disp-tabs" role="tablist" aria-label="Race classes">${tabs}</div>
      <div class="disp-search">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="dispSearchInput" type="text" placeholder="Search rider name, #, team or bike…" value="${esc(displaySearch)}" autocomplete="off" />
        <button type="button" class="disp-search-clear" id="dispSearchClear" data-action="display-search-clear" title="Clear search"${displaySearch ? "" : " hidden"}>×</button>
      </div>
    </div>
    <div class="disp-section-head">
      <span class="disp-bar-mark"></span>
      <h2 class="disp-h2">Podium <span>Leaders</span></h2>
      <span class="disp-class-pill" id="dispClassPill"></span>
    </div>
    <div class="disp-podium" id="dispPodium"></div>
    <section class="disp-table-card">
      <div class="disp-table-head">
        <div class="disp-table-title">
          <h2 class="disp-h2">Official Standings</h2>
          <span class="disp-count" id="dispCount">0 Riders</span>
        </div>
        <p class="disp-hint">Click column headers to sort · Live standings update automatically</p>
      </div>
      <div class="disp-table-wrap" id="dispTableWrap">
        <table class="disp-table">
          <thead id="dispHead"></thead>
          <tbody id="dispRows"></tbody>
        </table>
      </div>
      <div class="disp-empty" id="dispEmpty" hidden>
        <div class="disp-empty-icon">🏁</div>
        <p class="disp-empty-title">No results yet</p>
        <p class="disp-empty-sub">Standings will appear here as soon as a race is finished.</p>
      </div>
    </section>
  </div>`;
}

function sortDisplayStandings(list) {
  const key = displaySortKey;
  const val = s => {
    switch (key) {
      case "number": return parseInt(s.rider.number, 10) || 9999;
      case "name": return String(s.rider.name || "").toLowerCase();
      case "wins": return s.wins;
      case "podiums": return s.podiums;
      case "best": return s.bestLap == null ? Number.MAX_SAFE_INTEGER : s.bestLap;
      case "points": return s.points;
      default: return s._pos;
    }
  };
  return list.sort((a, b) => {
    const va = val(a), vb = val(b);
    let d = key === "name" ? String(va).localeCompare(String(vb)) : va - vb;
    if (d === 0) d = a._pos - b._pos;
    return displaySortDir * d;
  });
}

function displayPodiumHtml(top) {
  if (!top.length) return '<div class="disp-podium-empty">No finished races yet — the podium will appear here.</div>';
  const labels = ["1ST PLACE", "2ND PLACE", "3RD PLACE"];
  return top.map((s, i) => {
    const place = i + 1;
    const r = s.rider;
    const photo = r.photo
      ? `<span class="disp-podium-photo"><img src="${esc(r.photo)}" alt="" /></span>`
      : `<span class="disp-podium-photo disp-podium-plate" style="background:${esc(r.color || "#334155")};color:${contrastText(r.color)}">${esc(r.number)}</span>`;
    return `<div class="disp-podium-card place-${place}">
      <span class="disp-watermark" aria-hidden="true">${esc(r.number)}</span>
      <div class="disp-podium-top">
        <div>
          <span class="disp-slat">${labels[i]}</span>
          <div class="disp-num-row">
            <span class="disp-big-num">#${esc(r.number)}</span>
            ${r.klass ? `<span class="disp-tag">${esc(r.klass)}</span>` : ""}
          </div>
        </div>
        <div class="disp-podium-pts">
          <span class="disp-pts-label">Total Pts</span>
          <span class="disp-pts-val">${s.points}</span>
        </div>
      </div>
      <div class="disp-podium-foot">
        <div class="disp-podium-rider">
          ${photo}
          <div class="disp-podium-names">
            <div class="disp-podium-name">${esc(r.name)}</div>
            <div class="disp-podium-meta">${esc(r.team || "Independent")}${r.bike ? " · " + esc(r.bike) : ""}</div>
          </div>
        </div>
        <div class="disp-podium-best"><span>Best Lap</span><b>${fmt(s.bestLap)}</b></div>
      </div>
    </div>`;
  }).join("");
}

function updateDisplayStandings() {
  const full = computeStandings(displayClass).map((s, i) => Object.assign({}, s, { _pos: i + 1 }));

  const pill = $("#dispClassPill");
  if (pill) pill.textContent = displayClass === "All" ? "All classes" : displayClass + " class";

  const podium = $("#dispPodium");
  if (podium) podium.innerHTML = displayPodiumHtml(full.slice(0, 3));

  const q = displaySearch.trim().toLowerCase();
  const rows = sortDisplayStandings(full.slice()).filter(s => !q ||
    [s.rider.name, s.rider.number, s.rider.team, s.rider.bike, s.rider.klass]
      .some(v => String(v || "").toLowerCase().includes(q))
  );
  const leaderPts = full.length ? full[0].points : 0;

  const thead = $("#dispHead");
  if (thead) {
    const cols = [
      { key: "pos", label: "Pos", cls: "" },
      { key: "number", label: "Rider #", cls: "" },
      { key: "name", label: "Rider Name", cls: "" },
      { key: "", label: "Team / Bike", cls: "" },
      { key: "wins", label: "Wins", cls: "right" },
      { key: "podiums", label: "Podiums", cls: "right" },
      { key: "best", label: "Best Lap", cls: "right" },
      { key: "", label: "Gap", cls: "right" },
      { key: "points", label: "Total Pts", cls: "right" },
    ];
    thead.innerHTML = "<tr>" + cols.map(c => {
      if (!c.key) return `<th class="${c.cls}">${c.label}</th>`;
      const active = displaySortKey === c.key;
      const ico = active ? (displaySortDir > 0 ? "▲" : "▼") : "↕";
      return `<th class="${c.cls} sortable${active ? " sorted" : ""}" data-action="display-sort" data-key="${c.key}" title="Sort by ${esc(c.label)}">${c.label}<span class="sort-ico">${ico}</span></th>`;
    }).join("") + "</tr>";
  }

  const tbody = $("#dispRows");
  const wrap = $("#dispTableWrap");
  const empty = $("#dispEmpty");
  const count = $("#dispCount");
  if (count) count.textContent = `${rows.length} Rider${rows.length === 1 ? "" : "s"}`;
  if (empty) empty.hidden = full.length > 0;
  if (wrap) wrap.hidden = full.length === 0;
  if (!tbody) return;
  if (!full.length) { tbody.innerHTML = ""; return; }
  if (!rows.length) {
    tbody.innerHTML = `<tr class="disp-empty-row"><td colspan="9">No riders match your search. <button type="button" class="disp-link" data-action="display-search-clear">Clear search</button></td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map(s => {
    const r = s.rider;
    const posCls = s._pos === 1 ? "p1" : s._pos === 2 ? "p2" : s._pos === 3 ? "p3" : "";
    const avatar = r.photo
      ? `<span class="disp-avatar"><img src="${esc(r.photo)}" alt="" /></span>`
      : `<span class="disp-avatar" style="background:${esc(r.color || "#334155")};color:${contrastText(r.color)}">${esc(r.number)}</span>`;
    const classTag = r.klass ? `<span class="disp-tag">${esc(r.klass)}</span>` : "";
    const bike = r.bike ? `<div class="disp-bike">${esc(r.bike)}</div>` : "";
    const team = r.team ? `<div class="disp-team">${esc(r.team)}</div>` : "";
    const gap = s._pos === 1
      ? '<span class="disp-gap leader">LEADER</span>'
      : (leaderPts - s.points > 0
        ? `<span class="disp-gap">-${leaderPts - s.points}</span>`
        : '<span class="disp-gap">—</span>');
    return `<tr>
      <td class="pos-cell"><span class="disp-pos ${posCls}">${s._pos}</span></td>
      <td><span class="disp-rider-num">#${esc(r.number)}</span></td>
      <td><div class="disp-rider-cell">${avatar}<span class="disp-rider-name">${esc(r.name)}</span>${classTag}</div></td>
      <td>${bike}${team}${!bike && !team ? '<span class="disp-team">—</span>' : ""}</td>
      <td class="right disp-stat">${s.wins}</td>
      <td class="right disp-stat">${s.podiums}</td>
      <td class="right disp-best">${fmt(s.bestLap)}</td>
      <td class="right">${gap}</td>
      <td class="right disp-pts">${s.points}</td>
    </tr>`;
  }).join("");
}

/* ------------------------------ topbar clock ------------------------------ */

function tickClock() {
  const d = new Date();
  $("#clockDate").textContent = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  $("#clockTime").textContent = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/* ------------------------------ event wiring ------------------------------ */

document.addEventListener("click", function (e) {
  const nav = e.target.closest("[data-nav]");
  if (nav) { showView(nav.dataset.nav); return; }

  const key = e.target.closest("[data-key]");
  if (key && !$("#loginScreen").hidden) { loginKey(key.dataset.key); return; }

  const act = e.target.closest("[data-action]");
  if (!act) return;
  const a = act.dataset.action;
  const id = act.dataset.id;

  switch (a) {
    case "modal-close": closeModal(); break;
    case "theme": toggleTheme(); break;
    case "lb-class": lbClass = act.dataset.value; renderLeaderboard(); break;
    case "lb-export": exportLeaderboard(); break;

    case "rider-add": openModal(riderForm(null)); break;
    case "rider-edit": openModal(riderForm(getRider(id))); break;
    case "rider-delete": deleteRider(id); break;
    case "riders-class": ridersClass = act.dataset.value; renderRiders(); break;
    case "photo-upload": { const f = $("#riderPhotoFile"); if (f) f.click(); } break;
    case "photo-remove": pendingPhoto = ""; updatePhotoPreview(); break;

    case "event-add": openModal(eventForm(null)); break;
    case "event-edit": openModal(eventForm(findEvent(id))); break;
    case "event-delete": deleteEvent(id); break;
    case "race-add": openModal(raceForm(null, act.dataset.event)); renderRaceEntries(); break;
    case "race-edit": openModal(raceForm(findRace(id), state.events.find(ev => (ev.races || []).some(r => r.id === id))?.id)); renderRaceEntries(); break;
    case "race-delete": deleteRace(id); break;
    case "race-open": openRace(id); break;

    case "race-back": showView("races"); break;
    case "race-tab": raceTab = act.dataset.tab; renderRace(); if (raceTab === "timing") { const rr = findRace(raceId); if (rr && rr.status === "live") focusQuickEntry(); } break;
    case "race-start": startRace(findRace(raceId)); break;
    case "race-finish": finishRace(findRace(raceId)); break;
    case "race-reopen": reopenRace(findRace(raceId)); break;
    case "race-undo": undoLastLap(findRace(raceId)); break;
    case "tap": recordLap(findRace(raceId), id); break;
    case "lap-add": openModal(lapModal(findRace(raceId))); break;
    case "lap-del": deleteLap(findRace(raceId), id, parseInt(act.dataset.i, 10)); break;
    case "order-up": moveOrder(findRace(raceId), id, -1); break;
    case "order-down": moveOrder(findRace(raceId), id, 1); break;
    case "result-toggle": resultsExpanded[id] = !resultsExpanded[id]; renderRace(); break;
    case "results-export": exportRaceResults(findRace(raceId)); break;
    case "race-entries-add": openModal(entriesModal(findRace(raceId))); break;
    case "race-entry-remove": removeEntry(findRace(raceId), id); break;

    case "settings-save": saveSettings(); break;
    case "points-add": addPointPosition(parseInt(act.dataset.moto, 10) || 1); break;
    case "points-remove": removePointPosition(parseInt(act.dataset.moto, 10) || 1); break;
    case "class-add": addClass(); break;
    case "class-remove": removeClass(act.dataset.name); break;
    case "export": exportBackup(); break;
    case "import-trigger": $("#importFile").click(); break;
    case "reset": resetDemo(); break;

    case "cloud-connect": connectCloud(); break;
    case "cloud-disconnect": disconnectCloud(); break;
    case "sync-now": syncNow(); break;
    case "display-open": openDisplay(); break;
    case "display-tab": displayMode = act.dataset.tab; renderDisplay(); break;
    case "display-class": displayClass = act.dataset.value; renderDisplay(); break;
    case "display-sort": {
      const k = act.dataset.key;
      if (displaySortKey === k) displaySortDir = -displaySortDir;
      else { displaySortKey = k; displaySortDir = (k === "wins" || k === "podiums" || k === "points") ? -1 : 1; }
      renderDisplay();
      break;
    }
    case "display-search-clear": {
      displaySearch = "";
      const si = $("#dispSearchInput");
      if (si) { si.value = ""; si.focus(); }
      const sc = $("#dispSearchClear");
      if (sc) sc.hidden = true;
      updateDisplayStandings();
      break;
    }
    case "display-close": closeDisplay(); break;
    case "display-fullscreen": toggleFullscreen(); break;
  }
});

// Track checkbox state in race/entries forms (delegated change)
document.addEventListener("change", function (e) {
  const box = e.target.closest('input[type="checkbox"][data-entry]');
  if (box && typeof raceFormEntries !== "undefined") {
    const id = box.dataset.entry;
    if (box.checked && !raceFormEntries.includes(id)) raceFormEntries.push(id);
    else if (!box.checked) raceFormEntries = raceFormEntries.filter(x => x !== id);
  }
  // status select
  const sel = e.target.closest('select[data-action="status-set"]');
  if (sel) { setStatus(findRace(raceId), sel.dataset.id, sel.value); }
  // bike select -> auto plate colour
  const bike = e.target.closest('select[name="bike"]');
  if (bike) onBikeChange(bike);
  // race class select -> refresh rider checklist to that class
  const cls = e.target.closest('select[name="className"]');
  if (cls && cls.closest('form[data-form="race"]')) renderRaceEntries();
  // class colour swatch
  const cc = e.target.closest('input[data-class-color]');
  if (cc) { (state.settings.classColors = state.settings.classColors || {})[cc.dataset.classColor] = cc.value; save(); }
});

document.addEventListener("change", function (e) {
  if (e.target && e.target.id === "riderPhotoFile") {
    handlePhotoFile(e.target.files && e.target.files[0]);
    e.target.value = "";
  }
});

document.addEventListener("input", function (e) {
  if (e.target && e.target.id === "dispSearchInput") {
    displaySearch = e.target.value;
    const clear = $("#dispSearchClear");
    if (clear) clear.hidden = !displaySearch;
    if (displayMode === "standings" && !$("#displayMode").hidden) updateDisplayStandings();
  }
});

document.addEventListener("submit", function (e) {
  const form = e.target;
  if (!form.dataset.form) return;
  e.preventDefault();
  switch (form.dataset.form) {
    case "rider": saveRider(form); break;
    case "event": saveEvent(form); break;
    case "race": saveRace(form); break;
    case "lap": saveLap(form); break;
    case "entries": saveEntries(form, findRace(raceId)); break;
  }
});

$("#modalRoot").addEventListener("click", function (e) { if (e.target === this) closeModal(); });

$("#logoutBtn").addEventListener("click", signOut);
$("#themeBtn").addEventListener("click", toggleTheme);
$("#publicViewBtn").addEventListener("click", openPublicDisplay);

$("#importFile").addEventListener("change", function () {
  if (this.files && this.files[0]) importBackup(this.files[0]);
  this.value = "";
});

document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") {
    if (!$("#displayMode").hidden) { closeDisplay(); return; }
    if (!$("#modalRoot").hidden) closeModal();
    return;
  }

  const loginHidden = $("#loginScreen").hidden;
  if (!loginHidden) {
    if (/^\d$/.test(e.key)) loginKey(e.key);
    else if (e.key === "Backspace") loginKey("back");
    return;
  }

  // Fullscreen toggle while the public display is open (ignore while typing in the search box).
  const dispTag = document.activeElement ? document.activeElement.tagName : "";
  const typingInDisplay = dispTag === "INPUT" || dispTag === "TEXTAREA";
  if ((e.key === "f" || e.key === "F") && !$("#displayMode").hidden && !typingInDisplay) {
    e.preventDefault();
    toggleFullscreen();
    return;
  }

  // Quick number entry during live timing.
  const race = currentView === "race" ? findRace(raceId) : null;
  const live = race && race.status === "live" && raceTab === "timing";
  if (!live) return;
  const input = $("#quickEntry");
  if (!input) return;
  const tag = document.activeElement ? document.activeElement.tagName : "";
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  if (!typing) {
    if (/^\d$/.test(e.key)) { e.preventDefault(); input.value = (input.value + e.key).slice(0, 4); }
    else if (e.key === "Backspace") { e.preventDefault(); input.value = input.value.slice(0, -1); }
    else if (e.key === "Enter") { e.preventDefault(); quickLap(); }
  } else if (document.activeElement === input && e.key === "Enter") {
    e.preventDefault(); quickLap();
  }
});

/* ------------------------------ boot ------------------------------ */

load();
localVersion = parseInt(localStorage.getItem(VERSION_KEY) || "0", 10) || 0;
applyTheme();
tickClock();
setInterval(tickClock, 1000);

if (cloudConfigured()) {
  startSyncPolling();
} else {
  setSyncStatus("local");
}

if (state.settings.requirePin) {
  $("#loginScreen").hidden = false;
  $("#app").hidden = true;
  $("#demoHint").hidden = false;
  $("#loginStoreName").textContent = state.settings.leagueName || "MXScore";
  $("#loginStoreBadge").textContent = (state.settings.leagueName || "M").charAt(0).toUpperCase();
} else {
  $("#demoHint").hidden = true;
  enterApp();
}
