import { splitList } from "./resume-import.js";
import type { Job, Resume } from "./types.js";

type Entry = Resume["experience"][number];

const ID_MARKERS = new Set([
  "dan", "yang", "untuk", "dengan", "dalam", "pada", "dari", "atau", "serta",
  "dapat", "akan", "kami", "anda", "lowongan", "magang", "pekerjaan",
  "persyaratan", "kualifikasi", "tanggung", "jawab", "mengelola", "membuat",
  "membantu", "riset", "komunikasi", "strategi", "pemasaran", "perusahaan",
  "pengalaman", "minimal", "lulusan", "mahasiswa", "jurusan", "kemampuan",
  "keahlian", "lokasi", "kerja", "posisi", "deskripsi", "tentang", "melakukan",
  "mendukung", "mengembangkan", "sebagai", "adalah", "tidak", "memiliki",
  "mampu", "baik", "secara", "tersebut", "hingga", "antara", "kampanye",
]);

/** Detect whether a job posting is written in Indonesian ("id") or English ("en"). */
export function detectJobLanguage(job: Pick<Job, "title" | "description"> & { language?: "en" | "id" }): "en" | "id" {
  if (job.language === "en" || job.language === "id") return job.language;
  const words = `${job.title ?? ""} ${job.description ?? ""}`.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  if (!words.length) return "en";
  let hits = 0;
  for (const w of words) if (ID_MARKERS.has(w)) hits++;
  if (words.length < 12 && /\b(magang|lowongan|studi independen)\b/i.test(job.title)) return "id";
  return hits >= 2 && (words.length < 30 || hits / words.length >= 0.05) ? "id" : "en";
}

const MONTHS = [
  ["jan", "january", "januari"], ["feb", "february", "februari", "peb", "pebruari"],
  ["mar", "march", "maret"], ["apr", "april"], ["may", "mei"], ["jun", "june", "juni"],
  ["jul", "july", "juli"], ["aug", "august", "agu", "agt", "agustus"],
  ["sep", "sept", "september"], ["oct", "october", "okt", "oktober"],
  ["nov", "november"], ["dec", "december", "des", "desember"],
];
const FIGURE = /(?<currency>(?<![\p{L}\p{N}])(?:rp\.?|idr|sgd|usd|s\$)|\$)?[\t \u00a0]*(?<number>\d+(?:[.,]\d+)*)(?:[\t \u00a0]*(?<unit>jt|juta|rb|ribu|miliar|[kmbx])\b|[\t \u00a0]*(?<percent>%))?(?<qualifier>\+(?!\s*\d))?/giu;
const CURRENCY: Record<string, string> = { rp: "idr", "rp.": "idr", "$": "usd", "s$": "sgd" };
const SCALE: Record<string, number> = { k: 3, rb: 3, ribu: 3, m: 6, jt: 6, juta: 6, b: 9, miliar: 9 };

function figureKey(number: string, unit: string, currency: string): string {
  let n = number;
  const scaled = SCALE[unit] ?? 0;
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(n)) {
    n = n.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(n)) {
    n = n.replace(/,/g, "");
  } else if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(n) &&
      ((n.match(/\./g)?.length ?? 0) > 1 || currency === "idr" || !currency && !scaled && !unit)) {
    n = n.replace(/\./g, "");
  } else if (/^[1-9]\d{0,2}(?:,\d{3})+$/.test(n) &&
      ((n.match(/,/g)?.length ?? 0) > 1 || currency === "usd" || currency === "sgd" || !currency && !scaled && !unit)) {
    n = n.replace(/,/g, "");
  } else if (/^\d+,\d+$/.test(n)) {
    n = n.replace(",", ".");
  }
  const [whole, fraction = "", extra] = n.split(".");
  if (extra !== undefined || !/^\d+$/.test(whole) || !/^\d*$/.test(fraction)) return `${currency}:${number}:${unit}`;

  // Move the decimal point exactly, without floating-point rounding or conflating different currencies.
  const digits = whole + fraction.padEnd(scaled, "0");
  const cut = whole.length + scaled;
  const integer = digits.slice(0, cut).replace(/^0+(?=\d)/, "");
  const decimal = digits.slice(cut).replace(/0+$/, "");
  return `${currency ? `${currency}:` : ""}${integer}${decimal ? `.${decimal}` : ""}${scaled ? "" : unit}`;
}

export function figures(text: string): Array<{ raw: string; key: string; end: number }> {
  return [...text.matchAll(FIGURE)].map(match => {
    const { currency = "", number, unit = "", percent = "", qualifier = "" } = match.groups!;
    const c = currency.toLowerCase();
    const key = figureKey(number, (unit || percent).toLowerCase(), CURRENCY[c] ?? c) + qualifier;
    return { raw: match[0].trim(), key, end: match.index + match[0].length };
  });
}

const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokens = (s: string) => norm(s).split(" ").filter(Boolean);
const PAREN = /\(([^)]*)\)/g;

/**
 * Same thing, allowing a shortened form: every word of `t` (tailored) must be a whole word of `m` (master).
 * Dropping words is fine, adding words is not. A parenthetical like "(acquired by X)" is ignored only if X is in the corpus.
 */
function similar(t: string, m: string, corpus: Set<string>): boolean {
  const own = t.replace(PAREN, (whole, inner: string) => {
    const by = /^\s*(?:acquired by|now part of|formerly|part of)\s+(.+)$/i.exec(inner)?.[1];
    return by && tokens(by).length && tokens(by).every(w => corpus.has(w)) ? " " : whole;
  });
  const x = tokens(own), y = new Set(tokens(m));
  return x.length > 0 && y.size > 0 && x.every(w => y.has(w));
}

function dateParts(year: string, month: number, day?: string): string | undefined {
  if (month < 1 || month > 12) return;
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  if (day === undefined) return monthKey;
  const date = new Date(Date.UTC(Number(year), month - 1, Number(day)));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return;
  return `${monthKey}-${day.padStart(2, "0")}`;
}

/** Normalize recognized English and Indonesian dates while preserving their stated precision. */
function dateKey(d: string): string {
  const s = d.toLowerCase().trim();
  if (/^(present|current|now|today|sekarang|saat ini)$/.test(s)) return "present";
  if (/^(?:19|20)\d{2}$/.test(s)) return s;
  const iso = /^((?:19|20)\d{2})-(\d{2})(?:-(\d{2}))?$/.exec(s);
  if (iso) return dateParts(iso[1], Number(iso[2]), iso[3]) ?? `raw:${s}`;
  const slash = /^(\d{1,2})\/((?:19|20)\d{2})$/.exec(s);
  if (slash) return dateParts(slash[2], Number(slash[1])) ?? `raw:${s}`;
  const named = /^(?:(?<before>\d{1,2})\s+)?(?<month>[a-z]+)\.?,?\s+(?:(?<after>\d{1,2}),?\s+)?(?<year>(?:19|20)\d{2})$/.exec(s)?.groups;
  if (!named || (named.before && named.after)) return `raw:${s}`;
  const month = MONTHS.findIndex(names => names.includes(named.month)) + 1;
  return dateParts(named.year, month, named.before ?? named.after) ?? `raw:${s}`;
}

/** A tailored date may retain or omit precision that is present in the master date. */
const dateOk = (t: string, m: string | undefined) => {
  if (!m) return false;
  const a = dateKey(t), b = dateKey(m);
  return a === b || (/^\d{4}(?:-\d{2})?$/.test(a) && b.startsWith(`${a}-`));
};

function resumeText(r: Resume): string {
  return JSON.stringify(r);
}

/** Only an explicitly stated scheduling quantity and its unit may be echoed from the question. */
const DURATION_UNIT = /^(?:[\t ]*-?[\t ]*)(days?|hari|hours?|jam|weeks?|minggu|months?|bulan)\b/i;
const ID_DURATION: Record<string, string> = { hari: "day", jam: "hour", minggu: "week", bulan: "month" };

function schedulingFigure(text: string, f: ReturnType<typeof figures>[number]): string | undefined {
  const unit = DURATION_UNIT.exec(text.slice(f.end))?.[1]?.toLowerCase();
  if (!unit || !/^\d+(?:\.\d+)?$/.test(f.key)) return undefined;
  return `${f.key} ${ID_DURATION[unit] ?? unit.replace(/s$/, "")}`;
}

/** `ownAnswers` is the user's own saved form answers (salary, start date): known for form answers only. */
export function truthCheck(
  master: Resume, sourceText: string, tailored: Resume, coverLetter?: string, answers?: Record<string, string>, ownAnswers = "",
): string[] {
  const w: string[] = [];
  const corpus = `${resumeText(master)}\n${sourceText}`;
  const known = new Set(figures(corpus).map(f => f.key));
  const own = new Set(figures(ownAnswers).map(f => f.key));
  const corpusLow = corpus.toLowerCase();
  const corpusWords = new Set(tokens(corpus));
  const same = (t: string, m: string) => similar(t, m, corpusWords);

  // ---- numbers in every free-text field
  const fields: Array<{ where: string; text: string; question?: string }> = [];
  if (tailored.summary) fields.push({ where: "the summary", text: tailored.summary });
  if (tailored.headline) fields.push({ where: "the headline", text: tailored.headline });
  for (const e of tailored.experience ?? []) (e.bullets ?? []).forEach((b, i) => fields.push({ where: `${e.company} bullet ${i + 1}`, text: b }));
  for (const p of tailored.projects ?? []) {
    if (p.description) fields.push({ where: `${p.name} description`, text: p.description });
    (p.bullets ?? []).forEach((b, i) => fields.push({ where: `${p.name} bullet ${i + 1}`, text: b }));
  }
  for (const x of tailored.extras ?? []) (x.items ?? []).forEach((t, i) => fields.push({ where: `${x.heading} item ${i + 1}`, text: t }));
  for (const e of tailored.education ?? []) (e.details ?? []).forEach((t, i) => fields.push({ where: `${e.school} detail ${i + 1}`, text: t }));
  if (coverLetter) fields.push({ where: "the cover letter", text: coverLetter });
  for (const [q, a] of Object.entries(answers ?? {})) if (a) fields.push({ where: `the answer to "${q}"`, text: String(a), question: q });

  for (const f of fields) {
    const question = f.question;
    const asked = new Set(question ? figures(question).map(n => schedulingFigure(question, n)).filter(Boolean) : []);
    for (const number of figures(f.text)) {
      const echoed = question && (own.has(number.key) || asked.has(schedulingFigure(f.text, number)));
      if (!known.has(number.key) && !echoed) w.push(`New number "${number.raw}" in ${f.where} is not in your master resume`);
    }
    if (f.text.includes("—")) w.push(`Style: em dash in ${f.where}; use a comma, colon or period`);
  }

  // ---- contact
  if (norm(tailored.name) !== norm(master.name)) w.push(`Name "${tailored.name}" differs from your master resume ("${master.name}")`);
  for (const k of ["email", "phone"] as const) {
    const t = tailored.contact?.[k];
    const normalize = (value: string) => k === "email" ? value.trim().toLowerCase() : value.replace(/\D/g, "");
    if (t && normalize(t) !== normalize(master.contact?.[k] ?? "")) {
      w.push(`Contact ${k} "${t}" does not match your master resume`);
    }
  }

  // ---- employers, titles, dates
  for (const e of tailored.experience ?? []) {
    const m = (master.experience ?? []).filter(x => same(e.company, x.company));
    if (!m.length) { w.push(`Employer "${e.company}" is not in your master resume`); continue; }
    const match = m.find(x => same(e.title, x.title));
    if (!match) w.push(`Title "${e.title}" at ${e.company} does not match your master resume (${m.map(x => `"${x.title}"`).join(", ")})`);
    const ref: Entry = match ?? m[0];
    for (const k of ["start", "end"] as const) {
      const t = e[k];
      if (t && !dateOk(t, ref[k])) w.push(`Date "${t}" (${k}) at ${e.company} does not match your master resume (${ref[k] ?? "none"})`);
    }
  }

  // ---- education
  for (const e of tailored.education ?? []) {
    const m = (master.education ?? []).filter(x => same(e.school, x.school));
    if (!m.length) { w.push(`School "${e.school}" is not in your master resume`); continue; }
    if (e.degree && !m.some(x => x.degree && same(e.degree!, x.degree))) {
      w.push(`Degree "${e.degree}" at ${e.school} does not match your master resume (${m.map(x => `"${x.degree ?? "none"}"`).join(", ")})`);
    }
    for (const k of ["start", "end"] as const) {
      const t = e[k];
      if (t && !m.some(x => dateOk(t, x[k]))) w.push(`Date "${t}" (${k}) at ${e.school} does not match your master resume`);
    }
  }

  // ---- projects (name only)
  for (const p of tailored.projects ?? []) {
    if (!(master.projects ?? []).some(x => same(p.name, x.name)) && !(norm(p.name) && corpusLow.includes(p.name.toLowerCase()))) {
      w.push(`Project "${p.name}" is not in your master resume`);
    }
  }

  // ---- skills (soft)
  for (const s of (tailored.skills ?? []).flatMap(x => splitList(x.replace(/^[^:,(]{1,30}:\s*/, "")))) {
    const key = s.toLowerCase().replace(/\s*\(.*\)\s*/g, "").trim();
    if (key && !corpusLow.includes(key)) w.push(`New skill "${s}" is not in your master resume or source text (soft warning)`);
  }

  return [...new Set(w)];
}

// ---------------------------------------------------------------- voice

export const ID_CLICHES: Array<[RegExp, string]> = [
  [/\bsangat bersemangat\b/i, "sangat bersemangat"],
  [/\bsangat antusias\b/i, "sangat antusias"],
  [/\bdinamis\b/i, "dinamis"],
  [/\bberkontribusi secara signifikan\b/i, "berkontribusi secara signifikan"],
  [/\bmemanfaatkan keterampilan\b/i, "memanfaatkan keterampilan"],
  [/\blingkungan yang serba cepat\b/i, "lingkungan yang serba cepat"],
];

const CLICHES: Array<[RegExp, string]> = [
  [/\bi am (so |truly |really )?thrilled\b/i, "I am thrilled"],
  [/\bi am (so |truly |really )?excited to apply\b/i, "I am excited to apply"],
  [/\bpassionate about\b/i, "passionate about"],
  [/\bleverag(e|es|ed|ing)\b/i, "leverage"],
  [/\bdelv(e|es|ed|ing)\b/i, "delve"],
  [/\btestament to\b/i, "testament to"],
  [/\bfast[- ]paced (work )?environment\b/i, "fast-paced environment"],
  [/\bsynerg(y|ies|ize)\b/i, "synergy"],
  [/\bproven track record\b/i, "proven track record"],
  [/\bresults[- ]driven\b/i, "results-driven"],
  [/\bdynamic\b/i, "dynamic"],
  [/\bever[- ]evolving\b/i, "ever-evolving"],
  [/\bgreat fit\b/i, "great fit"],
  [/\bhit the ground running\b/i, "hit the ground running"],
  [/\btapestry\b/i, "tapestry"],
  [/\bnavigate the complexities\b/i, "navigate the complexities"],
  [/\bunlock(s|ed|ing)? (the )?(potential|value|growth)\b/i, "unlock"],
  [/\belevate\b/i, "elevate"],
  [/\bseamless(ly)?\b/i, "seamless"],
  [/\brobust\b/i, "robust"],
  [/\balign(s|ed)? with your (mission|values)\b/i, "align with your mission"],
  ...ID_CLICHES,
];

/**
 * Whether the text names the company. Lever has no display name, so its company is the board slug title-cased
 * ("Initrodesystems 2"): drop the board counter and also accept the short form a person would write ("Initrode"),
 * a word of five or more letters that starts the slug-glued name.
 */
export function mentions(text: string, company: string): boolean {
  const prefixed = /^\s*(?:pt|cv)\b[\s.]+/i;
  const name = norm(company.replace(prefixed, "").replace(/,?\s+(inc|llc|ltd|corp|tbk)\.?$/i, "").replace(/\s+\d+$/, ""));
  if (!name || name === "pt" || name === "cv") return false;
  const low = norm(text);
  if (` ${low} `.includes(` ${name} `)) return true;
  const first = name.split(" ")[0];
  return low.split(" ").some(word => word.length >= 5 && (prefixed.test(company) ? first === word : first.startsWith(word)));
}

/** Style warnings for AI-sounding prose. `company` enables the "could be sent to anyone" check. */
export function voiceCheck(text: string, company?: string): string[] {
  const w: string[] = [];
  for (const [re, label] of CLICHES) {
    if (re.test(text)) w.push(`Voice: "${label}" reads as AI boilerplate; say it plainly or cut it`);
  }
  const spear = text.match(/\bspearhead(ed|ing|s)?\b/gi)?.length ?? 0;
  if (spear > 1) w.push(`Voice: "spearheaded" used ${spear} times`);

  const paras = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  if (paras.length >= 3) {
    const lens = paras.map(p => p.split(/\s+/).length);
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    if (lens.every(l => Math.abs(l - mean) / mean < 0.15)) w.push("Voice: every paragraph is about the same length; vary the rhythm");
  }
  const triples = text.match(/\b[\w-]+, [\w-]+,? and [\w-]+\b/g)?.length ?? 0;
  if (triples >= 3) w.push(`Voice: ${triples} three-item lists; real writing rarely lists in threes this often`);

  if (company && text.split(/\s+/).length > 60 && !mentions(text, company)) {
    w.push(`Voice: never mentions ${company}; it could be sent to any company`);
  }
  return w;
}
