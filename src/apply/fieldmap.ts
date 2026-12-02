import type { FormField, Job, Profile, Resume } from "../types.js";

/** Everything the mapper may draw from. `answers` = pack answers merged with agent answers (agent wins). */
export interface MapContext {
  profile?: Profile;
  resume?: Resume;
  answers: Record<string, string>;
  files: { resume?: string; cover?: string };
  coverLetter?: string;
  /** The role's location: the place a relocation or office question means when it names none. */
  job?: Pick<Job, "location" | "remote">;
}

export interface Suggestion { value: string; source: "pack" | "profile" | "savedAnswer" | "default" }

const STOP = new Set(["a", "an", "the", "you", "your", "are", "is", "do", "to", "of", "in", "for", "or", "and", "if", "any", "this", "that", "with", "on", "at", "we", "our", "us", "please", "be", "have", "will", "what"]);

export function norm(s: string): string {
  return s.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function tokens(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter(t => t && !STOP.has(t)));
}

/** 0..1 similarity: exact 1, containment 0.9, else token overlap over the larger set. */
export function similarity(a: string, b: string): number {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if ((na.length >= 8 && nb.includes(na)) || (nb.length >= 8 && na.includes(nb))) return 0.9;
  const ta = tokens(a), tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / Math.max(ta.size, tb.size);
}

/** Best entry of a question->answer map for a form label, or undefined below `min`. */
/** How alike a pack question and a form label must be to count as the same question. */
export const MATCH_MIN = 0.6;

export function lookup(map: Record<string, string> | undefined, label: string, min = MATCH_MIN): string | undefined {
  return lookupEntry(map, label, min)?.[1];
}

/** lookup, with the question it matched. */
function lookupEntry(map: Record<string, string> | undefined, label: string, min = MATCH_MIN): [string, string] | undefined {
  let best: [string, string] | undefined, score = min;
  for (const [q, a] of Object.entries(map ?? {})) {
    if (!sameQuestion(q, label)) continue;
    const s = similarity(q, label);
    if (s >= score && a !== "") { best = [q, a]; score = s; }
  }
  return best;
}

/** Relocating, office or on-site days, commuting, travel: a promise about a place. */
const COMMITMENT = /relocat|\bon ?site\b|\b(in|at|from|into|to) (the |our |an? )?(\w+ )?office\b|\boffice (role|days?|based)\b|\bin person\b|\bcommut|\btravel|\bdays (a|per) week\b|\bhybrid\b/;
const NOT_PLACE = /^(I|I['’]\S*|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/;

/** Places a label names: runs of capitalized words after each sentence's first word ("San Francisco", "California", "NYC"). */
function placesIn(label: string): string[] {
  return label.split(/[.?!:;]\s+/).flatMap(s => [...s.replace(/^\W*\S+/, "").matchAll(/\p{Lu}[\p{L}\p{N}.'’-]*(?:\s+\p{Lu}[\p{L}\p{N}.'’-]*)*/gu)])
    .map(m => m[0]).filter(w => !NOT_PLACE.test(w));
}

/**
 * The place a commitment question binds the user to: the first place it names, else the job's city (none for a remote
 * job), "" when there is none. undefined when the question is no commitment. A start date counts only "in" a place
 * ("start in Boston"); sponsorship and work-authorization questions are never one ("to start or continue to work ... in
 * the United States").
 */
export function commitmentPlace(label: string, job?: MapContext["job"]): string | undefined {
  const L = norm(label);
  if (/\bsponsor|\bvisa\b|authori[sz]ed|work authori|legally (able|eligible|permitted)|right to work|eligible to work/.test(L)) return undefined;
  const named = placesIn(label);
  const startIn = /\bstart(?:\s+\w+)?\s+in\s+(?:the\s+|our\s+)?\p{Lu}/u.test(label) && named.length > 0;
  if (!COMMITMENT.test(L) && !startIn) return undefined;
  if (named.length) return named[0];
  return job && !job.remote ? job.location.split(/[,;/|(]/)[0].trim() : "";
}

/** Normalized text with the common short names spelled out, so NYC and New York City both read "new york". */
const canon = (s: string) => ` ${norm(s)} `.replace(/ (nyc|new york city) /g, " new york ").replace(/ sf /g, " san francisco ");
/** Whether a text names a place (whole words, case, punctuation and NYC/SF aside). */
const names = (text: string | undefined, place: string) => !!text && canon(text).includes(canon(place));

const NEG = /\b(no|not|without|dont|wont|cannot|cant|never|isnt|arent|didnt|doesnt|wasnt|werent|couldnt|wouldnt|shouldnt|hasnt|havent|hadnt|unavailable|unauthori[sz]ed|ineligible|tidak|bukan|belum|tanpa)\b/;
const DECLINE = /decline|prefer not|(dont|do not) (wish|want)|not wish|choose not|rather not|not to (say|answer|disclose|self|specify)|no answer|tidak (ingin|bersedia) (menjawab|mengungkapkan|menyebutkan)/;
const UNCERTAIN = /\b(maybe|not sure|not certain|unknown|depends|ragu|tidak yakin|tergantung|but|unless|except)\b/;
const YES = /^(yes|ya|iya)\b/;
const NO = /^(no|tidak|bukan|belum)\b/;
const CONSENT = /\b(consent|gdpr|pdpa|privacy (policy|notice|statement)|data (protection|processing|transfer)|terms and conditions|opt (in|out)|subscribe|persetujuan|kebijakan privasi|pemrosesan data|perlindungan data)\b|\b(i (agree|certify|acknowledge|confirm|authorize)|saya (setuju|menyatakan|mengizinkan|mengakui))\b/;
const THIRD_PARTY = /\b(references?|referrers?|recruiters?|supervisors?|advisers?|advisors?|guardians?|parents?|emergency|recommend(er|ation)|dosen|guru|pembimbing|penanggung jawab|wali|orang tua|darurat|pemberi referensi|perujuk)\b|\b(institutions?|universit(?:y|ies)|universitys?|schools?|institusi|universitas|kampus|sekolah|employers?) (address|email|phone|telephone|contact)\b|\b(address|email|phone|telephone|contact|alamat|kontak|surel|telepon|nomor hp)( of (the |your )?)? (the |your )?(institution|university|school|institusi|universitas|kampus|sekolah|employer)\b/;
const REFERRAL = /how (did |do )?you (hear|heard|learn|learned|find|found|discover)|where did you (hear|find|learn|see)|referral source|^source$|dari mana.*(mengetahui|mendengar|menemukan).*(lowongan|magang)|sumber (informasi |info )?(lowongan|magang)/;
const AUTH = /\b(authori[sz]ed to work|legally (able|eligible|permitted)|right to work|eligible to work|work authori[sz]ation|izin (untuk )?(bekerja|kerja))\b/;
const SPONSOR = /\b(sponsor|sponsorship|visa|kitas|kitap)\b/;
const GRAD = /\b(graduation|kelulusan)\b|\b(expected to graduate|diperkirakan lulus|perkiraan lulus|tahun lulus|bulan lulus|tanggal lulus|kapan .* lulus)\b|^end date year$/;
const GPA = /\b(gpa|ipk|grade point average|indeks prestasi kumulatif)\b/;
const SCORE = /\b(toefl|ielts|english proficiency|kemampuan bahasa inggris)\b/;
const CREDIT = /\b(mbkm|msib|sks|academic credits?|credit bearing|credit conversion|konversi kredit)\b/;
const ENROLLMENT = /\b(enrolled|enrollment|active (?:undergraduate )?student|student status|status mahasiswa|mahasiswa (?:s1 )?aktif)\b/;
const PAY = /\b(salary|compensation|stipend|remuneration|gaji|uang saku|honorarium|pocket money)\b|\bintern(ship)? (allowance|pay)\b|\b(pay|allowance) (expectation|requirement|range)\b/;
const THIRD_PARTY_ID = /\b(nim|nik|ktp|passport|paspor|student id|nomor induk|identification number|tax id|citizenship|nationality|kewarganegaraan)\b/;
const TIMING = /\b(durasi|duration)\b|berapa lama|how long|\b(days|hours) (a|per) week\b|\b(hari|jam) (per|setiap|dalam (satu|1)) minggu\b|\bfull time\b|\bpart time\b|\b(jam kerja|working hours)\b/;

export function isConsentPrompt(label: string): boolean {
  return CONSENT.test(norm(label));
}

/** These labels have near neighbours whose answers cannot safely be transferred. */
function exactQuestionOnly(label: string): boolean {
  return [CONSENT, THIRD_PARTY, THIRD_PARTY_ID, REFERRAL, AUTH, SPONSOR, GRAD, GPA, SCORE, CREDIT, ENROLLMENT, PAY, TIMING].some(pattern => pattern.test(label));
}

function negativeQuestion(raw: string): boolean {
  // An English eligibility lead-in is not the main question and Indonesian "No." commonly abbreviates nomor.
  return NEG.test(norm(raw.replace(/^\s*if[^,]+,\s*/i, "").replace(/\bno\.?\s+(?=(hp|handphone|whatsapp|phone|telepon|telp|ponsel|wa)\b)/ig, "nomor ")));
}

function sameQuestion(a: string, b: string): boolean {
  const left = norm(a), right = norm(b);
  if (left === right) return !PAY.test(left) || samePayScope(a, b);
  if (negativeQuestion(a) !== negativeQuestion(b)) return false;
  return !exactQuestionOnly(left) && !exactQuestionOnly(right);
}

/** Pick the option matching a yes/no answer ("Yes", "I am authorized...", "No, I will not require..."). */
export function yesNoOption(options: string[], yes: boolean): string | undefined {
  const n = options.map(norm);
  const bare = n.findIndex(o => (yes ? /^(yes|ya|iya)$/ : /^(no|tidak|bukan|belum)$/).test(o));
  if (bare >= 0) return options[bare];
  const leads = options.filter((_, i) => !DECLINE.test(n[i]) && !UNCERTAIN.test(n[i]) && (yes ? YES : NO).test(n[i]));
  if (leads.length) return leads.length === 1 ? leads[0] : undefined;
  const statement = /\b(authori[sz]ed|permitted|eligible|enrolled|enrollment|sponsorship|protected veteran|agree|consent|diizinkan|berhak|terdaftar|setuju)\b/;
  const cands = options.filter((_, i) => statement.test(n[i]) && !DECLINE.test(n[i]) && !UNCERTAIN.test(n[i]) && NEG.test(n[i]) !== yes);
  return cands.length === 1 ? cands[0] : undefined;
}

/** Closest option for a free-text value; undefined when nothing is close (never a random pick). `strict` also refuses a tie. */
export function bestOption(options: string[], value: string, strict = false): string | undefined {
  const v = norm(value);
  if (!v) return undefined;
  if (/^(yes|y|true|ya|iya)$/.test(v)) return yesNoOption(options, true);
  if (/^(no|n|false|tidak|bukan|belum)$/.test(v)) return yesNoOption(options, false);
  let best: string | undefined, score = 0.5, tie = false;
  for (const o of options) {
    const no = norm(o);
    let s = similarity(o, value);
    if (no && (no.startsWith(v) || v.startsWith(no))) s = Math.max(s, 0.85);
    if (s > score) { best = o; score = s; tie = false; } else if (best && s === score) tie = true;
  }
  return strict && tie ? undefined : best;
}

/** The option that reads exactly like the value (case and punctuation aside), for lists where a near miss is a different answer. */
export function exactOption(options: string[], value: string): string | undefined {
  const v = norm(value);
  return v ? options.find(o => norm(o) === v) : undefined;
}

/**
 * The option(s) a multi-select answer names. An answer equal to one option picks only that option, even when the
 * option itself contains commas. A list ("Career Growth, Compensation") picks each entry. When any option contains a
 * separator the answer cannot be split safely: it must be made of whole options (and "and"/"or") to pick them;
 * otherwise it picks the one option it is clearly a rewording of, or nothing.
 */
export function pickOptions(options: string[], raw: string): string[] {
  const n = norm(raw);
  const exact = options.find(o => norm(o) === n);
  if (exact) return [exact];
  if (!options.some(o => /[,;|]/.test(o))) {
    return [...new Set(raw.split(/\s*[,;|]\s*/).map(p => bestOption(options, p)).filter((p): p is string => !!p))];
  }
  let hay = ` ${n} `;
  const found: Array<[number, string]> = [];
  for (const o of [...options].sort((a, b) => norm(b).length - norm(a).length)) {
    const no = ` ${norm(o)} `;
    const at = no.trim() ? hay.indexOf(no) : -1;
    if (at < 0) continue;
    found.push([at, o]);
    hay = hay.slice(0, at) + " ".repeat(no.length) + hay.slice(at + no.length);
  }
  if (found.length && !hay.replace(/\b(and|or)\b/g, " ").trim()) return found.sort((a, b) => a[0] - b[0]).map(([, o]) => o);
  const reworded = bestOption(options, raw, true);
  return reworded ? [reworded] : [];
}

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
/** Full state names; Georgia is left out because it is also a country. */
const STATE_NAMES = new Set(Object.values(US_STATES).filter(n => n !== "Georgia"));

/**
 * Closest place suggestion for a location like "Brooklyn, NY". US state codes are expanded so
 * "Brooklyn, New York, United States" wins and "Brooklyn, New South Wales" does not.
 * Needs 3 shared tokens (city + region/country); undefined rather than a wrong city.
 */
export function bestPlace(options: string[], value: string): string | undefined {
  const direct = bestOption(options, value);
  if (direct) return direct;
  const code = value.split(",").map(p => p.trim().toUpperCase()).find(p => US_STATES[p]);
  const state = code && US_STATES[code];
  const want = tokens([value, state ?? "", state ? "United States USA" : ""].join(" "));
  let best: string | undefined, score = Math.min(3, want.size) - 1;
  for (const o of options) {
    const t = tokens(o);
    if (state && !norm(o).includes(norm(state)) && !t.has(code!.toLowerCase())) continue;
    let hit = 0;
    for (const w of want) if (t.has(w)) hit++;
    if (hit > score) { best = o; score = hit; }
  }
  return best;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTHS_ID = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
const NO_DATE_GUESS = /\b(birth|born|lahir|completed|held|exam|test date|date.*(test|certificate)|tanggal.*(tes|ujian|sertifikat))\b/;
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30 };

/** Local YYYY-MM-DD (toISOString is UTC and can land a day off). */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** A real calendar day, or undefined (Feb 30 is not one). */
const day = (y: number, m: number, d: number) => {
  const t = new Date(y, m - 1, d);
  return t.getMonth() === m - 1 && t.getDate() === d ? ymd(t) : undefined;
};

/**
 * A start-date answer as YYYY-MM-DD for a date field, or undefined when it names no date (the question then goes back
 * to the user). Takes a date (2026-11-04, 11/04/2026, Nov 4 2026, November 4) or a span from today ("1-2 weeks",
 * "two weeks' notice", "a month", "immediately"): a span counts its upper bound, and a start on a weekend moves to the Monday.
 */
export function toDate(raw: string, today = new Date()): string | undefined {
  const s = raw.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return day(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return day(+m[3], +m[1], +m[2]);
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(s);
  const month = m ? MONTHS.findIndex(n => n.startsWith(m![1])) + 1 : 0;
  if (m && month) {
    if (m[3]) return day(+m[3], month, +m[2]);
    const next = day(today.getFullYear(), month, +m[2]);
    return next && next < ymd(today) ? day(today.getFullYear() + 1, month, +m[2]) : next;
  }
  let days: number | undefined;
  if (/^(immediately|asap|as soon as possible|right away|now|today)$/.test(s)) days = 0;
  m = /^(?:(?:in|within|about|around|approximately|roughly) )?(\d+|a|an|one|two|three|four|five|six)(?: ?(?:-|–|to|or) ?(\d+|two|three|four|five|six))? ?(day|week|month)s?['’]?(?: notice)?$/.exec(s);
  if (m) days = (COUNT[m[2] ?? m[1]] ?? +(m[2] ?? m[1])) * UNIT_DAYS[m[3]];
  if (days === undefined) return undefined;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  start.setDate(start.getDate() + (start.getDay() === 6 ? 2 : start.getDay() === 0 ? 1 : 0));
  return ymd(start);
}

function declineOption(options?: string[]): string | undefined {
  return options?.find(o => DECLINE.test(norm(o)));
}

function monthNumber(raw: string): number | undefined {
  const s = norm(raw);
  if (/^(0?[1-9]|1[0-2])$/.test(s)) return +s;
  for (const names of [MONTHS, MONTHS_ID]) {
    const at = names.findIndex(n => s === n || (s.length >= 3 && n.startsWith(s)));
    if (at >= 0) return at + 1;
  }
  return undefined;
}

function monthDate(raw: string): string | undefined {
  const text = raw.trim().replace(/\./g, "");
  const yearFirst = /^(\d{4})[-/](\d{1,2})$/.exec(text);
  const monthFirst = /^([\p{L}\d]{1,12})[\s/-]+(\d{4})$/u.exec(text);
  const year = yearFirst?.[1] ?? monthFirst?.[2];
  const month = monthNumber(yearFirst?.[2] ?? monthFirst?.[1] ?? "");
  return year && month ? `${year}-${String(month).padStart(2, "0")}` : undefined;
}

/** A date tied to an academic event requires a sourced year, month and day. */
function preciseDate(raw: string, dayFirst = false): string | undefined {
  const id = /^(\d{1,2})[ -]([\p{L}]{3,12})\.?[ ,]+(\d{4})$/u.exec(raw.trim());
  if (id) {
    const m = monthNumber(id[2]);
    return m ? day(+id[3], m, +id[1]) : undefined;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (slash && dayFirst) return day(+slash[3], +slash[2], +slash[1]);
  return /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4}|[a-z]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4})$/i.test(raw.trim()) ? toDate(raw) : undefined;
}

function payScope(raw: string) {
  const label = norm(raw);
  const currencies = [
    /\b(idr|rupiah|rp)\b/i.test(label) || /\brp\s*\d/i.test(raw) ? "IDR" : "",
    /\b(usd|us dollar|us dollars)\b/.test(label) || /US\$/i.test(raw) ? "USD" : "",
    /\b(sgd|singapore dollar|singapore dollars)\b/.test(label) || /S\$/i.test(raw) ? "SGD" : "",
    /\b(eur|euro|euros)\b/.test(label) || raw.includes("€") ? "EUR" : "",
    /\b(gbp|pounds sterling)\b/.test(label) || raw.includes("£") ? "GBP" : "",
  ].filter(Boolean);
  const periods = [
    /\b(monthly|bulan(?:an)?|per month|per mo)\b/.test(label) || /\/mo(?:nth)?\b/i.test(raw) ? "month" : "",
    /\b(annual(?:ly)?|yearly|tahun(?:an)?|per year|per annum|per yr)\b/.test(label) || /\/y(?:ea)?r\b/i.test(raw) ? "year" : "",
    /\b(hourly|per hour|per jam)\b/.test(label) || /\/(hr|hour)\b/i.test(raw) ? "hour" : "",
    /\b(weekly|per week|per minggu)\b/.test(label) || /\/(wk|week)\b/i.test(raw) ? "week" : "",
    /\b(daily|per day|per hari|harian)\b/.test(label) || /\/(d|day)\b/i.test(raw) ? "day" : "",
  ].filter(Boolean);
  return { currency: currencies.join("|") || (raw.includes("$") ? "$" : ""), period: periods.join("|") };
}

function samePayScope(a: string, b: string): boolean {
  const left = payScope(a), right = payScope(b);
  return left.currency === right.currency && left.period === right.period;
}

function numericPay(raw: string): string | undefined {
  const text = raw.trim().replace(/^(USD|SGD|IDR|Rp|EUR|GBP|US\$|S\$|\$|€|£)\s*/i, "");
  const m = /^(\d+(?:\.\d+)?)\s*(?:(?:\/|(?:per\s+))\s*(?:mo(?:nth)?|bulan|y(?:ea)?r|tahun|h(?:ou)?r|jam|w(?:ee)?k|minggu|day|hari))?$/i.exec(text);
  return m?.[1];
}

/** Fit a raw answer to the field: map onto an option when the field has options. */
function fit(field: FormField, raw: string | boolean | undefined): string | undefined {
  if (raw === undefined || raw === "") return undefined;
  const label = norm(field.label);
  if (field.type === "date") {
    if (typeof raw !== "string") return undefined;
    const dayFirst = /\b(tanggal|dd mm yyyy)\b/.test(label);
    if (field.datePrecision === "month") return monthDate(raw) ?? preciseDate(raw, dayFirst)?.slice(0, 7);
    return (GRAD.test(label) || NO_DATE_GUESS.test(label)) ? preciseDate(raw, dayFirst) : toDate(raw);
  }
  if (typeof raw === "string" && PAY.test(label)) {
    const requested = payScope(field.label), offered = payScope(raw);
    if ((requested.period && offered.period && requested.period !== offered.period)
      || (requested.currency && offered.currency && requested.currency !== offered.currency)) return undefined;
    if (field.type === "number") return numericPay(raw);
    if (field.options?.length) return exactOption(field.options, raw) ?? exactOption(field.options, numericPay(raw) ?? "");
  }
  if (typeof raw === "string" && field.type === "number") {
    if (!/^-?\d+(?:[.,]\d+)?$/.test(raw.trim())) return undefined;
    return raw.trim().replace(",", ".");
  }
  const opts = field.options;
  if (opts?.length && typeof raw === "string" && PHONE_CODE.test(label)) {
    const exact = exactOption(opts, raw);
    if (exact) return exact;
    const matched = opts.filter(option => dialCodeIn(option) === raw.trim());
    return matched.length === 1 ? matched[0] : undefined;
  }
  if (field.type === "checkbox" && (opts?.length ?? 0) <= 1) {
    const checked = raw === true || (typeof raw === "string" && /^(yes|y|ya|iya|true|1|checked|agree|i agree|setuju|saya setuju)$/i.test(raw.trim()));
    const unchecked = raw === false || (typeof raw === "string" && /^(no|n|tidak|false|0|unchecked|disagree|i disagree|tidak setuju|saya tidak setuju)$/i.test(raw.trim()));
    if (unchecked && isConsentPrompt(field.label)) return "No";
    return checked ? "Yes" : undefined;
  }
  if (typeof raw === "boolean") return opts?.length ? yesNoOption(opts, raw) : raw ? "Yes" : "No";
  if (!opts?.length) return raw;
  if (field.type === "checkbox" && opts.length > 1) {
    const picks = pickOptions(opts, raw);
    return picks.length ? picks.join(", ") : undefined;
  }
  return bestOption(opts, raw);
}

/**
 * Infer the jurisdiction ("SG", "ID", or "US") of a work-authorization or sponsorship question from its label first,
 * falling back to the job's location. Returns undefined when no jurisdiction can be determined.
 */
export function inferJurisdiction(label: string, job?: MapContext["job"]): "ID" | "SG" | "US" | undefined {
  const normalized = norm(label);
  const named = jurisdictions(label);
  const other = OTHER_COUNTRY.test(normalized) || /\b(?:work|bekerja|sponsorship|visa|authorization|izin kerja) (?:in|di) (?:the )?(?:indonesia|singapore|singapura|united states|amerika serikat) (?:and|or|dan|atau)\b/.test(normalized);
  if (named.length || other) return named.length === 1 && !other ? named[0] : undefined;
  // An explicit work location that this mapper does not recognize never inherits the posting's location.
  if (NAMED_WORK_LOCATION.test(normalized)) return undefined;

  const loc = job?.location ?? "";
  const local = jurisdictions(loc);
  if (local.length || OTHER_COUNTRY.test(norm(loc))) return local.length === 1 && !OTHER_COUNTRY.test(norm(loc)) ? local[0] : undefined;
  if (loc.trim() === "ID") return "ID";
  if (loc.split(",").some(part => {
    const t = part.trim();
    return Boolean(US_STATES[t.toUpperCase()]) || STATE_NAMES.has(t);
  })) return "US";
  return undefined;
}

const NAMED_WORK_LOCATION = /\b(?:work|bekerja|sponsorship|visa|authori[sz]ation|izin kerja) (?:in|di) (?!the country(?: (?:where|for|you|in which|of)\b|$)|your country of residence\b|negara (tempat |domisili\b)|this (country|role)\b|our (team|company)\b)/;
const OTHER_COUNTRY = /\b(canada|united kingdom|uk|england|australia|australian|new zealand|malaysia|malaysian|thailand|thai|vietnam|viet nam|philippines|filipina|brunei|cambodia|kamboja|laos|myanmar|timor leste|japan|jepang|china|tiongkok|india|hong kong|taiwan|south korea|korea selatan|germany|jerman|france|prancis|netherlands|belanda|europe|eropa|united arab emirates)\b/;
function jurisdictions(raw: string): Array<"ID" | "SG" | "US"> {
  const labels: Array<"ID" | "SG" | "US"> = [];
  if (/\b(singapore|singaporean|singapura|employment pass)\b/i.test(raw) || /\bSG\b/.test(raw)) labels.push("SG");
  if (/\b(indonesia|indonesian|jakarta|bandung|surabaya|yogyakarta|bali|tangerang|bekasi|depok|bogor|medan|semarang|makassar|kitas|kitap|wni)\b/i.test(raw)) labels.push("ID");
  if (/\b(united states|amerika serikat|usa|h-?1b|green card|us citizen|new york city|nyc)\b/i.test(raw) || /\bU\.?S\.?(?:A\.?)?\b/.test(raw)) labels.push("US");
  return labels;
}

function countryFrom(p: Profile): string | undefined {
  if (/\b(usa|united states|us)\b/i.test(p.location ?? "")) return "United States";
  const last = (p.location ?? "").split(",").map(s => s.trim()).pop();
  // A US postal state and matching numbering plan together distinguish a state code from, e.g., Germany's DE.
  const phoneDigits = (p.phone ?? "").replace(/\D/g, "");
  const usPhone = /^(?:1)?\d{10}$/.test(phoneDigits);
  const stateCode = !!last && usPhone && !!US_STATES[last.toUpperCase()];
  if (stateCode || (last && STATE_NAMES.has(last))) return "United States";
  return last && last.length > 3 ? last : undefined;
}

const STUDENT_STATUS = /^(?:(are|apakah) (you |anda )?)?(?:(?:currently |an? )*(?:enrolled (?:as an? |in (?:a |an )?)?(?:undergraduate(?: student)?|college or university)|active (?:undergraduate )?student|undergraduate student)|(?:masih |berstatus )*mahasiswa(?: s1)? aktif(?: s1)?)$/;
const STUDENT_CATEGORY = /^(?:what is your |apa )?(?:current student status|student status|status (?:mahasiswa|akademik|perkuliahan))(?: anda)?$/;
const SCHOOL = /^(school|college|university|universitas|perguruan tinggi|universitas perguruan tinggi|nama (universitas|perguruan tinggi|kampus)|asal (institusi universitas|institusi|universitas)|(?:if yes )?what is the name of (the|your) (college or university|university|school)|what (?:university|college) are you (?:currently )?attending|di universitas mana anda sedang kuliah)$/;
const MAJOR = /^(discipline|major(?: subjects of study)?|field of study|jurusan|program studi(?: jurusan)?|apa program studi anda saat ini|what is your (major(?: or field of study)?|field of study))$/;
const GPA_SCALE = /\b(gpa scale|grade scale|skala ipk|gpa grading scale|maximum gpa|ipk maksimum|gpa denominator)\b|\b(skala|scale)\b.*\b(gpa|ipk|grade point)\b/;
const GPA_VALUE = /^(?:(?:what is your|berapa|your|nilai) )?(?:(?:current|cumulative|latest|overall|annual) )?(?:gpa|ipk|grade point average|indeks prestasi kumulatif)(?: ipk)?(?: (?:terakhir|saat ini))?$/;
const TOEFL_VALUE = /^(?:(?:what is your|please provide your|berapa|tuliskan|masukkan) )?(?:(?:current|latest|most recent|overall|total|hasil|nilai|skor) )*(?:toefl itp|toefl level 1)(?: (?:level 1|score|total|terakhir|anda))*$/;
const PHONE_CODE = /\b(phone country code|country code phone|calling code|dial(?:ing)? code|international dialling code|kode (telepon|negara ponsel|negara telepon))\b/;

/** Narrow aliases draw only from configured answers that have the same question meaning. */
function firstAnswer(p: Profile, labels: string[]): string | undefined {
  return labels.map(label => lookup(p.savedAnswers, label, 1)).find(Boolean);
}

function activeStudentAnswer(p: Profile, locale: "id" | "en"): string | undefined {
  const en = "Are you currently enrolled as an undergraduate student?";
  const id = "Apakah Anda berstatus mahasiswa aktif S1?";
  return firstAnswer(p, locale === "en" ? [en, id] : [id, en]);
}

function academicDate(field: FormField, p: Profile, r?: Resume): string | undefined {
  const label = norm(field.label), edu = p.education?.[0];
  const knownMonth = firstAnswer(p, ["Expected Graduation Month", "Perkiraan bulan kelulusan"]);
  const knownYear = edu?.endYear ? String(edu.endYear) : firstAnswer(p, ["Expected Graduation Year", "Pada tahun berapa Anda diperkirakan lulus?"]);
  const resumeEnd = r?.education?.find(e => edu?.school && norm(e.school) === norm(edu.school))?.end;
  const date = firstAnswer(p, ["Expected Graduation Date", "Please provide your expected graduation month and year.", "Sebutkan bulan dan tahun perkiraan kelulusan Anda."]);
  const pair = [date, resumeEnd, knownMonth && knownYear ? `${knownMonth} ${knownYear}` : undefined]
    .filter((value): value is string => !!value).map(value => monthDate(value) ?? preciseDate(value)?.slice(0, 7))
    .find(value => value && (!knownYear || value.startsWith(`${knownYear}-`)));
  const year = knownYear ?? pair?.slice(0, 4);
  const month = monthNumber(pair?.slice(5) ?? knownMonth ?? "");
  const combined = /\b(month and year|year and month|bulan dan tahun|tahun dan bulan|month year|bulan tahun)\b/.test(label);
  const onlyYear = !combined && /\b(year|tahun)\b/.test(label);
  const onlyMonth = !combined && /\b(month|bulan)\b/.test(label);
  if (field.type === "date") {
    if (field.datePrecision === "month") return pair;
    return [date, resumeEnd].filter((v): v is string => !!v).map(v => preciseDate(v)).find(v => v && (!year || v.startsWith(`${year}-`)));
  }
  if (onlyYear) return year;
  if (/\b(day|dd|tanggal (lengkap|pasti)|hari)\b/.test(label)) return [date, resumeEnd].filter((v): v is string => !!v).map(v => preciseDate(v)).find(Boolean);
  if (!month) return undefined;
  const isId = /\b(lulus|kelulusan|bulan|tahun)\b/.test(label);
  const monthName = (isId ? MONTHS_ID : MONTHS)[month - 1];
  const titleMonth = monthName[0].toUpperCase() + monthName.slice(1);
  if (onlyMonth) return field.options?.find(o => monthNumber(o) === month) ?? (field.type === "number" ? String(month) : titleMonth);
  if (!year) return undefined;
  const combinedOption = field.options?.find(o => monthDate(o) === pair);
  if (field.options?.length) return combinedOption;
  if (/mm\s*\/\s*yyyy/i.test(field.label)) return `${String(month).padStart(2, "0")}/${year}`;
  if (/\b(?:mmm|[A-Za-z]{3})\s+20\d{2}\b/i.test(field.label)) return `${titleMonth.slice(0, 3)} ${year}`;
  return `${titleMonth} ${year}`;
}

function dialCode(phone: string | undefined, options?: string[]): string | undefined {
  const n = phone?.trim();
  if (!n) return undefined;
  const code = /^\+(\d{1,3})\s+\d/.exec(n)?.[1];
  if (code) return `+${code}`;
  if (!options?.length) return undefined;
  const digits = n.replace(/[\s()-]/g, "");
  const codes = new Set(options.flatMap(option => {
    const prefix = dialCodeIn(option);
    return prefix && digits.startsWith(prefix) ? [prefix] : [];
  }));
  return codes.size === 1 ? [...codes][0] : undefined;
}

const dialCodeIn = (label: string): string | undefined => /\+\d{1,3}(?!\d)/.exec(label)?.[0];

function expectedPay(label: string, raw?: string): string | undefined {
  if (!raw) return undefined;
  const ask = payScope(label), value = payScope(raw);
  // A generic pay field still accepts the user's general expectation. An explicitly scoped field needs matching data.
  if ((ask.period && ask.period !== value.period) || (ask.currency && ask.currency !== value.currency)) return undefined;
  return raw;
}

/** Profile-derived value for a label. Booleans mean a yes/no answer. */
function fromProfile(field: FormField, ctx: MapContext): string | boolean | undefined {
  const p = ctx.profile;
  const L = norm(field.label);
  const job = ctx.resume?.experience?.[0];
  if (!p) return undefined;
  if (CONSENT.test(L) || THIRD_PARTY.test(L) || THIRD_PARTY_ID.test(L) || REFERRAL.test(L) || CREDIT.test(L) || negativeQuestion(field.label)) return undefined;
  // A long free-text question that only mentions a profile field is asking something else.
  const prose = (field.type === "text" || field.type === "textarea") && L.split(" ").length > 6;
  const essay = /^(?:(please )?(?:tell|explain|describe|discuss|list|detail)|(?:ceritakan|jelaskan|uraikan))\b/.test(L);
  if (!essay && /\b(notice period|masa pemberitahuan)\b/.test(L) && !/\b(affected|impact|previous|changed|buyout|waive)\b/.test(L)) return p.noticePeriod;
  if (TIMING.test(L)) return undefined;
  if (!prose && /\b(cover letter|surat lamaran)\b/.test(L)) return ctx.coverLetter;
  if (/\bpronoun/.test(L)) return p.pronouns;
  if (!prose && /\b((first|given) name|nama depan)\b|^preferred (first )?name\b/.test(L)) return p.firstName;
  if (!prose && /\b((last|family) name|surname|nama belakang|nama keluarga)\b/.test(L)) return p.lastName;
  if ((!prose && /^(full |legal |your )?name$|^nama$|\b(full name|legal name|nama lengkap)\b/.test(L))
    || /^full legal name as per identity doc(?:ument)?$/.test(L)) return `${p.firstName} ${p.lastName}`;
  if (!prose && /\b(e ?mail|surel)\b/.test(L)) return p.email;
  if (!essay && PHONE_CODE.test(L)) return dialCode(p.phone, field.options);
  if (!prose && /\b(phone|mobile|cell|telepon|ponsel|whatsapp|handphone|(?:nomor|no) (hp|wa|telp))\b/.test(L) && !/\b(country|kode negara)\b/.test(L)) return p.phone;
  if (/^(phone|mobile) (number )?(including|with) country code$/.test(L)) return p.phone;
  if (/\blinkedin\b/.test(L)) return p.linkedin;
  if (/\bgithub\b/.test(L)) return p.github;
  if (!prose && /\b(website|portfolio|personal site|blog)\b/.test(L)) return p.website;
  const jurisdiction = inferJurisdiction(field.label, ctx.job);
  const legacyUS = !ctx.job?.location && !OTHER_COUNTRY.test(L) && !jurisdictions(field.label).length && !NAMED_WORK_LOCATION.test(L)
    && (!p.location || countryFrom(p) === "United States");
  if (SPONSOR.test(L) && /\b(require|need|requires|needs|memerlukan|membutuhkan|butuh|requirement|sponsorship required|sponsorship needed)\b/.test(L)) {
    if (jurisdiction === "SG") return p.sponsorshipByCountry?.SG;
    if (jurisdiction === "ID") return p.sponsorshipByCountry?.ID;
    if (jurisdiction === "US" || legacyUS) return p.sponsorshipByCountry?.US ?? p.needsSponsorship;
    return undefined;
  }
  if (AUTH.test(L) && !essay && !/\b(expir\w*|type|document|number|proof|nomor|berlaku|jenis|bukti|citizen|citizenship|nationality)\b/.test(L)) {
    if (jurisdiction === "SG") return p.workAuthByCountry?.SG;
    if (jurisdiction === "ID") return p.workAuthByCountry?.ID;
    if (jurisdiction === "US" || legacyUS) return p.workAuthByCountry?.US ?? p.workAuthorizedUS;
    return undefined;
  }
  if (SPONSOR.test(L) || AUTH.test(L)) return undefined;
  if (/relocat/.test(L)) return p.willingToRelocate;
  if (/^country$|\bcountry\b.*\b(reside|residence|based|located|live)\b|\b(reside|residence|based|located|live)\b.*\bcountry\b|\bnegara (domisili|tempat tinggal)\b/.test(L)) return countryFrom(p);
  if (/^location city$|^city$|^kota(?: kabupaten)?$|^kabupaten kota$|^(what|which) city (?:do you live in|are you based in)$/.test(L)) {
    return field.type === "combobox" ? p.location : p.location?.split(",")[0].trim();
  }
  if (/where (are |do )?you (currently )?(located|based|live)|currently located/.test(L)) {
    return field.options?.length ? exactOption(field.options, p.location ?? "") ?? exactOption(field.options, countryFrom(p) ?? "") : p.location;
  }
  if (/^where do you plan on working from for payroll tax purposes$/.test(L)) {
    const homeJurisdiction = p.location && inferJurisdiction("", { location: p.location, remote: false });
    return homeJurisdiction && homeJurisdiction === jurisdiction ? p.location : undefined;
  }
  if (/city and state/.test(L)) return p.location;
  if (/\b(address|alamat)\b/.test(L) && !/\b(location|domisili|residence|city|kota)\b/.test(L)) return undefined;
  if (!prose && /\b(location|city|address|domisili|kota|alamat)\b/.test(L)) return p.location;
  if (!prose && /\b(current (company|employer)|company name|employer)\b|^company$|^org$/.test(L)) return job?.company;
  if (!prose && /\b(current (job )?title|job title|current role|current position)\b/.test(L)) return job?.title;
  if (PAY.test(L)) return !essay && /\b(expect\w*|requirement\w*|desired|target|harapan|harapkan|ekspektasi|kisaran|diharapkan)\b/.test(L) ? expectedPay(field.label, p.salaryExpectation) : undefined;
  const edu = p.education?.[0];
  const academic = p.academicAvailability;
  // A school, degree or discipline must match an offered choice exactly.
  const listed = (v?: string) => (v && field.options?.length ? exactOption(field.options, v) : v);
  if (STUDENT_STATUS.test(L)) return activeStudentAnswer(p, /\b(mahasiswa|anda)\b/.test(L) ? "id" : "en");
  if (STUDENT_CATEGORY.test(L)) {
    if (!YES.test(norm(activeStudentAnswer(p, "en") ?? ""))) return undefined;
    const isId = /\b(mahasiswa|akademik|perkuliahan)\b/.test(L);
    const idOptions = ["Mahasiswa Aktif S1", "Mahasiswa Aktif", "Sedang Kuliah"];
    const enOptions = ["Active Undergraduate Student", "Active Student", "Currently Enrolled"];
    const choices = isId ? [...idOptions, ...enOptions] : [...enOptions, ...idOptions];
    const semester = /\bsemester\s+(\d+)\b/i.exec(academic?.yearOfStudy ?? "")?.[1];
    const status = choices[0] + (semester ? ` Semester ${semester}` : "");
    return field.options?.length ? [status, ...choices].map(listed).find(Boolean) : status;
  }
  if (SCHOOL.test(L)) {
    if (L.startsWith("if yes") && !YES.test(norm(firstAnswer(p, ["Are you currently enrolled in a College or University", "Are you currently enrolled as an undergraduate student?", "Apakah Anda berstatus mahasiswa aktif S1?"]) ?? ""))) return undefined;
    return listed(edu?.school);
  }
  if (L === "degree" || (!prose && /\b((jenjang |tingkat )?pendidikan terakhir|jenjang pendidikan|tingkat pendidikan)\b/.test(L))) return listed(edu?.degree);
  if (MAJOR.test(L)) {
    if (/\b(jurusan|program studi)\b/.test(L)) {
      const translated = firstAnswer(p, ["Apa program studi Anda saat ini?", "Jurusan", "Program Studi"]);
      return listed(translated ?? edu?.discipline);
    }
    return listed(edu?.discipline);
  }
  if (L === "start date year") return edu?.startYear ? String(edu.startYear) : undefined;
  if (L === "angkatan" || /^(tahun masuk|enrol(?:l)?ment year|admission year)$/.test(L)) return edu?.startYear ? String(edu.startYear) : undefined;
  if (GRAD.test(L)) return !essay || /^(please )?(provide|sebutkan)\b/.test(L) ? academicDate(field, p, ctx.resume) : undefined;
  if (GPA.test(L)) {
    if (!essay && GPA_SCALE.test(L)) return academic?.gpaScale;
    return GPA_VALUE.test(L) ? academic?.gpa : undefined;
  }
  if (/^(?:(what|which) semester (?:are you (?:currently )?in|are you currently enrolled in)|(?:current )?semester(?: saat ini| sekarang)?|saat ini anda berada di semester berapa|semester berapa(?: saat ini)?)$/.test(L)) {
    return /\bsemester\s+(\d+)\b/i.exec(academic?.yearOfStudy ?? "")?.[1];
  }
  if (/^(?:what is your )?(?:current )?year of study$|^anda sedang menempuh tahun kuliah ke berapa$/.test(L)) {
    const year = /\byear\s+(\d+)\b/i.exec(academic?.yearOfStudy ?? "")?.[1];
    return year && (field.type === "number" ? year : /^anda\b/.test(L) ? `Tahun ${year}` : `Year ${year}`);
  }
  if (SCORE.test(L)) return TOEFL_VALUE.test(L) ? academic?.toeflItp : undefined;
  if (!essay && /\bwhen can you start\b|\bearliest .*start\b|\bstart date\b|\bavailable to start\b|\btanggal mulai\b|\bkapan (anda )?(bisa|dapat) mulai\b|^(availability|ketersediaan( (untuk )?mulai( bekerja)?)?)$/.test(L)) {
    const localized = /\b(kapan|ketersediaan|tanggal mulai)\b/.test(L) ? firstAnswer(p, ["Kapan Anda dapat mulai magang?"]) : undefined;
    return localized ?? academic?.earliestStartNote ?? p.noticePeriod;
  }
  return undefined;
}

const EEO: Array<[RegExp, keyof NonNullable<Profile["eeo"]>]> = [
  [/hispanic|latin[oax]/, "hispanic"],
  [/transgender/, "transgender"],
  [/sexual orientation|lgbt/, "orientation"],
  [/\bgender\b|\bsex\b/, "gender"],
  [/\brac(e|ial)\b|ethnic/, "race"],
  [/veteran/, "veteran"],
  [/disabilit/, "disability"],
];

/** Value for one field, or undefined when the agent must answer it. */
export function suggest(field: FormField, ctx: MapContext): Suggestion | undefined {
  const L = norm(field.label);
  if (field.type === "file") {
    if (THIRD_PARTY.test(L) || THIRD_PARTY_ID.test(L) || CONSENT.test(L)) return undefined;
    if (/cover|\bsurat lamaran\b/.test(L)) return ctx.files.cover ? { value: ctx.files.cover, source: "pack" } : undefined;
    if (/resume|\b(cv|daftar riwayat hidup)\b/.test(L)) return ctx.files.resume ? { value: ctx.files.resume, source: "pack" } : undefined;
    return undefined;
  }
  const direct = fit(field, ctx.answers[field.key] ?? lookup(ctx.answers, field.label));
  if (direct) return { value: direct, source: "pack" };
  if (CONSENT.test(L) || REFERRAL.test(L)) return undefined;

  const eeo = EEO.find(([re]) => re.test(L));
  if (eeo && !/pronoun/.test(L)) {
    const own = ctx.profile?.eeo?.[eeo[1]]?.split("|").map(v => fit(field, v.trim())).find(Boolean);
    if (own) return { value: own, source: "profile" };
    const d = declineOption(field.options);
    return d ? { value: d, source: "default" } : undefined;
  }

  // A relocation or office question about a place is answered only by a profile or saved answer that names that place.
  const place = commitmentPlace(field.label, ctx.job);
  const prof = !place || names(ctx.profile?.location, place) ? fit(field, fromProfile(field, ctx)) : undefined;
  if (prof) return { value: prof, source: "profile" };

  const globalAuthorizationAnswer = (AUTH.test(L) || SPONSOR.test(L)) && !inferJurisdiction(field.label);
  const hit = globalAuthorizationAnswer ? undefined : lookupEntry(ctx.profile?.savedAnswers, field.label);
  const saved = hit && (!place || names(hit.join(" "), place)) ? fit(field, hit[1]) : undefined;
  if (saved) return { value: saved, source: "savedAnswer" };

  if (/\bpronoun/.test(L)) {
    const d = declineOption(field.options);
    if (d) return { value: d, source: "default" };
  }
  return undefined;
}
