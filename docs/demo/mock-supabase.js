// A stand-in for the Supabase client, used only by demo.html. The demo page maps the real client's address to this
// file, so the tracker runs unchanged on sample data kept in memory: nothing is read from or written to the real
// database, and a reload starts the demo afresh.
import * as D from "./data.js";

// demo.html starts blank, as a new person would find it; demo.html?sample loads Camille's filled-in tracker.
export const SAMPLE = new URLSearchParams(location.search).has("sample");
const db = SAMPLE ? {
  companies: structuredClone(D.companies),
  applications: structuredClone(D.applications),
  application_events: structuredClone(D.events),
  postings: structuredClone(D.postings),
  settings: [structuredClone(D.settings)],
  letters: structuredClone(D.letters),
  brands: [],
  geo_cache: structuredClone(D.geo),
} : {
  companies: [], applications: [], application_events: [], postings: [], letters: [], brands: [], geo_cache: [],
  settings: [{ ...structuredClone(D.BLANK_SETTINGS), updated_at: new Date().toISOString() }],
};
const files = new Map(SAMPLE ? Object.entries(D.files) : []);
// Column defaults the database fills in on a new row.
const DEFAULTS = {
  companies: { ats: "unknown", config: {}, active: true, in_field: false, big: false, last_status: "never", last_total: null, last_new: null, last_run_at: null, last_error: null, category: null, country: null, notes: null, search: null },
  applications: { status: "saved", priority: null, season: 1 },
  letters: { category: null },
};
const nextId = (rows) => Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1;
const now = () => new Date().toISOString();
const clone = (x) => (x == null ? x : structuredClone(x));
const later = (v) => new Promise((r) => setTimeout(() => r(v), 60)); // a short pause, so it feels like a network call

// What the database's triggers do: the Applied / Response / Positive ticks follow the status, dates stamp
// themselves when a row moves forward, and each status change goes in the history.
function onApplication(row, before) {
  const s = row.status;
  row.applied = !["saved", "skipped", "missed"].includes(s);
  row.responded = ["rejected", "interview", "offer", "accepted"].includes(s);
  row.positive = ["interview", "offer", "accepted"].includes(s);
  if (row.applied && !row.applied_on) row.applied_on = D.daysAgo(0);
  if (row.responded && !row.response_on) row.response_on = D.daysAgo(0);
  row.updated_at = now();
  if (!before || before.status !== s) {
    db.application_events.push({ id: nextId(db.application_events), application_id: row.id, at: now(), kind: "status",
      from_status: before?.status ?? null, to_status: s, note: null });
  }
}

class Query {
  constructor(table) { this.table = table; this.filters = []; this.orders = []; this.op = "select"; }
  select(_cols, opts = {}) { if (this.op === "select") this.opts = opts; else this.returning = true; return this; }
  insert(rows) { this.op = "insert"; this.payload = rows; return this; }
  update(patch) { this.op = "update"; this.payload = patch; return this; }
  upsert(rows) { this.op = "upsert"; this.payload = rows; return this; }
  delete() { this.op = "delete"; return this; }
  eq(k, v) { this.filters.push((r) => String(r[k]) === String(v)); return this; }
  neq(k, v) { this.filters.push((r) => String(r[k]) !== String(v)); return this; }
  gte(k, v) { this.filters.push((r) => r[k] != null && r[k] >= v); return this; }
  lte(k, v) { this.filters.push((r) => r[k] != null && r[k] <= v); return this; }
  in(k, vs) { const set = new Set(vs.map(String)); this.filters.push((r) => set.has(String(r[k]))); return this; }
  is(k, v) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  order(k, { ascending = true } = {}) { this.orders.push([k, ascending ? 1 : -1]); return this; }
  limit(n) { this.max = n; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  then(ok, ko) { return later(this.run()).then(ok, ko); }
  run() {
    const rows = db[this.table];
    if (!rows) return { data: null, error: { message: `Demo: no table ${this.table}` } };
    const match = (r) => this.filters.every((f) => f(r));
    let out;
    if (this.op === "select") {
      out = rows.filter(match);
      for (const [k, dir] of [...this.orders].reverse()) out.sort((a, b) => (a[k] ?? "") > (b[k] ?? "") ? dir : (a[k] ?? "") < (b[k] ?? "") ? -dir : 0);
      if (this.max) out = out.slice(0, this.max);
      if (this.opts?.head) return { data: null, count: out.length, error: null };
    } else if (this.op === "insert" || this.op === "upsert") {
      out = [].concat(this.payload).map((p) => {
        const row = { id: nextId(rows), created_at: now(), updated_at: now(), ...clone(DEFAULTS[this.table] ?? {}), ...clone(p) };
        if (this.table === "application_events") row.at = row.at ?? now();
        rows.push(row);
        if (this.table === "applications") onApplication(row, null);
        return row;
      });
    } else if (this.op === "update") {
      out = rows.filter(match).map((r) => {
        const before = clone(r);
        Object.assign(r, clone(this.payload));
        if (this.table === "applications") onApplication(r, before);
        return r;
      });
    } else if (this.op === "delete") {
      out = rows.filter(match);
      db[this.table] = rows.filter((r) => !match(r));
    }
    let data = clone(out);
    if (this.op !== "select" && !this.returning) data = null;
    if (this.one) {
      if (!data?.length) return this.one === "maybe" ? { data: null, error: null } : { data: null, error: { message: "No row found" } };
      data = data[0];
    }
    return { data, error: null, count: out?.length ?? null };
  }
}

// public.role_field: kind of work from the title, first match wins.
const FIELD_RX = [
  ["data", /\b(data|donnees|bi|business intelligence|digital|numerique|software|logiciel|developpeur|developer|devops|cloud|cyber|informatique|machine learning|ia|ai|it)\b/],
  ["markets", /\b(trad|trading|trader|markets?|marches?|commodit|matieres premieres|origination|originator|structur|pricing|quant|risk|risque|middle office)/],
  ["finance", /\b(financ|invest|m&a|private equity|banking|banque|credit|valuation|fund|fonds|asset manag|gestion d.actifs|controle de gestion|controller|accounting|comptab|audit|tax|fiscal|treasury|tresorerie|actuar|wealth|capital)/],
  ["engineering", /\b(ingenieur|engineer|eit|technicien|technician|charge d.affaires|chargee d.affaires|projeteur|bureau d.etudes|methodes|maintenance|commissioning|mise en service|exploitation|surete|reliability|fiabilite|instrumentation|electricite|mecanique|mechanical|electrical|civil|structural|process|procedes|hvac|cvc)/],
  ["consulting", /\b(consult|conseil|advisory|strateg)/],
  ["projects", /\b(project|projet|developpement|development|business developer|chef de projet)/],
];
const roleField = (t) => (FIELD_RX.find(([, rx]) => rx.test(t)) ?? ["other"])[0];

// public.inbox: the same filters, counts per value and order as the database function.
function inbox(p = {}) {
  const today = D.daysAgo(0);
  const age = (d) => Math.round((new Date(today) - new Date(d)) / 864e5);
  const norm = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const q = norm((p.q ?? "").trim());
  const tab = p.tab ?? "new";
  const base = db.postings.map((po) => {
    const c = db.companies.find((x) => x.id === po.company_id);
    if (!c) return null;
    const keep = tab === "dismissed" ? po.state === "dismissed"
      : tab === "all" ? po.is_open && c.active && po.state !== "tracked"
      : po.state === "new" && age(po.posted_sort) <= 45 && po.matched && po.is_open && c.active;
    if (!keep) return null;
    if (q && !norm(po.title).includes(q) && !norm(c.name).includes(q)) return null;
    const a = age(po.posted_sort);
    return {
      ...clone(po), company: po.employer ?? c.name, via: po.employer ? c.name : null, category: c.category ?? "",
      skey: po.starts === "ASAP" ? "asap" : po.starts_on ? po.starts_on.slice(0, 7) : "none",
      field: roleField(norm(po.title)),
      pkey: a <= 0 ? "today" : a === 1 ? "yesterday" : a <= 6 ? "week" : a <= 13 ? "lastweek" : a <= 30 ? "month" : "older",
    };
  }).filter(Boolean);
  const has = (list, v) => !list?.length || list.map(String).includes(String(v));
  const tests = {
    companies: (r) => has(p.companies, r.company_id),
    categories: (r) => has(p.categories, r.category),
    kinds: (r) => has(p.kinds, r.kind),
    places: (r) => !p.places?.length || p.places.includes(r.country ?? "") || p.places.includes(`${r.country ?? ""}|${r.region ?? ""}`),
    starts: (r) => has(p.starts, r.skey),
    posted: (r) => has(p.posted, r.pkey),
    fields: (r) => has(p.fields, r.field),
  };
  const passAll = (r, except) => Object.entries(tests).every(([k, t]) => k === except || t(r));
  const count = (except, key) => base.filter((r) => passAll(r, except)).reduce((m, r) => { const k = key(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const rows = base.filter((r) => passAll(r)).sort((a, b) =>
    b.posted_sort.localeCompare(a.posted_sort) || (a.starts_on ?? "9999").localeCompare(b.starts_on ?? "9999") || a.kind_rank - b.kind_rank || b.score - a.score);
  const placeCounts = count("places", (r) => `${r.country ?? ""}\u0000${r.region ?? ""}`);
  return {
    total: rows.length,
    rows: rows.slice(0, 300),
    facets: {
      companies: count("companies", (r) => r.company_id),
      categories: count("categories", (r) => r.category),
      kinds: count("kinds", (r) => r.kind ?? "job"),
      places: Object.entries(placeCounts).map(([k, n]) => { const [c, r] = k.split("\u0000"); return [c, r || null, n]; }),
      starts: count("starts", (r) => r.skey),
      posted: count("posted", (r) => r.pkey),
      fields: count("fields", (r) => r.field),
    },
  };
}

const RPC = {
  is_owner: () => true,
  inbox: ({ p }) => inbox(p),
  check_days: () => (SAMPLE ? D.checkDays : {}),
  rematch_postings: () => 0,
  scrape_all: () => { throw new Error("Demo: the morning check doesn't run on the demo page"); },
};
const FUNCTIONS = {
  scrape: () => ({ ok: false, error: "Demo: careers pages aren't checked on the demo page." }),
  extract: () => ({ ok: false }),
  brand: () => ({ ok: true, brands: [] }),
};

export function createClient() {
  const user = SAMPLE ? { id: "demo", email: D.PERSON.email, user_metadata: { name: D.PERSON.name } } : { id: "demo-new", email: "new.user@example.com" };
  const session = { user, access_token: "demo" };
  return {
    from: (t) => new Query(t),
    rpc: (name, args = {}) => {
      try { return later({ data: clone(RPC[name]?.(args) ?? null), error: RPC[name] ? null : { message: `Demo: ${name} isn't available` } }); }
      catch (e) { return later({ data: null, error: { message: e.message } }); }
    },
    functions: { invoke: (name) => later({ data: FUNCTIONS[name]?.() ?? null, error: null }) },
    auth: {
      getSession: () => later({ data: { session }, error: null }),
      onAuthStateChange: (cb) => { setTimeout(() => cb("INITIAL_SESSION", session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: () => { location.href = "./"; return later({ error: null }); },
      signInWithPassword: () => later({ data: { session }, error: null }),
      signUp: () => later({ data: { session }, error: null }),
    },
    storage: {
      from: () => ({
        upload: (path, file) => { files.set(path, file); return later({ data: { path }, error: null }); },
        download: (path) => later(files.has(path) ? { data: files.get(path), error: null } : { data: null, error: { message: "File not found" } }),
        createSignedUrl: (path) => later(files.has(path) ? { data: { signedUrl: URL.createObjectURL(files.get(path)) }, error: null } : { data: null, error: { message: "File not found" } }),
        remove: (paths) => { for (const p of paths) files.delete(p); return later({ data: [], error: null }); },
      }),
    },
  };
}
