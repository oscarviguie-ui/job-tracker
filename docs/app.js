import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { startFrom } from "./dates.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// ───────────────────────────── vocabulary ─────────────────────────────
// One status per row. The Excel's three ticks are facts derived from it (the database keeps them in step):
// Applied = anything past "To apply" except Skipped; Response = Rejected, Interview, Offer, Accepted;
// Positive = Interview, Offer, Accepted. Dates stamp themselves when a row moves forward.
const STATUSES = [
  { id: "saved", label: "To apply", tone: "pending" },
  { id: "applied", label: "Applied", tone: "applied" },
  { id: "interview", label: "Interview", tone: "positive" },
  { id: "offer", label: "Offer", tone: "offer" },
  { id: "accepted", label: "Accepted", tone: "offer" },
  { id: "rejected", label: "Rejected", tone: "negative" },
  { id: "skipped", label: "Skipped", tone: "skipped" },
  { id: "missed", label: "Missed", tone: "skipped" }, // the ad closed before you applied
  // older values, shown if a row has them but not offered
  { id: "no_response", label: "Applied", tone: "applied", legacy: true },
  { id: "withdrawn", label: "Withdrawn", tone: "skipped", legacy: true },
];
const STATUS = Object.fromEntries(STATUSES.map((s) => [s.id, s]));
const ATS_LABEL = {
  workday: "Workday", smartrecruiters: "SmartRecruiters", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby",
  recruitee: "Recruitee", teamtailor: "Teamtailor", personio: "Personio", oracle: "Oracle", successfactors: "SuccessFactors",
  pinpoint: "Pinpoint", jibe: "Jibe", phenom: "Phenom", workable: "Workable", bamboohr: "BambooHR", feed: "Job feed",
  sitemap: "Site map", links: "Page links", browser: "Browser", agent: "Daily agent", alerts: "Alert emails", unknown: "By hand",
};

// ───────────────────────────── state ─────────────────────────────
const S = {
  user: null,
  view: "applications",
  companies: [],
  apps: [],
  settings: null,
  inbox: [],             // postings for the current inbox tab
  inboxTab: "new",       // new | all | dismissed
  inboxQuery: "",
  inboxF: loadInboxFilters(),    // inbox filters, each a list of ticked values: { kinds, places, starts, posted, categories, companies }
  inboxFacets: null,             // counts per value, from the database (each facet ignores its own filter)
  inboxTotal: 0,                 // postings that pass the filters (the list shows the newest 300)
  imenu: null,                   // the open inbox filter menu: { key }
  cursor: 0,
  appsQuery: "",
  sort: { key: null, dir: 1 },   // null = the log's own order (oldest row first, like the Excel)
  colFilters: loadColFilters(),  // Excel-style column filters: { key: { in: [values] } | { has: "text" } }
  fmenu: null,                   // the open column menu: { key }
  pendingLink: null,             // a link shared to the app, waiting for Save for later / Already applied
  season: null,                  // which round of applications the log shows; null = the current one
  drawer: null,          // { type: 'app'|'company', id|null }
  detect: null,          // detection preview in Companies
  coSectors: [],                 // Companies page: sectors shown (none = all)
  coShow: "all",                 // all | watched | paused | manual | failed
  coMenu: null,
  spotClosed: (() => { try { return !!localStorage.getItem("jt.spotClosed"); } catch { return false; } })(),                  // the open dropdown on the Companies page: sector | show
  coLayout: (() => { try { return localStorage.getItem("jt.coLayout") || "table"; } catch { return "table"; } })(), // table | links (the careers pages, as tiles)
  coQuery: "",
  coAdd: false,                  // the "add a company" form is open
  newCount: 0,
  freshCount: 0,                 // inbox matches first found in the last 24 hours, across every check (the nav badge)
  brands: {},                    // company key → { domain, icon_url } from the brand function
  letters: [],                   // stored cover letters (Letters page)
  letterEdit: null,              // the letter open in the preview / quick editor
  letterReplace: null,           // id of the letter whose file is being replaced
  insightsOpen: (() => { try { return localStorage.getItem("jt:insights") === "1"; } catch { return false; } })(), // the trends panel under the status bar
  trendSplit: (() => { try { return localStorage.getItem("jt:trendSplit") || "fresh"; } catch { return "fresh"; } })(), // fresh | field | level
  mapOpen: (() => { try { return localStorage.getItem("jt:map") === "1"; } catch { return false; } })(), // the map under the trends
  mapView: null,                 // europe | world; null = whichever holds most of your applications
  land: null, geo: null,         // loaded when the map first opens
};

function localGet(k, d) { try { return localStorage.getItem("jt:" + k) ?? d; } catch { return d; } }
function localSet(k, v) { try { localStorage.setItem("jt:" + k, v); } catch { /* private mode */ } }
function loadColFilters() { try { return JSON.parse(localGet("colFilters", "{}")) ?? {}; } catch { return {}; } }
function loadInboxFilters() { try { return JSON.parse(localGet("inboxF", "{}")) ?? {}; } catch { return {}; } }

// ───────────────────────────── helpers ─────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u ?? "") ? esc(u) : "");
const today = () => new Date().toISOString().slice(0, 10);
const fold = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const daysBetween = (a, b = today()) => Math.round((new Date(b) - new Date(a)) / 86400000);
function fmtDate(d) {
  if (!d) return "";
  const dt = new Date(d.length === 10 ? d + "T12:00:00" : d);
  const sameYear = dt.getFullYear() === new Date().getFullYear();
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}
function relTime(ts) {
  if (!ts) return "never";
  const mins = Math.round((Date.now() - new Date(ts)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
function fail(error, what) {
  console.error(error);
  toast(`${what}: ${error.message ?? error}`);
}

// ───────────────────────────── data ─────────────────────────────
async function loadCore() {
  const [c, a, s, n, b, t, f] = await Promise.all([
    sb.from("companies").select("*").order("name"),
    sb.from("applications").select("*").order("id", { ascending: true }),
    sb.from("settings").select("*").eq("id", 1).single(),
    sb.from("postings").select("id", { count: "exact", head: true }).eq("state", "new").eq("matched", true).eq("is_open", true).gte("posted_sort", newSince()),
    sb.from("brands").select("*"),
    sb.from("letters").select("*").order("category").order("name"),
    freshQuery(),
  ]);
  for (const r of [c, a, s, n]) if (r.error) throw r.error;
  S.brands = Object.fromEntries((b.data ?? []).map((x) => [x.key, x]));
  S.companies = c.data;
  S.apps = a.data;
  S.settings = s.data;
  S.newCount = n.count ?? 0;
  S.freshCount = f.count ?? 0;
  S.letters = t.data ?? [];     // the Letters page still opens (empty) if the table isn't there yet
}
async function loadInbox() {
  // Filtering and counting happen in the database (public.inbox), so "All open postings" stays quick with 14 000 ads.
  // Order: newest posting date first (boards without one fall back to the day the ad was first seen), then soonest
  // start, then type (graduate programmes, internships, VIE, jobs).
  const [{ data, error }, days] = await Promise.all([
    sb.rpc("inbox", { p: { tab: S.inboxTab, q: S.inboxQuery, ...S.inboxF } }),
    sb.rpc("check_days"),
  ]);
  if (error) throw error;
  S.checkDays = days.error ? {} : days.data ?? {};
  for (const p of data.rows) {
    p.companies = { name: p.company };
    // Until the ad has been read, a start date stated in the title still shows.
    const st = p.starts ? { text: p.starts, from: p.starts_on } : startFrom(p.title, null, p.posted_at ?? today());
    p._starts = st?.text ?? null;
    p._startsOn = st?.from ?? null;
  }
  S.inbox = data.rows;
  S.inboxTotal = data.total;
  S.inboxFacets = data.facets;
  S.cursor = Math.min(S.cursor, Math.max(0, data.rows.length - 1));
}
// New matches the checks found in the last 24 hours (the morning careers scrape, the evening alerts, JobTeaser…
// all added together), still waiting in the inbox.
function freshQuery() {
  return sb.from("postings").select("id", { count: "exact", head: true }).eq("state", "new").eq("matched", true).eq("is_open", true)
    .gte("first_seen", new Date(Date.now() - 864e5).toISOString());
}
const freshBadge = () => (S.freshCount ? `<span class="count" title="${S.freshCount} new in the last 24 hours">${S.freshCount > 99 ? "99+" : S.freshCount}</span>` : "");
async function refreshCount() {
  const [{ count }, f] = await Promise.all([
    sb.from("postings").select("id", { count: "exact", head: true }).eq("state", "new").eq("matched", true).eq("is_open", true).gte("posted_sort", newSince()),
    freshQuery(),
  ]);
  S.newCount = count ?? 0;
  S.freshCount = f.count ?? 0;
}

// ───────────────────────────── shell ─────────────────────────────
const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="var(--grid)"/><rect x="6" y="19" width="4" height="7" fill="var(--s-applied)"/><rect x="12" y="13" width="4" height="13" fill="var(--s-interview)"/><rect x="18" y="9" width="4" height="17" fill="var(--s-offer)"/><rect x="24" y="5" width="4" height="21" fill="var(--s-accepted)"/></svg>`;
const ICONS = {
  inbox: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/></svg>`,
  applications: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M3 10h18"/></svg>`,
  companies: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V5l7-2v18M11 9l9 2v10M7 8h1M7 12h1M7 16h1M15 14h1M15 17h1M2 21h20"/></svg>`,
  letters: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`,
  settings: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>`,
};

function shell(content) {
  const tab = (id, label, extra = "") =>
    `<a href="#${id}" ${S.view === id ? 'aria-current="page"' : ""}>${ICONS[id]}<span>${label}</span>${extra}</a>`;
  return `<div class="shell">
    <header class="topbar"><div class="topbar-inner">
      <div class="brand">${LOGO}<span>Job Tracker</span></div>
      <nav class="nav" aria-label="Sections">
        ${tab("applications", "Applications")}
        ${tab("inbox", "Inbox", freshBadge())}
        ${tab("companies", "Companies")}
        ${tab("letters", "Letters")}
        ${tab("settings", "Settings")}
      </nav>
      <div class="spacer"></div>
    </div></header>
    <main id="main" class="wide">${content}</main>
  </div>${S.drawer ? drawerHtml() : ""}`;
}

// Scrolling areas that keep their place when the page is redrawn on the same view (closing a row's panel, saving,
// filtering), so you don't land back at the top of the table.
const KEEP_SCROLL = [".log-scroll", ".table-wrap", ".letters-mini"];
let renderedView = null;
async function render() {
  const app = $("#app");
  if (!S.user) { app.innerHTML = authView(); bindAuth(); return; }
  const views = { inbox: inboxView, applications: appsView, companies: companiesView, letters: lettersView, settings: settingsView };
  const same = renderedView === S.view;
  const kept = same ? KEEP_SCROLL.map((q) => { const el = $(q); return el ? [q, el.scrollTop, el.scrollLeft] : null; }).filter(Boolean) : [];
  const pageY = window.scrollY;
  app.innerHTML = shell((views[S.view] ?? appsView)());
  renderedView = S.view;
  if (same) {
    for (const [q, top, left] of kept) { const el = $(q); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
    window.scrollTo(0, pageY);
  }
  bindView();
  setTimeout(ensureBrands, 300);
}

// ───────────────────────────── auth ─────────────────────────────
function authView(msg = "", err = false) {
  return `<div class="auth"><div class="auth-card">
    <div class="brand">${LOGO}<span>Job Tracker</span></div>
    <h1>Sign in</h1>
    <p class="sub">New postings from your target companies every morning, and every application in one place.</p>
    <form id="auth-form" novalidate>
      <label class="field"><span>Email</span><input type="email" name="email" autocomplete="email" required></label>
      <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required minlength="8"></label>
      <div class="row">
        <button class="btn primary" type="submit" name="mode" value="in">Sign in</button>
        <button class="btn" type="submit" name="mode" value="up">Create account</button>
      </div>
      <div id="auth-msg">${msg ? `<div class="note ${err ? "err" : ""}">${esc(msg)}</div>` : ""}</div>
    </form>
  </div></div>`;
}
function bindAuth() {
  const form = $("#auth-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value ?? "in";
    const email = form.email.value.trim();
    const password = form.password.value;
    const msg = $("#auth-msg");
    if (!email || password.length < 8) { msg.innerHTML = `<div class="note err">Enter your email and a password of at least 8 characters.</div>`; return; }
    e.submitter.disabled = true;
    if (mode === "up") {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      e.submitter.disabled = false;
      if (error) { msg.innerHTML = `<div class="note err">${esc(error.message)}</div>`; return; }
      if (!data.session) { msg.innerHTML = `<div class="note">Account created. Open the confirmation email, then come back and sign in.</div>`; return; }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      e.submitter.disabled = false;
      if (error) { msg.innerHTML = `<div class="note err">${esc(error.message)}</div>`; return; }
    }
  });
}

// ───────────────────────────── page header ─────────────────────────────
// Every tab opens the same way as Applications: the title, its main control, and the numbers that matter, on one line.
function pageHead(title, control = "", stats = [], extra = "", tail = "") {
  const dt = (label, short) => `<dt>${short ? `<span class="l-long">${label}</span><span class="l-short">${short}</span>` : label}</dt>`;
  const dl = stats.length ? `<dl class="ratios${stats.length === 1 && !tail ? " one" : ""}">${stats.map(([n, label, attrs = "", cls = "", short = ""]) =>
    attrs ? `<button type="button" class="stat ${cls}" ${attrs}>${dt(label, short)}<dd>${n}</dd></button>` : `<div class="${cls}">${dt(label, short)}<dd>${n}</dd></div>`).join("")}${tail}</dl>` : "";
  return `<div class="log-head"><h1>${title}</h1>${control}${dl}${extra}</div>`;
}

// ───────────────────────────── inbox ─────────────────────────────
function inboxView() {
  const tabs = [["new", "New for you"], ["all", "All open postings"], ["dismissed", "Dismissed"]];
  const rows = S.inbox, filtered = activeInboxFilters().length > 0;
  let body;
  if (!rows.length) {
    const active = S.companies.filter((c) => c.active && c.ats !== "unknown").length;
    body = `<div class="feed"><div class="empty">${
      filtered ? `<h2>Nothing matches these filters</h2><p>Untick a few values, or clear the filters.</p><button class="btn" data-act="clear-inbox-filters">Clear filters</button>`
      : S.inboxTab === "new"
        ? active
          ? `<h2>You're up to date</h2><p>New postings that match your keywords land here after each morning check. Last check: ${esc(relTime(lastRun()))}.</p><button class="btn" data-act="run-all">Check all companies now</button>`
          : `<h2>No companies to watch yet</h2><p>Add the careers pages you care about and they'll be checked every morning.</p><a class="btn primary" href="#companies">Add companies</a>`
        : `<h2>Nothing here</h2><p>Try another search.</p>`
    }</div></div>`;
  } else {
    // One group per posting day, each in its own panel under a date heading.
    const groups = [];
    rows.forEach((p, i) => {
      const key = String(p.posted_sort ?? "").slice(0, 10);
      if (!groups.length || groups.at(-1).key !== key) groups.push({ key, items: [] });
      groups.at(-1).items.push([p, i]);
    });
    const label = (k) => esc(dayLabel(k).replace(/^on /, "")).replace(/^./, (c) => c.toUpperCase());
    const cols = `<span class="dh-col">Position</span><span class="dh-col">Contract</span><span class="dh-col">Starts</span><span class="dh-col">Location</span><span class="dh-col">Posted</span><span class="dh-col">Source</span><span></span>`;
    body = `${spotlightHtml(rows)}<div class="feed" id="feed">
      ${groups.map((g) => `<section class="day-group"><div class="day-list">
        <div class="day-head"><span class="dh-date"><b>${label(g.key)}</b> <span>${g.items.length} ${g.items.length === 1 ? "posting" : "postings"}</span></span>${cols}</div>
        ${g.items.map(([p, i]) => postingRow(p, i)).join("")}
        ${dayChecks(g.key)}
      </div></section>`).join("")}
    </div>
    ${S.inboxTotal > rows.length ? `<p class="faint small feed-more">Showing the newest ${rows.length} of ${S.inboxTotal}. Narrow the filters to see the rest.</p>` : ""}`;
  }
  const short = { new: "New", all: "All", dismissed: "Dismissed" };
  const tabsHtml = `<div class="seg" role="group" aria-label="Which postings">${tabs.map(([id, l]) => `<button data-inbox-tab="${id}" aria-pressed="${S.inboxTab === id}"><span class="l-long">${l}</span><span class="l-short">${short[id]}</span>${id === "new" && S.newCount ? ` <b class="seg-n">${S.newCount}</b>` : ""}</button>`).join("")}</div>`;
  const todayN = rows.filter((p) => String(p.posted_sort ?? "").slice(0, 10) === today()).length;
  const stats = S.inboxTab === "new" ? [[S.newCount, "new"], [todayN, "posted today", "", "", "today"], [esc(relTime(lastRun())), "last check", "", "", "checked"]] : [[S.inboxTotal, S.inboxTab === "all" ? "open" : "dismissed"]];
  const dismissAll = S.inboxTab === "new" && rows.length ? `Dismiss ${filtered ? "these" : "all"} ${rows.length}` : "";
  return `
    ${pageHead("Inbox", tabsHtml, stats, "", dismissAll ? `<button class="linklike dl-act show-m" data-act="dismiss-visible">${dismissAll}</button>` : "")}
    <div class="toolbar ibar">
      <input class="search" type="search" id="inbox-q" placeholder="Search titles and companies" value="${esc(S.inboxQuery)}" title="Keys: j / k to move, o to open, t to track, d to dismiss">
      <div class="ifilters" role="group" aria-label="Filters">${IDIMS.map((d) => inboxChip(d)).join("")}</div>
      ${filtered ? `<span class="ifilters-count">${S.inboxTotal}</span><button type="button" class="linklike" data-act="clear-inbox-filters">Clear</button>` : ""}
      <span class="spacer"></span>
      ${dismissAll ? `<button class="btn sm ghost hide-m" data-act="dismiss-visible">${dismissAll}</button>` : ""}
    </div>
    ${body}`;
}
const KINDS = [["graduate", "Graduate programme"], ["internship", "Internship"], ["vie", "VIE"], ["apprenticeship", "Apprenticeship"], ["job", "Job"]];
const KIND_LABEL = { graduate: "Graduate programme", internship: "Internship", vie: "VIE", apprenticeship: "Apprenticeship" };
const KIND_CONTRACT = { graduate: "Graduate Program", internship: "Stage", vie: "VIE", apprenticeship: "Alternance" };
function dayLabel(d) {
  if (!d) return "";
  const diff = daysBetween(d);
  if (diff === 0) return "today";
  if (diff === 1) return "yesterday";
  return `on ${fmtDate(d)}`;
}
function lastRun() {
  return S.companies.map((c) => c.last_run_at).filter(Boolean).sort().at(-1);
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
function postingContract(p) {
  const text = `${p.title ?? ""} ${p.summary ?? ""}`;
  const base = KIND_LABEL[p.kind] ?? ({ CDD: "Fixed-term (CDD)", CDI: "Permanent (CDI)" })[guessContract(p.title ?? "") ?? ""]
    ?? (/\bcdi\b|permanent/i.test(text) ? "Permanent (CDI)" : /\bcdd\b|fixed[- ]term/i.test(text) ? "Fixed-term (CDD)" : "Job");
  const d = text.match(/(\d{1,2}(?:\s*[-–à]\s*\d{1,2})?)\s*(months?|mois)\b/i);
  return { base, length: d ? `${d[1].replace(/\s+/g, "")} ${/mois/i.test(d[2]) ? "months" : d[2].toLowerCase().replace(/^month$/, "months")}` : null };
}
const ICON_PIN = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;
// The line under each day: how the checks of the companies' careers pages went that day.
function dayChecks(day) {
  const d = S.checkDays?.[day];
  if (!d?.checked) return "";
  const names = d.names ?? [];
  const list = names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
  return `<div class="day-foot${d.failed ? " bad" : ""}">${d.failed
    ? `<span><b>${d.failed} of ${d.checked}</b> careers-page checks failed that day</span><span class="df-names" title="${esc(names.join(", "))}">${esc(list)}</span><button type="button" class="linklike" data-act="show-failed">See why</button>`
    : `<span>All ${d.checked} careers-page checks worked that day</span>`}</div>`;
}
// "New for you" covers postings from the last 45 days (older ones still open stay under "All open postings").
function newSince() { const d = new Date(); d.setDate(d.getDate() - 45); return d.toLocaleDateString("en-CA", { timeZone: "Europe/Paris" }); }

// ───────────────────────────── spotlight ─────────────────────────────
// The few postings most worth a look right now, scored on start window, level, themes, freshness, employer,
// the sectors you actually track, location and red flags. Each pick says why it was chosen.
const SPOT_DEFAULTS = {
  enabled: true, picks: 5, perCompany: 2, minScore: 35,
  window: 30, outsideWindow: true,
  level: 20, levelKinds: ["internship", "graduate", "vie"], levelWordsPts: 12, levelWords: ["junior", "analyst", "analyste", "associate", "stagiaire", "entry level"],
  theme: 5, themeMax: 15, themes: ["market", "marché", "trading", "power", "électricité", "gas", "gaz", "LNG", "project finance", "infrastructure", "M&A", "transition", "renewable", "renouvelable", "climat"],
  fresh2: 15, fresh7: 8, fresh21: 3,
  big: 5, sector: 10,
  home: 10, homePlaces: ["Paris", "Île-de-France", "La Défense", "Courbevoie", "Puteaux", "Nanterre", "Rueil", "Boulogne", "Issy", "Saint-Denis", "La Garenne", "Levallois", "Neuilly"],
  reloc: 3,
  flags: 20, flagWords: ["senior", "lead", "manager", "director", "principal", "head of", "3+ years", "5+ years"],
};
const spotCfg = () => ({ ...SPOT_DEFAULTS, ...(S.settings?.spotlight ?? {}) });
const hasWord = (text, words) => { const t = fold(text); return words.filter((w) => w && t.includes(fold(w))); };
function spotlightPicks(rows) {
  const st = S.settings ?? {}, cfg = spotCfg(), today0 = today();
  const hasWindow = !!(st.available_from || st.available_until);
  const sectorCount = {};
  for (const a of S.apps) { const c = S.companies.find((x) => x.id === a.company_id || x.name === a.company); if (c?.category) sectorCount[c.category] = (sectorCount[c.category] ?? 0) + 1; }
  const topSector = Math.max(1, ...Object.values(sectorCount));
  const reloc = st.relocation_locations ?? [];
  const add = (why, pts, label) => { if (pts) why.push([pts, label]); return pts || 0; };
  const scored = rows.filter((p) => p.state === "new" && p.matched && p.is_open && !p.application_id).map((p) => {
    const why = []; let score = 0;
    const c = S.companies.find((x) => x.id === p.company_id);
    if (p._startsOn) {
      const flag = windowFlag({ from: p._startsOn, to: p._startsOn });
      if (flag && cfg.outsideWindow) return null;
      if (!flag && hasWindow) score += add(why, cfg.window, "Starts inside your window");
    }
    if (cfg.levelKinds.includes(p.kind)) score += add(why, cfg.level, "The level you're after");
    else if (hasWord(p.title, cfg.levelWords).length) score += add(why, cfg.levelWordsPts, "Entry-level title");
    const themes = [...new Set(hasWord(p.title, cfg.themes).map((w) => w.toLowerCase()))];
    if (themes.length) score += add(why, Math.min(cfg.themeMax, themes.length * cfg.theme), themes.slice(0, 3).join(" · "));
    const age = Math.max(0, Math.round((new Date(today0) - new Date(String(p.posted_sort ?? today0).slice(0, 10))) / 864e5));
    const fresh = age <= 2 ? cfg.fresh2 : age <= 7 ? cfg.fresh7 : age <= 21 ? cfg.fresh21 : 0;
    score += add(why, fresh, age === 0 ? "Posted today" : `Posted ${age} ${age === 1 ? "day" : "days"} ago`);
    if (c?.big) score += add(why, cfg.big, "Big employer");
    const sc = sectorCount[c?.category] ? Math.round(cfg.sector * sectorCount[c.category] / topSector) : 0;
    score += add(why, sc, `${c?.category}: a sector you track`);
    if (hasWord(p.location ?? "", cfg.homePlaces).length) score += add(why, cfg.home, "In your home area");
    else if (hasWord(p.location ?? "", reloc).length) score += add(why, cfg.reloc, "One of your relocation cities");
    if (hasWord(`${p.title} ${p.summary ?? ""}`, cfg.flagWords).length) score -= Math.abs(cfg.flags);
    return { p, score, why: why.sort((x, y) => y[0] - x[0]).slice(0, 3).map(([, l]) => l) };
  }).filter((x) => x && x.score >= cfg.minScore).sort((x, y) => y.score - x.score);
  const perCo = {}, picks = [];
  for (const x of scored) {
    const k = x.p.company_id + "|" + (x.p.via ? x.p.company : "");
    if ((perCo[k] = (perCo[k] ?? 0) + 1) > cfg.perCompany) continue;
    picks.push(x);
    if (picks.length >= cfg.picks) break;
  }
  return picks;
}
function spotlightHtml(rows) {
  S.spotIds = new Set();
  if (S.inboxTab !== "new" || spotCfg().enabled === false) return "";
  const picks = spotlightPicks(rows);
  S.spotIds = new Set(picks.map(({ p }) => p.id));
  if (!picks.length) return "";
  const shut = S.spotClosed;
  const card = ({ p, why }) => {
    const i = rows.indexOf(p), k = postingContract(p);
    return `<article class="spot-card" data-posting="${p.id}">
      <div class="spot-co">${logoHtml(p.companies?.name, "sm")}<span>${esc(p.companies?.name)}</span><i class="spot-mark" aria-hidden="true">★</i></div>
      <a class="spot-title" href="${safeUrl(p.url)}" target="_blank" rel="noopener" title="${esc(p.title)}">${esc(p.title)}</a>
      <div class="spot-facts"><span class="tag ${KIND_LABEL[p.kind] ? `kind-${esc(p.kind)}` : "kind-job"}">${esc(k.base)}</span>${p._starts ? `<span>Starts ${esc(p._starts)}</span>` : ""}${p.location ? `<span class="p-loc">${ICON_PIN}${esc(p.location.split(",")[0])}</span>` : ""}</div>
      <div class="spot-acts">
        <button type="button" class="spot-why-btn" data-act="spot-why" data-id="${p.id}" aria-expanded="${!!S.spotWhy?.has(p.id)}">Why<span aria-hidden="true">${ICON_CARET}</span></button>
        ${p.url ? `<a class="icon-btn" href="${safeUrl(p.url)}" target="_blank" rel="noopener" title="Open the ad" aria-label="Open the ad">${ICON_OPEN}</a>` : ""}
        <button class="btn sm primary" data-act="track" data-id="${p.id}" data-i="${i}">Track</button>
        <button class="icon-btn" data-act="dismiss" data-id="${p.id}" title="Dismiss" aria-label="Dismiss">${ICON_X}</button>
      </div>
      ${S.spotWhy?.has(p.id) ? `<ul class="spot-why">${why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    </article>`;
  };
  return `<section class="spotlight${shut ? " shut" : ""}">
    <button type="button" class="spot-head" data-act="spot-toggle" aria-expanded="${!shut}">
      <span class="spot-star" aria-hidden="true">★</span><b>Spotlight</b>
      <span class="spot-sub">${shut ? picks.map(({ p }) => esc(p.companies?.name)).join(" · ") : `Your ${picks.length} best ${picks.length === 1 ? "match" : "matches"} right now`}</span>
      <span class="spot-chev" aria-hidden="true">${ICON_CARET}</span>
    </button>
    ${shut ? "" : `<div class="spot-row">${picks.map(card).join("")}</div>`}
  </section>`;
}
const SITE_READERS = ["links", "sitemap", "feed", "agent", "browser", "unknown"];
function postingSource(p) {
  if (p.via) { const b = p.via.replace(/ alerts$/, ""); return { label: b, title: `From your ${b} job alerts`, ext: true }; }
  const c = S.companies.find((x) => x.id === p.company_id);
  const board = c && !SITE_READERS.includes(c.ats) ? ATS_LABEL[c.ats] : null;
  return { label: board ?? "Careers site", title: `From ${c?.name ?? "the company"}'s careers site${board ? ` (${board})` : ""}`, ext: false };
}
function postingRow(p, i) {
  const tracked = p.state === "tracked";
  const flag = p._starts ? windowFlag(readStart(p._starts)) : null;
  return `<div class="post${i === S.cursor ? " active" : ""}" data-i="${i}" data-posting="${p.id}">
    <div class="post-body">
      <a class="post-title" href="${safeUrl(p.url)}" target="_blank" rel="noopener">${S.spotIds?.has(p.id) ? `<i class="spot-mark" title="In your spotlight">★</i>` : ""}${esc(p.title)}</a>
      <span class="post-age">${!p.baseline && S.inboxTab === "new" ? `<i class="new-dot" title="New listing"></i>` : ""}${esc(p.posted_at ? postedAgo(p.posted_at).replace(" ago", "") : postedAgo(String(p.first_seen).slice(0, 10)).replace(" ago", ""))}</span>
      <div class="post-meta">
        <span class="company" title="${esc(p.companies?.name ?? "")}">${logoHtml(p.companies?.name, "sm")}<span class="co-n">${esc(p.companies?.name)}</span></span>
        <span class="p-tags">${(() => { const k = postingContract(p); return `<span class="tag ${KIND_LABEL[p.kind] ? `kind-${esc(p.kind)}` : "kind-job"}">${esc(k.base)}</span>${k.length ? `<span class="p-len">${esc(k.length)}</span>` : ""}`; })()}${!p.baseline && S.inboxTab === "new" ? `<span class="tag new">New listing</span>` : ""}${!p.is_open ? `<span class="tag closed">Closed</span>` : ""}${!p.matched && S.inboxTab !== "new" ? `<span class="tag">Outside your keywords</span>` : ""}</span>
        ${p.location ? `<span class="p-loc" title="${esc(p.location)}">${ICON_PIN}${esc(p.location)}</span>` : ""}
        ${p._starts ? `<span class="p-start${flag ? ` start-${flag.kind}` : ""}"${flag ? ` title="${esc(flag.why)}"` : ""}><span class="p-start-l">Starts </span>${esc(p._starts)}</span>` : ""}
        ${(() => { const src = postingSource(p); return `<span class="p-src${src.ext ? " ext" : ""}" title="${esc(src.title)}"><span class="p-src-l">via </span>${esc(src.label)}</span>`; })()}
        ${p.posted_at ? `<span class="p-posted">Posted ${esc(postedAgo(p.posted_at))}</span>` : `<span class="p-posted" title="This board doesn't publish posting dates">First seen ${esc(postedAgo(String(p.first_seen).slice(0, 10)))}</span>`}
      </div>
    </div>
    <div class="post-actions">
      ${p.url ? `<a class="icon-btn" href="${safeUrl(p.url)}" target="_blank" rel="noopener" title="Open the ad on ${esc(hostOf(p.url))} (o)" aria-label="Open the ad">${ICON_OPEN}</a>` : ""}
      ${tracked ? `<span class="tag">Tracked</span>` : `<button class="btn sm primary" data-act="track" data-id="${p.id}" title="Add to Applications (t)">Track</button>`}
      ${p.state === "new" ? `<button class="icon-btn" data-act="dismiss" data-id="${p.id}" title="Dismiss (d)" aria-label="Dismiss">${ICON_X}</button>` : ""}
      ${p.state === "dismissed" ? `<button class="btn sm" data-act="restore" data-id="${p.id}">Restore</button>` : ""}
    </div>
  </div>`;
}

// ── inbox filters: one multi-select menu per dimension, with counts from the database ──
const IDIMS = [
  { key: "fields", label: "Field" },
  { key: "places", label: "Where", search: true },
  { key: "starts", label: "Starts" },
  { key: "posted", label: "Posted" },
  { key: "kinds", label: "Type" },
  { key: "categories", label: "Sector" },
  { key: "companies", label: "Company", search: true },
];
// Kind of work, read from the title in the database (public.role_field).
const FIELDS = [["engineering", "Engineering"], ["projects", "Project development"], ["markets", "Markets & trading"], ["finance", "Finance & investment"],
  ["consulting", "Consulting & strategy"], ["data", "Data & digital"], ["other", "Other"]];
const POSTED = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "2–6 days ago"], ["lastweek", "1–2 weeks ago"], ["month", "2–4 weeks ago"], ["older", "Over a month ago"]];
const PLACE_LAST = ["Several places", "Remote", "Other", ""];
const placeLabel = (c) => (c === "" ? "Not stated" : c === "Other" ? "Elsewhere" : c);
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthKeyLabel = (k) => `${MONTHS_SHORT[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
const activeInboxFilters = () => IDIMS.filter((d) => S.inboxF[d.key]?.length);
// Every value a menu can show: [{ v, label, n, region? }], in display order. Ticked values with no postings stay listed.
function inboxOptions(key) {
  const f = S.inboxFacets ?? {}, ticked = S.inboxF[key] ?? [];
  let opts = [];
  if (key === "kinds") opts = KINDS.map(([v, label]) => ({ v, label, n: f.kinds?.[v] ?? 0 }));
  if (key === "fields") opts = FIELDS.map(([v, label]) => ({ v, label, n: f.fields?.[v] ?? 0 }));
  if (key === "posted") opts = POSTED.map(([v, label]) => ({ v, label, n: f.posted?.[v] ?? 0 }));
  if (key === "starts") {
    const months = Object.keys(f.starts ?? {}).concat(ticked).filter((k) => /^\d{4}-\d{2}$/.test(k));
    opts = [{ v: "asap", label: "ASAP", n: f.starts?.asap ?? 0 },
      ...[...new Set(months)].sort().map((v) => ({ v, label: monthKeyLabel(v), n: f.starts?.[v] ?? 0 })),
      { v: "none", label: "Not stated", n: f.starts?.none ?? 0 }];
  }
  if (key === "categories") {
    const cats = [...new Set([...CATEGORIES, ...Object.keys(f.categories ?? {}), ...ticked])];
    opts = cats.map((v) => ({ v, label: v || "No sector", n: f.categories?.[v] ?? 0 }));
  }
  if (key === "companies") {
    const name = (id) => S.companies.find((c) => String(c.id) === String(id))?.name ?? `#${id}`;
    const ids = [...new Set([...Object.keys(f.companies ?? {}), ...ticked.map(String)])];
    opts = ids.map((v) => ({ v, label: name(v), n: f.companies?.[v] ?? 0 })).sort((a, b) => a.label.localeCompare(b.label, "fr", { sensitivity: "base" }));
  }
  if (key === "places") {
    // Countries, each followed by its regions (France: Paris area / elsewhere; Canada: provinces; UK: London / elsewhere).
    const byCountry = new Map();
    for (const [c, r, n] of f.places ?? []) {
      const e = byCountry.get(c) ?? { n: 0, regions: new Map() };
      e.n += n;
      if (r) e.regions.set(r, (e.regions.get(r) ?? 0) + n);
      byCountry.set(c, e);
    }
    for (const t of ticked) {
      const [c, r] = t.split("|");
      const e = byCountry.get(c) ?? { n: 0, regions: new Map() };
      if (r && !e.regions.has(r)) e.regions.set(r, 0);
      byCountry.set(c, e);
    }
    const rank = (c) => (PLACE_LAST.includes(c) ? 1 : 0);
    for (const [c, e] of [...byCountry].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1].n - a[1].n || a[0].localeCompare(b[0]))) {
      opts.push({ v: c, label: placeLabel(c), n: e.n, country: true, hasRegions: e.regions.size > 0 });
      for (const [r, n] of [...e.regions].sort((a, b) => b[1] - a[1])) opts.push({ v: `${c}|${r}`, label: r, n, region: c });
    }
  }
  return opts.filter((o) => o.n > 0 || ticked.includes(o.v) || (o.country && ticked.some((t) => t.startsWith(o.v + "|"))));
}
function inboxSummary(key) {
  const vals = S.inboxF[key] ?? [];
  const opts = inboxOptions(key), label = (v) => opts.find((o) => o.v === v)?.label ?? v;
  const names = vals.map((v) => (key === "places" && v.includes("|") ? v.split("|")[1] : label(v)));
  return names.length <= 2 ? names.join(", ") : `${names.length} selected`;
}
function inboxChip(d) {
  const on = S.inboxF[d.key]?.length;
  return `<button type="button" class="ichip${on ? " on" : ""}${S.imenu?.key === d.key ? " open" : ""}" data-imenu="${d.key}" aria-haspopup="dialog">
    <b>${d.label}</b>${on ? `<span>${esc(inboxSummary(d.key))}</span>` : ""}${ICON_CARET}</button>`;
}

let imenuRoot = null;
function imenuHtml() {
  const d = IDIMS.find((x) => x.key === S.imenu.key), mobile = mobileQuery.matches;
  const ticked = S.inboxF[d.key], opts = inboxOptions(d.key);
  // Nothing ticked means no filter: every box starts ticked, like Excel.
  const isOn = (o) => !ticked?.length || ticked.includes(o.v) || (o.region && ticked.includes(o.region))
    || (o.country && o.hasRegions && ticked.some((t) => t.startsWith(o.v + "|")) && opts.filter((x) => x.region === o.v).every((x) => ticked.includes(x.v)));
  const st = S.settings ?? {};
  const windowBtn = d.key === "starts" && (st.available_from || st.available_until)
    ? `<button type="button" class="btn sm ghost" data-iwindow>Only my start window (${esc(windowLabel())})</button>` : "";
  return `${mobile ? `<div class="scrim" data-icancel></div>` : ""}
  <div class="fmenu imenu ${mobile ? "sheet" : ""}" role="dialog" aria-label="Filter: ${esc(d.label)}">
    <div class="imenu-head"><b>${esc(d.label)}</b>${windowBtn}</div>
    ${d.search || opts.length > 9 ? `<input type="search" id="imenu-q" placeholder="Search" aria-label="Search the values" enterkeyhint="done">` : ""}
    <div class="fmenu-list" id="imenu-list">
      <label class="fmenu-all"><input type="checkbox" id="imenu-all"><span>(Select all)</span></label>
      ${opts.map((o) => `<label data-v="${esc(fold(o.label + " " + (o.region ?? "")))}" class="${o.region ? "sub" : o.country && o.hasRegions ? "parent" : ""}" ${o.region ? `data-parent="${esc(o.region)}"` : ""}>
        <input type="checkbox" value="${esc(o.v)}" ${o.country && o.hasRegions ? "data-country" : ""} ${isOn(o) ? "checked" : ""}><span>${esc(o.label)}</span><b>${o.n}</b></label>`).join("")}
      ${opts.length ? "" : `<p class="faint small" style="margin:6px 10px">No postings to filter.</p>`}
    </div>
    <div class="fmenu-foot">${ticked?.length ? `<button type="button" class="btn sm ghost" data-iclear>Clear</button>` : ""}<span class="spacer"></span>
      <button type="button" class="btn sm" data-icancel>Cancel</button><button type="button" class="btn sm primary" data-iok>Apply</button></div>
  </div>`;
}
function windowLabel() {
  const st = S.settings ?? {};
  const a = st.available_from ? monthName(st.available_from) : "", b = st.available_until ? monthName(st.available_until) : "";
  return a && b ? `${a} – ${b}` : a ? `from ${a}` : `until ${b}`;
}
function openImenu(key, anchor) {
  if (!imenuRoot) {
    imenuRoot = Object.assign(document.createElement("div"), { id: "imenu-root" });
    document.body.append(imenuRoot);
    imenuRoot.addEventListener("click", onImenuClick);
    imenuRoot.addEventListener("input", onImenuInput);
    imenuRoot.addEventListener("change", onImenuChange);
    imenuRoot.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input[type=search]")) { e.preventDefault(); applyImenu(); } });
  }
  S.imenu = { key };
  imenuRoot.innerHTML = imenuHtml();
  syncImenu();
  document.querySelectorAll("[data-imenu]").forEach((b) => b.classList.toggle("open", b.dataset.imenu === key));
  const menu = imenuRoot.querySelector(".fmenu");
  if (!mobileQuery.matches && anchor) {
    const r = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8));
    let top = r.bottom + 4;
    if (top + menu.offsetHeight > innerHeight - 8) top = Math.max(8, innerHeight - menu.offsetHeight - 8);
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
    menu.querySelector("#imenu-q")?.focus();
  }
}
function closeImenu() {
  S.imenu = null;
  if (imenuRoot) imenuRoot.innerHTML = "";
  document.querySelectorAll("[data-imenu].open").forEach((b) => b.classList.remove("open"));
}
const imenuBoxes = () => [...imenuRoot.querySelectorAll("#imenu-list label[data-v] input")];
function syncImenu() {
  // A country's box follows its regions: ticked when all are, half-ticked when some are.
  for (const c of imenuRoot.querySelectorAll("input[data-country]")) {
    const subs = imenuBoxes().filter((b) => b.closest("label").dataset.parent === c.value);
    const n = subs.filter((b) => b.checked).length;
    c.checked = n === subs.length;
    c.indeterminate = n > 0 && n < subs.length;
  }
  const all = imenuRoot.querySelector("#imenu-all"), vis = imenuBoxes().filter((b) => !b.closest("label").hidden);
  const n = vis.filter((b) => b.checked).length;
  all.checked = vis.length > 0 && n === vis.length;
  all.indeterminate = n > 0 && n < vis.length;
  imenuRoot.querySelector("[data-iok]").disabled = n === 0;
}
function onImenuInput(e) {
  if (e.target.id !== "imenu-q") return;
  const q = fold(e.target.value.trim());
  for (const b of imenuBoxes()) {
    const label = b.closest("label");
    label.hidden = !!q && !label.dataset.v.includes(q);
    if (q) b.checked = !label.hidden;
  }
  syncImenu();
}
function onImenuChange(e) {
  const t = e.target;
  if (t.id === "imenu-all") imenuBoxes().filter((b) => !b.closest("label").hidden).forEach((b) => { b.checked = t.checked; });
  else if (t.dataset.country !== undefined) imenuBoxes().filter((b) => b.closest("label").dataset.parent === t.value).forEach((b) => { b.checked = t.checked; });
  syncImenu();
}
function onImenuClick(e) {
  e.stopPropagation();
  const t = e.target.closest("[data-icancel], [data-iok], [data-iclear], [data-iwindow]");
  if (!t) return;
  if (t.hasAttribute("data-iok")) return applyImenu();
  if (t.hasAttribute("data-iclear")) return setInboxFilter(S.imenu.key, null);
  if (t.hasAttribute("data-iwindow")) {
    // Months inside the window from Settings, and ASAP when today is inside it.
    const st = S.settings ?? {}, from = (st.available_from ?? "0000-00").slice(0, 7), until = (st.available_until ?? "9999-99").slice(0, 7);
    for (const b of imenuBoxes()) b.checked = b.value === "asap" ? today().slice(0, 7) >= from && today().slice(0, 7) <= until : /^\d{4}-\d{2}$/.test(b.value) && b.value >= from && b.value <= until;
    return syncImenu();
  }
  closeImenu();
}
function applyImenu() {
  const key = S.imenu?.key;
  if (!key) return;
  const boxes = imenuBoxes().filter((b) => b.dataset.country === undefined || !imenuBoxes().some((x) => x.closest("label").dataset.parent === b.value));
  const searching = !!imenuRoot.querySelector("#imenu-q")?.value.trim();
  const chosen = boxes.filter((b) => b.checked && (!searching || !b.closest("label").hidden)).map((b) => b.value);
  if (!chosen.length) return;
  // Everything ticked is no filter. A country whose regions are all ticked is sent as the country.
  if (!searching && chosen.length === boxes.length) return setInboxFilter(key, null);
  let vals = chosen;
  if (key === "places") {
    const countries = new Set(imenuBoxes().filter((b) => b.dataset.country !== undefined).map((b) => b.value));
    vals = [];
    for (const c of countries) {
      const subs = imenuBoxes().filter((b) => b.closest("label").dataset.parent === c);
      if (subs.length && subs.every((b) => chosen.includes(b.value))) vals.push(c);
      else vals.push(...subs.filter((b) => chosen.includes(b.value)).map((b) => b.value));
    }
    vals.push(...chosen.filter((v) => !v.includes("|") && !countries.has(v)));
  }
  setInboxFilter(key, vals);
}
async function setInboxFilter(key, vals) {
  closeImenu();
  if (vals?.length) S.inboxF[key] = vals; else delete S.inboxF[key];
  localSet("inboxF", JSON.stringify(S.inboxF));
  S.cursor = 0;
  try { await loadInbox(); } catch (err) { return fail(err, "Couldn't filter"); }
  render();
}
addEventListener("resize", () => { if (S.imenu && !mobileQuery.matches) closeImenu(); });

async function trackPosting(id) {
  const p = S.inbox.find((x) => x.id === id);
  if (!p) return;
  const { data, error } = await sb.from("applications").insert({
    season: currentSeason(), status: "saved", company: p.companies?.name ?? "", company_id: p.via ? null : p.company_id, posting_id: p.id, role: p.title,
    location: p.location, url: p.url, date_posted: p.posted_at, contract: KIND_CONTRACT[p.kind] ?? guessContract(p.title), starts: p._starts ?? null,
    description: p.summary ?? null,
  }).select().single();
  if (error) return fail(error, "Couldn't track it");
  await sb.from("postings").update({ state: "tracked", application_id: data.id }).eq("id", id);
  S.apps.push(data);
  removeFromInbox(id, "tracked");
  toast(`Added to the log: ${p.title}`);
  // Fill Description (and anything else missing) from the posting page, in the background.
  try {
    const { data: x } = await sb.functions.invoke("extract", { body: { url: p.url } });
    if (x?.ok) {
      const patch = {};
      for (const k of ["description", "contract", "location", "date_posted", "starts"]) if (!data[k] && x.row[k]) patch[k] = x.row[k];
      if (Object.keys(patch).length) await savePatch(data.id, patch, true);
    }
  } catch { /* the row is there either way */ }
}
function guessContract(t = "") {
  const s = t.toLowerCase();
  if (/\bv\.?i\.?e\b/.test(s)) return "VIE";
  if (/stag|intern/.test(s)) return "Stage";
  if (/altern|apprenti/.test(s)) return "Alternance";
  if (/graduate|jeune dipl/.test(s)) return "Graduate Program";
  if (/\bcdd\b|fixed[- ]term/.test(s)) return "CDD";
  if (/\bcdi\b/.test(s)) return "CDI";
  return null;
}
async function setPostingState(id, state) {
  const { error } = await sb.from("postings").update({ state }).eq("id", id);
  if (error) return fail(error, "Couldn't update it");
  removeFromInbox(id, state);
}
async function removeFromInbox(id, state) {
  // Tracked postings live in the log, so they leave every tab; a dismissed one stays visible under "All".
  if (S.inboxTab === "all" && state !== "tracked") {
    const p = S.inbox.find((x) => x.id === id);
    if (p) p.state = state;
  } else {
    S.inbox = S.inbox.filter((x) => x.id !== id);
    S.cursor = Math.min(S.cursor, Math.max(0, S.inbox.length - 1));
  }
  await refreshCount();
  render();
}

// ───────────────────────────── company logos ─────────────────────────────
// A logo next to every company name, so rows can be told apart at a glance. Logos come from each company's
// website (found by the brand function, stored in the brands table). Until one is found, or if a company has
// none, the tile shows the company's initials on a colour derived from its name, so it still reads as a mark.
function brandFor(name) {
  const k = companyKey(name ?? "");
  if (!k) return null;
  return S.brands[k] ?? Object.values(S.brands).find((b) => b.icon_url && sameCompany(b.name, name)) ?? null;
}
function initials(name) {
  name = name ?? "";
  const words = name.replace(/[^\p{L}\p{N} &'-]/gu, " ").split(/[\s&'-]+/).filter((w) => w && !/^(de|du|des|la|le|les|et|and|of|the|sa|se|sas|group|groupe)$/i.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const w = words[0] ?? "?";
  const caps = w.match(/\p{Lu}/gu);
  return caps && caps.length >= 2 && w !== w.toUpperCase() ? caps.slice(0, 2).join("") : w.slice(0, 2).replace(/^./, (c) => c.toUpperCase());
}
const hueOf = (name = "") => [...companyKey(name)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
function logoHtml(name, cls = "") {
  const b = brandFor(name);
  const ini = esc(initials(name));
  return `<span class="logo ${cls}" data-logo="${esc(companyKey(name ?? ""))}" data-name="${esc(name ?? "")}" data-ini="${ini}" style="--hue:${hueOf(name)}" aria-hidden="true">${
    b?.icon_url ? `<img src="${esc(b.icon_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<b>${ini}</b>`}</span>`;
}
// A logo that fails to load falls back to the initials.
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img?.matches?.(".logo img")) img.parentElement.innerHTML = `<b>${img.parentElement.dataset.ini}</b>`;
}, true);
function updateLogos() {
  document.querySelectorAll(".logo[data-logo]").forEach((el) => {
    const b = brandFor(el.dataset.name);
    if (b?.icon_url && !el.querySelector("img")) el.innerHTML = `<img src="${esc(b.icon_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  });
}
// Look up companies that don't have a logo yet, a batch at a time, in the background.
const brandTried = new Set();
let brandBusy = false;
async function ensureBrands() {
  if (brandBusy || !S.user) return;
  const byKey = new Map();
  const add = (name, link) => {
    const k = companyKey(name ?? "");
    if (!k || S.brands[k] || brandTried.has(k)) return;
    const e = byKey.get(k) ?? { name, links: [] };
    if (link) e.links.push(link);
    byKey.set(k, e);
  };
  [...S.apps].reverse().forEach((a) => add(a.company, a.url));
  S.companies.forEach((c) => add(c.name, c.careers_url));
  const todo = [...byKey.entries()].slice(0, 25);
  if (!todo.length) return;
  todo.forEach(([k]) => brandTried.add(k));
  brandBusy = true;
  try {
    const { data } = await sb.functions.invoke("brand", { body: { companies: todo.map(([, v]) => ({ name: v.name, links: v.links.slice(0, 5) })) } });
    for (const b of data?.brands ?? []) S.brands[b.key] = b;
    updateLogos();
  } catch { /* logos are a nicety; initials stay */ }
  brandBusy = false;
  if (byKey.size > todo.length) ensureBrands();
}

// ───────────────────────────── applications log ─────────────────────────────
// The Excel's columns, with one Status per row in place of the three tick boxes.
// Computer: a full-width table. Phone: a card per row.
const COLS = [
  { key: "company", label: "Company", kind: "text", w: 168 },
  { key: "role", label: "Position", kind: "text", w: 0 },        // 0 = shares the remaining width
  { key: "contract", label: "Type", kind: "text", w: 88, title: "Position Length" },
  { key: "starts", label: "Starts", kind: "start", w: 118, title: "When the job starts, as the ad states it" },
  { key: "location", label: "Location", kind: "text", w: 104 },
  { key: "description", label: "Description", kind: "long", w: 0 },
  { key: "date_posted", label: "Posted", kind: "date", w: 76, title: "Date Posted" },
  { key: "url", label: "Link", kind: "link", w: 66 },
  { key: "status", label: "Status", kind: "status", w: 128 },
  { key: "applied_on", label: "Applied", kind: "date", w: 76, title: "Application Date" },
  { key: "response_on", label: "Reply", kind: "reply", w: 122, title: "Response Date · Response Time (days)" },
];
const CONTRACT_SUGGESTIONS = ["Stage", "CDI", "CDD", "VIE", "Alternance", "Graduate Program"];
const mobileQuery = matchMedia("(max-width: 760px)");

const statusOf = (a) => STATUS[a.status] ?? STATUS.saved;
const rowTone = (a) => statusOf(a).tone;
const responseDays = (a) => (a.applied_on && a.response_on ? daysBetween(a.applied_on, a.response_on) : null);
// Days since applying with no reply yet; only meaningful in the season you're working on.
const waitingDays = (a) => (a.status === "applied" && a.applied_on && (a.season ?? 2) === currentSeason() ? daysBetween(a.applied_on) : null);
// Two weeks with no reply (counted from the application, or from the last follow-up): time for a relance.
// The evening scheduled task checks the mail of these rows and writes what it found to mail_check.
const nudgeAfter = () => Number(S.settings?.follow_up_days) || 14;  // Settings → "Follow up after"
const followUpFrom = (a) => (a.follow_up_on && a.follow_up_on > a.applied_on ? a.follow_up_on : a.applied_on);
function nudgeDays(a) {
  if (!["applied", "no_response"].includes(a.status) || a.responded || !a.applied_on || (a.season ?? 2) !== currentSeason()) return null;
  const d = daysBetween(followUpFrom(a));
  return d >= nudgeAfter() ? d : null;
}
// Mail the check found that is more than the automatic receipt.
const mailReplies = (a) => (a.mail_check?.replies ?? []).filter((r) => r.kind && r.kind !== "acknowledgement");
function shortDate(d) {
  if (!d) return "";
  const dt = new Date(d.slice(0, 10) + "T12:00:00");
  const sameYear = dt.getFullYear() === new Date().getFullYear();
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "2-digit" }) });
}
const fmtSheetDate = shortDate;
// How old an ad is: "today", "3 d ago" for the last month, then the date.
function postedAgo(d) {
  if (!d) return "";
  const n = daysBetween(d);
  return n <= 0 ? "today" : n <= 30 ? `${n} d ago` : shortDate(d);
}

// Start dates are kept as the ad (or you) wrote them, tidied: "Feb 2027", "Jan–Mar 2027", "ASAP".
// The same reader as the link extractor turns them back into a day, for sorting and for your start window.
const readStart = (text) => (text ? startFrom(null, `Start date: ${text}`, today()) : null);
const tidyStart = (text) => readStart(text)?.text ?? text;
const startDay = (a) => readStart(a.starts)?.from ?? null;
// Flag rows you could still act on whose start falls outside the window set in Settings. A range or an either/or
// ("Jan–Mar", "Dec or Feb") is only flagged when none of it fits.
function startFlag(a) {
  if (!["saved", "applied", "interview", "offer"].includes(a.status) || (a.season ?? 2) !== currentSeason()) return null;
  return windowFlag(readStart(a.starts));
}
// Outside the months set in Settings → When you can start (used by the log and the inbox).
function windowFlag(st) {
  const s = S.settings ?? {};
  if (!st) return null;
  if (s.available_from && st.to.slice(0, 7) < s.available_from.slice(0, 7)) return { kind: "early", why: `Starts before ${monthName(s.available_from)}, the earliest you can start` };
  if (s.available_until && st.from.slice(0, 7) > s.available_until.slice(0, 7)) return { kind: "late", why: `Starts after ${monthName(s.available_until)}, the latest start that works for you` };
  return null;
}
const monthName = (d) => new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString("en-GB", { month: "short", year: "numeric" });

// Seasons are rounds of applications. The current one is a setting, so a new season can start empty.
const currentSeason = () => S.settings?.current_season ?? 2;
const shownSeason = () => S.season ?? currentSeason();
const seasonRows = (n = shownSeason()) => S.apps.filter((a) => (a.season ?? 2) === n);
const rowNumber = (a) => seasonRows(a.season ?? 2).indexOf(a) + 1;
// The log's rows: this season, through the search box and the column filters, in the chosen order.
// sheetRows(key) leaves out that column's own filter and the ordering: it's what the column's menu offers.
function sheetRows(skip) {
  const q = fold(S.appsQuery.trim());
  let list = seasonRows().filter((a) => passesFilters(a, skip) && (!S.onlyNudge || nudgeDays(a) !== null)
    && (!q || [a.company, a.role, a.location, a.description, a.contract, a.notes].some((v) => fold(v).includes(q))));
  if (skip !== undefined) return list;
  const { key, dir } = S.sort;
  if (!key) return [...list].reverse(); // newest first: what you just added is at the top
  // Empty dates sort last either way round.
  const order = (a) => (key === "status" ? STATUSES.findIndex((x) => x.id === a.status)
    : key === "contract" ? (a.contract ? (KIND_ORDER.indexOf(contractKind(a.contract)) + 1 || 50) : dir > 0 ? 99 : 0)
    : key === "starts" ? startDay(a) ?? (dir > 0 ? "9999" : "")
    : key === "date_posted" ? a.date_posted ?? (dir > 0 ? "9999" : "") : a[key] ?? "");
  return [...list].sort((a, b) => {
    const va = order(a), vb = order(b);
    return dir * (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "fr", { numeric: true, sensitivity: "base" }));
  });
}

// ── Excel-style column filters ──
// Each column's menu lists the values in that column (what's left after the other filters), with counts,
// like Excel's AutoFilter. Types are grouped ("internship" and "Stage" are both Internship), dates by month.
const KIND_ORDER = ["Graduate programme", "Internship", "VIE", "Apprenticeship", "Fixed-term (CDD)", "Permanent (CDI)"];
function contractKind(v) {
  const s = fold(v).trim();
  if (!s) return "";
  if (/\bv\.?i\.?e\b|volontariat/.test(s)) return "VIE";
  if (/altern|apprenti/.test(s)) return "Apprenticeship";
  if (/stag|\bintern|traineeship|summer|off.?cycle|placement/.test(s)) return "Internship";
  if (/grad|jeune.*dipl|trainee|rotational|young prof|program/.test(s)) return "Graduate programme";
  if (/\bcdd\b|fixed|temporar/.test(s)) return "Fixed-term (CDD)";
  if (/\bcdi\b|full|perman/.test(s)) return "Permanent (CDI)";
  return String(v).trim();
}
const STATUS_GROUP = { no_response: "applied", withdrawn: "skipped" };
const DATE_KEYS = ["date_posted", "applied_on", "response_on"];
// The value a row shows in a column's filter list ("" = blank).
function fval(a, key) {
  const v = a[key];
  if (key === "status") return STATUS[STATUS_GROUP[a.status] ?? a.status]?.label ?? STATUS.saved.label;
  if (key === "contract") return contractKind(v);
  if (key === "starts") { const r = readStart(v); return r ? (r.text === "ASAP" ? "ASAP" : monthName(r.from)) : String(v ?? "").trim(); }
  if (DATE_KEYS.includes(key)) return v ? monthName(v) : "";
  if (key === "url") return v ? "Has a link" : "";
  return String(v ?? "").replace(/\s+/g, " ").trim();
}
function passesFilters(a, skip) {
  for (const [k, f] of Object.entries(S.colFilters)) {
    if (k === skip || !f) continue;
    if (typeof f.has === "string") { if (!fold(a[k]).includes(fold(f.has))) return false; }
    else if (Array.isArray(f.in) && !f.in.includes(fval(a, k))) return false;
  }
  return true;
}
const activeFilters = () => Object.entries(S.colFilters).filter(([k, f]) => f && COLS.some((c) => c.key === k));
function setFilter(key, f) {
  if (f) S.colFilters[key] = f; else delete S.colFilters[key];
  localSet("colFilters", JSON.stringify(S.colFilters));
}
function clearFilters() { S.colFilters = {}; localSet("colFilters", "{}"); }
// "Nov 2026" → "2026-11" so months sort in time order; ASAP first, anything unreadable last.
const monthSortKey = (x) => {
  if (x === "ASAP") return "0000";
  const d = new Date(`1 ${x} 12:00`);
  return isNaN(d.getTime()) ? `9999${x}` : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
function sortValues(key, values) {
  const rank = key === "status" ? (x) => STATUSES.findIndex((s) => !s.legacy && s.label === x)
    : key === "contract" ? (x) => (KIND_ORDER.indexOf(x) + 1 || 50) : null;
  const newestFirst = DATE_KEYS.includes(key), byMonth = newestFirst || key === "starts";
  return values.sort((x, y) => (x === "") - (y === "")
    || (rank ? rank(x) - rank(y) : 0)
    || (byMonth ? (newestFirst ? -1 : 1) * monthSortKey(x).localeCompare(monthSortKey(y)) : 0)
    || x.localeCompare(y, "fr", { sensitivity: "base", numeric: true }));
}
const ICON_CARET = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_FUNNEL = `<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" fill="currentColor"/></svg>`;
function filterSummary(f) {
  if (typeof f.has === "string") return `contains “${esc(f.has)}”`;
  const vals = f.in.map((v) => (v ? esc(v) : "(Blanks)"));
  return !vals.length ? "nothing" : vals.length <= 2 ? vals.join(", ") : `${vals.length} values`;
}
// The line under the toolbar: what's filtered, how many rows are left, and on a phone the way into the filters.
function filterBar() {
  const on = activeFilters(), mobile = mobileQuery.matches;
  if (!on.length && !mobile) return `<div class="fbar" id="fbar" hidden></div>`;
  const shown = sheetRows().length, total = seasonRows().length;
  return `<div class="fbar" id="fbar">
    ${mobile ? `<button type="button" class="btn sm" data-fmenu="${on[0]?.[0] ?? "contract"}">${ICON_FUNNEL} Sort &amp; filter</button>` : ""}
    ${on.length ? `<span>Showing ${shown} of ${total}</span>` : ""}
    ${on.map(([k, f]) => `<span class="fchip"><button type="button" data-fmenu="${k}" title="Change this filter"><b>${esc(COLS.find((c) => c.key === k).label)}:</b> ${filterSummary(f)}</button><button type="button" data-fclear="${k}" aria-label="Remove the ${esc(COLS.find((c) => c.key === k).label)} filter">×</button></span>`).join("")}
    ${on.length > 1 ? `<button type="button" class="linklike" data-act="clear-filters">Clear all</button>` : ""}
  </div>`;
}

// The column menu: sort, then a searchable list of values to tick (Excel's AutoFilter).
// On a computer it drops down from the header; on a phone it's a sheet with a column picker.
let fmenuRoot = null;
function fmenuHtml() {
  const key = S.fmenu.key, col = COLS.find((c) => c.key === key), f = S.colFilters[key], mobile = mobileQuery.matches;
  const [asc, desc] = col.kind === "date" || col.kind === "reply" ? ["Oldest first", "Newest first"]
    : col.kind === "start" ? ["Soonest first", "Latest first"] : key === "status" || key === "contract" ? ["In order", "Reverse"] : ["A → Z", "Z → A"];
  const sorted = (d) => S.sort.key === key && S.sort.dir === d;
  let body;
  if (key === "description") {
    body = `<label class="field"><span>Description contains</span><input type="search" id="fmenu-has" value="${esc(f?.has ?? "")}" placeholder="e.g. hydrogen" enterkeyhint="done"></label>`;
  } else {
    const counts = new Map();
    for (const a of sheetRows(key)) { const v = fval(a, key); counts.set(v, (counts.get(v) ?? 0) + 1); }
    for (const v of f?.in ?? []) if (!counts.has(v)) counts.set(v, 0);
    const values = sortValues(key, [...counts.keys()]);
    const ticked = (v) => !f?.in || f.in.includes(v);
    body = `<input type="search" id="fmenu-q" placeholder="Search ${esc(col.label.toLowerCase())}" aria-label="Search the values" enterkeyhint="done">
      <div class="fmenu-list" id="fmenu-list">
        <label class="fmenu-all"><input type="checkbox" id="fmenu-all"><span>(Select all)</span></label>
        ${values.map((v) => `<label data-v="${esc(fold(v || "(blanks)"))}"><input type="checkbox" value="${esc(v)}" ${ticked(v) ? "checked" : ""}><span>${v ? esc(v) : "<i>(Blanks)</i>"}</span><b>${counts.get(v)}</b></label>`).join("")}
        ${values.length ? "" : `<p class="faint small" style="margin:6px 10px">No values in this column.</p>`}
      </div>`;
  }
  return `${mobile ? `<div class="scrim" data-fcancel></div>` : ""}
  <div class="fmenu ${mobile ? "sheet" : ""}" role="dialog" aria-label="Sort and filter: ${esc(col.label)}">
    ${mobile ? `<label class="fmenu-col"><span>Column</span><select id="fmenu-col">${COLS.map((c) => `<option value="${c.key}" ${c.key === key ? "selected" : ""}>${c.label}${S.colFilters[c.key] ? " •" : ""}</option>`).join("")}</select></label>` : ""}
    <div class="fmenu-sort"><button type="button" data-fsort="1" aria-pressed="${sorted(1)}">${asc}</button><button type="button" data-fsort="-1" aria-pressed="${sorted(-1)}">${desc}</button></div>
    ${body}
    <div class="fmenu-foot">${f ? `<button type="button" class="btn sm ghost" data-fclear-this>Clear filter</button>` : ""}<span class="spacer"></span>
      <button type="button" class="btn sm" data-fcancel>Cancel</button><button type="button" class="btn sm primary" data-fok>OK</button></div>
  </div>`;
}
function openFmenu(key, anchor) {
  if (!fmenuRoot) {
    fmenuRoot = Object.assign(document.createElement("div"), { id: "fmenu-root" });
    document.body.append(fmenuRoot);
    fmenuRoot.addEventListener("click", onFmenuClick);
    fmenuRoot.addEventListener("input", onFmenuInput);
    fmenuRoot.addEventListener("change", onFmenuChange);
    fmenuRoot.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input[type=search]")) { e.preventDefault(); applyFmenu(); } });
  }
  S.fmenu = { key };
  fmenuRoot.innerHTML = fmenuHtml();
  syncSelectAll();
  const menu = fmenuRoot.querySelector(".fmenu");
  if (!mobileQuery.matches && anchor) {
    const r = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8));
    let top = r.bottom + 4;
    if (top + menu.offsetHeight > innerHeight - 8) top = Math.max(8, innerHeight - menu.offsetHeight - 8);
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
    menu.querySelector("#fmenu-q, #fmenu-has")?.focus();
  }
}
function closeFmenu() {
  S.fmenu = null;
  if (fmenuRoot) fmenuRoot.innerHTML = "";
}
const fmenuBoxes = () => [...fmenuRoot.querySelectorAll(".fmenu-list label[data-v] input")];
const visibleBoxes = () => fmenuBoxes().filter((b) => !b.closest("label").hidden);
function syncSelectAll() {
  const all = fmenuRoot.querySelector("#fmenu-all");
  if (!all) return;
  const vis = visibleBoxes(), n = vis.filter((b) => b.checked).length;
  all.checked = vis.length > 0 && n === vis.length;
  all.indeterminate = n > 0 && n < vis.length;
  fmenuRoot.querySelector("[data-fok]").disabled = n === 0;
}
function onFmenuInput(e) {
  if (e.target.id !== "fmenu-q") return;
  // Like Excel: searching narrows the list and ticks what matches; OK keeps only those.
  const q = fold(e.target.value.trim());
  for (const b of fmenuBoxes()) {
    const label = b.closest("label");
    label.hidden = !!q && !label.dataset.v.includes(q);
    if (q) b.checked = !label.hidden;
  }
  syncSelectAll();
}
function onFmenuChange(e) {
  if (e.target.id === "fmenu-col") return openFmenu(e.target.value);
  if (e.target.id === "fmenu-all") visibleBoxes().forEach((b) => { b.checked = e.target.checked; });
  syncSelectAll();
}
function onFmenuClick(e) {
  e.stopPropagation(); // the page's own click handler never sees clicks inside the menu
  const t = e.target.closest("[data-fcancel], [data-fok], [data-fsort], [data-fclear-this]");
  if (!t) return;
  const key = S.fmenu?.key;
  if (t.dataset.fsort) {
    S.sort = { key, dir: Number(t.dataset.fsort) };
    closeFmenu();
    return render();
  }
  if (t.hasAttribute("data-fok")) return applyFmenu();
  if (t.hasAttribute("data-fclear-this")) { setFilter(key, null); closeFmenu(); return render(); }
  closeFmenu();
}
function applyFmenu() {
  const key = S.fmenu?.key;
  if (!key) return;
  if (key === "description") {
    const t = fmenuRoot.querySelector("#fmenu-has").value.trim();
    setFilter(key, t ? { has: t } : null);
  } else {
    const searching = !!fmenuRoot.querySelector("#fmenu-q")?.value.trim();
    const boxes = fmenuBoxes(), chosen = (searching ? visibleBoxes() : boxes).filter((b) => b.checked).map((b) => b.value);
    if (!chosen.length) return;
    setFilter(key, !searching && chosen.length === boxes.length ? null : { in: chosen });
  }
  closeFmenu();
  render();
}
addEventListener("resize", () => { if (S.fmenu && !mobileQuery.matches) closeFmenu(); });

// ── pieces shared by the table and the cards ──
const statusSelect = (a) => `<select class="status-pill tone-${rowTone(a)}" data-status-of="${a.id}" aria-label="Status">${
  STATUSES.filter((x) => !x.legacy || x.id === a.status).map((x) => `<option value="${x.id}" ${x.id === a.status ? "selected" : ""}>${x.label}</option>`).join("")}</select>`;
const dateBtn = (a, field, empty = "") =>
  `<button type="button" class="date-btn ${a[field] ? "" : "is-empty"}" data-date="${field}" title="Change the date">${a[field] ? esc(shortDate(a[field])) : empty}</button>`;
const ICON_PEN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg>`;
const ICON_X = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const ICON_MORE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
const ICON_DOWN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>`;
const ICON_OPEN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`;
function replyHtml(a) {
  if (a.responded) {
    const d = responseDays(a);
    return `${dateBtn(a, "response_on")}${d !== null ? `<span class="days" title="Response time">${d} d</span>` : ""}`;
  }
  const w = waitingDays(a), n = nudgeDays(a);
  if (n !== null) {
    const mail = mailReplies(a).length;
    return `<button type="button" class="nudge${mail ? " has-mail" : ""}" data-open="${a.id}" title="${mail ? "The mail check found a possible reply: open the row to see it" : `${n} days with no reply: worth a follow-up. Open the row for contacts and what your mail shows`}">${mail ? "Reply?" : "Follow up"}<span>${w ?? n} d</span></button>`;
  }
  return w !== null ? `<span class="waiting" title="Days since you applied, no reply yet">${w} d waiting</span>` : "";
}

function cellHtml(a, c) {
  const v = a[c.key];
  switch (c.kind) {
    case "text":
      if (c.key === "company") return `<td class="c-company"><div class="co-cell">${logoHtml(v)}<div class="ed" data-field="company" contenteditable="plaintext-only" spellcheck="false">${esc(v)}</div></div></td>`;
      return `<td class="c-${c.key}"><div class="ed" data-field="${c.key}" contenteditable="plaintext-only" spellcheck="false">${esc(v)}</div></td>`;
    case "long":
      return `<td class="c-desc"><div class="ed clamp" data-field="${c.key}" contenteditable="plaintext-only" spellcheck="false">${esc(v)}</div></td>`;
    case "start": {
      const f = startFlag(a);
      return `<td class="c-start${f ? ` start-${f.kind}` : ""}"${f ? ` title="${esc(f.why)}"` : ""}><div class="ed" data-field="starts" contenteditable="plaintext-only" spellcheck="false">${esc(v)}</div></td>`;
    }
    case "date":
      if (c.key === "date_posted" && v) return `<td class="c-date" title="Posted ${esc(postedAgo(v))}">${dateBtn(a, c.key)}</td>`;
      return `<td class="c-date">${c.key === "applied_on" && !a.applied ? "" : dateBtn(a, c.key)}</td>`;
    case "link":
      return `<td class="c-link">${v ? `<a class="open-link" href="${safeUrl(v)}" target="_blank" rel="noopener" title="${esc(v)}" aria-label="Open the posting">${ICON_OPEN}</a>` : ""}<button type="button" class="link-edit" data-edit-link title="${v ? "Change the link" : "Add a link"}">${v ? "✎" : "+"}</button></td>`;
    case "status":
      return `<td class="c-status">${statusSelect(a)}</td>`;
    case "reply":
      return `<td class="c-reply">${replyHtml(a)}</td>`;
  }
  return "<td></td>";
}
function rowHtml(a, n) {
  return `<tr data-row="${a.id}" class="tone-${rowTone(a)}">
    <th class="gutter" scope="row"><button data-open="${a.id}" title="Open the full record: notes, contacts, history">${n}</button></th>
    ${COLS.map((c) => cellHtml(a, c)).join("")}
  </tr>`;
}
// Phone: one card per row. Tap the text to edit everything; the status changes in place.
function cardHtml(a, n) {
  const f = startFlag(a);
  const meta = [a.contract && esc(a.contract), a.starts && `<span class="card-start${f ? ` start-${f.kind}` : ""}"${f ? ` title="${esc(f.why)}"` : ""}>starts ${esc(a.starts)}</span>`,
    a.location && esc(a.location)].filter(Boolean).join(" · ");
  const d = responseDays(a), w = waitingDays(a);
  const when = a.responded ? `${a.response_on ? `reply ${esc(shortDate(a.response_on))}` : "replied"}${d !== null ? ` · ${d} d` : ""}`
    : nudgeDays(a) !== null ? `<span class="nudge-txt${mailReplies(a).length ? " has-mail" : ""}">${mailReplies(a).length ? "reply in mail?" : "follow up"} · ${w ?? nudgeDays(a)} d</span>`
    : a.applied ? `applied ${a.applied_on ? esc(shortDate(a.applied_on)) : ""}${w !== null ? ` · ${w} d waiting` : ""}`
    : a.date_posted ? `posted ${esc(postedAgo(a.date_posted))}` : "";
  return `<article class="card tone-${rowTone(a)}" data-row="${a.id}">
    <button type="button" class="card-main" data-open="${a.id}">
      ${logoHtml(a.company, "lg")}
      <span class="card-text">
        <span class="card-top"><b class="co">${esc(a.company) || '<span class="faint">No company</span>'}</b><span class="n">#${n}</span></span>
        ${a.role ? `<span class="card-role">${esc(a.role)}</span>` : ""}
        ${meta ? `<span class="card-meta">${meta}</span>` : ""}
      </span>
    </button>
    <div class="card-foot">
      ${statusSelect(a)}
      <span class="card-when">${when}</span>
      ${a.url ? `<a class="card-link" href="${safeUrl(a.url)}" target="_blank" rel="noopener" aria-label="Open the posting">${ICON_OPEN}</a>` : ""}
    </div>
  </article>`;
}
const itemHtml = (a) => (mobileQuery.matches ? cardHtml(a, rowNumber(a)) : rowHtml(a, rowNumber(a)));

// The Excel's Performance Metrics, in one line.
function ratios() {
  const A = seasonRows();
  const filled = A.filter((a) => a.applied).length;
  const responses = A.filter((a) => a.responded).length;
  const positive = A.filter((a) => a.positive).length;
  const pct = (n, digits) => (filled ? `${((100 * n) / filled).toFixed(digits)}%` : "–");
  const waits = A.map(responseDays).filter((x) => x !== null).sort((x, y) => x - y);
  const median = waits.length ? waits[Math.floor(waits.length / 2)] : null;
  return `<dl class="ratios">
    <div><dt>applied</dt><dd>${filled}</dd></div>
    <div title="${responses} responses"><dt>response rate</dt><dd>${pct(responses, 0)}</dd></div>
    <div title="${positive} positive responses"><dt>positive</dt><dd>${pct(positive, 1)}</dd></div>
    ${median === null ? "" : `<div class="hide-xs"><dt>typical reply</dt><dd>${median} d</dd></div>`}
  </dl>`;
}
// Where the season stands: a bar of statuses that doubles as a quick filter on the Status column.
const onlyStatus = (label) => S.colFilters.status?.in?.length === 1 && S.colFilters.status.in[0] === label;
function statusBar() {
  const A = seasonRows();
  if (!A.length) return "";
  const nudgeN = A.filter((a) => nudgeDays(a) !== null).length;
  const groups = STATUSES.filter((x) => !x.legacy).map((x) => ({ ...x, n: A.filter((a) => a.status === x.id || (x.id === "applied" && a.status === "no_response") || (x.id === "skipped" && a.status === "withdrawn")).length })).filter((g) => g.n);
  return `<div class="mix" role="group" aria-label="Filter by status">
    <div class="mix-bar">${groups.map((g) => `<span class="tone-${g.tone}" style="flex:${g.n}"></span>`).join("")}</div>
    <div class="mix-legend">${groups.map((g) => `<button data-filter="${g.id}" class="tone-${g.tone}" aria-pressed="${onlyStatus(g.label)}"><i></i>${g.label}<b>${g.n}</b></button>`).join("")}
      ${nudgeN ? `<button data-act="only-nudge" class="nudge-filter" aria-pressed="${!!S.onlyNudge}" title="Applications with no reply for ${nudgeAfter()} days or more"><i></i>Follow up<b>${nudgeN}</b></button>` : ""}
      ${S.colFilters.status || S.onlyNudge ? `<button data-filter="" class="clear">Show all</button>` : ""}
      <button data-act="toggle-insights" class="insights-toggle" aria-expanded="${S.insightsOpen}" aria-controls="insights">Trends${ICON_CARET}</button></div>
  </div>`;
}

// ── Trends: how many applications a week, and when the jobs you apply to start ──
// Two charts on one week axis (never two y-scales on one chart): the pace on top, the start dates under it.
const weekStart = (d) => { const t = new Date(d.slice(0, 10) + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const addDays = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const monthsBetween = (a, b) => (new Date(b) - new Date(a)) / (30.44 * 86400000);
const median = (xs) => { if (!xs.length) return null; const v = [...xs].sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const dayNum = (d) => new Date(d + "T12:00:00Z").getTime();
const numDay = (n) => new Date(n).toISOString().slice(0, 10);
const monYear = (d) => `${MONTHS_SHORT[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
// The day a job starts, for the charts: the start column read as a date; "ASAP" counts as the day you applied.
function startForTrend(a) {
  if (!a.starts) return null;
  if (/^\s*(asap|dès que possible|des que possible|immediate)/i.test(a.starts)) return { day: a.applied_on, asap: true };
  const d = startDay(a);
  return d ? { day: d, asap: false } : null;
}
// Kind of work from the title — the same rules as the database's public.role_field (first match wins), plus a
// fallback for analyst roles the rules don't place (they are almost always market or research roles here).
const FIELD_RULES = [
  ["data", /(?<![\p{L}\p{N}])(data|donnees|bi|business intelligence|digital|numerique|software|logiciel|developpeur|developer|devops|cloud|cyber|informatique|machine learning|ia|ai|it)(?![\p{L}\p{N}])/u],
  ["markets", /(?<![\p{L}\p{N}])(trad|trading|trader|markets?|marches?|commodit|matieres premieres|origination|originator|structur|pricing|quant|quantitative|risk|risque|market operator|middle office|deals desk)/u],
  ["finance", /(?<![\p{L}\p{N}])(financ|invest|m&a|private equity|banking|banque|credit|valuation|fund|fonds|asset manag|gestion d.actifs|controle de gestion|controller|accounting|comptab|audit|tax|fiscal|treasury|tresorerie|actuar|wealth|capital)/u],
  ["engineering", /(?<![\p{L}\p{N}])(ingenieur|ingenieure|engineer|engineering|eit|technicien|technician|charge d.affaires|chargee d.affaires|projeteur|bureau d.etudes|methodes|maintenance|commissioning|mise en service|exploitation|surete|reliability|fiabilite|instrumentation|electricite|mecanique|mechanical|electrical|civil|structural|process|procedes|hvac|cvc)/u],
  ["consulting", /(?<![\p{L}\p{N}])(consult|conseil|advisory|strateg|strategie|strategy)/u],
  ["projects", /(?<![\p{L}\p{N}])(project|projet|projets|developpement|development|business developer|business development|chef de projet)/u],
  ["markets", /(?<![\p{L}\p{N}])(analyst|analyste|economi|actifs)/u],
];
const foldText = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const roleField = (title) => { const t = foldText(title); return (FIELD_RULES.find(([, rx]) => rx.test(t)) ?? ["other"])[0]; };
// Internship (or apprenticeship) versus a graduate-level role, from the Type column, else the title.
const isInternship = (a) => /(?<![\p{L}])(stage|stagiaire|intern|interns|internship|alternan|apprenti|summer (analyst|associate|intern)|off.cycle|fin d.etudes|pfe|tfe)/u.test(foldText(`${a.contract ?? ""} ${a.role ?? ""}`));
// How fresh the ad was when you applied.
const adAge = (a) => (a.date_posted && a.applied_on ? daysBetween(a.date_posted, a.applied_on) : null);
const TREND_SPLITS = {
  fresh: { label: "Freshness", groups: [
    { k: "fresh", label: "Within a week of posting", c: "--s-applied" },
    { k: "stale", label: "Older ad", c: "--t-pending" },
    { k: "unknown", label: "Posting date unknown", c: "--s-no_response" }],
    of: (a) => { const d = adAge(a); return d === null ? "unknown" : d <= 7 ? "fresh" : "stale"; } },
  field: { label: "Field", groups: [
    { k: "markets", label: "Markets & trading", c: "--c1" }, { k: "finance", label: "Finance & investment", c: "--c2" },
    { k: "consulting", label: "Consulting & strategy", c: "--c3" }, { k: "eng", label: "Engineering & projects", c: "--c4" },
    { k: "data", label: "Data & digital", c: "--c5" }, { k: "other", label: "Other", c: "--s-saved" }],
    of: (a) => { const f = roleField(a.role); return f === "engineering" || f === "projects" ? "eng" : f; } },
  level: { label: "Level", groups: [
    { k: "grad", label: "Graduate-level (CDI, CDD, VIE, graduate programme)", c: "--c1" },
    { k: "intern", label: "Internship or alternance", c: "--c2" }],
    of: (a) => (isInternship(a) ? "intern" : "grad") },
  // What has happened to each application since (the week is still the week you sent it).
  status: { label: "Status", groups: [
    // Same colours as the status bar above the table.
    { k: "offer", label: "Offer", c: "--t-offer" }, { k: "interview", label: "Interview", c: "--t-positive" },
    { k: "rejected", label: "Rejected", c: "--t-negative" }, { k: "due", label: "No reply, past follow-up delay", c: "--t-pending" },
    { k: "waiting", label: "Waiting for a reply", c: "--t-applied" }, { k: "closed", label: "Withdrawn", c: "--s-skipped" }],
    of: (a) => ["offer", "accepted"].includes(a.status) ? "offer" : a.status === "interview" ? "interview" : a.status === "rejected" ? "rejected"
      : a.status === "withdrawn" ? "closed" : nudgeDays(a) !== null ? "due" : "waiting" },
};
// ── Map of where you applied (second level of the Trends panel) ──
// Places come from public.geo_cache (each location looked up once by the database); land outlines from land.js.
const geoKey = (t) => { const k = String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim(); return k || null; };
const geoParts = (t) => [...new Set(String(t ?? "").split(/\s*[;|]\s*|\s+\/\s+|\s+(?:or|ou)\s+/).map(geoKey).filter((k) => k && k.length >= 3))];
const NOT_A_PLACE = /^(remote|teletravail|hybrid|hybride|tbd|n\/?a|various|plusieurs.*|multiple.*)$/;
// Web Mercator, in the same 1000 × 1000 units as land.js.
const merc = (lng, lat) => { lat = Math.max(-80, Math.min(84, lat)); return [(lng + 180) / 360 * 1000, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2 * 1000]; };
const MAP_FRAMES = {
  europe: { label: "Europe", nw: merc(-11, 60.5), se: merc(30, 35.5) },
  world: { label: "World", nw: merc(-168, 74), se: merc(180, -50) },
};
let mapLoading = null;
async function loadMapData() {
  if (mapLoading) return mapLoading;
  mapLoading = (async () => {
    const [land, geo] = await Promise.all([import("./land.js"), sb.from("geo_cache").select("q,lat,lng,label,status")]);
    S.land = land;
    S.geo = new Map((geo.data ?? []).map((g) => [g.q, g]));
  })();
  try { await mapLoading; } finally { mapLoading = null; }
  const el = $("#insights");
  if (el && S.insightsOpen) el.outerHTML = insightsHtml();
}
function mapHtml(A) {
  if (!S.mapOpen) return "";
  if (!S.land || !S.geo) { loadMapData(); return `<div class="ins-map"><p class="faint small">Loading the map…</p></div>`; }
  // Places with their applications; and what can't be placed yet.
  const places = new Map(); let noLoc = 0, waiting = 0, notFound = [];
  for (const a of A) {
    const parts = geoParts(a.location).filter((k) => !NOT_A_PLACE.test(k));
    if (!parts.length) { noLoc++; continue; }
    for (const k of parts) {
      const g = S.geo.get(k);
      if (!g || g.status === "pending" || g.status === "sent") { waiting++; continue; }
      if (g.status !== "ok") { notFound.push(a.location); continue; }
      const p = places.get(k) ?? { k, g, apps: [] };
      p.apps.push(a); places.set(k, p);
    }
  }
  const byPoint = new Map();
  for (const p of places.values()) {
    const key = `${p.g.lat.toFixed(2)},${p.g.lng.toFixed(2)}`, q = byPoint.get(key);
    if (q) q.apps.push(...p.apps.filter((a) => !q.apps.includes(a))); else byPoint.set(key, { ...p, apps: [...p.apps] });
  }
  const pts = [...byPoint.values()];
  const inFrame = (f, p) => { const [x, y] = merc(p.g.lng, p.g.lat); return x >= f.nw[0] && x <= f.se[0] && y >= f.nw[1] && y <= f.se[1]; };
  const euShare = pts.length ? pts.filter((p) => inFrame(MAP_FRAMES.europe, p)).reduce((n, p) => n + p.apps.length, 0) / pts.reduce((n, p) => n + p.apps.length, 0) : 1;
  const view = S.mapView ?? (euShare >= 0.6 ? "europe" : "world"), f = MAP_FRAMES[view];
  const full = Math.round(Math.max(300, Math.min(1400, (document.querySelector(".log-tools")?.clientWidth || 800) - 38)));
  // Fit the area of interest into the panel; the land outline extends well beyond it, so the margins show land too.
  const fw = f.se[0] - f.nw[0], fh = f.se[1] - f.nw[1], Wm = full, Hm = Math.round(Math.min(560, Math.max(240, (Wm * fh) / fw))), s = Math.min(Wm / fw, Hm / fh);
  const ox = (Wm - fw * s) / 2, oy = (Hm - fh * s) / 2;
  const px = (g) => { const [x, y] = merc(g.lng, g.lat); return [ox + (x - f.nw[0]) * s, oy + (y - f.nw[1]) * s]; };
  // Merge places that would overlap on screen (Paris and its suburbs at Europe scale), biggest first.
  const vis = pts.filter((p) => inFrame(f, p)).map((p) => ({ ...p, xy: px(p.g) })).sort((a, b) => b.apps.length - a.apps.length);
  const clusters = [];
  for (const p of vis) {
    const c = clusters.find((c) => Math.hypot(c.xy[0] - p.xy[0], c.xy[1] - p.xy[1]) < 16);
    if (c) { c.members.push(p); c.n += p.apps.length; } else clusters.push({ xy: p.xy, members: [p], n: p.apps.length });
  }
  // A place's name: your own spelling (first part, capitalised), unless it's a job-board code like "CA-AB-Calgary".
  const name = (p) => {
    const own = p.k.split(",")[0].trim(), coded = /^[a-z]{2}-[a-z]{2,3}-/.test(p.k) || own.length < 3;
    const l = coded ? (p.g.label ?? p.k).split(",")[0].trim() : own.replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    return l.length > 22 ? l.slice(0, 21) + "…" : l;
  };
  const r = (n) => 4 + 3.2 * Math.sqrt(n);
  // Labels: to the right of the circle, else to the left, else left out (the tooltip still has it); never over
  // another label or circle. Biggest places are labelled first.
  const taken = clusters.map((c) => [c.xy[0] - r(c.n), c.xy[1] - r(c.n), c.xy[0] + r(c.n), c.xy[1] + r(c.n)]);
  const hits = (b) => taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
  const dots = clusters.map((c, i) => {
    const names = [...new Set(c.members.map(name))], head = names[0], more = names.length - 1;
    const tip = `${head}${more ? ` and nearby: ${names.slice(1).join(", ")}` : ""} — ${c.n} application${c.n > 1 ? "s" : ""}\n`
      + c.members.flatMap((m) => m.apps).slice(0, 12).map((a) => `· ${a.company}${a.role ? " — " + a.role : ""}`).join("\n") + (c.n > 12 ? "\n…" : "");
    const text = `${head}${more ? " area" : ""}`, tw = (text.length + String(c.n).length + 1) * 7, rr = r(c.n);
    let label = "";
    for (const side of [1, -1]) {
      const x = side > 0 ? c.xy[0] + rr + 4 : c.xy[0] - rr - 4 - tw, box = [x - 2, c.xy[1] - 9, x + tw + 2, c.xy[1] + 7];
      if (box[0] < 2 || box[2] > Wm - 2 || hits(box)) continue;
      taken.push(box);
      label = `<text class="plabel" x="${x}" y="${c.xy[1] + 4}">${esc(text)} <tspan>${c.n}</tspan></text>`;
      break;
    }
    return `<g class="hit"><title>${esc(tip)}</title><circle class="place" cx="${c.xy[0]}" cy="${c.xy[1]}" r="${rr}"/>${label}</g>`;
  }).join("");
  const outside = pts.filter((p) => !inFrame(f, p));
  const outN = outside.reduce((n, p) => n + p.apps.length, 0);
  const land = view === "europe" ? S.land.EUROPE : S.land.WORLD;
  const svg = `<svg class="ins-chart ins-mapsvg" viewBox="0 0 ${Wm} ${Hm}" role="img" aria-label="Map of the places you applied to">
    <defs><clipPath id="mapclip"><rect width="${Wm}" height="${Hm}" rx="6"/></clipPath></defs>
    <g clip-path="url(#mapclip)"><g transform="translate(${ox} ${oy}) scale(${s}) translate(${-f.nw[0]} ${-f.nw[1]})"><path class="land" d="${land}"/></g>${dots}</g></svg>`;
  const total = A.length, placedN = new Set(pts.flatMap((p) => p.apps)).size;
  const viewSw = `<div class="ins-switch" role="radiogroup" aria-label="Map area">${Object.entries(MAP_FRAMES).map(([k, v]) => `<button type="button" role="radio" data-act="map-view" data-view="${k}" aria-checked="${view === k}">${v.label}</button>`).join("")}</div>`;
  const notes = [
    outN && view === "europe" ? `<button class="linkish" data-act="map-view" data-view="world">${outN} outside Europe (${[...new Set(outside.map(name))].slice(0, 4).join(", ")}${outside.length > 4 ? "…" : ""})</button>` : "",
    noLoc ? `${noLoc} with no location` : "", waiting ? `${waiting} still being placed` : "", notFound.length ? `${notFound.length} not found (${[...new Set(notFound)].slice(0, 3).map(esc).join(", ")})` : "",
  ].filter(Boolean).join(" · ");
  return `<div class="ins-map">
    <div class="ins-head"><h3>Where you applied <span class="faint">· ${placedN} of ${total} placed · circle size = applications · hover for the list</span></h3>${viewSw}</div>
    ${svg}${notes ? `<p class="faint small">${notes}</p>` : ""}</div>`;
}

function trendData() {
  const A = seasonRows().filter((a) => a.applied_on);
  if (!A.length) return null;
  const first = weekStart(A.map((a) => a.applied_on).sort()[0]), last = weekStart(today());
  const weeks = [];
  for (let w = first; w <= last; w = addDays(w, 7)) weeks.push({ w, apps: [], starts: [] });
  const at = new Map(weeks.map((x, i) => [x.w, i])), bad = [];
  for (const a of A) {
    const wk = weeks[at.get(weekStart(a.applied_on))];
    if (!wk) continue;
    wk.apps.push(a);
    const st = startForTrend(a);
    if (st && st.day < a.applied_on) bad.push(a);
    else if (st) wk.starts.push({ a, ...st });
  }
  weeks.forEach((x, i) => {
    const win = weeks.slice(Math.max(0, i - 3), i + 1);
    x.avg4 = win.reduce((n, y) => n + y.apps.length, 0) / win.length;
    x.medStart = x.starts.length ? numDay(median(x.starts.map((s) => dayNum(s.day)))) : null;
  });
  return { A, weeks, bad, dated: weeks.flatMap((x) => x.starts) };
}
function insightsHtml() {
  if (!S.insightsOpen) return "";
  const T = trendData();
  if (!T) return `<section class="insights" id="insights"><p class="faint">Trends appear once you've logged an application with its date.</p></section>`;
  const { A, weeks, dated, bad } = T;
  const split = TREND_SPLITS[S.trendSplit] ?? TREND_SPLITS.fresh;
  const colorOf = (a) => split.groups.find((g) => g.k === split.of(a))?.c ?? "--s-saved";

  // Headline figures: the last four weeks against the four before.
  const recent = weeks.slice(-4), before = weeks.length >= 8 ? weeks.slice(-8, -4) : [];
  const count = (ws) => ws.reduce((n, x) => n + x.apps.length, 0);
  const nNow = count(recent), nBefore = count(before);
  const medOf = (ws) => { const v = ws.flatMap((x) => x.starts).map((s) => dayNum(s.day)); return v.length ? numDay(median(v)) : null; };
  const sNow = medOf(recent), sBefore = before.length ? medOf(before) : null;
  const shift = sNow && sBefore ? Math.round(monthsBetween(sBefore, sNow) * 10) / 10 : null;
  const aged = A.filter((a) => adAge(a) !== null), freshN = aged.filter((a) => adAge(a) <= 7).length;
  const agedRecent = recent.flatMap((x) => x.apps).filter((a) => adAge(a) !== null);
  const waiting = A.filter((a) => ["applied", "no_response"].includes(a.status) && !a.responded).length;
  const nudgeN = A.filter((a) => nudgeDays(a) !== null).length;
  const stats = [
    { k: "Last 4 weeks", v: `${nNow}`, sub: before.length ? (nNow === nBefore ? "same as the 4 weeks before" : `${nNow > nBefore ? "+" : "−"}${Math.abs(nNow - nBefore)} vs the 4 weeks before`) : `${(nNow / Math.max(1, recent.length)).toFixed(1)} a week` },
    { k: "Applied within a week of posting", v: aged.length ? `${Math.round((100 * freshN) / aged.length)}%` : "–",
      sub: aged.length ? `${freshN} of ${aged.length} dated${agedRecent.length ? ` · last 4 weeks ${Math.round((100 * agedRecent.filter((a) => adAge(a) <= 7).length) / agedRecent.length)}%` : ""}` : "add the Posted date" },
    { k: "Median start, last 4 weeks", v: sNow ? monYear(sNow) : "–", sub: shift === null ? `${dated.length} of ${A.length} have a start date` : shift === 0 ? "no change" : `${shift > 0 ? "later" : "earlier"} by ${Math.abs(shift)} mo than before` },
    { k: "Waiting for a reply", v: `${waiting}`, sub: nudgeN ? `${nudgeN} past ${nudgeAfter()} days` : "none past the follow-up delay", act: nudgeN ? "only-nudge" : null },
  ];

  // Geometry shared by both charts: one column per week, drawn at the panel's real width.
  const W = Math.round(Math.max(300, Math.min(1400, (document.querySelector(".log-tools")?.clientWidth || 800) - 38))), L = 52, R = 12, n = weeks.length, colW = (W - L - R) / n;
  const cx = (i) => L + colW * (i + 0.5);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 60))));
  const xAxis = (y) => weeks.map((x, i) => ((n - 1 - i) % every === 0 ? `<text class="ax" x="${cx(i)}" y="${y}" text-anchor="middle">${shortDate(x.w)}</text>` : "")).join("");

  const st = S.settings ?? {};
  const monthAdd = (d, k) => { const t = new Date(d.slice(0, 7) + "-01T12:00:00Z"); t.setUTCMonth(t.getUTCMonth() + k); return t.toISOString().slice(0, 10); };
  // Two separate charts, each on its own axis (they measure different moments, so they are not meant to line up).
  // Width of each: half the panel on a wide screen, the full panel on a narrow one.
  const full = Math.round(Math.max(300, Math.min(1400, (document.querySelector(".log-tools")?.clientWidth || 800) - 38)));
  const half = full >= 760 ? Math.floor((full - 28) / 2) : full;
  const HC = 170, TC = 18, BC = 22;                      // same height for both, so they sit level
  const segPath = (x0, w, yb, yt, r) => `M${x0},${yb} V${yt + r} q0,-${r} ${r},-${r} H${x0 + w - r} q${r},0 ${r},${r} V${yb} Z`;

  // Left: applications sent per week, split by the chosen view, with the 4-week average.
  const chart1 = (() => {
    const Wc = half, n = weeks.length, colW = (Wc - L - R) / n, cx = (i) => L + colW * (i + 0.5);
    const maxN = Math.max(2, ...weeks.map((x) => x.apps.length));
    const step = maxN <= 5 ? 1 : maxN <= 10 ? 2 : 5, top = Math.ceil(maxN / step) * step;
    const y = (v) => TC + (HC - TC - BC) * (1 - v / top);
    const bw = Math.max(4, Math.min(34, colW - 8));
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((Wc - L - R) / 60))));
    const grid = Array.from({ length: top / step + 1 }, (_, k) => k * step).map((v) => `<line class="gl" x1="${L}" x2="${Wc - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");
    const bars = weeks.map((x, i) => {
      const segs = split.groups.map((g) => ({ g, k: x.apps.filter((a) => split.of(a) === g.k).length })).filter((s) => s.k);
      let acc = 0, out = "";
      segs.forEach((s, j) => {
        const yb = y(acc), last = j === segs.length - 1, yt = y(acc + s.k) + (last ? 0 : 2), r = last ? Math.min(4, bw / 2, yb - yt) : 0;
        out += `<path class="seg" style="fill:var(${s.g.c})" d="${segPath(cx(i) - bw / 2, bw, yb, yt, r)}"/>`;
        acc += s.k;
      });
      const tip = `Week of ${shortDate(x.w)}: ${x.apps.length} sent${segs.length ? " — " + segs.map((s) => `${s.k} ${s.g.label.toLowerCase()}`).join(", ") : ""}`;
      return `<g class="hit"><title>${esc(tip)}</title><rect x="${cx(i) - colW / 2}" y="${TC}" width="${colW}" height="${HC - TC - BC}" fill="transparent"/>${out}${x.apps.length ? `<text class="val" x="${cx(i)}" y="${y(x.apps.length) - 4}" text-anchor="middle">${x.apps.length}</text>` : ""}</g>`;
    }).join("");
    const avg = weeks.map((x, i) => `${i ? "L" : "M"}${cx(i).toFixed(1)},${y(x.avg4).toFixed(1)}`).join(" ");
    const xl = weeks.map((x, i) => ((n - 1 - i) % every === 0 ? `<text class="ax" x="${cx(i)}" y="${HC - 6}" text-anchor="middle">${shortDate(x.w)}</text>` : "")).join("");
    return `<svg class="ins-chart" viewBox="0 0 ${Wc} ${HC}" role="img" aria-label="Applications sent per week">${grid}${bars}<path class="avg" d="${avg}"/><line class="base" x1="${L}" x2="${Wc - R}" y1="${y(0)}" y2="${y(0)}"/>${xl}</svg>`;
  })();

  // Right: a calendar of start months, one square per application, from this month to at least a year ahead.
  const chart2 = (() => {
    if (!dated.length) return "";
    const Wc = half, m0 = (dated.reduce((m, s) => (s.day < m ? s.day : m), today()) < today().slice(0, 7) + "-01" ? dated.reduce((m, s) => (s.day < m ? s.day : m), today()) : today()).slice(0, 7) + "-01";
    const lastS = dated.reduce((m, s) => (s.day > m ? s.day : m), today());
    const m1 = monthAdd(lastS > monthAdd(today(), 11) ? lastS : monthAdd(today(), 11), 0);
    const months = []; for (let m = m0; m <= m1; m = monthAdd(m, 1)) months.push(m);
    const by = new Map(months.map((m) => [m.slice(0, 7), []]));
    for (const s of dated) by.get(s.day.slice(0, 7))?.push(s);
    const colW = (Wc - L - R) / months.length, maxK = Math.max(2, ...[...by.values()].map((v) => v.length));
    const sq = Math.max(6, Math.min(14, colW - 6, (HC - TC - BC - 4) / maxK - 2));
    const yTop = (k) => HC - BC - 2 - (k + 1) * (sq + 2);
    const win = st.available_from || st.available_until ? (() => {
      const xi = (d) => L + colW * months.findIndex((m) => m.slice(0, 7) === d.slice(0, 7));
      const a = st.available_from && st.available_from > m0 ? xi(st.available_from) : L, b = st.available_until && st.available_until.slice(0, 7) <= m1.slice(0, 7) ? xi(st.available_until) + colW : Wc - R;
      return `<rect class="band" x="${a}" y="${TC}" width="${b - a}" height="${HC - TC - BC}"/><text class="lbl" x="${a + 4}" y="${TC + 12}">your start window</text>`;
    })() : "";
    const thisMonth = today().slice(0, 7);
    const cells = months.map((m, i) => {
      const list = (by.get(m.slice(0, 7)) ?? []).sort((a, b) => (a.a.applied_on < b.a.applied_on ? -1 : 1));
      const x0 = L + colW * i + (colW - sq) / 2;
      const boxes = list.map((s, k) => {
        const age = adAge(s.a);
        const tip = `${s.a.company} — ${s.a.role ?? ""}: starts ${s.a.starts}, applied ${shortDate(s.a.applied_on)}${age === null ? "" : ` (${age} d after posting)`}`;
        return `<g class="hit"><title>${esc(tip)}</title><rect class="cell${s.asap ? " asap" : ""}" style="--dot:var(${colorOf(s.a)})" x="${x0}" y="${yTop(k)}" width="${sq}" height="${sq}" rx="2"/></g>`;
      }).join("");
      // Wide: "Dec ’26", "Jan ’27", "Feb"…  Narrow: single letters, with the year written at the top of each year.
      const narrow = colW < 44, mon = MONTHS_SHORT[+m.slice(5, 7) - 1];
      const lab = narrow ? mon.slice(0, 1) : m.slice(5, 7) === "01" || i === 0 ? `${mon} ’${m.slice(2, 4)}` : mon;
      return `${boxes}${list.length ? `<text class="val" x="${L + colW * (i + 0.5)}" y="${yTop(list.length - 1) - 4}" text-anchor="middle">${list.length}</text>` : ""}
        <text class="ax${m.slice(0, 7) === thisMonth ? " cur" : ""}" x="${L + colW * (i + 0.5)}" y="${HC - 6}" text-anchor="middle">${lab}</text>`;
    }).join("");
    const yearSep = months.map((m, i) => (i && m.slice(5, 7) === "01" ? `<line class="gl" x1="${L + colW * i}" x2="${L + colW * i}" y1="${TC - 12}" y2="${HC - BC}"/>` : "")
      + (colW < 44 && ((i === 0 && !["01", "12", "11"].includes(m.slice(5, 7))) || m.slice(5, 7) === "01") ? `<text class="ax" x="${L + colW * i + 3}" y="${TC - 3}">${m.slice(0, 4)}</text>` : "")).join("");
    const noStart = A.filter((a) => !String(a.starts ?? "").trim()).length;
    const noStartTxt = `<text class="nostart" x="${Wc - R}" y="${TC + 14}" text-anchor="end"><tspan class="big">${Math.round((100 * noStart) / A.length)}%</tspan> no start date</text><text class="lbl" x="${Wc - R}" y="${TC + 30}" text-anchor="end">${noStart} of ${A.length} applications</text>`;
    return `<svg class="ins-chart" viewBox="0 0 ${Wc} ${HC}" role="img" aria-label="Start month of the jobs you applied to, one square per application; ${noStart} of ${A.length} have no start date">${win}${yearSep}${cells}${noStartTxt}<line class="base" x1="${L}" x2="${Wc - R}" y1="${HC - BC}" y2="${HC - BC}"/></svg>`;
  })();
  const legend = `<div class="ins-legend">${split.groups.map((g) => ({ g, k: A.filter((a) => split.of(a) === g.k).length })).filter((x) => x.k)
    .map(({ g, k }) => `<span><i style="background:var(${g.c})"></i>${esc(g.label)}<b>${k}</b></span>`).join("")}</div>`;
  const switcher = `<div class="ins-switch" role="radiogroup" aria-label="Colour the bars by">${Object.entries(TREND_SPLITS).map(([k, v]) =>
    `<button type="button" role="radio" data-act="trend-split" data-split="${k}" aria-checked="${split === v}">${v.label}</button>`).join("")}</div>`;
  const missing = A.length - dated.length;
  const table = `<details class="ins-table"><summary>Show as a table</summary><table><thead><tr><th>Week of</th><th>Applications</th>${split.groups.map((g) => `<th>${esc(g.label)}</th>`).join("")}<th>4-week avg</th><th>Median start</th></tr></thead><tbody>
    ${weeks.slice().reverse().map((x) => `<tr><td>${shortDate(x.w)}</td><td>${x.apps.length}</td>${split.groups.map((g) => `<td>${x.apps.filter((a) => split.of(a) === g.k).length}</td>`).join("")}<td>${x.avg4.toFixed(1)}</td><td>${x.medStart ? monYear(x.medStart) : "–"}</td></tr>`).join("")}</tbody></table></details>`;
  return `<section class="insights" id="insights" aria-label="Trends">
    <div class="ins-stats">${stats.map((t) => `<div${t.act ? ` class="ins-link" data-act="${t.act}" role="button" tabindex="0" title="Show these rows"` : ""}><dt>${t.k}</dt><dd>${t.v}</dd>${t.sub ? `<span>${esc(t.sub)}</span>` : ""}</div>`).join("")}</div>
    <div class="ins-head"><span class="ins-key-title">Colour by</span>${switcher}</div>
    ${legend}
    <div class="ins-two">
      <figure><figcaption>Applications sent per week <span class="faint">· dashed = 4-week average</span></figcaption>${chart1}</figure>
      <figure><figcaption>When those jobs start <span class="faint">· one square per application, by start month${dated.some((s) => s.asap) ? " · outlined = ASAP" : ""}</span></figcaption>
        ${chart2 || `<p class="faint small ins-empty">No start dates yet. Fill in the Starts column to see this chart.</p>`}</figure>
    </div>
    ${bad.length ? `<p class="faint small">Left out of the start chart because the start is before the day you applied — worth checking: ${bad.map((a) => esc(a.company)).join(", ")}.</p>` : ""}
    <div class="ins-foot">${table}<button type="button" class="ins-more" data-act="toggle-map" aria-expanded="${S.mapOpen}">Map of where you applied${ICON_CARET}</button></div>
    ${mapHtml(A)}
  </section>`;
}
function appsView() {
  const list = sheetRows();
  const cur = currentSeason(), shown = shownSeason();
  const seasons = [...new Set([cur, ...S.apps.map((a) => a.season ?? 2)])].sort((a, b) => b - a);
  const archive = shown !== cur;
  const mobile = mobileQuery.matches;
  const head = COLS.map((c) => {
    const on = S.sort.key === c.key;
    const fOn = !!S.colFilters[c.key];
    return `<th class="h-${c.kind}${fOn ? " filtered" : ""}" ${c.w ? `style="width:var(--w-${c.key}, ${c.w}px)"` : ""} data-sort="${c.key}" title="${c.title ?? c.label}" aria-sort="${on ? (S.sort.dir > 0 ? "ascending" : "descending") : "none"}">${c.label}${on ? `<i class="arrow">${S.sort.dir > 0 ? "↑" : "↓"}</i>` : ""}<button type="button" class="fbtn${fOn ? " on" : ""}" data-fmenu="${c.key}" aria-label="Sort and filter ${c.label}${fOn ? " (filtered)" : ""}" title="Sort and filter">${fOn ? ICON_FUNNEL : ICON_CARET}</button></th>`;
  }).join("");
  const empty = seasonRows().length
    ? `<div class="empty">No rows match. <button class="btn sm" data-act="clear-filters">Show all</button></div>`
    : `<div class="empty"><h2>Season ${shown} is empty</h2><p>Paste a job link above. <b>Save for later</b> keeps it to apply when you have time; <b>Already applied</b> logs one you've just sent.</p></div>`;
  return `
    <div class="log-head">
      <h1>Applications</h1>
      <select id="season-select" class="season-select" aria-label="Season">
        ${seasons.map((n) => `<option value="${n}" ${n === shown ? "selected" : ""}>Season ${n}${n === cur ? "" : " (record)"}</option>`).join("")}
        <option value="new">Start Season ${cur + 1}…</option>
      </select>
      ${ratios()}
    </div>
    ${archive ? `<p class="archive-note">Season ${shown} is the record of that round. New links go to Season ${cur} and are checked against every season.</p>` : `
    <form id="link-form" class="add-bar" autocomplete="off">
      <div class="add-field">
        <input type="text" id="link-input" name="url" inputmode="url" placeholder="Paste a job link, or type a company" aria-label="Job link or company name" required value="${esc(S.pendingLink ?? "")}">
        ${mobile && navigator.clipboard?.readText ? `<button type="button" class="paste-btn" data-act="paste">Paste</button>` : ""}
      </div>
      <button class="btn" type="submit" name="mode" value="later" title="Adds the row as To apply">Save for later</button>
      <button class="btn primary" type="submit" name="mode" value="applied" title="Adds the row as Applied, dated today">Already applied</button>
    </form>`}
    <div class="log-tools">
      ${statusBar()}
      <input class="search" type="search" id="apps-q" placeholder="Search" value="${esc(S.appsQuery)}" aria-label="Search the log">
    </div>
    ${insightsHtml()}
    ${filterBar()}
    ${mobile
      ? `<div class="cards" id="rows">${list.map(itemHtml).join("")}</div>${list.length ? "" : empty}`
      : `<div class="log-scroll" id="log-scroll">
          <table class="log" id="log">
            <thead><tr><th class="gutter" aria-label="Row"></th>${head}</tr></thead>
            <tbody id="rows">${list.map(itemHtml).join("")}</tbody>
          </table>
          ${list.length ? "" : empty}
        </div>
        <p class="faint small log-foot">Click a cell to edit it. The ▾ next to a column name sorts and filters it, like Excel. Dates fill themselves when the status moves on; click one to change it. The row number opens notes, contacts and history.${S.sort.key ? ` <button class="linklike" data-act="clear-sort">Back to newest first</button>` : ""}</p>`}
    <datalist id="contracts">${CONTRACT_SUGGESTIONS.map((c) => `<option value="${c}">`).join("")}</datalist>`;
}

// Re-draw one row in place (keeps scroll and focus elsewhere), plus the figures above.
function refreshRow(id) {
  const a = S.apps.find((x) => x.id === id);
  const el = document.querySelector(`[data-row="${id}"]`);
  if (el && a) {
    const focusedField = document.activeElement?.closest(`[data-row="${id}"]`) ? document.activeElement.dataset.field : null;
    el.outerHTML = itemHtml(a);
    if (focusedField) document.querySelector(`[data-row="${id}"] [data-field="${focusedField}"]`)?.focus();
  }
  refreshSummary();
}
function refreshSummary() {
  const r = $(".ratios");
  if (r) r.outerHTML = ratios();
  const fb = $("#fbar");
  if (fb) fb.outerHTML = filterBar();
  const m = $(".mix");
  if (m) m.outerHTML = statusBar();
  const ins = $("#insights");
  if (ins) ins.outerHTML = insightsHtml();
}
async function savePatch(id, patch, quiet = false) {
  const { data, error } = await sb.from("applications").update(patch).eq("id", id).select().single();
  if (error) { fail(error, "Couldn't save"); refreshRow(id); return null; }
  S.apps = S.apps.map((a) => (a.id === id ? data : a));
  if (!quiet) refreshRow(id);
  return data;
}
async function commitCell(ed) {
  const id = Number(ed.closest("[data-row]").dataset.row);
  const field = ed.dataset.field;
  const a = S.apps.find((x) => x.id === id);
  let value = ed.textContent.replace(/ /g, " ").trim();
  if (field !== "description") value = value.replace(/\s+/g, " ");
  if (field === "starts" && value) { value = tidyStart(value); ed.textContent = value; }
  if ((a[field] ?? "") === value) return;
  if (field === "company" && !value) { ed.textContent = a.company; return toast("A row needs a company name."); }
  const saved = await savePatch(id, { [field]: value || null }, true);
  if (saved && field === "starts") {
    // Re-check the start window on the spot without redrawing the row (that would steal focus while tabbing).
    const td = ed.closest("td"), f = startFlag(saved);
    td.className = `c-start${f ? ` start-${f.kind}` : ""}`;
    if (f) td.title = f.why; else td.removeAttribute("title");
  }
}
function editDate(btn) {
  const id = Number(btn.closest("[data-row]").dataset.row);
  const field = btn.dataset.date;
  const a = S.apps.find((x) => x.id === id);
  const input = document.createElement("input");
  input.type = "date";
  input.className = "date-input";
  input.value = a[field] ?? "";
  btn.replaceWith(input);
  input.focus();
  try { input.showPicker?.(); } catch { /* some browsers only open it on a direct click */ }
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const v = input.value || null;
    if (save && v !== (a[field] ?? null)) await savePatch(id, { [field]: v });
    else refreshRow(id);
  };
  input.addEventListener("change", () => finish(true));
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") finish(false); if (e.key === "Enter") input.blur(); });
}
function editLink(td) {
  const id = Number(td.closest("[data-row]").dataset.row);
  const a = S.apps.find((x) => x.id === id);
  td.innerHTML = `<input type="url" class="link-input" value="${esc(a.url ?? "")}" placeholder="https://…">`;
  const input = td.querySelector("input");
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const v = input.value.trim() || null;
    if (save && v !== (a.url ?? null)) await savePatch(id, { url: v });
    else refreshRow(id);
  };
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") finish(false); if (e.key === "Enter") input.blur(); });
}
// First link in a piece of text (LinkedIn's share sheet sends "Title … https://…").
const firstUrl = (t) => (t ?? "").match(/https?:\/\/[^\s<>"']+/)?.[0]?.replace(/[).,;]+$/, "") ?? null;
async function pasteLink() {
  try {
    const text = await navigator.clipboard.readText();
    const url = firstUrl(text);
    if (!url) return toast("There's no link on the clipboard.");
    const input = $("#link-input");
    input.value = url;
    input.focus();
  } catch {
    toast("The browser didn't allow pasting. Long-press the box and paste instead.");
    $("#link-input")?.focus();
  }
}
// A new round of applications. Rows still "To apply" come along; everything else stays as the record.
async function startSeason() {
  const cur = currentSeason(), next = cur + 1;
  const carry = S.apps.filter((a) => (a.season ?? 2) === cur && a.status === "saved");
  const msg = `Start Season ${next}?\n\nNew links will go to Season ${next}, and Season ${cur} stays as a record you can look back at.`
    + (carry.length ? `\n\nYour ${carry.length} "To apply" ${carry.length === 1 ? "row moves" : "rows move"} to Season ${next}.` : "");
  if (!confirm(msg)) return render();
  const { error } = await sb.from("settings").update({ current_season: next }).eq("id", 1);
  if (error) return fail(error, "Couldn't start the season");
  if (carry.length) {
    const { error: e2 } = await sb.from("applications").update({ season: next }).in("id", carry.map((a) => a.id));
    if (e2) fail(e2, "Couldn't move the To apply rows");
    else carry.forEach((a) => { a.season = next; });
  }
  S.settings.current_season = next;
  S.season = null;
  render();
  toast(`Season ${next} started`);
}

// ── Has this job been logged before, in any season? ──
function urlKey(u) {
  try {
    const x = new URL(u);
    const li = x.hostname.endsWith("linkedin.com") && (x.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/)?.[1] ?? x.searchParams.get("currentJobId"));
    if (li) return `linkedin:${li}`;
    return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/(applications\/new|apply)\/?$/, "").replace(/\/+$/, "")).toLowerCase();
  } catch { return null; }
}
const companyKey = (c) => fold(c).replace(/\b(sa|se|sas|ag|ltd|group|groupe|france)\b/g, "").replace(/[^a-z0-9]/g, "");
const ROLE_NOISE = new Set(["stage", "stagiaire", "intern", "internship", "h", "f", "m", "x", "w", "d", "de", "du", "des", "la", "le", "les", "et", "en", "and", "the", "of", "for", "pour", "a", "au", "cdi", "cdd", "vie"]);
const roleWords = (r) => new Set(fold(r).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !ROLE_NOISE.has(w)));
function sameCompany(a, b) {
  const x = companyKey(a), y = companyKey(b);
  return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x))));
}
function similarRole(a, b) {
  const x = roleWords(a), y = roleWords(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size) >= 0.6;
}
function findRepeat(url, row) {
  const key = urlKey(url);
  const byUrl = key && S.apps.find((a) => a.url && urlKey(a.url) === key);
  if (byUrl) return { a: byUrl, why: "the same link" };
  if (row?.company && row?.role) {
    const like = S.apps.find((a) => sameCompany(a.company, row.company) && similarRole(a.role, row.role));
    if (like) return { a: like, why: "a very similar job" };
  }
  return null;
}
const describeRow = (a) => `${a.company}${a.role ? ` – ${a.role}` : ""} (Season ${a.season ?? 2}, row ${rowNumber(a)}: ${statusOf(a).label}${a.applied_on ? `, applied ${shortDate(a.applied_on)}` : ""})`;

// Paste a link → read the posting → new row at the bottom, like typing in the next empty Excel row.
//   mode "later":   saved to apply when there's time (Applied unticked)
//   mode "applied": already sent, e.g. a LinkedIn Easy Apply (Applied ticked, dated today)
async function addFromLink(raw, mode = "later") {
  let url;
  const text = raw.trim();
  try { url = new URL(firstUrl(text) ?? text).toString(); } catch { url = null; }
  if (!url) return addTypedRow(text, mode);
  const early = findRepeat(url);
  if (early && !confirm(`You've logged this link before:\n\n${describeRow(early.a)}\n\nAdd it again?`)) {
    S.season = early.a.season ?? 2;
    render();
    return focusRow(early.a.id);
  }
  const input = $("#link-input");
  const buttons = [...document.querySelectorAll("#link-form button")];
  if (input) { input.value = ""; input.disabled = true; }
  buttons.forEach((b) => { b.disabled = true; });
  S.pendingLink = null;
  const reading = `<span class="spinner"></span>Reading ${esc(new URL(url).hostname)}…`;
  const pending = document.createElement(mobileQuery.matches ? "div" : "tr");
  pending.className = "pending-row";
  pending.innerHTML = mobileQuery.matches ? reading : `<th class="gutter"></th><td colspan="${COLS.length}">${reading}</td>`;
  $("#rows")?.prepend(pending);
  let row = { url }, note = "";
  try {
    const { data, error } = await sb.functions.invoke("extract", { body: { url } });
    if (error) throw error;
    if (data?.ok) row = { ...data.row, url };
    else note = data?.error ?? "Couldn't read that page.";
  } catch (err) {
    note = `Couldn't read that page (${err.message ?? err}).`;
  }
  const done = () => {
    pending.remove();
    if (input) input.disabled = false;
    buttons.forEach((b) => { b.disabled = false; });
  };
  const late = !early && findRepeat(url, row);
  if (late && !confirm(`This looks like ${late.why} you've logged before:\n\n${describeRow(late.a)}\n\nAdd it anyway?`)) {
    done();
    S.season = late.a.season ?? 2;
    render();
    return focusRow(late.a.id);
  }
  const insert = {
    season: currentSeason(), status: mode === "applied" ? "applied" : "saved",
    company: row.company || "", role: row.role ?? null, contract: row.contract ?? null, location: row.location ?? null,
    description: row.description ?? null, date_posted: row.date_posted ?? null, starts: row.starts ?? null, url,
    company_id: S.companies.find((c) => sameCompany(c.name, row.company))?.id ?? null,
  };
  const { data, error } = await sb.from("applications").insert(insert).select().single();
  done();
  if (error) return fail(error, "Couldn't add the row");
  S.apps.push(data);
  // The database takes this job's posting out of the inbox; keep the inbox badge in step.
  refreshCount().then(() => {
    const b = document.querySelector('.nav a[href="#inbox"] .count');
    if (b) S.freshCount ? (b.textContent = S.freshCount > 99 ? "99+" : S.freshCount) : b.remove();
  });
  S.sort = { key: null, dir: 1 };
  S.season = null;
  S.appsQuery = "";
  if (!sheetRows().includes(data)) { clearFilters(); toast("Filters cleared so the new row shows."); }
  render();
  focusRow(data.id, note && !mobileQuery.matches ? "company" : null);
  if (note && mobileQuery.matches) openApp(data.id);
  const when = data.starts ? ` · starts ${data.starts}` : " · the ad gives no start date";
  toast(note ? `${note} The link is saved.`
    : (mode === "applied" ? `Logged as applied: ${data.company}` : `Saved for later: ${data.company}`) + when);
}
// Typed a company name instead of a link: a row to fill by hand.
async function addTypedRow(company, mode) {
  if (!company) return;
  const like = S.apps.find((a) => sameCompany(a.company, company));
  if (like && !confirm(`You already have a row for ${like.company}:\n\n${describeRow(like)}\n\nAdd another?`)) return;
  const { data, error } = await sb.from("applications").insert({
    company, season: currentSeason(), status: mode === "applied" ? "applied" : "saved",
    company_id: S.companies.find((c) => sameCompany(c.name, company))?.id ?? null,
  }).select().single();
  if (error) return fail(error, "Couldn't add a row");
  S.apps.push(data);
  S.sort = { key: null, dir: 1 };
  S.season = null;
  S.appsQuery = "";
  S.pendingLink = null;
  if (!sheetRows().includes(data)) clearFilters();
  if (mobileQuery.matches) { render(); return openApp(data.id); }
  render();
  focusRow(data.id, "role");
}
function focusRow(id, field) {
  const tr = document.querySelector(`[data-row="${id}"]`);
  if (!tr) return;
  tr.scrollIntoView({ block: "center" });
  tr.classList.add("flash");
  setTimeout(() => tr.classList.remove("flash"), 1600);
  if (field) tr.querySelector(`[data-field="${field}"]`)?.focus();
}

// ───────────────────────────── companies ─────────────────────────────
// Each company goes through the same four steps: its careers page → how the app reads it → the last check → the matches.
const EXT = `<svg class="xi" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5H2.5v7h7v-2M7 2.5h2.5V5M9.5 2.5 5.5 6.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// What went wrong, in words, with what to do about it.
function plainError(msg) {
  const m = String(msg ?? "");
  if (!m) return "";
  if (/\b404\b|not found/i.test(m)) return "The careers page link is broken. Open the company's site, find the new page and paste it under Edit.";
  if (/\b(401|403)\b|forbidden/i.test(m)) return "The site blocks automatic reading. Open the careers page by hand.";
  if (/\b429\b|too many/i.test(m)) return "The site asked the app to slow down. It will be tried again tomorrow.";
  if (/\b5\d\d\b/.test(m)) return "The site's server had a problem. It will be tried again tomorrow.";
  if (/statement timeout|canceling statement/i.test(m)) return "Saving this many postings took too long. It will be tried again tomorrow.";
  if (/timed? ?out|no answer/i.test(m)) return "The site took too long to answer. It will be tried again tomorrow.";
  if (/\b422\b|\b400\b/.test(m)) return "The job board refused the request. The reader's settings under Edit probably need fixing.";
  return m;
}
function companyHealth(c) {
  if (!c.active) return `<span class="health never">Not watched</span>`;
  if (c.ats === "unknown") return `<span class="health manual">Open by hand</span>`;
  const map = {
    ok: `${c.last_total} open ${c.last_total === 1 ? "posting" : "postings"}`,
    empty: "No postings found",
    error: "Check failed",
    unsupported: "Not supported yet",
    never: "Not checked yet",
    queued: "Waiting its turn",
    running: "Checking…",
  };
  return `<span class="health ${c.last_status}">${map[c.last_status] ?? c.last_status}</span>`;
}
const failed = (c) => c.active && c.ats !== "unknown" && ["error", "unsupported"].includes(c.last_status);
// Which careers pages were opened from here, and when (this browser only).
const VISITED_KEY = "jt.visited";
function visited() { try { return JSON.parse(localStorage.getItem(VISITED_KEY) || "{}"); } catch { return {}; } }
function markVisited(id) { try { const v = visited(); v[id] = Date.now(); localStorage.setItem(VISITED_KEY, JSON.stringify(v)); } catch {} }
function visitedLabel(t) {
  if (!t) return "";
  const days = Math.floor((startOfDay(new Date()) - startOfDay(new Date(t))) / 864e5);
  return days <= 0 ? "Opened today" : days === 1 ? "Opened yesterday" : `Opened ${days} days ago`;
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function careersLink(c, cls = "cp-link") {
  if (!c.careers_url) return `<button type="button" class="linklike" data-act="edit-company" data-id="${c.id}">Add the careers page</button>`;
  return `<a class="${cls}" href="${safeUrl(c.careers_url)}" target="_blank" rel="noopener" data-visit="${c.id}" title="${esc(c.careers_url)}"><span>${esc(hostOf(c.careers_url))}</span>${EXT}</a>`;
}
function readerCell(c) {
  if (c.ats === "unknown") return `<span class="step-read manual" title="The app can't read this site">By hand</span>`;
  if (c.ats === "alerts") return `<span class="step-read">Alert emails</span><span class="step-note">Read every morning from your Gmail</span>`;
  if (c.ats === "agent") return `<span class="step-read">Daily agent</span><span class="step-note">Read by the scheduled agent every few days</span>`;
  return `<span class="step-read">${esc(ATS_LABEL[c.ats] ?? c.ats)}</span>`;
}
function checkCell(c) {
  if (c.ats === "unknown") return `<span class="step-note">${esc(visitedLabel(visited()[c.id])) || "Not opened from here yet"}</span>`;
  const when = c.active && c.last_run_at && !["queued", "running"].includes(c.last_status) ? ` <span class="faint small">${esc(relTime(c.last_run_at))}</span>` : "";
  const why = c.active && ["error", "unsupported"].includes(c.last_status) && c.last_error ? `<span class="step-note err">${esc(plainError(c.last_error))}</span>` : "";
  return `${companyHealth(c)}${when}${why}`;
}
// A page can hand in another person's sectors and letter types (the demo page does); the tracker itself uses its own.
const PROFILE = globalThis.JT_PROFILE ?? {};
const CATEGORIES = PROFILE.categories ?? ["Oil & gas major", "Utility & grid", "Trading house", "Engineering & equipment", "Engineering & technical advisory", "Industry & aerospace", "Bank", "Infrastructure & pension fund",
  "Development bank", "Agency & regulator", "Market data & research", "Energy consulting", "Consulting"];
function companiesView() {
  const d = S.detect, cos = S.companies, auto = (c) => c.ats !== "unknown";
  const read = cos.filter((c) => c.active && auto(c)).length, manual = cos.filter((c) => c.active && !auto(c)).length;
  const off = cos.filter((c) => !c.active).length, bad = cos.filter(failed).length;
  const matches = cos.reduce((n, c) => n + (c.active ? c.matched_open ?? 0 : 0), 0);
  const sectors = [...new Set([...CATEGORIES, ...cos.map((c) => c.category ?? "")])].filter((x) => cos.some((c) => (c.category ?? "") === x));
  const q = fold(S.coQuery.trim());
  const show = { all: () => true, watched: (c) => c.active, paused: (c) => !c.active, manual: (c) => c.active && !auto(c), failed };
  const shown = cos.filter((c) => (!S.coSectors.length || S.coSectors.includes(c.category ?? "")) && (show[S.coShow] ?? show.all)(c)
    && (!q || fold(c.name).includes(q) || fold(hostOf(c.careers_url)).includes(q)));
  const seg = [["all", "All", cos.length], ["watched", "Watched", cos.length - off], ["manual", "Open by hand", manual], ["failed", "Check failed", bad], ["paused", "Not watched", off]];
  const groups = sectors.map((sec) => [sec, shown.filter((c) => (c.category ?? "") === sec).sort((x, y) => x.name.localeCompare(y.name, "fr", { sensitivity: "base" }))]).filter(([, l]) => l.length);
  const links = S.coLayout === "links";
  const busy = cos.some((c) => ["queued", "running"].includes(c.last_status));
  const vis = visited();
  const row = (c) => `<tr class="${c.active ? "" : "off"}" data-co-row="${c.id}">
      <td class="w-check"><input type="checkbox" data-watch="${c.id}" ${c.active ? "checked" : ""} aria-label="Watch ${esc(c.name)}"></td>
      <td class="co"><span class="co-cell">${logoHtml(c.name, "sm")}<span class="co-name">${esc(c.name)}</span></span>
        <span class="co-sub"><span class="cs-link">${careersLink(c)}</span><span class="cs-read">${esc(ATS_LABEL[c.ats] ?? c.ats)}</span>
          <span class="cs-status">${companyHealth(c)}</span><span class="cs-when">${c.active && auto(c) && c.last_run_at && !["queued", "running"].includes(c.last_status) ? esc(relTime(c.last_run_at)) : ""}</span>
          ${failed(c) && c.last_error ? `<span class="step-note err">${esc(plainError(c.last_error))}</span>` : ""}</span></td>
      <td class="step hide-m">${careersLink(c)}</td>
      <td class="step hide-m">${readerCell(c)}</td>
      <td class="step check hide-m">${checkCell(c)}</td>
      <td class="num">${c.active && c.matched_open ? `<a href="#inbox" data-co-inbox="${c.id}" title="Show these postings in the inbox">${c.matched_open}</a>` : `<span class="faint">–</span>`}</td>
      <td class="flag hide-m"><input type="checkbox" data-co-flag="big" data-id="${c.id}" ${c.big ? "checked" : ""} aria-label="${esc(c.name)} is a big company"></td>
      <td class="flag hide-m"><input type="checkbox" data-co-flag="in_field" data-id="${c.id}" ${c.in_field ? "checked" : ""} aria-label="Every role at ${esc(c.name)} is in my field"></td>
      <td class="row-actions-cell"><div class="row-actions">
        ${auto(c) && c.active && !["agent", "alerts"].includes(c.ats) ? `<button class="btn sm ghost" data-act="run-one" data-id="${c.id}" ${["queued", "running"].includes(c.last_status) ? "disabled" : ""}>Check now</button>` : ""}
        <button class="btn sm ghost hide-m" data-act="edit-company" data-id="${c.id}">Edit</button>
        <button class="icon-btn show-m" data-act="edit-company" data-id="${c.id}" title="Edit" aria-label="Edit ${esc(c.name)}">${ICON_PEN}</button>
      </div></td>
    </tr>`;
  const tile = (c) => {
    const status = !auto(c) ? "By hand" : c.last_status === "ok" ? `${c.last_total} open` : companyHealth(c).replace(/<[^>]+>/g, "");
    const m = c.active && c.matched_open ? `<b>${c.matched_open} ${c.matched_open === 1 ? "match" : "matches"}</b>` : "";
    return c.careers_url
      ? `<a class="cp-tile${c.active ? "" : " off"}${vis[c.id] ? " seen" : ""}" href="${safeUrl(c.careers_url)}" target="_blank" rel="noopener" data-visit="${c.id}">
          ${logoHtml(c.name, "sm")}<span class="cp-t"><span class="cp-name">${esc(c.name)}${EXT}</span><span class="cp-host">${esc(hostOf(c.careers_url))}</span>
          <span class="cp-meta"><span class="${failed(c) ? "err" : !auto(c) ? "hand" : ""}">${esc(status)}</span>${m}${vis[c.id] ? `<span class="cp-seen">${esc(visitedLabel(vis[c.id]))}</span>` : ""}</span></span></a>`
      : `<div class="cp-tile none">${logoHtml(c.name, "sm")}<span class="cp-t"><span class="cp-name">${esc(c.name)}</span>
          <button type="button" class="linklike" data-act="edit-company" data-id="${c.id}">Add the careers page</button></span></div>`;
  };
  const stat = (key, n, label) => `<button type="button" class="${S.coShow === key ? "on" : ""}" data-co-show="${key}" aria-pressed="${S.coShow === key}"><b>${n}</b><span>${label}</span></button>`;
  const step = (n, title, body, state) => `<li class="add-step ${state}"><span class="add-n">${n}</span><div class="add-b"><b>${title}</b>${body}</div></li>`;
  const found = d && !d.loading && d.ok, tried = d && !d.loading;
  return `
    ${pageHead("Companies", `<div class="seg" role="group" aria-label="Layout"><button data-co-layout="table" aria-pressed="${!links}">Table</button><button data-co-layout="links" aria-pressed="${links}">Careers pages</button></div>`,
      [[cos.length, "companies", `data-co-show="all" aria-pressed="${S.coShow === "all"}"`], [read, "read automatically", `data-co-show="watched" aria-pressed="${S.coShow === "watched"}"`, "", "automatic"],
       [bad, "failed", `data-co-show="failed" aria-pressed="${S.coShow === "failed"}"`, bad ? "bad" : ""], [manual, "by hand", `data-co-show="manual" aria-pressed="${S.coShow === "manual"}"`],
       [matches, "matching postings", "", "hide-m"]])}
    ${S.coAdd || d ? `<form class="panel panel-pad" id="add-company" style="margin-bottom:18px"><ol class="add-steps">
      ${step(1, "Name and careers page", `<div class="add-company">
          <label class="field"><span>Company</span><input type="text" name="name" placeholder="e.g. Engie" required value="${esc(d?.name ?? "")}"></label>
          <label class="field"><span>Careers page or any job link</span><input type="url" name="url" placeholder="https://…" required value="${esc(d?.url ?? "")}"></label>
          <button class="btn ${tried ? "" : "primary"}" type="submit" ${d?.loading ? "disabled" : ""}>${d?.loading ? "Looking…" : tried ? "Look again" : "Find the job board"}</button>
        </div>`, tried ? "done" : "now")}
      ${step(2, "What the app can read", tried ? detectResult(d) : d?.loading ? `<p class="muted small">Looking at the page…</p>` : `<p class="faint small">The app looks for the job board behind the link and reads a sample.</p>`, found ? "done" : tried ? "now warn" : "")}
      ${step(3, "Add it", tried ? `<div class="toolbar" style="margin:4px 0 0">
          <button class="btn sm primary" type="button" data-act="save-detected">${found ? `Add ${esc(d.name)}` : `Add ${esc(d.name)} to open by hand`}</button>
          <span class="faint small">${found ? "It's checked right away, then every morning." : "It's listed with its careers page link, so you can open it from here."}</span></div>` : "", tried ? "now" : "")}
    </ol></form>` : ""}
    <div class="toolbar co-bar">
      <input class="search" type="search" id="co-q" placeholder="Search companies or sites" value="${esc(S.coQuery)}">
      <div class="co-dd">
        <button type="button" class="ichip${S.coSectors.length ? " on" : ""}${S.coMenu === "sector" ? " open" : ""}" data-co-menu="sector" aria-haspopup="true" aria-expanded="${S.coMenu === "sector"}">
          <b>Sector</b>${S.coSectors.length ? `<span>${S.coSectors.length === 1 ? esc(S.coSectors[0] || "No sector") : `${S.coSectors.length} selected`}</span>` : ""}${ICON_CARET}</button>
        ${S.coMenu === "sector" ? `<div class="co-pop" role="menu" aria-label="Sectors">
          <button type="button" class="co-opt${S.coSectors.length ? "" : " on"}" data-act="co-all-sectors" role="menuitemcheckbox" aria-checked="${!S.coSectors.length}"><span class="co-tick"></span><span>All sectors</span><b>${cos.length}</b></button>
          <hr>
          ${sectors.map((x) => `<button type="button" class="co-opt${S.coSectors.includes(x) ? " on" : ""}" data-co-sector="${esc(x)}" role="menuitemcheckbox" aria-checked="${S.coSectors.includes(x)}"><span class="co-tick"></span><span>${esc(x || "No sector")}</span><b>${cos.filter((c) => (c.category ?? "") === x).length}</b></button>`).join("")}
        </div>` : ""}
      </div>
      <div class="co-dd">
        <button type="button" class="ichip${S.coShow !== "all" ? " on" : ""}${S.coMenu === "show" ? " open" : ""}" data-co-menu="show" aria-haspopup="true" aria-expanded="${S.coMenu === "show"}">
          <b>Status</b>${S.coShow !== "all" ? `<span>${esc(seg.find(([k]) => k === S.coShow)?.[1] ?? "")}</span>` : ""}${ICON_CARET}</button>
        ${S.coMenu === "show" ? `<div class="co-pop" role="menu" aria-label="Status">
          ${seg.map(([k, l, n], i) => `${i === 1 ? "<hr>" : ""}<button type="button" class="co-opt radio${S.coShow === k ? " on" : ""}" data-co-show="${k}" role="menuitemradio" aria-checked="${S.coShow === k}"><span class="co-tick"></span><span>${l}</span><b>${n}</b></button>`).join("")}
        </div>` : ""}
      </div>
      ${S.coSectors.length || S.coShow !== "all" || q ? `<span class="co-count">${shown.length} of ${cos.length}</span><button type="button" class="linklike" data-act="co-clear">Clear</button>` : ""}
      <div class="spacer"></div>
      <button class="btn" data-act="run-all" ${busy ? "disabled" : ""}>${busy ? "Checking…" : `<span class="l-long">Check all now</span><span class="l-short">Check all</span>`}</button>
      <button class="btn ${S.coAdd || d ? "" : "primary"}" data-act="toggle-add">${S.coAdd || d ? "Close" : `<span class="l-long">Add a company</span><span class="l-short">+ Add</span>`}</button>
    </div>
    ${links ? `<div class="cp-hub">${groups.map(([sec, list]) => `<section><h3>${esc(sec || "No sector")} <span>${list.length}</span></h3>
        <div class="cp-grid">${list.map(tile).join("")}</div></section>`).join("")}
      ${shown.length ? `<p class="faint small">Pages you open from here are marked, in this browser, so you can see which ones you've been through.</p>` : `<div class="empty">${cos.length ? "No company matches." : "No companies yet."}</div>`}</div>`
    : `<div class="table-wrap"><table class="co-table">
      <thead><tr><th class="w-check"><span class="sr">Watch</span></th><th>Company</th>
        <th class="step hide-m"><span class="st-n">1</span>Careers page</th><th class="step hide-m"><span class="st-n">2</span>Read by</th>
        <th class="step hide-m"><span class="st-n">3</span>Last check</th><th class="num" title="Open postings that match your keywords"><span class="st-n hide-m">4</span>Matches</th>
        <th class="flag hide-m" title="Big company: postings in your relocation cities count too">Big</th>
        <th class="flag hide-m" title="Every role here is in my field: only the level keywords, hidden words and locations apply">All roles</th><th></th></tr></thead>
      ${groups.map(([sec, list]) => {
        const on = list.filter((c) => c.active).length;
        return `<tbody>
        <tr class="sec-head"><td class="w-check"><input type="checkbox" data-watch-sector="${esc(sec)}" data-ids="${list.map((c) => c.id).join(",")}" ${on === list.length ? "checked" : ""} data-some="${on > 0 && on < list.length}" aria-label="Watch every company in ${esc(sec || "No sector")}"></td>
          <th colspan="8">${esc(sec || "No sector")} <span>${on} of ${list.length} watched</span></th></tr>
        ${list.map(row).join("")}</tbody>`;
      }).join("")}
    </table>${shown.length ? "" : `<div class="empty">${cos.length ? "No company matches." : "No companies yet."}</div>`}</div>`}`;
}
function detectResult(d) {
  if (!d.ok) {
    return `<p class="muted small" style="margin:2px 0 0">${d.detection ? `It looks like ${esc(ATS_LABEL[d.detection.ats])}, but reading it failed: ${esc(plainError(d.error))}` : `No job board the app can read was found at that link.${d.error ? ` ${esc(plainError(d.error))}` : ""}`}
      You can still add it: it will sit in the list with its link, to open by hand.</p>`;
  }
  return `<p style="margin:2px 0 6px">${esc(ATS_LABEL[d.detection.ats])}: <b>${d.total} open ${d.total === 1 ? "posting" : "postings"}</b>.</p>
    ${d.sample.length ? `<ul class="detect-sample">${d.sample.slice(0, 5).map((p) => `<li>${esc(p.title)}${p.location ? ` <span class="faint">(${esc(p.location)})</span>` : ""}</li>`).join("")}</ul>` : ""}
    <p class="faint small" style="margin:6px 0 0">A large board can be narrowed to a country or keyword after adding, under Edit.</p>`;
}
async function detect(name, url) {
  S.detect = { name, url, loading: true };
  render();
  const { data, error } = await sb.functions.invoke("scrape", { body: { detect: url } });
  S.detect = { name, url, loading: false, ...(error ? { ok: false, error: error.message } : data) };
  render();
}
async function saveDetected() {
  const d = S.detect;
  const row = { name: d.name, careers_url: d.url, ats: d.detection?.ats ?? "unknown", config: d.detection?.config ?? {} };
  const { data, error } = await sb.from("companies").insert(row).select().single();
  if (error) return fail(error, "Couldn't add the company");
  S.companies.push(data);
  S.companies.sort((a, b) => a.name.localeCompare(b.name));
  S.detect = null;
  S.coAdd = false;
  toast(`Added ${data.name}`);
  render();
  if (data.ats !== "unknown") runOne(data.id);
}
// Watching: the morning check reads only watched companies, and the inbox only shows their postings.
async function setWatched(ids, active) {
  await updateCompanies(ids, { active }, ids.length > 1 ? `${active ? "Watching" : "Stopped watching"} ${ids.length} companies` : null);
  await refreshCount();
  render();
}
async function updateCompanies(ids, patch, note, rematched = false) {
  const { error } = await sb.from("companies").update(patch).in("id", ids);
  if (error) { fail(error, "Couldn't save"); return render(); }
  S.companies.forEach((c) => { if (ids.includes(c.id)) Object.assign(c, patch); });
  // Big and "every role in my field" re-match the company's postings in the database; fetch the new counts.
  if (rematched) { await Promise.all([loadMatchCounts(), refreshCount()]); }
  if (note) toast(note);
  render();
}
async function runOne(id) {
  const c = S.companies.find((x) => x.id === id);
  if (c) c.last_status = "running";
  render();
  const { data, error } = await sb.functions.invoke("scrape", { body: { company_id: id } });
  if (error) toast(`Check failed: ${error.message}`);
  else if (data?.ok) toast(`${data.company}: ${data.total} open, ${data.new} new`);
  else toast(`${data?.company ?? "Check"} failed: ${data?.error}`);
  await Promise.all([loadCore(), loadMatchCounts()]);
  render();
}
async function runAll() {
  const { data, error } = await sb.rpc("scrape_all");
  if (error) return fail(error, "Couldn't start the check");
  const mins = Math.max(1, Math.ceil((data ?? 0) / 6));
  toast(`Checking ${data} companies, six a minute: about ${mins} ${mins === 1 ? "minute" : "minutes"}`);
  S.companies.forEach((c) => { if (c.active && !["unknown", "browser", "agent", "alerts"].includes(c.ats)) c.last_status = "queued"; });
  render();
  watchRun();
}
// Refresh while companies are waiting or being checked, so the page shows each result as it comes in.
let runTimer = null;
function watchRun() {
  if (runTimer) return;
  const started = Date.now();
  runTimer = setInterval(async () => {
    if (document.hidden) return;
    await Promise.all([loadCore(), loadMatchCounts()]);
    if (S.view === "inbox") await loadInbox();
    const busy = S.companies.some((c) => ["queued", "running"].includes(c.last_status));
    if (!S.drawer) render();
    if (!busy || Date.now() - started > 40 * 60e3) { clearInterval(runTimer); runTimer = null; if (!busy) toast("Check finished"); }
  }, 10000);
}
async function loadMatchCounts() {
  const { data } = await sb.from("postings").select("company_id").eq("matched", true).eq("is_open", true).limit(5000);
  const counts = {};
  for (const r of data ?? []) counts[r.company_id] = (counts[r.company_id] ?? 0) + 1;
  S.companies.forEach((c) => { c.matched_open = counts[c.id] ?? 0; });
}

// ───────────────────────────── settings ─────────────────────────────
function chipEditor(name, values, placeholder) {
  return `<div class="chips" data-chips="${name}">
    ${values.map((v, i) => `<span class="chip">${esc(v)}<button type="button" aria-label="Remove ${esc(v)}" data-chip-remove="${name}" data-i="${i}">×</button></span>`).join("")}
    <input type="text" placeholder="${esc(placeholder)}" data-chip-input="${name}" aria-label="${esc(placeholder)}">
  </div>`;
}
function settingsView() {
  const s = S.settings;
  return `
    ${pageHead("Settings", `<button type="button" class="linklike" data-act="how-matching">${S.howMatching ? "Hide how matching works" : "How matching works"}</button>`)}
    ${S.howMatching ? `<p class="how-note">A posting reaches your inbox when its title names your field and your level, avoids the hidden words, and is in one of your locations (or a relocation city, for big companies). Matching ignores case and accents. A keyword matches the start of a word (“analyst” also matches “analystes”); put it in double quotes to match the whole word only: <code>"market"</code> skips “marketing”.</p>` : ""}
    <form id="settings-form" class="settings">
      <section class="set-group"><h2>What counts as a match</h2>
      <div class="set-row"><div class="set-label"><b>Field</b><p>Titles mentioning any of these. Skipped for companies marked “every role here is in my field”.</p></div><div class="set-field">${chipEditor("include_keywords", s.include_keywords, "Add a keyword and press Enter")}</div></div>
      <div class="set-row"><div class="set-label"><b>Level</b><p>And any of these. Leave empty to accept any level.</p></div><div class="set-field">${chipEditor("role_keywords", s.role_keywords ?? [], "Add a keyword and press Enter")}</div></div>
      <div class="set-row"><div class="set-label"><b>Hide</b><p>Titles containing any of these never show.</p></div><div class="set-field">${chipEditor("exclude_keywords", s.exclude_keywords, "Add a keyword and press Enter")}</div></div>
      </section>
      <section class="set-group"><h2>Where</h2>
      <div class="set-row"><div class="set-label"><b>Locations</b><p>Any company. Postings without a location are always kept.</p></div><div class="set-field">${chipEditor("locations", s.locations, "Add a city, region or country")}</div></div>
      <div class="set-row"><div class="set-label"><b>Relocation cities</b><p>Big companies only. Mark companies as big on the Companies page.</p></div><div class="set-field">${chipEditor("relocation_locations", s.relocation_locations ?? [], "Add a city or country")}</div></div>
      </section>
      <section class="set-group"><h2>When</h2>
      <div class="set-row"><div class="set-label"><b>Start window</b><p>Rows still in progress whose start falls outside these months are flagged in Applications.</p></div><div class="set-field"><div class="window-fields">
          <label class="field"><span>Earliest start</span><input type="month" name="available_from" value="${esc((s.available_from ?? "").slice(0, 7))}"></label>
          <label class="field"><span>Latest start</span><input type="month" name="available_until" value="${esc((s.available_until ?? "").slice(0, 7))}"></label>
        </div></div></div>
      <div class="set-row"><div class="set-label"><b>Follow up after</b><p>Flag applications with no reply after this many days (counted again from each follow-up). The evening mail check then looks for a contact address and any reply you missed.</p></div><div class="set-field"><input type="number" name="follow_up_days" min="1" max="120" value="${s.follow_up_days}" style="max-width:120px" aria-label="Days before a follow-up"></div></div>
      </section>
      ${spotlightSettings()}
      <div class="set-save"><button class="btn primary" type="submit">Save</button><span class="faint small">Saving re-checks every stored posting against these filters.</span></div>
    </form>
    <div class="panel panel-pad set-account">
      <div style="flex:1"><b>Signed in</b><div class="muted small">${esc(S.user.email)}</div></div>
      <button class="btn" data-act="export">Download applications (CSV)</button>
      <button class="btn ghost" data-act="sign-out">Sign out</button>
    </div>`;
}
// Spotlight settings: points per signal and the word lists behind them.
const SPOT_LISTS = ["levelWords", "themes", "homePlaces", "flagWords"];
function spotlightSettings() {
  const c = spotCfg();
  for (const k of SPOT_LISTS) S.settings[`spot_${k}`] ??= [...c[k]];
  const n = (name, v, max = 100) => `<input class="pts" type="number" name="sp_${name}" min="0" max="${max}" value="${esc(v)}" aria-label="${name}">`;
  const row = (t, h, body) => `<div class="set-row"><div class="set-label"><b>${t}</b>${h ? `<p>${h}</p>` : ""}</div><div class="set-field">${body}</div></div>`;
  const kinds = [["internship", "Internship"], ["graduate", "Graduate programme"], ["vie", "VIE"], ["apprenticeship", "Apprenticeship"], ["job", "Other jobs"]];
  return `<section class="set-group spot-set"><h2>Spotlight <span class="faint">how the top of your inbox picks its postings</span>
      <button type="button" class="linklike" data-act="spot-reset">Back to defaults</button></h2>
    ${row("Show it", "Turn it off if the picks aren't useful: the inbox goes back to the plain list, and no stars.", `<label class="check"><input type="checkbox" name="sp_enabled" ${c.enabled !== false ? "checked" : ""}> Show the spotlight at the top of "New for you"</label>`)}
    ${row("Picks", "How many, and how varied.", `<p class="pts-line">Show ${n("picks", c.picks, 10)} picks, at most ${n("perCompany", c.perCompany, 10)} from one company, each scoring at least ${n("minScore", c.minScore, 300)} points.</p>`)}
    ${row("Start date", "Uses your start window, set just above.", `<p class="pts-line">${n("window", c.window)} points when it starts inside your window.</p>
      <label class="check"><input type="checkbox" name="sp_outsideWindow" ${c.outsideWindow ? "checked" : ""}> Never spotlight postings that start outside it</label>`)}
    ${row("Level", "The kind of position you're after.", `<p class="pts-line">${n("level", c.level)} points for</p>
      <div class="kind-checks">${kinds.map(([k, l]) => `<label class="check"><input type="checkbox" name="sp_kind_${k}" ${c.levelKinds.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
      <p class="pts-line">otherwise ${n("levelWordsPts", c.levelWordsPts)} points when the title has one of these words</p>${chipEditor("spot_levelWords", S.settings.spot_levelWords, "Add a word and press Enter")}`)}
    ${row("Themes", "Topics you most want to work on, found in the title.", `<p class="pts-line">${n("theme", c.theme)} points per theme, up to ${n("themeMax", c.themeMax)}</p>${chipEditor("spot_themes", S.settings.spot_themes, "Add a theme and press Enter")}`)}
    ${row("Freshness", "Earlier applications get read.", `<p class="pts-line">${n("fresh2", c.fresh2)} posted in the last 2 days · ${n("fresh7", c.fresh7)} within a week · ${n("fresh21", c.fresh21)} within 3 weeks</p>`)}
    ${row("Employer", "Sectors are weighted by how many applications you've tracked in each.", `<p class="pts-line">${n("big", c.big)} for a big employer · up to ${n("sector", c.sector)} for the sector you track most</p>`)}
    ${row("Location", "Relocation cities are the ones set under Where.", `<p class="pts-line">${n("home", c.home)} points in your home area · ${n("reloc", c.reloc)} in a relocation city</p>${chipEditor("spot_homePlaces", S.settings.spot_homePlaces, "Add a place and press Enter")}`)}
    ${row("Red flags", "Signs the role is too senior, in the title or the ad's summary.", `<p class="pts-line">minus ${n("flags", Math.abs(c.flags))} points when it mentions</p>${chipEditor("spot_flagWords", S.settings.spot_flagWords, "Add a word and press Enter")}`)}
  </section>`;
}
function readSpotlight(form) {
  const v = (k) => Math.max(0, Number(form[`sp_${k}`]?.value) || 0);
  const out = { enabled: !!form.sp_enabled?.checked, outsideWindow: !!form.sp_outsideWindow?.checked,
    levelKinds: ["internship", "graduate", "vie", "apprenticeship", "job"].filter((k) => form[`sp_kind_${k}`]?.checked) };
  for (const k of ["picks", "perCompany", "minScore", "window", "level", "levelWordsPts", "theme", "themeMax", "fresh2", "fresh7", "fresh21", "big", "sector", "home", "reloc", "flags"]) out[k] = v(k);
  out.picks = Math.max(1, Math.min(10, out.picks || SPOT_DEFAULTS.picks));
  out.perCompany = Math.max(1, out.perCompany || 1);
  for (const k of SPOT_LISTS) out[k] = S.settings[`spot_${k}`] ?? SPOT_DEFAULTS[k];
  return out;
}
async function saveSettings(form) {
  const patch = {
    include_keywords: S.settings.include_keywords, role_keywords: S.settings.role_keywords ?? [],
    exclude_keywords: S.settings.exclude_keywords, locations: S.settings.locations, relocation_locations: S.settings.relocation_locations ?? [],
    follow_up_days: Number(form.follow_up_days.value) || 14, updated_at: new Date().toISOString(),
    available_from: form.available_from.value ? `${form.available_from.value}-01` : null,
    available_until: form.available_until.value ? `${form.available_until.value}-01` : null,
    spotlight: readSpotlight(form),
  };
  const { error } = await sb.from("settings").update(patch).eq("id", 1);
  if (error) return fail(error, "Couldn't save");
  Object.assign(S.settings, patch);
  const { data: n, error: e2 } = await sb.rpc("rematch_postings", { p_company_id: null });
  if (e2) return fail(e2, "Saved, but re-checking failed");
  await refreshCount();
  toast(`Filters saved. ${n} postings re-checked, ${S.newCount} in your inbox.`);
  render();
}
function exportCsv() {
  const cols = [["season", "Season"], ["company", "Company"], ["role", "Position"], ["contract", "Position Length"], ["starts", "Start Date"], ["location", "Location"],
    ["description", "Description"], ["date_posted", "Date Posted"], ["url", "Link"], ["status", "Status"], ["applied", "Applied"],
    ["applied_on", "Application Date"], ["responded", "Response Received"], ["response_on", "Response Date"],
    ["wait", "Response Time (days)"], ["positive", "Positive Response"], ["contact", "Contacts"], ["next_step", "Next step"], ["notes", "Notes"]];
  const cell = (v) => `"${String(typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v ?? "").replace(/"/g, '""')}"`;
  const val = (a, k) => (k === "wait" ? responseDays(a) : k === "status" ? statusOf(a).label : a[k]);
  const csv = [cols.map(([, l]) => l).join(","), ...S.apps.map((a) => cols.map(([k]) => cell(val(a, k))).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `applications-${today()}.csv` });
  link.click();
  URL.revokeObjectURL(url);
}

// ───────────────────────────── letters ─────────────────────────────
// A private locker for cover letters: upload Word, PDF or any file, open or download it from any device.
// Files live in the private "letters" storage bucket; each row here names one and gives it a type.
const LETTER_TYPES = PROFILE.letterTypes ?? ["Energy consulting", "Energy major", "Project finance / banks", "Trading / markets", "Project development", "Other"];
const fmtSize = (n) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fileExt = (name = "") => (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "").toUpperCase();
// A small page with a coloured band naming the file type (Word blue, PDF red, others grey).
function fileIcon(fileName) {
  const ext = (fileExt(fileName) || "").toLowerCase();
  const [label, color] = ext === "docx" || ext === "doc" ? ["DOC", "#2B579A"] : ext === "pdf" ? ["PDF", "#C4362C"]
    : ext === "odt" || ext === "rtf" || ext === "pages" ? [ext.toUpperCase().slice(0, 3), "#4F6D8A"] : [(ext || "FILE").toUpperCase().slice(0, 4), "#6B7680"];
  return `<svg class="file-icon" viewBox="0 0 26 32" width="26" height="32" aria-hidden="true">
    <path d="M4 1.5h12.5L23 8v21.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-27a1 1 0 0 1 1-1z" fill="var(--surface)" stroke="var(--faint)"/>
    <path d="M16.5 1.5V8H23" fill="none" stroke="var(--faint)"/>
    <rect x="0.5" y="15" width="21" height="10" rx="2" fill="${color}"/>
    <text x="11" y="22.4" text-anchor="middle" font-size="${label.length > 3 ? 5.6 : 7}" font-weight="700" fill="#fff" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${esc(label)}</text>
  </svg>`;
}
function letterRow(l) {
  return `<div class="letter" data-letter="${l.id}">
    <button class="ext" data-act="edit-letter" data-id="${l.id}" title="Preview" aria-label="Preview ${esc(l.name)}">${fileIcon(l.file_name)}</button>
    <div class="letter-main">
      <input type="text" value="${esc(l.name)}" data-letter-field="name" aria-label="Name">
      <span class="letter-file">${esc(l.file_name)} <span class="faint lf-meta">· ${fmtSize(l.file_size)} · ${esc(fmtDate(l.updated_at))}</span></span>
      <span class="letter-when">${esc(fmtDate(l.updated_at))}</span>
    </div>
    <div class="letter-acts">
      <button class="btn sm" data-act="edit-letter" data-id="${l.id}">${/\.docx$/i.test(l.file_name) ? `<span class="l-long">Open & edit</span><span class="l-short">Open</span>` : "Open"}</button>
      <button class="icon-btn" data-act="download-letter" data-id="${l.id}" title="Download" aria-label="Download">${ICON_DOWN}</button>
      <div class="co-dd">
        <button class="icon-btn" data-letter-menu="${l.id}" title="More" aria-label="More actions" aria-expanded="${S.letterMenu === l.id}">${ICON_MORE}</button>
        ${S.letterMenu === l.id ? `<div class="co-pop right" role="menu">
          <button type="button" class="co-opt plain" data-act="open-letter" data-id="${l.id}" role="menuitem">Open the original file</button>
          <button type="button" class="co-opt plain" data-act="replace-letter" data-id="${l.id}" role="menuitem">Replace with a new version</button>
          <hr><button type="button" class="co-opt plain danger" data-act="delete-letter" data-id="${l.id}" role="menuitem">Delete</button></div>` : ""}
      </div>
    </div>
  </div>`;
}
// Letters are listed by name. With a letter open on a wide screen, the list shrinks to a column of names and the
// preview opens beside it, so you can flick between letters; on a phone the preview takes the whole screen.
const sortedLetters = () => [...S.letters].sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true }));
const lpDocked = () => !!S.letterEdit && matchMedia("(min-width: 1000px)").matches;
function letterMini(l) {
  const on = S.letterEdit?.letter.id === l.id;
  return `<button class="letter-mini ${on ? "on" : ""}" data-act="edit-letter" data-id="${l.id}" ${on ? 'aria-current="true"' : ""}>
    ${fileIcon(l.file_name)}
    <span class="lm-name">${esc(l.name)}</span>
  </button>`;
}
function lettersView() {
  if (lpDocked()) return `
    ${pageHead("Letters", "", [[S.letters.length, S.letters.length === 1 ? "file" : "files"]], `<button class="btn" data-act="upload-letter">Upload</button>`)}
    <input type="file" id="letter-file" multiple hidden accept=".docx,.doc,.pdf,.odt,.rtf,.txt,.md,.pages">
    <div class="letters-split">
      <nav class="panel letters-mini" aria-label="Letters">${sortedLetters().map(letterMini).join("")}
        <p class="faint small lm-hint">↑ ↓ to switch letters</p></nav>
      <div id="lp-dock"></div>
    </div>`;
  return `
    ${pageHead("Letters", "", [[S.letters.length, S.letters.length === 1 ? "file" : "files"]], `<button class="btn primary" data-act="upload-letter">Upload</button>`)}
    <input type="file" id="letter-file" multiple hidden accept=".docx,.doc,.pdf,.odt,.rtf,.txt,.md,.pages">
    <datalist id="letter-types">${LETTER_TYPES.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>
    ${S.letters.length ? `<div class="panel letters">${sortedLetters().map(letterRow).join("")}</div>`
      : `<div class="panel panel-pad muted">No letters yet. Upload your final versions and they'll be here on your phone and laptop.</div>`}`;
}
function bindLetters() {
  if (lpDocked()) { lpMount(); lpRefresh(); }
  $("#letter-file")?.addEventListener("change", async (e) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    const replacing = S.letterReplace;
    S.letterReplace = null;
    if (!files.length) return;
    if (replacing) return replaceLetter(replacing, files[0]);
    for (const f of files) await uploadLetter(f);
    render();
  });
  document.querySelectorAll("[data-letter-field]").forEach((inp) => inp.addEventListener("change", async () => {
    const id = Number(inp.closest("[data-letter]").dataset.letter);
    const key = inp.dataset.letterField;
    const v = inp.value.trim();
    if (key === "name" && !v) return toast("A letter needs a name.");
    const { data, error } = await sb.from("letters").update({ [key]: v || null, updated_at: new Date().toISOString() }).eq("id", id).select().single();
    if (error) return fail(error, "Couldn't save");
    S.letters = S.letters.map((l) => (l.id === id ? data : l));
    toast("Saved");
  }));
}
const storagePath = (f) => `${crypto.randomUUID()}/${f.name.replace(/[^\w.\-]+/g, "_")}`;
async function putFile(f) {
  if (f.size > 20 * 1048576) { toast(`${f.name} is over 20 MB.`); return null; }
  const path = storagePath(f);
  const { error } = await sb.storage.from("letters").upload(path, f, { contentType: f.type || undefined });
  if (error) { fail(error, `Couldn't upload ${f.name}`); return null; }
  return { file_path: path, file_name: f.name, file_size: f.size, mime: f.type || null };
}
async function uploadLetter(f) {
  toast(`Uploading ${f.name}…`);
  const file = await putFile(f);
  if (!file) return;
  const name = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || f.name;
  const { data, error } = await sb.from("letters").insert({ name, ...file }).select().single();
  if (error) { await sb.storage.from("letters").remove([file.file_path]); return fail(error, "Couldn't save the letter"); }
  S.letters.push(data);
  toast(`${f.name} uploaded`);
}
async function replaceLetter(id, f) {
  const old = S.letters.find((l) => l.id === id);
  if (!confirm(`Replace the file of "${old.name}" with ${f.name}?`)) return;
  toast(`Uploading ${f.name}…`);
  const file = await putFile(f);
  if (!file) return;
  const { data, error } = await sb.from("letters").update({ ...file, updated_at: new Date().toISOString() }).eq("id", id).select().single();
  if (error) { await sb.storage.from("letters").remove([file.file_path]); return fail(error, "Couldn't replace the file"); }
  await sb.storage.from("letters").remove([old.file_path]);
  S.letters = S.letters.map((l) => (l.id === id ? data : l));
  toast("File replaced");
  render();
}
async function openLetter(id, download) {
  const l = S.letters.find((x) => x.id === id);
  // Open the tab straight away (phones block tabs opened after a wait), then point it at a short-lived private link.
  const w = download ? null : window.open("", "_blank");
  const { data, error } = await sb.storage.from("letters").createSignedUrl(l.file_path, 600, download ? { download: l.file_name } : undefined);
  if (error) { w?.close(); return fail(error, "Couldn't open the file"); }
  if (w) w.location.href = data.signedUrl;
  else location.href = data.signedUrl;
}
async function deleteLetter(id) {
  const l = S.letters.find((x) => x.id === id);
  if (!confirm(`Delete "${l.name}"? The file is removed for good.`)) return;
  const { error } = await sb.from("letters").delete().eq("id", id);
  if (error) return fail(error, "Couldn't delete");
  await sb.storage.from("letters").remove([l.file_path]);
  S.letters = S.letters.filter((x) => x.id !== id);
  render();
}

// ───────────────────────────── letter preview + quick editor ─────────────────────────────
// Opens a stored letter inside the tracker: a preview of the file, and for Word letters a few find → replace
// lines (the company, the date…), the name of the file to save, and Download / Print as PDF / Save as a new letter.
// Edits happen in the browser on a copy; the stored letter is never changed. The two libraries (a Word reader
// for the preview, a zip reader for editing) load only when a letter is opened.
const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";
const DOCX_PREVIEW_URL = "https://cdn.jsdelivr.net/npm/docx-preview@0.3.7/+esm";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
let lpLibs = null;
const loadLetterLibs = () => (lpLibs ??= Promise.all([import(JSZIP_URL), import(DOCX_PREVIEW_URL)])
  .then(([z, d]) => ({ JSZip: z.default ?? z, docx: d }))
  .catch((e) => { lpLibs = null; throw e; }));

// Replace `find` with `rep` across a Word paragraph's runs: Word often splits one word over several runs
// ("Total" + "Energies"), so matching happens on the paragraph's text and the edit is written back run by run.
function closestW(node, name) {
  for (let n = node.parentNode; n; n = n.parentNode) if (n.namespaceURI === W_NS && n.localName === name) return n;
  return null;
}
const XML_NS = "http://www.w3.org/XML/1998/namespace";
// Put `rep` in place of `len` characters at `start` of a paragraph whose text is spread over the runs `ts`. The new
// text goes into the run where the change starts (so it takes that run's formatting); an insertion right after a
// word joins the run before it.
function spliceRuns(ts, start, len, rep) {
  if (!ts.length) return;
  let pos = 0, i = 0;
  for (; i < ts.length; i++) { const L = ts[i].textContent.length; if (start < pos + L) break; pos += L; }
  if (i === ts.length) { i = ts.length - 1; pos -= ts[i].textContent.length; }
  if (len === 0 && start === pos && i > 0) { i--; pos -= ts[i].textContent.length; }
  let left = len, first = true;
  for (let k = i; k < ts.length; k++) {
    const t = ts[k], s = t.textContent;
    const a = first ? start - pos : 0, b = Math.min(s.length, a + left);
    t.textContent = s.slice(0, a) + (first ? rep : "") + s.slice(b);
    t.setAttributeNS(XML_NS, "xml:space", "preserve");
    left -= b - a; first = false;
    if (left <= 0) break;
  }
}
function replaceInWordXml(xml, pairs) {
  const counts = pairs.map(() => 0);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return { xml, counts };
  for (const p of [...doc.getElementsByTagNameNS(W_NS, "p")]) {
    const ts = [...p.getElementsByTagNameNS(W_NS, "t")].filter((t) => closestW(t, "p") === p);
    if (!ts.length) continue;
    pairs.forEach((pr, k) => {
      if (!pr.find) return;
      let from = 0;
      for (;;) {
        const text = ts.map((t) => t.textContent).join("");
        const i = text.indexOf(pr.find, from);
        if (i < 0) break;
        counts[k]++;
        if (pr.countOnly) { from = i + pr.find.length; continue; }
        spliceRuns(ts, i, pr.find.length, pr.replace);
        from = i + pr.replace.length;
      }
    });
  }
  const decl = xml.match(/^<\?xml[^>]*\?>\s*/)?.[0] ?? "";
  return { xml: decl + new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, ""), counts };
}
// The letter's text, paragraph by paragraph (for guessing what to replace).
function wordText(xml) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return [...doc.getElementsByTagNameNS(W_NS, "p")].map((p) =>
    [...p.getElementsByTagNameNS(W_NS, "t")].filter((t) => closestW(t, "p") === p).map((t) => t.textContent).join("")).join("\n");
}

// What a letter probably needs changing: placeholders like [Company], the date line, and the first company the
// letter names among those you follow or have applied to.
function guessReplacements(text) {
  const rows = [];
  const seen = new Set();
  const add = (find, replace = "", label = "") => { if (find && !seen.has(find)) { seen.add(find); rows.push({ find, replace, label }); } };
  for (const m of text.matchAll(/\[[^\]\n]{2,40}\]|\{\{[^}\n]{2,40}\}\}|<<[^>\n]{2,40}>>|\bX{3,}\b/g)) add(m[0], "", "Placeholder");
  const names = [...new Set([...S.companies.map((c) => c.name), ...S.apps.map((a) => a.company)].filter((n) => n && n.length > 2))];
  // The one named first is the addressee (the address block comes before the letter mentions past employers).
  const hits = names.map((n) => [n, text.indexOf(n)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1] || b[0].length - a[0].length);
  if (hits[0]) add(hits[0][0], "", "Company");
  const today = new Date();
  const fr = text.match(new RegExp(`\\b(\\d{1,2})(?:er)? (${MOIS.join("|")}) (20\\d\\d)\\b`, "i"));
  const en1 = text.match(new RegExp(`\\b(${MONTHS_EN.join("|")}) (\\d{1,2}), (20\\d\\d)\\b`));
  const en2 = text.match(new RegExp(`\\b(\\d{1,2}) (${MONTHS_EN.join("|")}) (20\\d\\d)\\b`));
  const d = today.getDate(), y = today.getFullYear(), mo = today.getMonth();
  const dates = [
    fr && [fr.index, fr[0], `${d === 1 ? "1er" : d} ${MOIS[mo]} ${y}`],
    en1 && [en1.index, en1[0], `${MONTHS_EN[mo]} ${d}, ${y}`],
    en2 && [en2.index, en2[0], `${d} ${MONTHS_EN[mo]} ${y}`],
  ].filter(Boolean).sort((a, b) => a[0] - b[0]);
  if (dates[0] && dates[0][1] !== dates[0][2]) add(dates[0][1], dates[0][2], "Date");
  if (!rows.some((r) => r.label !== "Date")) rows.unshift({ find: "", replace: "", label: "Company" });
  return rows;
}

// File name for the edited copy: the company you type takes the old company's place in the name, or the last part
// of a template's name ("02b_Cover_Letter_Oscar_Viguie_EnergyMajor" → "Cover_Letter_Oscar_Viguie_ENGIE").
function suggestedFileName(st) {
  const ext = st.ext ? `.${st.ext}` : "";
  const company = st.rows.find((r) => r.label === "Company")?.replace.trim();
  if (!company) return st.letter.file_name;
  const us = company.replace(/\s+/g, "_");
  let stem = st.letter.file_name.replace(/\.[^.]+$/, "");
  const orig = (st.firstRows ?? st.rows).find((r) => r.label === "Company")?.find;
  for (const o of orig ? [orig.replace(/\s+/g, "_"), orig] : []) if (stem.includes(o)) return stem.split(o).join(o.includes(" ") ? company : us) + ext;
  stem = stem.replace(/^\d+[a-z]?[_\s-]+/i, "");
  const parts = stem.split("_");
  return (parts.length >= 3 ? [...parts.slice(0, -1), us] : [...parts, us]).join("_") + ext;
}

let lpTimer = null;
const lpFiles = new Map();  // letter id + file path → the downloaded file
const lpStates = new Map(); // letter id → its open copy, edits included, kept while the tracker is open
async function openLetterEditor(id, prep = null) {
  if (prep) { lpFlush(); lpStates.delete(id); if (S.letterEdit?.letter.id === id) S.letterEdit = null; }
  if (S.letterEdit?.letter.id === id) return;
  lpFlush();
  const letter = S.letters.find((x) => x.id === id);
  const kept = lpStates.get(id);
  if (kept && kept.letter.file_path === letter.file_path && !kept.error) {
    kept.letter = letter;
    S.letterEdit = kept;
    if (S.view === "letters" && lpDocked()) render(); else { lpMount(); lpRefresh(); }
    return;
  }
  const ext = (letter.file_name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "").toLowerCase();
  const kind = ext === "docx" ? "docx" : ext === "pdf" ? "pdf" : ["txt", "md"].includes(ext) ? "text" : "other";
  S.letterEdit = { letter, ext, kind, rows: [], fileName: letter.file_name, nameTouched: false, blob: null, loading: true, dirty: new Set(), prep };
  lpStates.set(id, S.letterEdit);
  if (S.view === "letters" && lpDocked()) render(); else lpMount();
  try {
    const key = `${letter.id}:${letter.file_path}`;
    let blob = lpFiles.get(key);
    if (!blob) {
      const { data, error } = await sb.storage.from("letters").download(letter.file_path);
      if (error) throw error;
      blob = data;
      lpFiles.set(key, blob);
    }
    const st = S.letterEdit;
    if (!st || st.letter.id !== id) return;
    st.blob = blob;
    if (kind === "docx") {
      const { JSZip } = await loadLetterLibs();
      st.zip = await JSZip.loadAsync(blob);
      st.parts = {};
      for (const name of Object.keys(st.zip.files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))) st.parts[name] = await st.zip.file(name).async("string");
      st.base = { ...st.parts };
      st.rows = guessReplacements(wordText(st.parts["word/document.xml"] ?? ""));
      st.firstRows = st.rows.map((r) => ({ ...r }));
    } else if (kind === "text") {
      st.text = await blob.text();
      st.rows = guessReplacements(st.text);
    }
    if (st.prep && (kind === "docx" || kind === "text")) {
      const app = S.apps.find((x) => x.id === st.prep.appId);
      const co = st.rows.find((r) => r.label === "Company");
      if (app && co) co.replace = app.company ?? "";
      if (app?.role) st.rows.push({ find: "", replace: app.role, label: "Role" });
      st.fileName = suggestedFileName(st);
    }
    st.loading = false;
    lpMount();
    await lpRefresh();
  } catch (e) {
    if (S.letterEdit) { S.letterEdit.loading = false; S.letterEdit.error = String(e?.message ?? e); lpMount(); }
  }
}
function closeLetterEditor() {
  const docked = lpDocked();
  lpFlush();
  S.letterEdit = null;
  document.querySelector(".lp")?.remove();
  document.body.classList.remove("lp-open");
  if (docked) render();
}
// Step to the previous / next letter in the list.
function lpStep(d) {
  const list = sortedLetters(), i = list.findIndex((l) => l.id === S.letterEdit?.letter.id);
  const next = list[i + d];
  if (next) openLetterEditor(next.id);
}

function lpRowHtml(r, i) {
  return `<div class="lp-row" data-lp-row="${i}">
    <span class="lp-label">${esc(r.label || "Text")}</span>
    <input type="text" value="${esc(r.find)}" data-lp-find placeholder="${r.label === "Company" ? "Company name as it is in the letter" : r.label === "Role" ? "The role as the letter names it" : "Text in the letter"}" aria-label="Find">
    <span class="lp-arrow" aria-hidden="true">→</span>
    <input type="text" value="${esc(r.replace)}" data-lp-rep list="lp-names" placeholder="${r.label === "Company" ? "New company" : "Replace with"}" aria-label="Replace with">
    <span class="lp-n" data-lp-n></span>
    <button class="btn sm ghost lp-x" data-lp="remove-row" aria-label="Remove this line">×</button>
  </div>`;
}
function lpMount() {
  const st = S.letterEdit;
  if (!st) return;
  const dock = lpDocked() ? document.getElementById("lp-dock") : null;
  let root = dock ? dock.querySelector(".lp") : document.querySelector("body > .lp");
  if (!root) {
    root = document.createElement("div");
    root.className = dock ? "lp lp-docked" : "lp";
    if (dock) dock.append(root);
    else {
      root.setAttribute("role", "dialog");
      root.setAttribute("aria-modal", "true");
      document.body.append(root);
      document.body.classList.add("lp-open");
    }
    lpBind(root);
  }
  const editable = st.kind === "docx" || st.kind === "text";
  const names = [...new Set([...S.apps.filter((a) => a.status === "saved").map((a) => a.company), ...S.companies.map((c) => c.name)].filter(Boolean))];
  root.setAttribute("aria-label", `Letter: ${st.letter.name}`);
  root.innerHTML = `
    <header class="lp-head">
      ${lpDocked() ? "" : `<button class="btn ghost" data-lp="close">← Letters</button>`}
      <h2 class="lp-title">${esc(st.letter.name)}</h2>
      <div class="lp-acts">
        ${st.kind === "docx" ? `<button class="btn" data-lp="print" ${st.loading ? "disabled" : ""}><span class="lp-long">Print / save as </span>PDF</button>
          <button class="btn" data-lp="save-copy" ${st.loading ? "disabled" : ""}>Save <span class="lp-long">as new letter</span><span class="lp-short">a copy</span></button>` : ""}
        <button class="btn ${st.prep ? "" : "primary"}" data-lp="download" ${st.loading || st.error ? "disabled" : ""}>Download</button>
        ${lpDocked() ? `<button class="btn ghost lp-close" data-lp="close" aria-label="Close the preview">×</button>` : ""}
      </div>
    </header>
    ${st.prep ? (() => { const app = S.apps.find((x) => x.id === st.prep.appId); return `<div class="lp-for">
      <span>For <b>${esc(app?.company ?? "")}</b>${app?.role ? ` · ${esc(app.role)}` : ""}</span>
      ${st.attached ? `<span class="lp-done">Saved as ${esc(st.attached)} and noted on the application</span>`
        : `<button class="btn primary sm" data-lp="attach" ${st.loading || st.error ? "disabled" : ""}>Save and attach</button>`}
    </div>`; })() : ""}
    <div class="lp-body ${editable ? "" : "lp-only-preview"}">
      <aside class="lp-edit">
        ${editable ? `<h3>Change in this copy</h3>
          <div class="lp-rows">${st.rows.map(lpRowHtml).join("")}</div>
          <div class="lp-row-acts"><button class="btn sm ghost" data-lp="add-row">+ Another change</button>
            ${st.kind === "docx" ? `<button class="btn sm ghost" data-lp="reset">Undo all edits</button>` : ""}</div>
          <datalist id="lp-names">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>` : ""}
        <label class="field lp-file"><span>File name</span><input type="text" value="${esc(st.fileName)}" data-lp-name></label>
        <p class="faint small">${st.kind === "docx"
          ? "Click anywhere in the letter to type, like in Word: Enter starts a new paragraph, Backspace at the start of one joins it to the one before. The lines above change every match at once. Formatting (bold, fonts, layout) stays as in the file. Everything happens on a copy, kept while the tracker is open; the stored letter doesn't change."
          : editable ? "Changes apply to a copy as you type; the stored letter stays as it is. Text is matched exactly, case included."
          : st.kind === "pdf" ? "PDFs can't be edited here: upload the Word version to change the text. You can still rename the download."
          : "This kind of file can't be previewed here. You can still download it under a new name."}</p>
      </aside>
      <section class="lp-preview" aria-label="Preview">
        ${st.error ? `<div class="lp-msg">Couldn't open the letter (${esc(st.error)}).</div>`
          : st.loading ? `<div class="lp-msg"><span class="spinner"></span>Opening the letter…</div>`
          : st.kind === "other" ? `<div class="lp-msg">No preview for .${esc(st.ext || "?")} files.</div>`
          : `<div class="lp-pages"></div>`}
      </section>
    </div>`;
}
function lpBind(root) {
  root.addEventListener("input", (e) => {
    const st = S.letterEdit;
    if (!st) return;
    const row = e.target.closest("[data-lp-row]");
    if (row) {
      const r = st.rows[Number(row.dataset.lpRow)];
      if (e.target.matches("[data-lp-find]")) r.find = e.target.value;
      if (e.target.matches("[data-lp-rep]")) r.replace = e.target.value;
      if (!st.nameTouched) { st.fileName = suggestedFileName(st); root.querySelector("[data-lp-name]").value = st.fileName; }
      clearTimeout(lpTimer);
      lpTimer = setTimeout(lpRefresh, 350);
    }
    if (e.target.matches("[data-lp-name]")) { st.fileName = e.target.value; st.nameTouched = true; }
    const para = e.target.closest?.("[data-lp-para]");
    if (para) {
      if (!st.typed) { st.typed = true; }
      lpBake();
      st.dirty.add(Number(para.dataset.lpPara));
    }
  });
  root.addEventListener("keydown", (e) => {
    const para = e.target.closest?.("[data-lp-para]");
    if (!para) return;
    if ((e.metaKey || e.ctrlKey) && /^[biu]$/i.test(e.key)) return e.preventDefault(); // formatting isn't kept: change it in Word
    const sel = getSelection(), collapsed = sel.rangeCount && sel.getRangeAt(0).collapsed;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!collapsed) document.execCommand("delete");
      return lpSplit(para);
    }
    if (e.key === "Backspace" && collapsed && caretOffset(para) === 0) { e.preventDefault(); return lpJoin(para, -1); }
    if (e.key === "Delete" && collapsed && caretOffset(para) === normText(para.textContent).length) { e.preventDefault(); return lpJoin(para, 1); }
  });
  // Pasting brings in text only, on one line, so the letter's formatting stays intact.
  root.addEventListener("paste", (e) => {
    if (!e.target.closest?.("[data-lp-para]")) return;
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") ?? "").replace(/\s*\n\s*/g, " "));
  });
  root.addEventListener("drop", (e) => { if (e.target.closest?.("[data-lp-para]")) e.preventDefault(); });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-lp]");
    if (!b) return;
    const st = S.letterEdit;
    const act = b.dataset.lp;
    if (act === "close") return closeLetterEditor();
    if (act === "add-row") {
      st.rows.push({ find: "", replace: "", label: "" });
      lpMount();
      root.querySelectorAll("[data-lp-find]")[st.rows.length - 1]?.focus();
      return lpRefresh();
    }
    if (act === "remove-row") {
      st.rows.splice(Number(b.closest("[data-lp-row]").dataset.lpRow), 1);
      if (!st.nameTouched) st.fileName = suggestedFileName(st);
      lpMount();
      return lpRefresh();
    }
    if (act === "reset") {
      if (!confirm("Undo every edit to this copy and start again from the stored letter?")) return;
      st.base = { ...st.parts }; st.rows = st.firstRows.map((r) => ({ ...r })); st.dirty.clear(); st.fileName = st.letter.file_name; st.nameTouched = false;
      lpMount();
      return lpRefresh();
    }
    if (act === "download") return lpDownload();
    if (act === "print") return lpPrint();
    if (act === "save-copy") return lpSaveCopy();
    if (act === "attach") return lpAttach();
  });
}

// ── typing straight into the letter ──
// Each paragraph on the page is tied to its paragraph in the Word file. Typing rewrites only the characters that
// changed, so the rest of the paragraph keeps its formatting; Enter splits a paragraph and Backspace at its start
// joins it to the one before (both redraw the page). Bold, fonts and layout aren't editable here: use Word for those.
const normText = (t) => t.replace(/\u00a0/g, " ");
const bodyParas = (doc) => {
  const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
  return body ? [...body.getElementsByTagNameNS(W_NS, "p")].filter((p) => !closestW(p, "txbxContent")) : [];
};
const paraRuns = (p) => [...p.getElementsByTagNameNS(W_NS, "t")].filter((t) => closestW(t, "p") === p);
const paraText = (p) => paraRuns(p).map((t) => t.textContent).join("");
function lpEditable(pages) {
  const st = S.letterEdit;
  const doc = new DOMParser().parseFromString(st.shown["word/document.xml"], "application/xml");
  const texts = bodyParas(doc).map((p) => normText(paraText(p)));
  let j = 0;
  for (const el of pages.querySelectorAll("section.lpx article p")) {
    const t = normText(el.textContent);
    let k = j;
    while (k < texts.length && k < j + 6 && texts[k] !== t) k++;
    if (k < texts.length && texts[k] === t) {
      el.dataset.lpPara = k;
      el.contentEditable = "true";
      el.spellcheck = true;
      j = k + 1;
    }
  }
}
// Before the first typed change, the find → replace lines are written into the copy, and each line then looks for
// its new text (so you can still change the company again afterwards).
function lpBake() {
  const st = S.letterEdit;
  if (!st.rows.some((r) => r.find && r.replace !== "" && r.find !== r.replace)) return;
  st.base = { ...st.shown };
  st.rows.forEach((r, i) => {
    if (r.find && r.replace !== "") {
      r.find = r.replace;
      const f = document.querySelectorAll(".lp [data-lp-find]")[i];
      if (f) f.value = r.find;
    }
  });
}
function lpDocXml(fn) {
  const st = S.letterEdit;
  const doc = new DOMParser().parseFromString(st.base["word/document.xml"], "application/xml");
  const out = fn(doc, bodyParas(doc));
  const decl = st.base["word/document.xml"].match(/^<\?xml[^>]*\?>\s*/)?.[0] ?? "";
  st.base["word/document.xml"] = st.shown["word/document.xml"] = decl + new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, "");
  return out;
}
function setParaText(doc, p, text) {
  const ts = paraRuns(p), old = ts.map((t) => t.textContent).join("");
  if (old === text) return;
  if (!ts.length) {
    const r = doc.createElementNS(W_NS, "w:r"), t = doc.createElementNS(W_NS, "w:t");
    t.setAttributeNS(XML_NS, "xml:space", "preserve");
    t.textContent = text;
    r.append(t);
    p.append(r);
    return;
  }
  let a = 0, b = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
  spliceRuns(ts, a, old.length - a - b, text.slice(a, text.length - b));
}
// Write what was typed on the page into the copy.
function lpFlush() {
  const st = S.letterEdit;
  if (!st?.dirty?.size) return;
  const pages = document.querySelector(".lp .lp-pages");
  const idx = [...st.dirty];
  st.dirty.clear();
  if (!pages) return;
  lpDocXml((doc, ps) => {
    for (const i of idx) {
      const el = pages.querySelector(`[data-lp-para="${i}"]`);
      if (el && ps[i]) setParaText(doc, ps[i], normText(el.textContent));
    }
  });
}
function caretOffset(el) {
  const sel = getSelection();
  if (!sel.rangeCount) return 0;
  const r = sel.getRangeAt(0), pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function placeCaret(i, off) {
  const el = document.querySelector(`.lp [data-lp-para="${i}"]`);
  if (!el) return;
  el.focus();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n, left = off, node = null, at = 0;
  while ((n = walker.nextNode())) { if (left <= n.length) { node = n; at = left; break; } left -= n.length; }
  const r = document.createRange();
  if (node) r.setStart(node, at); else { r.selectNodeContents(el); r.collapse(false); }
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}
const sectPr = (p) => [...(p.getElementsByTagNameNS(W_NS, "pPr")[0]?.children ?? [])].find((c) => c.localName === "sectPr");
async function lpSplit(el) {
  const i = Number(el.dataset.lpPara), off = caretOffset(el);
  lpBake();
  lpFlush();
  lpDocXml((doc, ps) => {
    const p = ps[i], twin = p.cloneNode(true);
    p.parentNode.insertBefore(twin, p.nextSibling);
    sectPr(p)?.remove(); // a section ends after the second half, not the first
    const len = paraText(p).length;
    spliceRuns(paraRuns(p), off, len - off, "");
    spliceRuns(paraRuns(twin), 0, off, "");
  });
  await lpRefresh();
  placeCaret(i + 1, 0);
}
async function lpJoin(el, dir) {
  const i = Number(el.dataset.lpPara), a = dir < 0 ? i - 1 : i, b = a + 1;
  let ok = false, caret = 0;
  lpBake();
  lpFlush();
  lpDocXml((doc, ps) => {
    const p = ps[a], q = ps[b];
    if (!p || !q || p.parentNode !== q.parentNode) return;
    caret = paraText(p).length;
    const qs = sectPr(q);
    for (const c of [...q.childNodes]) if (c.localName !== "pPr") p.append(c);
    if (qs) (p.getElementsByTagNameNS(W_NS, "pPr")[0] ?? p.insertBefore(doc.createElementNS(W_NS, "w:pPr"), p.firstChild)).append(qs);
    q.remove();
    ok = true;
  });
  if (!ok) return;
  await lpRefresh();
  placeCaret(a, caret);
}

// The edited file, as a Blob.
async function lpEdited() {
  const st = S.letterEdit;
  // A line with nothing to put in yet only counts its matches; it doesn't delete them.
  const pairs = st.rows.filter((r) => r.find).map((r) => ({ find: r.find, replace: r.replace, countOnly: r.replace === "" }));
  if (st.kind === "docx") {
    lpFlush();
    const counts = st.rows.map(() => 0);
    st.shown = {};
    for (const [name, xml] of Object.entries(st.base)) {
      const out = replaceInWordXml(xml, pairs);
      st.shown[name] = out.xml;
      st.zip.file(name, out.xml);
      let k = 0;
      st.rows.forEach((r, i) => { if (r.find) counts[i] += out.counts[k++]; });
    }
    st.counts = counts;
    return st.zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });
  }
  if (st.kind === "text") {
    let t = st.text;
    st.counts = st.rows.map((r) => (r.find ? t.split(r.find).length - 1 : 0));
    for (const p of pairs) if (!p.countOnly) t = t.split(p.find).join(p.replace);
    return new Blob([t], { type: st.blob.type || "text/plain" });
  }
  return st.blob;
}
async function lpRefresh() {
  const st = S.letterEdit;
  const root = document.querySelector(".lp");
  if (!st || !root || st.loading || st.error) return;
  const pages = root.querySelector(".lp-pages");
  const blob = await lpEdited();
  root.querySelectorAll("[data-lp-row]").forEach((row) => {
    const i = Number(row.dataset.lpRow), r = st.rows[i], n = st.counts?.[i] ?? 0;
    const cell = row.querySelector("[data-lp-n]");
    cell.textContent = r?.find ? (n ? `${n}×` : "not found") : "";
    cell.classList.toggle("lp-miss", !!r?.find && !n);
  });
  if (!pages) return;
  if (st.kind === "docx") {
    const { docx } = await loadLetterLibs();
    const scroll = root.querySelector(".lp-preview").scrollTop;
    await docx.renderAsync(blob, pages, undefined, { className: "lpx", inWrapper: true, ignoreLastRenderedPageBreak: true, experimental: false });
    lpEditable(pages);
    lpFit();
    root.querySelector(".lp-preview").scrollTop = scroll;
  } else if (st.kind === "pdf") {
    if (!st.objectUrl) st.objectUrl = URL.createObjectURL(blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" }));
    if (!pages.querySelector("iframe")) pages.innerHTML = `<iframe class="lp-pdf" src="${st.objectUrl}" title="${esc(st.letter.name)}"></iframe>`;
  } else if (st.kind === "text") {
    pages.innerHTML = `<pre class="lp-text">${esc(await blob.text())}</pre>`;
  }
}
// Pages are drawn at their real size (21 cm wide); on a narrow screen they're scaled down to fit.
function lpFit() {
  const box = document.querySelector(".lp-preview"), wrap = box?.querySelector(".lpx-wrapper");
  if (!wrap) return;
  wrap.style.zoom = "";
  const page = wrap.querySelector("section.lpx");
  const need = (page?.offsetWidth ?? 794) + 24, have = box.clientWidth - 8;
  wrap.style.zoom = need > have ? String(have / need) : "";
}
let lpWasDocked = null;
window.addEventListener("resize", () => {
  if (!S.letterEdit) return;
  const d = lpDocked();
  if (lpWasDocked !== null && d !== lpWasDocked && S.view === "letters") {
    document.querySelector("body > .lp")?.remove();
    document.body.classList.remove("lp-open");
    render();
    if (!d) { lpMount(); lpRefresh(); }
  }
  lpWasDocked = d;
  lpFit();
});

const lpFileName = () => {
  const st = S.letterEdit;
  let n = (st.fileName || st.letter.file_name).trim().replace(/[\\/:*?"<>|]+/g, "-");
  if (st.ext && !n.toLowerCase().endsWith(`.${st.ext}`)) n += `.${st.ext}`;
  return n;
};
async function lpDownload() {
  const blob = await lpEdited();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = lpFileName();
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  toast(`Downloaded ${a.download}`);
}
// Printing shows only the letter's pages; choose "Save as PDF" in the print window for a PDF.
function lpPrint() {
  const prev = document.title;
  document.title = lpFileName().replace(/\.[^.]+$/, "");
  window.addEventListener("afterprint", () => { document.title = prev; }, { once: true });
  window.print();
}
async function lpSaveCopy() {
  const st = S.letterEdit;
  const name = lpFileName();
  const blob = await lpEdited();
  const file = await putFile(new File([blob], name, { type: blob.type || st.letter.mime || "" }));
  if (!file) return;
  const { data, error } = await sb.from("letters").insert({ name: name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim(), category: st.letter.category, ...file }).select().single();
  if (error) { await sb.storage.from("letters").remove([file.file_path]); return fail(error, "Couldn't save the copy"); }
  S.letters.push(data);
  if (!st.prep) toast(`Saved "${data.name}" to your letters`);
  return data;
}

// ───────────────────────────── prepare an application ─────────────────────────────
// From an application row: pick a base letter (and the CV you'll send), open a copy with the company and today's
// date already swapped in, then save it to Letters and note on the row what was sent.
const isCv = (l) => /(^|[^a-z])cv([^a-z]|$)|resume|résumé/i.test(`${l.name} ${l.file_name}`);
const SECTOR_LETTER = PROFILE.sectorLetter ?? { "Energy consulting": "Energy consulting", Consulting: "Energy consulting", "Oil & gas major": "Energy major", "Utility & grid": "Energy major",
  "Engineering & equipment": "Energy major", "Engineering & technical advisory": "Project development", "Industry & aerospace": "Project development", "Trading house": "Trading / markets", "Market data & research": "Trading / markets", Bank: "Project finance / banks",
  "Infrastructure & pension fund": "Project finance / banks", "Development bank": "Project finance / banks", "Agency & regulator": "Energy major" };
function prefGet(k) { try { return JSON.parse(localStorage.getItem("jt.prep") || "{}")[k]; } catch { return undefined; } }
function prefSet(k, v) { try { const o = JSON.parse(localStorage.getItem("jt.prep") || "{}"); o[k] = v; localStorage.setItem("jt.prep", JSON.stringify(o)); } catch {} }
function prepareHtml(a) {
  const docs = sortedLetters().filter((l) => /\.(docx|txt|md)$/i.test(l.file_name));
  const letters = docs.filter((l) => !isCv(l)), cvs = sortedLetters().filter(isCv);
  if (!letters.length) return `<section class="prep"><b>Prepare the application</b><p class="faint small">Upload a Word cover letter on the Letters page to prepare applications from it.</p></section>`;
  // The letter for this company's sector, else the one used last, else the first.
  const sector = S.companies.find((c) => c.name.toLowerCase() === (a.company ?? "").toLowerCase())?.category;
  const want = SECTOR_LETTER[sector];
  const pick = letters.find((l) => want && (l.category === want || l.name.toLowerCase().includes(want.split(" ")[0].toLowerCase())))?.id
    ?? letters.find((l) => l.id === prefGet("letter"))?.id ?? letters[0].id;
  const cv = cvs.find((l) => l.id === prefGet("cv"))?.id ?? cvs[0]?.id;
  return `<section class="prep">
    <div class="prep-head"><b>Prepare the application</b>${a.documents ? `<span class="faint small">Sent so far: ${esc(a.documents)}</span>` : ""}</div>
    <div class="prep-fields">
      <label class="field"><span>Cover letter to start from</span><select id="prep-letter">${letters.map((l) => `<option value="${l.id}" ${l.id === pick ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label>
      <label class="field"><span>CV you'll send</span><select id="prep-cv"><option value="">None</option>${cvs.map((l) => `<option value="${l.id}" ${l.id === cv ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></label>
      <button class="btn primary" type="button" data-act="prepare-open">Open the letter</button>
    </div>
    <p class="faint small">Opens a copy with ${esc(a.company || "the company")} and today's date already in. Edit it like a Word file, then <b>Save and attach</b>.</p>
  </section>`;
}
function prepareOpen() {
  const app = S.apps.find((x) => x.id === S.drawer?.id);
  const letterId = Number($("#prep-letter")?.value), cvId = Number($("#prep-cv")?.value) || null;
  if (!app || !letterId) return;
  prefSet("letter", letterId); prefSet("cv", cvId);
  S.prepare = { appId: app.id, letterId, cvId };
  S.drawer = null;
  if (location.hash === "#letters") route(); else location.hash = "#letters";
}
async function lpAttach() {
  const st = S.letterEdit, prep = st?.prep;
  const app = S.apps.find((x) => x.id === prep?.appId);
  if (!app) return;
  const saved = await lpSaveCopy();
  if (!saved) return;
  const cv = S.letters.find((l) => l.id === prep.cvId);
  const documents = [`Cover letter: ${saved.file_name}`, cv ? `CV: ${cv.file_name}` : ""].filter(Boolean).join(" · ");
  const { error } = await sb.from("applications").update({ documents }).eq("id", app.id);
  if (error) return fail(error, "Saved the letter, but couldn't note it on the application");
  app.documents = documents;
  st.attached = saved.file_name;
  lpMount(); await lpRefresh();
  toast(`Saved and noted on ${app.company}: download it or print to PDF when you're ready`);
}

// ───────────────────────────── drawer ─────────────────────────────
let drawerEvents = [];
function drawerHtml() {
  const d = S.drawer;
  if (d.type === "company") return companyDrawer(S.companies.find((c) => c.id === d.id));
  const a = S.apps.find((x) => x.id === d.id);
  const f = (name, label, type = "text", cls = "") =>
    `<label class="field ${cls}"><span>${label}</span><input type="${type}" name="${name}" value="${esc(a[name] ?? "")}"></label>`;
  return `<div class="scrim" data-act="close"></div>
  <aside class="drawer" role="dialog" aria-modal="true" aria-label="Application">
    <div class="drawer-head"><h2>${esc(a.company || "New row")}</h2>
      ${a.url ? `<a class="btn sm" href="${safeUrl(a.url)}" target="_blank" rel="noopener">Open posting</a>` : ""}
      <button class="btn sm ghost" data-act="close" aria-label="Close">Close</button></div>
    <form class="drawer-body" id="app-form">
      ${d.id ? followUpHtml(a) : ""}
      ${d.id ? prepareHtml(a) : ""}
      <div class="fields">
        ${f("company", "Company")}
        <label class="field"><span>Company website <span class="faint">(for the logo)</span></span><input type="text" name="brand_domain" placeholder="e.g. engie.com" value="${esc(brandFor(a.company)?.domain ?? "")}"></label>
        ${f("role", "Position", "text", "wide")}
        <label class="field"><span>Start date</span><input type="text" name="starts" placeholder="e.g. Feb 2027, Jan–Mar 2027, ASAP" value="${esc(a.starts ?? "")}"></label>
        ${f("date_posted", "Date Posted", "date")}
        <label class="field wide"><span>Status</span><select name="status">${STATUSES.filter((x) => !x.legacy || x.id === a.status).map((x) => `<option value="${x.id}" ${x.id === a.status ? "selected" : ""}>${x.label}</option>`).join("")}</select></label>
        ${f("applied_on", "Application Date", "date")}
        ${f("response_on", "Response Date", "date")}
        <label class="field"><span>Position Length</span><input type="text" name="contract" list="contracts" value="${esc(a.contract ?? "")}"></label>
        ${f("location", "Location")}
        ${f("url", "Link", "url")}
        <label class="field wide"><span>Description</span><textarea name="description" rows="4">${esc(a.description ?? "")}</textarea></label>
        ${f("contact", "Contacts", "text", "wide")}
        ${f("next_step", "Next step", "text", "wide")}
        ${f("documents", "CV and cover letter sent", "text", "wide")}
        <label class="field wide"><span>Notes</span><textarea name="notes" rows="4">${esc(a.notes ?? "")}</textarea></label>
      </div>
      ${d.id ? `<section><h2 style="margin-bottom:10px">History</h2>
        <ul class="timeline" id="timeline">${timelineHtml()}</ul>
        <div class="toolbar" style="margin:12px 0 0"><input type="text" id="note-input" placeholder="Add a note to the history" style="flex:1"><button class="btn sm" type="button" data-act="add-note">Add</button></div>
      </section>` : ""}
    </form>
    <div class="drawer-foot">
      <button class="btn ghost danger" data-act="delete-app">Delete row</button>
      <div class="spacer"></div>
      <button class="btn ghost" data-act="close">Cancel</button>
      <button class="btn primary" data-act="save-app">Save changes</button>
    </div>
  </aside>`;
}
// Drawer: where the relance stands, with what the evening mail check found.
const REPLY_KIND = { acknowledgement: "Receipt", reply: "Reply", rejection: "Rejection", interview: "Interview", request: "Request" };
function followUpHtml(a) {
  const n = nudgeDays(a), mc = a.mail_check;
  if (n === null && !mc) return "";
  const known = new Set((mc?.contacts ?? []).map((c) => String(c.email).toLowerCase()));
  const inAd = [...new Set((a.description ?? "").match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [])].filter((e) => !known.has(e.toLowerCase()));
  const contacts = [...(mc?.contacts ?? []), ...inAd.map((email) => ({ email, where: "in the ad" }))];
  const have = String(a.contact ?? "").toLowerCase();
  const subject = encodeURIComponent(`Follow-up on my application: ${a.role || a.company}`);
  const replies = mc?.replies ?? [], real = mailReplies(a);
  const since = a.follow_up_on && a.follow_up_on > a.applied_on ? `your last follow-up (${shortDate(a.follow_up_on)})` : `you applied (${shortDate(a.applied_on)})`;
  return `<section class="followup${real.length ? " has-mail" : ""}">
    <h2>Follow-up</h2>
    <p>${n !== null ? `<b>${n} days</b> since ${since} with no reply logged. ${real.length ? "Your mail has something that looks like an answer: check it and update the status." : "Worth a follow-up."}` : `Not due yet: the reminder comes back ${nudgeAfter()} days after the last follow-up.`}</p>
    ${replies.length ? `<ul class="fu-list">${replies.map((r) => `<li><span class="fu-kind k-${esc(r.kind)}">${esc(REPLY_KIND[r.kind] ?? r.kind)}</span>
      ${r.url ? `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.subject || "Open in Gmail")}</a>` : esc(r.subject ?? "")}
      <span class="faint">${esc(r.from ?? "")}${r.date ? ` · ${esc(shortDate(r.date))}` : ""}</span>${r.note ? `<div class="faint small">${esc(r.note)}</div>` : ""}</li>`).join("")}</ul>` : ""}
    ${contacts.length ? `<ul class="fu-list">${contacts.map((c) => `<li><a href="mailto:${esc(c.email)}?subject=${subject}">${esc(c.email)}</a>${c.name ? ` <span>${esc(c.name)}</span>` : ""} <span class="faint">${esc(c.where ?? "")}</span>
      ${have.includes(String(c.email).toLowerCase()) ? "" : `<button type="button" class="linklike" data-act="use-contact" data-email="${esc(c.email)}">Add to contacts</button>`}</li>`).join("")}</ul>`
      : mc ? `<p class="faint small">No contact address found in your mail${a.description ? " or in the ad" : ""}.</p>` : ""}
    <p class="faint small">${mc ? `Mail checked ${esc(fmtDate(mc.checked_at))}.${mc.summary ? ` ${esc(mc.summary)}` : ""}` : "Not checked yet: the evening mail check looks for a contact address and any reply you may have missed."}</p>
    ${n !== null ? `<button type="button" class="btn sm" data-act="followed-up">I followed up today</button>` : ""}
  </section>`;
}
async function markFollowedUp() {
  const id = S.drawer.id;
  const { data, error } = await sb.from("applications").update({ follow_up_on: today() }).eq("id", id).select().single();
  if (error) return fail(error, "Couldn't save");
  S.apps = S.apps.map((a) => (a.id === id ? data : a));
  const { data: ev } = await sb.from("application_events").insert({ application_id: id, kind: "note", note: "Followed up" }).select().single();
  if (ev) drawerEvents.unshift(ev);
  toast(`Noted. The reminder comes back in ${nudgeAfter()} days if there's still no reply.`);
  render();
}
function useContact(email) {
  const input = $('#app-form [name="contact"]');
  if (!input || !email) return;
  input.value = input.value.trim() ? `${input.value.trim()}, ${email}` : email;
  input.focus();
  toast("Added. Save changes to keep it.");
}
function timelineHtml() {
  if (!drawerEvents.length) return `<li><time></time><span class="faint">Loading…</span></li>`;
  return drawerEvents.map((e) => {
    const what = e.kind === "created" ? "Added to the log"
      : e.kind === "status" ? `${STATUS[e.from_status]?.label ?? e.from_status} → ${STATUS[e.to_status]?.label ?? e.to_status}`
      : esc(e.note);
    return `<li><time>${esc(fmtDate(e.at))}</time><span>${e.kind === "note" ? what : `<span class="pill" style="--c: var(--s-${e.to_status})">${what}</span>`}</span></li>`;
  }).join("");
}
async function openApp(id) {
  drawerEvents = [];
  S.drawer = { type: "app", id };
  render();
  if (!id) return;
  const { data } = await sb.from("application_events").select("*").eq("application_id", id).order("at", { ascending: false });
  drawerEvents = data ?? [];
  const t = $("#timeline");
  if (t) t.innerHTML = timelineHtml() || `<li class="faint">No history yet.</li>`;
}
async function saveApp() {
  const form = $("#app-form");
  const fd = new FormData(form);
  const row = {};
  for (const k of ["company", "role", "status", "contract", "starts", "location", "description", "url", "date_posted", "applied_on", "response_on", "next_step", "contact", "documents", "notes"]) {
    const v = (fd.get(k) ?? "").toString().trim();
    row[k] = v === "" ? null : v;
  }
  if (!row.company) return toast("Add the company name first.");
  if (row.starts) row.starts = tidyStart(row.starts);
  const id = S.drawer.id;
  const site = (fd.get("brand_domain") ?? "").toString().trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase();
  if (site && site !== (brandFor(row.company)?.domain ?? "")) {
    sb.functions.invoke("brand", { body: { force: { name: row.company, domain: site } } }).then(({ data }) => {
      for (const b of data?.brands ?? []) S.brands[b.key] = b;
      document.querySelectorAll(`.logo[data-logo="${companyKey(row.company)}"]`).forEach((el) => { el.innerHTML = `<b>${el.dataset.ini}</b>`; });
      updateLogos();
    });
  }
  const { data, error } = await sb.from("applications").update(row).eq("id", id).select().single();
  if (error) return fail(error, "Couldn't save");
  S.apps = S.apps.map((a) => (a.id === id ? data : a));
  S.drawer = null;
  toast("Saved");
  render();
}
async function addNote() {
  const input = $("#note-input");
  const note = input.value.trim();
  if (!note) return;
  const { data, error } = await sb.from("application_events").insert({ application_id: S.drawer.id, kind: "note", note }).select().single();
  if (error) return fail(error, "Couldn't add the note");
  drawerEvents.unshift(data);
  input.value = "";
  $("#timeline").innerHTML = timelineHtml();
}
async function deleteApp() {
  const a = S.apps.find((x) => x.id === S.drawer.id);
  if (!confirm(`Delete the ${a.company || "empty"} row and its history? This can't be undone.`)) return;
  const { error } = await sb.from("applications").delete().eq("id", a.id);
  if (error) return fail(error, "Couldn't delete");
  S.apps = S.apps.filter((x) => x.id !== a.id);
  S.drawer = null;
  toast("Deleted");
  render();
}
function companyDrawer(c) {
  return `<div class="scrim" data-act="close"></div>
  <aside class="drawer" role="dialog" aria-modal="true" aria-label="Company">
    <div class="drawer-head"><h2>${esc(c.name)}</h2><button class="btn sm ghost" data-act="close">Close</button></div>
    <form class="drawer-body" id="company-form">
      <div class="fields">
        <label class="field wide"><span>Name</span><input type="text" name="name" value="${esc(c.name)}"></label>
        <label class="field wide"><span>Careers page</span><input type="url" name="careers_url" value="${esc(c.careers_url ?? "")}"></label>
        <label class="field"><span>Only postings in country</span><input type="text" name="country" placeholder="e.g. France" value="${esc(c.country ?? "")}"></label>
        <label class="field"><span>Only postings matching</span><input type="text" name="search" placeholder="e.g. energy" value="${esc(c.search ?? "")}"></label>
        <label class="field"><span>Source</span><select name="ats">${Object.entries(ATS_LABEL).map(([k, l]) => `<option value="${k}" ${c.ats === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="field"><span>Category</span><input type="text" name="category" list="categories" value="${esc(c.category ?? "")}"></label>
        <datalist id="categories">${CATEGORIES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <label class="check wide"><input type="checkbox" name="big" ${c.big ? "checked" : ""}>
          <span>Big company <span class="faint">— worth relocating for: postings in your relocation cities count too</span></span></label>
        <label class="check wide"><input type="checkbox" name="in_field" ${c.in_field ? "checked" : ""}>
          <span>Every role here is in my field <span class="faint">— skip the field keywords, keep the level, hidden words and locations</span></span></label>
        <label class="field wide"><span>Source settings (JSON)</span><textarea name="config" rows="4" spellcheck="false">${esc(JSON.stringify(c.config, null, 2))}</textarea></label>
        <label class="field wide"><span>Notes</span><textarea name="notes" rows="3">${esc(c.notes ?? "")}</textarea></label>
      </div>
      ${c.last_error ? `<div class="note err">Last check failed: ${esc(c.last_error)}</div>` : ""}
      <p class="faint small" style="margin:0">Country and keyword narrowing are applied by the job board itself, which keeps very large boards (thousands of postings) fast.</p>
    </form>
    <div class="drawer-foot">
      <button class="btn ghost danger" data-act="delete-company">Delete</button>
      <div class="spacer"></div>
      <button class="btn ghost" data-act="close">Cancel</button>
      <button class="btn primary" data-act="save-company">Save changes</button>
    </div>
  </aside>`;
}
async function saveCompany() {
  const fd = new FormData($("#company-form"));
  let config;
  try { config = JSON.parse(fd.get("config") || "{}"); } catch { return toast("Source settings must be valid JSON."); }
  const v = (k) => ((fd.get(k) ?? "").toString().trim() || null);
  const row = { name: v("name"), careers_url: v("careers_url"), country: v("country"), search: v("search"), ats: v("ats"), notes: v("notes"), config, in_field: fd.get("in_field") === "on", big: fd.get("big") === "on", category: v("category") };
  const { data, error } = await sb.from("companies").update(row).eq("id", S.drawer.id).select().single();
  if (error) return fail(error, "Couldn't save");
  S.companies = S.companies.map((c) => (c.id === data.id ? { ...c, ...data } : c));
  S.drawer = null;
  toast("Saved. Check it again to apply the change.");
  render();
}
async function deleteCompany() {
  const c = S.companies.find((x) => x.id === S.drawer.id);
  if (!confirm(`Stop watching ${c.name} and delete its stored postings? Your applications stay.`)) return;
  const { error } = await sb.from("companies").delete().eq("id", c.id);
  if (error) return fail(error, "Couldn't delete");
  S.companies = S.companies.filter((x) => x.id !== c.id);
  S.drawer = null;
  render();
}

// ───────────────────────────── events ─────────────────────────────
function bindView() {
  const main = $("#main");
  const qInbox = $("#inbox-q");
  if (qInbox) {
    let t;
    qInbox.addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => { S.inboxQuery = qInbox.value.trim(); await loadInbox(); render(); $("#inbox-q").focus(); }, 250); });
  }
  const coQ = $("#co-q");
  if (coQ) coQ.addEventListener("input", () => {
    S.coQuery = coQ.value;
    const at = coQ.selectionStart;
    render();
    const again = $("#co-q");
    again.focus();
    again.setSelectionRange(at, at);
  });
  // A sector heading's box is half-ticked when only some of its companies are watched.
  document.querySelectorAll("[data-watch-sector]").forEach((b) => { b.indeterminate = b.dataset.some === "true"; });
  const qApps = $("#apps-q");
  if (qApps) qApps.addEventListener("input", () => {
    S.appsQuery = qApps.value;
    $("#rows").innerHTML = sheetRows().map(itemHtml).join("");
    const fb = $("#fbar");
    if (fb) fb.outerHTML = filterBar();
  });
  if (S.pendingLink) $("#link-input")?.focus();
  const linkForm = $("#link-form");
  if (linkForm) {
    // Enter saves for later; the second button logs it as already applied.
    linkForm.addEventListener("submit", (e) => { e.preventDefault(); addFromLink($("#link-input").value, e.submitter?.value === "applied" ? "applied" : "later"); });
  }
  $("#add-company")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    detect(f.name.value.trim(), f.url.value.trim());
  });
  $("#settings-form")?.addEventListener("submit", (e) => { e.preventDefault(); saveSettings(e.target); });
  bindLetters();

  // chip editors
  document.querySelectorAll("[data-chip-input]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      const key = input.dataset.chipInput;
      if ((e.key === "Enter" || e.key === ",") && input.value.trim()) {
        e.preventDefault();
        const vals = input.value.split(",").map((v) => v.trim()).filter(Boolean);
        S.settings[key] = [...new Set([...S.settings[key], ...vals])];
        render();
        $(`[data-chip-input="${key}"]`).focus();
      } else if (e.key === "Backspace" && !input.value && S.settings[key].length) {
        S.settings[key] = S.settings[key].slice(0, -1);
        render();
        $(`[data-chip-input="${key}"]`).focus();
      }
    });
  });

  void main;
}

// Spotlight settings are kept as a draft while you edit, so adding a word to a list doesn't reset the points.
document.addEventListener("input", (e) => {
  if (e.target.name?.startsWith("sp_") && e.target.form?.id === "settings-form") S.settings.spotlight = readSpotlight(e.target.form);
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.name?.startsWith("sp_") && t.form?.id === "settings-form") S.settings.spotlight = readSpotlight(t.form);
  if (t.dataset.watch) return setWatched([Number(t.dataset.watch)], t.checked);
  if (t.dataset.watchSector !== undefined) return setWatched(t.dataset.ids.split(",").map(Number), t.checked);
  if (t.dataset.coSectorOf) return updateCompanies([Number(t.dataset.coSectorOf)], { category: t.value || null }, `Moved to ${t.value || "No sector"}`);
  if (t.dataset.coFlag) return updateCompanies([Number(t.dataset.id)], { [t.dataset.coFlag]: t.checked }, null, true);
  const sel = e.target.closest("select[data-status-of]");
  if (sel) {
    sel.className = `status-pill tone-${STATUS[sel.value]?.tone}`;
    savePatch(Number(sel.dataset.statusOf), { status: sel.value });
  }
  if (e.target.id === "season-select") {
    if (e.target.value === "new") return startSeason();
    const n = Number(e.target.value);
    S.season = n === currentSeason() ? null : n;
    S.appsQuery = "";
    render();
  }
});

// Table editing: cells commit on blur or Enter; Escape puts the old value back.
document.addEventListener("focusin", (e) => {
  const ed = e.target.closest?.(".ed[contenteditable]");
  if (ed) ed.dataset.before = ed.textContent;
});
document.addEventListener("focusout", (e) => {
  const ed = e.target.closest?.(".ed[contenteditable]");
  if (ed && ed.textContent !== ed.dataset.before) commitCell(ed);
});
document.addEventListener("keydown", (e) => {
  const ed = e.target.closest?.(".ed[contenteditable]");
  if (!ed) return;
  if (e.key === "Enter" && !(e.shiftKey && ed.dataset.field === "description")) { e.preventDefault(); ed.blur(); }
  if (e.key === "Escape") { ed.textContent = ed.dataset.before ?? ""; ed.blur(); }
}, true);
document.addEventListener("paste", (e) => {
  // Keep pasted text plain in browsers without plaintext-only editing.
  const td = e.target.closest?.(".ed[contenteditable]");
  if (!td) return;
  e.preventDefault();
  document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
});

document.addEventListener("click", async (e) => {
  const dateBtnEl = e.target.closest("button[data-date]");
  if (dateBtnEl) return editDate(dateBtnEl);
  if (e.target.closest("[data-edit-link]")) return editLink(e.target.closest("td"));
  if (e.target.closest("#fmenu-root, #imenu-root")) return;
  if ((S.coMenu || S.letterMenu) && !e.target.closest(".co-dd")) { S.coMenu = null; S.letterMenu = null; render(); }
  const lmBtn = e.target.closest("[data-letter-menu]");
  if (lmBtn) { const id = Number(lmBtn.dataset.letterMenu); S.letterMenu = S.letterMenu === id ? null : id; return render(); }
  if (S.letterMenu && e.target.closest(".co-pop [data-act]")) S.letterMenu = null;
  const coMenuBtn = e.target.closest("[data-co-menu]");
  if (coMenuBtn) { S.coMenu = S.coMenu === coMenuBtn.dataset.coMenu ? null : coMenuBtn.dataset.coMenu; return render(); }
  if (S.fmenu && !e.target.closest("[data-fmenu]")) return closeFmenu(); // a click outside just closes the menu, like Excel
  if (S.imenu && !e.target.closest("[data-imenu]")) return closeImenu();
  const imenuBtn = e.target.closest("[data-imenu]");
  if (imenuBtn) return S.imenu?.key === imenuBtn.dataset.imenu ? closeImenu() : openImenu(imenuBtn.dataset.imenu, imenuBtn);
  const visit = e.target.closest("[data-visit]");
  if (visit) { markVisited(visit.dataset.visit); setTimeout(render, 300); return; } // the link opens in a new tab as usual
  const coEl = e.target.closest("[data-co-sector], [data-co-show], [data-co-inbox], [data-co-layout]");
  if (coEl) {
    if (coEl.dataset.coLayout) { S.coLayout = coEl.dataset.coLayout; try { localStorage.setItem("jt.coLayout", S.coLayout); } catch {} return render(); }
    if (coEl.dataset.coShow) { const k = coEl.dataset.coShow; S.coShow = S.coShow === k && coEl.closest(".ratios") ? "all" : k; S.coMenu = null; return render(); }
    if (coEl.dataset.coSector !== undefined) {
      const x = coEl.dataset.coSector;
      S.coSectors = S.coSectors.includes(x) ? S.coSectors.filter((y) => y !== x) : [...S.coSectors, x];
      return render();
    }
    // A company's match count opens the inbox filtered to that company.
    e.preventDefault();
    S.inboxF = { companies: [coEl.dataset.coInbox] };
    localSet("inboxF", JSON.stringify(S.inboxF));
    S.inboxTab = "new";
    location.hash = "#inbox";
    return;
  }
  const el = e.target.closest("[data-act], [data-inbox-tab], [data-open], [data-filter], [data-fmenu], [data-fclear], [data-sort], [data-chip-remove], .post[data-i]");
  if (!el) return;
  if (el.dataset.fmenu) {
    const k = el.dataset.fmenu;
    return S.fmenu?.key === k ? closeFmenu() : openFmenu(k, el.closest("th") ?? el);
  }
  if (el.dataset.fclear) { setFilter(el.dataset.fclear, null); return render(); }
  if (el.dataset.filter !== undefined) {
    const label = el.dataset.filter ? STATUS[el.dataset.filter].label : null;
    S.onlyNudge = false;
    setFilter("status", label && !onlyStatus(label) ? { in: [label] } : null);
    return render();
  }
  if (el.dataset.chipRemove) {
    const k = el.dataset.chipRemove;
    S.settings[k] = S.settings[k].filter((_, i) => i !== Number(el.dataset.i));
    return render();
  }
  if (el.dataset.inboxTab) { S.inboxTab = el.dataset.inboxTab; S.cursor = 0; await loadInbox(); return render(); }
  if (el.dataset.open) return openApp(Number(el.dataset.open));
  if (el.dataset.sort) {
    // Click a header: A→Z, then Z→A, then back to the log's own order.
    const k = el.dataset.sort;
    S.sort = S.sort.key !== k ? { key: k, dir: 1 } : S.sort.dir > 0 ? { key: k, dir: -1 } : { key: null, dir: 1 };
    const scroll = $("#log-scroll")?.scrollLeft ?? 0;
    render();
    if ($("#log-scroll")) $("#log-scroll").scrollLeft = scroll;
    return;
  }
  if (el.matches(".post[data-i]") && !el.dataset.act) {
    if (e.target.closest("a, button")) return;
    S.cursor = Number(el.dataset.i);
    document.querySelectorAll(".post").forEach((p) => p.classList.toggle("active", Number(p.dataset.i) === S.cursor));
    return;
  }
  const id = Number(el.dataset.id);
  switch (el.dataset.act) {
    case "track": return trackPosting(id);
    case "dismiss": return setPostingState(id, "dismissed");
    case "restore": return setPostingState(id, "new");
    case "dismiss-visible": {
      const ids = S.inbox.map((p) => p.id);
      if (!confirm(`Dismiss all ${ids.length} postings shown?`)) return;
      const { error } = await sb.from("postings").update({ state: "dismissed" }).in("id", ids);
      if (error) return fail(error, "Couldn't dismiss");
      await loadInbox(); await refreshCount(); return render();
    }
    case "run-all": return runAll();
    case "run-one": return runOne(id);
    case "toggle-company": {
      const c = S.companies.find((x) => x.id === id);
      const { error } = await sb.from("companies").update({ active: !c.active }).eq("id", id);
      if (error) return fail(error, "Couldn't update");
      c.active = !c.active;
      return render();
    }
    case "edit-company": S.drawer = { type: "company", id }; return render();
    case "save-company": return saveCompany();
    case "delete-company": return deleteCompany();
    case "save-detected": return saveDetected();
    case "clear-sort": S.sort = { key: null, dir: 1 }; return render();
    case "clear-filters": clearFilters(); S.appsQuery = ""; S.onlyNudge = false; return render();
    case "only-nudge": S.onlyNudge = !S.onlyNudge; return render();
    case "toggle-insights": S.insightsOpen = !S.insightsOpen; localSet("insights", S.insightsOpen ? "1" : "0"); return render();
    case "toggle-map": { S.mapOpen = !S.mapOpen; localSet("map", S.mapOpen ? "1" : "0"); if (S.mapOpen) S.geo = null; const ins = $("#insights"); if (ins) ins.outerHTML = insightsHtml(); return; }
    case "map-view": { S.mapView = el.dataset.view; const ins = $("#insights"); if (ins) ins.outerHTML = insightsHtml(); return; }
    case "trend-split": { S.trendSplit = el.dataset.split; localSet("trendSplit", S.trendSplit); const ins = $("#insights"); if (ins) ins.outerHTML = insightsHtml(); return; }
    case "followed-up": return markFollowedUp();
    case "use-contact": return useContact(el.dataset.email);
    case "toggle-add": S.coAdd = !(S.coAdd || S.detect); S.detect = null; return render();
    case "prepare-open": return prepareOpen();
    case "spot-why": { S.spotWhy ??= new Set(); const k = Number(el.dataset.id); S.spotWhy.has(k) ? S.spotWhy.delete(k) : S.spotWhy.add(k); return render(); }
    case "spot-toggle": S.spotClosed = !S.spotClosed; try { localStorage.setItem("jt.spotClosed", S.spotClosed ? "1" : ""); } catch {} return render();
    case "show-failed": S.coShow = "failed"; S.coSectors = []; S.coQuery = ""; location.hash = "#companies"; return;
    case "spot-reset": S.settings.spotlight = {}; for (const k of SPOT_LISTS) delete S.settings[`spot_${k}`]; render(); return toast("Spotlight back to its defaults. Save to keep them.");
    case "how-matching": S.howMatching = !S.howMatching; return render();
    case "co-all-sectors": S.coSectors = []; return render();
    case "co-clear": S.coSectors = []; S.coShow = "all"; S.coQuery = ""; S.coMenu = null; return render();
    case "clear-inbox-filters": S.inboxF = {}; localSet("inboxF", "{}"); await loadInbox(); return render();
    case "paste": return pasteLink();
    case "save-app": return saveApp();
    case "upload-letter": return $("#letter-file").click();
    case "replace-letter": S.letterReplace = id; return $("#letter-file").click();
    case "open-letter": return openLetter(id, false);
    case "edit-letter": return openLetterEditor(id);
    case "download-letter": return openLetter(id, true);
    case "delete-letter": return deleteLetter(id);
    case "delete-app": return deleteApp();
    case "add-note": return addNote();
    case "close": S.drawer = null; return render();
    case "export": return exportCsv();
    case "sign-out": await sb.auth.signOut(); return;
  }
});

document.addEventListener("keydown", (e) => {
  if (S.letterMenu && e.key === "Escape") { S.letterMenu = null; return render(); }
  if (S.coMenu && e.key === "Escape") { const k = S.coMenu; S.coMenu = null; render(); document.querySelector(`[data-co-menu="${k}"]`)?.focus(); return; }
  if (S.letterEdit) {
    const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
    if (e.key === "Escape") typing ? e.target.blur() : closeLetterEditor();
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !typing) { e.preventDefault(); lpStep(e.key === "ArrowDown" ? 1 : -1); }
    return;
  }
  if (e.key === "Escape" && S.fmenu) return closeFmenu();
  if (e.key === "Escape" && S.imenu) return closeImenu();
  if (e.key === "Escape" && S.drawer) { S.drawer = null; return render(); }
  if (S.view !== "inbox" || S.drawer || e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
  const p = S.inbox[S.cursor];
  const move = (d) => {
    S.cursor = Math.max(0, Math.min(S.inbox.length - 1, S.cursor + d));
    document.querySelectorAll(".post").forEach((el) => el.classList.toggle("active", Number(el.dataset.i) === S.cursor));
    document.querySelector(".post.active")?.scrollIntoView({ block: "nearest" });
  };
  if (e.key === "j") move(1);
  else if (e.key === "k") move(-1);
  else if (e.key === "t" && p && p.state !== "tracked") trackPosting(p.id);
  else if (e.key === "d" && p && p.state === "new") setPostingState(p.id, "dismissed");
  else if (e.key === "o" && p?.url) window.open(p.url, "_blank", "noopener");
});

async function route() {
  const v = location.hash.replace("#", "") || "applications";
  S.view = ["inbox", "applications", "companies", "letters", "settings"].includes(v) ? v : "applications";
  S.drawer = null;
  if (!S.user) return render();
  try {
    if (S.view === "inbox") await loadInbox();
    if (S.view === "companies") await loadMatchCounts();
  } catch (err) { fail(err, "Couldn't load"); }
  render();
  window.scrollTo(0, 0);
  if (S.view === "letters" && S.prepare) { const p = S.prepare; S.prepare = null; openLetterEditor(p.letterId, p); }
}
window.addEventListener("hashchange", route);

// Switching between phone and computer layouts (rotating a tablet, resizing a window).
mobileQuery.addEventListener("change", () => { if (S.user && S.view === "applications" && !S.drawer) render(); });
// Trends charts are drawn at the panel's width: re-draw them (only them) when the window settles on a new size.
let insResize = 0;
addEventListener("resize", () => { clearTimeout(insResize); insResize = setTimeout(() => { const el = $("#insights"); if (el && S.insightsOpen) el.outerHTML = insightsHtml(); }, 200); });

// A link shared to the installed app (Android share sheet) or opened as ?add=<link>: keep it ready in the add box.
(function takeSharedLink() {
  const q = new URLSearchParams(location.search);
  const shared = firstUrl([q.get("url"), q.get("text"), q.get("add"), q.get("title")].filter(Boolean).join(" "));
  try {
    if (shared) sessionStorage.setItem("jt:shared", shared);
    S.pendingLink = sessionStorage.getItem("jt:shared");
    sessionStorage.removeItem("jt:shared");
  } catch { S.pendingLink = shared; }
  if (shared) history.replaceState(null, "", location.pathname + "#applications");
})();

// ───────────────────────────── boot ─────────────────────────────
async function start(session) {
  S.user = session?.user ?? null;
  if (!S.user) return render();
  const { data: owner } = await sb.rpc("is_owner");
  if (!owner) {
    $("#app").innerHTML = authView("This account doesn't have access to this tracker.", true);
    bindAuth();
    await sb.auth.signOut();
    return;
  }
  try { await loadCore(); } catch (err) { return fail(err, "Couldn't load your data"); }
  route();
  if (S.companies.some((c) => ["queued", "running"].includes(c.last_status))) watchRun(); // the morning check is still going
  if (S.pendingLink) toast("Link ready: choose Save for later or Already applied.");
}
let booted = false;
sb.auth.onAuthStateChange((event, session) => {
  if (event === "INITIAL_SESSION" || (event === "SIGNED_IN" && !S.user) || event === "SIGNED_OUT") {
    booted = true;
    setTimeout(() => start(session), 0);
  }
});
setTimeout(async () => { if (!booted) { const { data } = await sb.auth.getSession(); start(data.session); } }, 1500);
