// Sample data for the demo page: a made-up person with a different profile from the tracker's owner.
// Camille Bernard is fictional, and so are every company, posting and letter below (web addresses use .example).
// Dates are worked out from today, so the demo always looks like a live tracker.

const DAY = 864e5;
const iso = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
export const daysAgo = (n) => iso(Date.now() - n * DAY);
const at = (n, h = 7) => new Date(Date.now() - n * DAY).toISOString().slice(0, 11) + String(h).padStart(2, "0") + ":30:00+00:00";
const month = (m) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + m); return iso(d); };
const monthText = (m) => new Date(month(m) + "T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

export const PERSON = { name: "Camille Bernard", email: "camille.bernard@example.com" };

export const PROFILE = {
  categories: ["Consumer goods", "Retail & e-commerce", "Logistics & transport", "Pharma & health", "Chemicals & materials", "Supply-chain consulting", "Public sector & NGO"],
  letterTypes: ["Supply chain", "Procurement", "Sustainability", "Consulting", "Other"],
  sectorLetter: {
    "Consumer goods": "Supply chain", "Retail & e-commerce": "Supply chain", "Logistics & transport": "Supply chain",
    "Pharma & health": "Procurement", "Chemicals & materials": "Procurement", "Supply-chain consulting": "Consulting", "Public sector & NGO": "Sustainability",
  },
};

export const settings = {
  id: 1,
  include_keywords: ["supply chain", "procurement", "achats", "logistics", "logistique", "demand planning", "S&OP", "sustainability", "durabilité", "RSE"],
  role_keywords: ["analyst", "analyste", "graduate", "stage", "intern", "VIE", "junior", "coordinator"],
  exclude_keywords: ["senior", "director", "head of", "chauffeur", "driver"],
  locations: ["Lyon", "Auvergne-Rhône-Alpes", "Grenoble", "Remote"],
  relocation_locations: ["Geneva", "Amsterdam", "Brussels"],
  follow_up_days: 10,
  current_season: 1,
  available_from: month(3),
  available_until: month(9),
  updated_at: at(20),
  spotlight: {
    themes: ["supply chain", "procurement", "achats", "logistics", "logistique", "planning", "S&OP", "sustainab", "durable", "RSE", "circular", "packaging"],
    homePlaces: ["Lyon", "Villeurbanne", "Vénissieux", "Saint-Priest", "Rhône", "Grenoble"],
    levelWords: ["junior", "analyst", "analyste", "graduate", "stagiaire", "coordinator", "assistant"],
  },
};

// What a brand-new person starts with: every list empty, nothing chosen yet.
export const BLANK_SETTINGS = {
  id: 1, include_keywords: [], role_keywords: [], exclude_keywords: [], locations: [], relocation_locations: [],
  follow_up_days: 7, current_season: 1, available_from: null, available_until: null, spotlight: {},
};

const co = (id, name, category, ats, country, extra = {}) => ({
  id, name, category, ats, country, careers_url: `https://careers.${name.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}.example/jobs`,
  config: {}, search: null, active: true, notes: null, last_run_at: at(0, 5), last_status: "ok", last_error: null,
  last_total: 0, last_new: 0, created_at: at(40), in_field: true, big: false, ...extra,
});
export const companies = [
  co(1, "Rhône Valley Foods", "Consumer goods", "workday", "France", { big: true, last_total: 184, last_new: 3 }),
  co(2, "Verdal Cosmetics", "Consumer goods", "smartrecruiters", "France", { last_total: 41, last_new: 1 }),
  co(3, "Lumen Beverages", "Consumer goods", "greenhouse", "Netherlands", { last_total: 63, last_new: 2 }),
  co(4, "Northline Logistics", "Logistics & transport", "successfactors", "France", { big: true, last_total: 212, last_new: 4 }),
  co(5, "Canalis Freight", "Logistics & transport", "teamtailor", "Belgium", { last_total: 18 }),
  co(6, "Calderon Retail", "Retail & e-commerce", "workday", "France", { big: true, last_total: 327, last_new: 2 }),
  co(7, "Panier Vert", "Retail & e-commerce", "lever", "France", { last_total: 22, last_new: 1 }),
  co(8, "Alpine Pharma Group", "Pharma & health", "oracle", "Switzerland", { big: true, last_total: 145, last_new: 2 }),
  co(9, "Medivia Labs", "Pharma & health", "links", "France", { last_status: "error", last_error: "The careers page didn't answer in time", last_total: 0 }),
  co(10, "Orbis Materials", "Chemicals & materials", "workday", "France", { big: true, last_total: 98, last_new: 1 }),
  co(11, "Saône Packaging", "Chemicals & materials", "agent", "France", { last_total: 6, last_run_at: at(2, 8) }),
  co(12, "Brightway Supply Advisors", "Supply-chain consulting", "ashby", "France", { last_total: 14, last_new: 1 }),
  co(13, "Meridian Operations Consulting", "Supply-chain consulting", "recruitee", "Switzerland", { last_total: 9 }),
  co(14, "Fair Trade Alliance Europe", "Public sector & NGO", "unknown", "Belgium", { last_total: 3, last_run_at: at(6, 9), active: true }),
  co(15, "Rhodanie Mobilités", "Public sector & NGO", "workable", "France", { last_total: 11 }),
];

// Postings: [company, title, location, country, region, kind, days since posted, start (months from now or "ASAP" or null), state, summary]
const P = [
  [1, "Graduate Programme – Supply Chain (Lyon)", "Lyon, France", "France", "Lyon area", "graduate", 0, 4, "new", "Two-year rotation across planning, purchasing and plant logistics. Master's degree, French and English."],
  [4, "Stage – Analyste Supply Chain Transport (6 mois)", "Saint-Priest, France", "France", "Lyon area", "internship", 0, 3, "new", "Stage de fin d'études, 6 mois. Analyse des flux transport, tableaux de bord, Excel avancé."],
  [3, "Junior Demand Planner", "Amsterdam, Netherlands", "Netherlands", null, "job", 1, "ASAP", "new", "Forecasting for the Benelux market, S&OP cycle, 0–2 years' experience."],
  [8, "Procurement Analyst – Graduate Rotation", "Geneva, Switzerland", "Switzerland", null, "graduate", 1, 5, "new", "18-month rotation in indirect and direct procurement."],
  [6, "VIE – Sustainable Sourcing Coordinator", "Shanghai, China", "Other", null, "vie", 2, 6, "new", "Volontariat International en Entreprise, 18 months. Supplier audits and traceability."],
  [12, "Analyst, Supply Chain Strategy", "Lyon, France", "France", "Lyon area", "job", 2, 3, "new", "Consulting projects in network design and inventory optimisation."],
  [2, "Stage Achats Packaging Durable", "Lyon, France", "France", "Lyon area", "internship", 3, 4, "new", "6 mois. Accompagner la transition vers des emballages recyclables."],
  [7, "Logistics Operations Intern", "Villeurbanne, France", "France", "Lyon area", "internship", 4, 3, "new", "Last-mile operations for an online grocer, 6 months."],
  [10, "Alternance – Acheteur Junior Matières Premières", "Grenoble, France", "France", "Elsewhere in France", "apprenticeship", 5, 8, "new", "Contrat d'alternance 12 mois, rythme 3 semaines / 1 semaine."],
  [4, "Graduate Programme – Logistics & Warehousing", "Paris, France", "France", "Elsewhere in France", "graduate", 6, 4, "new", "Two years, three sites in France."],
  [15, "Chargé·e de mission Logistique Urbaine Durable", "Lyon, France", "France", "Lyon area", "job", 8, "ASAP", "new", "Fixed-term contract (CDD) 12 months on urban freight and low-emission zones."],
  [5, "Customs & Trade Compliance Trainee", "Antwerp, Belgium", "Belgium", null, "internship", 9, 3, "new", "Six-month traineeship in a freight-forwarding team."],
  [14, "Sustainability Reporting Assistant", "Brussels, Belgium", "Belgium", null, "job", 11, 2, "new", "Junior role supporting supply-chain due-diligence reporting."],
  [1, "S&OP Analyst", "Lyon, France", "France", "Lyon area", "job", 13, "ASAP", "new", "Monthly S&OP cycle for the dairy business unit."],
  [3, "Supply Chain Sustainability Intern", "Amsterdam, Netherlands", "Netherlands", null, "internship", 16, 4, "new", "Scope 3 data collection with key suppliers, 6 months."],
  [6, "Stage – Approvisionnement Magasins", "Lyon, France", "France", "Lyon area", "internship", 19, 3, "new", "Réassort et prévisions pour 40 magasins de la région."],
  [8, "Graduate – Clinical Supply Chain", "Basel, Switzerland", "Switzerland", null, "graduate", 24, 6, "new", "Clinical trial supply planning, two-year programme."],
  [13, "Junior Consultant, Procurement Excellence", "Geneva, Switzerland", "Switzerland", null, "job", 28, 4, "new", "Spend analysis and supplier negotiations for industrial clients."],
  [10, "Stage – Analyste Achats Indirects", "Lyon, France", "France", "Lyon area", "internship", 33, 3, "new", "6 mois, cartographie des dépenses et appels d'offres."],
  [4, "Transport Planner", "Saint-Priest, France", "France", "Lyon area", "job", 38, "ASAP", "new", "Plan daily routes for the Rhône-Alpes network."],
  // dismissed, outside keywords, or already tracked
  [6, "Senior Category Manager – Fresh Food", "Lyon, France", "France", "Lyon area", "job", 3, null, "dismissed", "8+ years in category management."],
  [1, "Head of Logistics Europe", "Lyon, France", "France", "Lyon area", "job", 7, null, "dismissed", "Director-level role."],
  [7, "Software Engineer, Routing", "Remote", "Remote", null, "job", 5, null, "new", "Backend engineering for delivery routing.", false],
  [2, "Brand Marketing Intern", "Paris, France", "France", "Elsewhere in France", "internship", 6, 3, "new", "Six months in the skincare marketing team.", false],
  [8, "Quality Control Technician", "Geneva, Switzerland", "Switzerland", null, "job", 12, null, "new", "Laboratory role, shift work.", false],
];
export const postings = P.map(([company_id, title, location, country, region, kind, ago, start, state, summary, matched = true], i) => {
  const c = companies.find((x) => x.id === company_id);
  const startsOn = typeof start === "number" ? month(start) : null;
  return {
    id: 1001 + i, company_id, employer: null, title, location, country, region,
    url: `${c.careers_url}/${1001 + i}`, posted_at: daysAgo(ago), first_seen: at(ago, 5), last_seen: at(0, 5), posted_sort: daysAgo(ago),
    starts: start === "ASAP" ? "ASAP" : startsOn ? monthText(start) : null, starts_on: startsOn,
    kind, kind_rank: { graduate: 0, internship: 1, vie: 2, apprenticeship: 3 }[kind] ?? 4, score: 50 - i,
    state, matched, is_open: true, baseline: ago > 20, summary, application_id: null,
  };
});

// Applications: [company id, role, contract, location, status, days since applied (or saved), priority, next step, notes]
const A = [
  [4, "Stage – Analyste Flux Logistiques", "Stage", "Saint-Priest, France", "interview", 21, 3, "Case study interview", "Second round with the transport director."],
  [1, "Supply Chain Intern – Demand Planning", "Stage", "Lyon, France", "applied", 9, 2, null, null],
  [3, "Graduate Programme – Operations", "Graduate Program", "Amsterdam, Netherlands", "rejected", 34, 2, null, "Rejected after the video interview; ask for feedback."],
  [6, "Stage – Pilotage des Approvisionnements", "Stage", "Lyon, France", "applied", 14, 2, "Follow up by email", null],
  [8, "Procurement Graduate Programme", "Graduate Program", "Basel, Switzerland", "offer", 40, 3, "Answer by the end of the month", "Offer received, start in March."],
  [12, "Business Analyst Intern", "Stage", "Lyon, France", "applied", 4, 3, null, "Referral from a former classmate."],
  [2, "Stage Achats Responsables", "Stage", "Lyon, France", "saved", 1, 2, "Adapt the sustainability letter", null],
  [7, "Operations Graduate", "Graduate Program", "Villeurbanne, France", "skipped", 18, 1, null, "Start date too early."],
  [10, "VIE Supply Chain Analyst", "VIE", "Singapore", "rejected", 27, 1, null, null],
  [5, "Freight Operations Intern", "Stage", "Antwerp, Belgium", "applied", 6, 1, null, null],
  [13, "Junior Consultant – Operations", "CDI", "Geneva, Switzerland", "missed", 30, 2, null, "The ad closed before I applied."],
  [15, "Stage Mobilité et Logistique Urbaine", "Stage", "Lyon, France", "saved", 0, 3, "Ask a question to the recruiter", null],
  [3, "Demand Planning Analyst", "CDI", "Amsterdam, Netherlands", "applied", 19, 1, null, null],
  [6, "Stage Supply Chain Durable", "Stage", "Lyon, France", "applied", 16, 2, null, null],
];
// An older history, so the Trends panel has weeks to show: the pace picks up and the start dates drift later.
// [company id, role, contract, location, status, days since applied, start (months from now, or "ASAP")]
const HISTORY = [
  [9, "Stage Planification Production", "Stage", "Lyon, France", "rejected", 82, -1], [11, "Logistics Analyst Intern", "Stage", "Rotterdam, Netherlands", "no_response", 78, 0],
  [14, "Stage Approvisionnement", "Stage", "Grenoble, France", "rejected", 75, 0], [2, "Stage Achats Indirects", "Stage", "Lyon, France", "no_response", 71, "ASAP"],
  [5, "Customs & Trade Intern", "Stage", "Antwerp, Belgium", "rejected", 66, 1], [1, "Supply Planning Intern", "Stage", "Lyon, France", "no_response", 64, 1],
  [16, "Stage Logistique Retail", "Stage", "Paris, France", "rejected", 61, 1], [7, "Stage Transport Aval", "Stage", "Villeurbanne, France", "no_response", 57, 2],
  [12, "Operations Analyst Intern", "Stage", "Lyon, France", "rejected", 55, 2], [4, "Stage Pilotage Flux", "Stage", "Saint-Priest, France", "no_response", 52, null],
  [10, "VIE Procurement Analyst", "VIE", "Singapore", "rejected", 49, 2], [13, "Stage Conseil Supply Chain", "Stage", "Geneva, Switzerland", "no_response", 47, 3],
  [3, "Graduate Programme – Planning", "Graduate Program", "Amsterdam, Netherlands", "rejected", 45, 4], [6, "Stage Gestion des Stocks", "Stage", "Lyon, France", "no_response", 43, 3],
  [9, "Stage Lean Manufacturing", "Stage", "Lyon, France", "no_response", 41, 3], [15, "Stage Mobilité Durable", "Stage", "Lyon, France", "rejected", 38, 4],
  [8, "Sourcing Analyst Intern", "Stage", "Basel, Switzerland", "no_response", 36, 4], [11, "Network Design Intern", "Stage", "Rotterdam, Netherlands", "no_response", 33, 5],
  [14, "Stage Achats Projets", "Stage", "Grenoble, France", "rejected", 31, 4], [16, "Stage S&OP", "Stage", "Paris, France", "no_response", 29, 5],
  [1, "Demand Analyst Intern", "Stage", "Lyon, France", "applied", 26, 5], [5, "Port Operations Intern", "Stage", "Antwerp, Belgium", "no_response", 24, null],
  [2, "Stage Achats Durables", "Stage", "Lyon, France", "applied", 22, 6], [12, "Strategy Analyst Intern", "Stage", "Lyon, France", "applied", 20, 6],
  [7, "Stage Data Supply Chain", "Stage", "Villeurbanne, France", "applied", 17, 6], [13, "Junior Consultant – Sourcing", "CDI", "Geneva, Switzerland", "applied", 15, 7],
  [10, "VIE Logistics Analyst", "VIE", "Singapore", "applied", 13, 7], [4, "Stage Excellence Opérationnelle", "Stage", "Saint-Priest, France", "applied", 11, 6],
  [9, "Stage Planification Avancée", "Stage", "Lyon, France", "applied", 8, 7], [15, "Stage Logistique Urbaine", "Stage", "Lyon, France", "applied", 5, 8],
  [3, "Supply Chain Graduate", "Graduate Program", "Amsterdam, Netherlands", "applied", 3, 8], [8, "Procurement Analyst", "CDI", "Basel, Switzerland", "applied", 2, 7],
].map(([c, role, contract, loc, status, ago, start]) => [c, role, contract, loc, status, ago, 1, null, null, start]);
A.push(...HISTORY.filter(([c]) => companies.some((x) => x.id === c)));
const DESCRIPTIONS = [
  "Analyse des flux transport entre plateformes, tableaux de bord hebdomadaires, 6 mois.",
  "Support the demand planning team on forecasts for the dairy range.",
  "Two-year rotation across planning, sourcing and distribution.",
  "Suivi des commandes fournisseurs et des niveaux de stock magasins.",
  "18-month rotation in direct and indirect procurement, then a permanent role.",
  "Data analysis for supply-chain strategy projects with industrial clients.",
  "Achats d'emballages recyclables et suivi des fournisseurs.",
  "Rotation across last-mile operations, starts earlier than my window.",
  "Regional supply-chain analytics, 18-month VIE.",
  "Freight booking and customs paperwork for the Antwerp hub.",
  "Procurement projects for industrial clients in Switzerland.",
  "Stage sur la logistique urbaine et les zones à faibles émissions.",
];
const responded = (s) => ["rejected", "interview", "offer", "accepted"].includes(s);
const positive = (s) => ["interview", "offer", "accepted"].includes(s);
export const applications = A.map(([company_id, role, contract, location, status, ago, priority, next_step, notes, start], i) => {
  const c = companies.find((x) => x.id === company_id);
  const applied = !["saved", "skipped", "missed"].includes(status);
  return {
    id: 501 + i, company: c.name, company_id, posting_id: null, role, contract, location,
    url: `${c.careers_url}/${2001 + i}`, status, priority,
    // Ad age at application varies (older early on, fresher lately); a few ads have no posting date.
    date_posted: i % 7 === 3 ? null : daysAgo(ago + (ago > 45 ? [4, 12, 20, 9][i % 4] : [2, 5, 11, 1, 3][i % 5])),
    applied_on: applied ? daysAgo(ago) : null, response_on: responded(status) ? daysAgo(Math.max(0, ago - 7)) : null,
    follow_up_on: null, next_step, contact: null,
    documents: applied ? "CV + cover letter" : null, notes, created_at: at(ago + 1), updated_at: at(Math.max(0, ago - 7)),
    description: DESCRIPTIONS[i] ?? null, applied, responded: responded(status), positive: positive(status), season: 1,
    starts: start === "ASAP" ? "ASAP" : typeof start === "number" ? monthText(start) : start === null ? null : contract === "Stage" ? monthText(3) : null,
  };
});

// What the evening mail check would have written for the two rows waiting over two weeks.
const fu = (role) => applications.find((a) => a.role === role);
if (fu("Demand Planning Analyst")) fu("Demand Planning Analyst").mail_check = {
  checked_at: at(0, 18), summary: "Only the automatic receipt; no reply from a person yet.",
  replies: [{ date: daysAgo(19), from: "no-reply@careers.example", subject: "We received your application", kind: "acknowledgement" }],
  contacts: [{ email: "lea.martin@careers.example", name: "Léa Martin, Talent Acquisition", where: "signed the receipt" }],
};
if (fu("Stage Supply Chain Durable")) fu("Stage Supply Chain Durable").mail_check = {
  checked_at: at(0, 18), summary: "A recruiter wrote 3 days ago asking for your availability.",
  replies: [{ date: daysAgo(3), from: "recrutement@company.example", subject: "Votre candidature – disponibilités", kind: "request", note: "Asks for your availability for a call next week." }],
  contacts: [{ email: "recrutement@company.example", where: "replied to you" }],
};

export const events = applications.flatMap((a) => {
  const ev = [{ application_id: a.id, at: a.created_at, kind: "status", from_status: null, to_status: "saved", note: null }];
  if (a.applied_on) ev.push({ application_id: a.id, at: a.applied_on + "T18:00:00+00:00", kind: "status", from_status: "saved", to_status: "applied", note: null });
  if (a.response_on) ev.push({ application_id: a.id, at: a.response_on + "T09:00:00+00:00", kind: "status", from_status: "applied", to_status: a.status, note: null });
  return ev;
}).map((e, i) => ({ id: 9001 + i, ...e }));

const LETTER_TEXT = {
  "Supply chain": `Camille Bernard
Lyon, France · camille.bernard@example.com

Madame, Monsieur,

Étudiante en dernière année de Master Supply Chain & Développement Durable, je souhaite rejoindre [Entreprise] pour un stage de fin d'études qui commence en [mois].

Lors de mon alternance chez un distributeur régional, j'ai repris le suivi des prévisions de 120 références et réduit les ruptures de 18 % en six mois, en reliant les ventes, les stocks et les délais fournisseurs dans un seul tableau de bord.

Ce qui m'attire chez [Entreprise], c'est la place donnée à la planification dans les décisions de l'entreprise. Je serais ravie d'en discuter avec vous.

Cordialement,
Camille Bernard`,
  Procurement: `Camille Bernard
Lyon, France · camille.bernard@example.com

Dear Hiring Team,

I am finishing a Master's in Supply Chain & Sustainability and would like to join [Company] as a procurement analyst.

During my apprenticeship I ran a spend analysis across 300 suppliers, which led to two consolidated tenders and a 6% saving on packaging. I enjoy turning messy purchasing data into clear choices for buyers.

I would welcome the chance to bring this to your team.

Kind regards,
Camille Bernard`,
  Sustainability: `Camille Bernard
Lyon, France · camille.bernard@example.com

Dear Hiring Team,

Supply chains are where most of a company's footprint sits, and that is where I want to work. I am applying to [Company] for the role of [Role].

My Master's thesis mapped scope 3 emissions for a mid-sized food company and ranked suppliers by impact and influence, a method the company now uses in its supplier reviews.

Kind regards,
Camille Bernard`,
};
export const letters = [
  ["Cover letter – Supply chain (FR)", "Supply chain", "Lettre_Camille_Bernard_SupplyChain.txt", 20],
  ["Cover letter – Procurement (EN)", "Procurement", "Letter_Camille_Bernard_Procurement.txt", 12],
  ["Cover letter – Sustainability (EN)", "Sustainability", "Letter_Camille_Bernard_Sustainability.txt", 5],
].map(([name, category, file_name, ago], i) => ({
  id: 301 + i, name, category, file_path: `demo/${file_name}`, file_name, file_size: new Blob([LETTER_TEXT[category]]).size,
  mime: "text/plain", created_at: at(ago), updated_at: at(ago),
}));
export const files = Object.fromEntries(letters.map((l) => [l.file_path, new Blob([LETTER_TEXT[l.category]], { type: "text/plain" })]));

// How the morning checks went, day by day (shown under each day in the inbox).
export const checkDays = Object.fromEntries(Array.from({ length: 45 }, (_, n) => {
  const failed = n % 5 === 0 ? ["Medivia Labs"] : n % 11 === 3 ? ["Medivia Labs", "Canalis Freight"] : [];
  return [daysAgo(n), { checked: companies.length, failed: failed.length, names: failed }];
}));

// Places for the map, as the database's lookup would have stored them (public.geo_cache).
export const geo = [
  ["saint-priest, france", 45.6964, 4.9439, "Saint-Priest, Lyon, France"], ["lyon, france", 45.7578, 4.832, "Lyon, France"],
  ["amsterdam, netherlands", 52.3728, 4.8936, "Amsterdam, Netherlands"], ["basel, switzerland", 47.5584, 7.5733, "Basel, Switzerland"],
  ["singapore", 1.2899, 103.8519, "Singapore"], ["antwerp, belgium", 51.2211, 4.3997, "Antwerp, Belgium"],
  ["rotterdam, netherlands", 51.9244, 4.4777, "Rotterdam, Netherlands"], ["grenoble, france", 45.1876, 5.7358, "Grenoble, France"],
  ["villeurbanne, france", 45.7719, 4.8902, "Villeurbanne, France"], ["geneva, switzerland", 46.2044, 6.1432, "Geneva, Switzerland"],
  ["paris, france", 48.8566, 2.3522, "Paris, France"], ["hamburg, germany", 53.5511, 9.9937, "Hamburg, Germany"],
].map(([q, lat, lng, label]) => ({ q, lat, lng, label, status: "ok" }));
