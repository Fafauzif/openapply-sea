import { isIndonesiaLocation, searchJobs, type SearchGeography } from "./db.js";
import { loadProfile, loadResume } from "./profile.js";
import type { Job, JobFilters, MatchResult, Profile, Resume } from "./types.js";

const STOP = new Set(("a an and are as at be by for from has have in is it of on or our that the their this to we with you your will " +
  "can all any not but if more most other such than then them they who what when where which while about across into over per via " +
  "experience work working team teams role company years year strong ability skills including etc using use new help build building " +
  "looking join us job position candidate responsibilities requirements qualifications benefits equal opportunity employer").split(" "));

const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const tokens = (s: string) => (s.toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) ?? []).map(stem);
const sig = (s: string) => tokens(s).filter(t => !STOP.has(t) && t.length > 1);

/** Everything about the user that scoring needs, computed once per profile/resume object. */
interface Ctx {
  titles: string[][];           // tokenized target titles
  titlesInferred: boolean;
  keywords: Array<{ phrase: string; toks: string[] }>;   // explicit: targets.keywords + skills
  bulletTerms: string[];        // significant terms from resume bullets
  locations: string[];
  remoteOk: boolean;
  excludeOverseasOnsite: boolean;
  indonesiaOnly: boolean;
  seniority: number[];
  isInternTarget: boolean;
  targetsTechOrAudit: boolean;
  excludeCompanies: string[];
  excludeKeywords: string[];
  excludeTracks: Set<string>;
  tierCompanies: { tier1Consulting: string[]; tier1Mnc: string[]; tier2SeaTech: string[] };
  minSalary?: number;
}

/** Stored profiles may hold a bare string (or null) where a list belongs. */
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []);

function buildCtx(profile?: Profile, resume?: Resume): Ctx {
  const t = profile?.targets ?? {};
  const rawTitles = list(t.titles);
  let titles = rawTitles.map(sig).filter(x => x.length);
  const inferred = titles.length === 0 && !!resume;
  if (inferred) titles = (resume!.experience ?? []).slice(0, 2).map(e => sig(e.title)).filter(x => x.length);

  const explicit = new Set<string>();
  for (const k of [...list(t.keywords), ...list(resume?.skills)]) {
    const phrase = k.toLowerCase().replace(/\s*\(.*\)\s*/g, " ").trim();
    if (phrase && phrase.length < 40) explicit.add(phrase);
  }
  const keywords = [...explicit].map(phrase => ({ phrase, toks: tokens(phrase) })).filter(k => k.toks.length);

  const freq = new Map<string, number>();
  for (const e of resume?.experience ?? []) for (const b of e.bullets ?? []) for (const w of sig(b)) {
    if (!/^\d/.test(w) && w.length > 3) freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const known = new Set(keywords.flatMap(k => k.toks));
  const bulletTerms = [...freq].filter(([w]) => !known.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([w]) => w);

  let locations = list(t.locations).map(l => l.toLowerCase());
  if (!locations.length && profile?.location) locations = [profile.location.split(",")[0].trim().toLowerCase()];
  const rawSeniority = list(t.seniority);
  const tc = t.tierCompanies;
  return {
    titles, titlesInferred: inferred, keywords, bulletTerms, locations,
    remoteOk: t.remoteOk ?? true,
    excludeOverseasOnsite: !!t.excludeOverseasOnsite,
    indonesiaOnly: !!t.excludeOverseasOnsite && [...locations, profile?.location?.toLowerCase() ?? ""].some(isIndonesiaLocation),
    seniority: rawSeniority.map(levelOf).filter((n): n is number => n !== undefined),
    isInternTarget: rawSeniority.some(s => levelOf(s) === 0),
    targetsTechOrAudit: rawTitles.some(title => TECH_OR_AUDIT_RE.test(title)),
    excludeCompanies: list(t.excludeCompanies).map(c => c.toLowerCase()),
    excludeKeywords: list(t.excludeKeywords).map(c => c.toLowerCase()),
    excludeTracks: new Set(list(t.excludeTracks).map(x => x.toLowerCase())),
    tierCompanies: {
      tier1Consulting: list(tc?.tier1Consulting).map(c => c.toLowerCase()),
      tier1Mnc: list(tc?.tier1Mnc).map(c => c.toLowerCase()),
      tier2SeaTech: list(tc?.tier2SeaTech).map(c => c.toLowerCase()),
    },
    minSalary: t.minSalary,
  };
}

let last: { profile?: Profile; resume?: Resume; ctx: Ctx } | undefined;

/** listMatches scores thousands of jobs against the same profile; build the context once. */
function ctxFor(profile?: Profile, resume?: Resume): Ctx {
  if (!last || last.profile !== profile || last.resume !== resume) last = { profile, resume, ctx: buildCtx(profile, resume) };
  return last.ctx;
}

/** 0 intern/magang, 1 fresh grad/junior ... 5 director+. 2 is the default for an unmarked title. */
function levelOf(s: string): number | undefined {
  const x = s.toLowerCase();
  if (/\b(intern|internship|magang|kerja praktek|praktik kerja|student|trainee|apprentice|msib|kampus merdeka|studi independen|co[- ]?op)\b/.test(x)) return 0;
  if (/\b(fresh graduate|fresh grad|lulusan baru|junior|jr|entry|graduate|new grad|associate)\b/.test(x)) return 1;
  if (/\b(mid|mid-level|intermediate)\b/.test(x)) return 2;
  if (/\b(senior|sr)\b/.test(x)) return 3;
  if (/\b(staff|principal|lead|manager)\b/.test(x)) return 4;
  if (/\b(director|head|vp|vice president|chief|cto|ceo|coo)\b/.test(x)) return 5;
  return undefined;
}

const hasWord = (hay: string, needle: string) =>
  new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(hay);

const money = (n: number) => `$${Math.round(n / 1000)}k`;

const MT_RE = /\b(management trainee|mt program|odp|mdp|officer development program|management development program)\b/i;
const TECH_OR_AUDIT_RE = /\b(software engineer|frontend|backend|full[\s-]?stack|devops|sre|data engineer|machine learning|qa engineer|mobile engineer|audit|tax|assurance|accountant|accounting)\b/i;
const BUSINESS_RESCUE_RE = /\b(consulting|strategy|marketing|growth|business development|communications|sustainability|konsultan|konsultasi|strategi|pemasaran|pengembangan bisnis|komunikasi|keberlanjutan)\b/i;
const TIER1_ADJACENT_RE = /\b(bizops|business operations|chief of staff|ceo office|commercial|research|policy|corporate affairs|transformation|program|operasional bisnis|operasi bisnis|komersial|riset|penelitian|kebijakan|urusan korporat|transformasi)\b/i;

const TRACK_PRIORITY: ReadonlyArray<{ name: string; weight: number; re: RegExp }> = [
  { name: "Consulting / Strategy", weight: 18, re: /\b(consulting|konsultan|konsultasi|strategy|strategi|management consulting|business analyst|analis bisnis|corporate strategy|transformation|advisory|research analyst)\b/i },
  { name: "Marketing / Growth", weight: 14, re: /\b(marketing|pemasaran|growth|brand|campaign|digital marketing|content strategy)\b/i },
  { name: "Business Development", weight: 11, re: /\b(business development|pengembangan bisnis|partnerships?|kemitraan|commercial|go-to-market|gtm)\b/i },
  { name: "Communication / PR", weight: 9, re: /\b(communications?|komunikasi|public relations|hubungan masyarakat|humas|pr|public affairs|corporate affairs|media relations|editorial)\b/i },
  { name: "Sustainability / Impact", weight: 7, re: /\b(sustainability|keberlanjutan|esg|climate|impact|energy transition|renewable|sdg)\b/i },
];

export const careerTrack = (text: string) => TRACK_PRIORITY.find(track => track.re.test(text));

const APAC = /\b(apac|asia[-– ]pacific|asia pasifik|asia tenggara|southeast asia|south east asia|south[-–]east asia|sea|asean)\b/;
const SG_RE = /\b(singapore|singapura)\b/;
const WORLDWIDE = /\b(anywhere|worldwide|global|earth|seluruh dunia)\b/;
const WORLDWIDE_SCOPE = /\b(?:worldwide|globally|global|earth|seluruh dunia)\b|\banywhere(?:\s+in the world\b|(?=\s*(?:$|[)\]])))/;
const ASIA_WITHOUT_SCOPE = /\b(?:remote|anywhere|work(?:ing)?)\s*(?:[-–—:,(]|in|within|from)?\s*asia\b/;
const US = /\b(us|usa|united states|americas?|north america|amerika serikat)\b/;
const US_PLACE = /\b(new york|nyc|california|san francisco|los angeles|seattle|boston|chicago|texas|austin|florida|washington|colorado|massachusetts)\b/;
const ABROAD = /\b(uk|united kingdom|inggris|england|london|emea|europe|eropa|european|eu|cet|cest|gmt|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|italy|netherlands|amsterdam|ireland|dublin|poland|warsaw|sweden|stockholm|norway|denmark|finland|switzerland|zurich|austria|belgium|czech|romania|ukraine|israel|tel aviv|india|bangalore|bengaluru|hyderabad|pune|delhi|singapore|singapura|malaysia|kuala lumpur|thailand|bangkok|japan|tokyo|korea|seoul|china|hong kong|taiwan|philippines|manila|vietnam|cambodia|brunei|australia|sydney|melbourne|new zealand|papua new guinea|latam|latin america|brazil|argentina|mexico|colombia|chile|peru|canada|toronto|vancouver|montreal|africa|nigeria|kenya|egypt|south africa|dubai|uae|turkey|macedonia|serbia|croatia|greece|estonia|lithuania|latvia|bulgaria|hungary|pakistan|bangladesh|south asia|east asia|central asia|western asia|middle east)\b/;
const FOREIGN_CODE = /^(?:remote\s*[-–—:/,(]?\s*)?(?:sg|my|ph|th|vn|ca|au|nz|in|jp|de|fr)(?:\s+only)?\)?$/;
const REGION_LABEL = "u\\.?s\\.?a?|united states|north america|amerika serikat|uk|united kingdom|eu|emea|europe|eropa|canada|india|singapore|singapura|malaysia|australia|new zealand|japan|china|hong kong|philippines|apac|asia[- ]pacific|southeast asia|asean|sea|indonesia|idn?|worldwide|globally|global";
const TITLE_REMOTE_REGION = new RegExp(`\\bremote\\s*[-–—:,(]?\\s*((?:${REGION_LABEL})\\b[^)\\]\\n]*)`, "i");
const ONLY_REGION = new RegExp(`\\b((?:${REGION_LABEL})(?:(?:\\s*(?:[,/]|and\\b|or\\b|dan\\b|atau\\b)\\s*)(?:${REGION_LABEL}))*)\\s+only\\b`, "gi");
const REGION_REQUIREMENT = new RegExp(`\\b((?:${REGION_LABEL}))\\s+(?:work authori[sz]ation|citizenship|residenc[ey])\\s+(?:is\\s+)?required\\b`, "gi");
const HYBRID = /\b(hybrid|hibrida|on[- ]?site|work from office|wfo)\b/i;
const RESTRICTED_TO = /\b(?:must\s+(?:currently\s+)?(?:be\s+(?:based|located|eligible to work|authori[sz]ed to work)|live|reside)\s+(?:in|within)|(?:work|working|hire|hiring)\s+(?:remotely\s+)?(?:from\s+anywhere\s+)?(?:within|only in)|(?:open to|welcome every qualified)\s+(?:candidates?|applicants?)\s+(?:(?:currently\s+)?(?:based|located|residing|eligible to work|authori[sz]ed to work)\s+)?in|(?:only|exclusively)\s+(?:available\s+)?(?:to|in|for)|(?:wajib|harus)\s+(?:berdomisili|tinggal)\s+di)\s+([^.;!?\n]+)/gi;
const EXCLUDES_INDONESIA = /\b(?:excluding|excl\.?|except(?: for)?|outside|di luar|selain|kecuali)\s+(?:(?:candidates?|workers?|applicants?)\s+(?:in|from)\s+)?indonesia\b|\bindonesia\s+(?:is\s+)?(?:excluded|ineligible|tidak termasuk)\b/i;
const REMOTE_MODE = /\b(?:remote|wfh|work from home)\b/i;
const STATED_REMOTE = /\b(?:this|the)\s+(?:role|position|job)\s+(?:is\s+(?:fully\s+|100%\s+)?remote|can be (?:worked|performed) remotely)\b/i;
const STATED_SCOPE = /\b(?:perform(?:ed)?|work(?:ed)?|operat(?:e|ed))\s+(?:this\s+role\s+)?remotely\s+from\s+(?:anywhere\s+(?:in|within)\s+(?:the world|globally)\b|anywhere(?=[.!?\n]|$)|([^.;!?\n]+))/gi;
const HARD_REQUIREMENT = "citizens?(?:hip)?|permanent residents?|residents?|residenc[ey]|nationals?|work authori[sz]ation|right to work";
const ELIGIBILITY_COUNTRY = `${REGION_LABEL}|vietnam|thailand|switzerland|germany|france|singaporeans?|malaysians?|americans?|canadians?|australians?|indians?|filipinos?|british|swiss|dutch|french|germans?|vietnamese|thais?|indonesians?`;
const eligibilityPatterns = [
  new RegExp(`\\b(${ELIGIBILITY_COUNTRY})\\s+(?:${HARD_REQUIREMENT})\\s*(?:\\(?\\s*(?:only|required|mandatory)\\b|$)`, "gi"),
  new RegExp(`\\b(?:${HARD_REQUIREMENT})\\s+(?:of|in|from)\\s+(${ELIGIBILITY_COUNTRY})\\s+(?:only|required|mandatory)\\b`, "gi"),
  new RegExp(`\\b(?:only|must be\\s+(?:an?\\s+)?|exclusively)\\s*(${ELIGIBILITY_COUNTRY})(?:\\s+(?:${HARD_REQUIREMENT}))?\\s*(?:may apply|are eligible|\\)|$)`, "gi"),
];
const FOREIGN_NATIONALITY = /\b(?:singaporeans?|malaysians?|americans?|canadians?|australians?|indians?|filipinos?|british|swiss|dutch|french|germans?|vietnamese|thais?)\b/i;
const FOREIGN_EXCLUSION = /\b(?:excluding|excl\.?|except(?: for)?|selain|kecuali)\s+.*$/i;
const ONSITE_REQUIREMENT = /\b(?:must|wajib|required to)\s+(?:work|bekerja|attend|commute)\s+(?:on[- ]?site|in[- ]office|from the office|di kantor|in person)\s+(?:in\s+|at\s+|di\s+)?([^.;!\n]+)/gi;
const TIME_ZONE_HINT = /\b(?:us|usa|canada|uk|europe|apac|asia pacific|gmt[+-]\d{1,2}|utc[+-]\d{1,2})\b(?:\s+(?:west|east|pacific|central|mountain|coast)){0,2}\s+(?:time[ -]?zones?|working hours|business hours|hours)(?:\s+(?:overlap|only)){0,2}\b/g;

const normaliseRegion = (text: string) => text.toLowerCase()
  .replace(/\bu\.s\.?(?!\w)/g, "us").replace(/\bu\.k\.?(?!\w)/g, "uk");

type RegionFit = "fits" | "outside" | "unknown";

const hasForeignLocation = (loc: string) => US.test(loc) || US_PLACE.test(loc) || ABROAD.test(loc) || FOREIGN_CODE.test(loc) || FOREIGN_NATIONALITY.test(loc);

function foreignEligibility(text: string): boolean {
  return eligibilityPatterns.some(pattern => [...text.matchAll(pattern)].some(m => hasForeignLocation(m[1])));
}

function remoteRegion(raw: string, c: Ctx): RegionFit {
  const loc = normaliseRegion(raw).trim();
  if (c.indonesiaOnly && (EXCLUDES_INDONESIA.test(loc) || foreignEligibility(loc))) return "outside";
  const only = [...loc.matchAll(ONLY_REGION)].map(m => remoteRegion(m[1], c));
  if (only.includes("outside")) return "outside";
  if (only.includes("fits")) return "fits";
  const regionOpensIndonesia = APAC.test(loc) || !c.indonesiaOnly && (/^remote\s*[-–—:,(]?\s*asia\)?$/.test(loc) || loc === "asia");
  const foreign = c.indonesiaOnly ? hasForeignLocation(loc) : US.test(loc) || US_PLACE.test(loc) || ABROAD.test(loc) || FOREIGN_CODE.test(loc);
  // A worldwide label cannot override an explicit eligibility condition in the same location field.
  const limited = /\bonly\b|\bexclusively\b|\bkhusus\b/;
  if (c.indonesiaOnly) {
    const scope = loc.replace(FOREIGN_EXCLUSION, "").replace(TIME_ZONE_HINT, "").replace(/\b(?:gmt|utc)[+-]\d{1,2}(?::\d{2})?\b/g, "");
    if (isIndonesiaLocation(scope) || /\bindonesians?\b/.test(scope)) return "fits";
    if (hasForeignLocation(scope)) return "outside";
    if (APAC.test(scope) && !limited.test(scope)) return "fits";
    if (WORLDWIDE_SCOPE.test(scope) && !limited.test(scope) && !ASIA_WITHOUT_SCOPE.test(scope)) return "fits";
    return "unknown";
  }
  if (WORLDWIDE.test(loc) && (!limited.test(loc) || !foreign)) return "fits";
  if (c.locations.some(l => l !== "remote" && l && hasWord(loc, l))) return "fits";
  if (US.test(loc) && c.locations.some(l => US.test(l) || US_PLACE.test(l))) return "fits";
  if (c.locations.some(isIndonesiaLocation) && isIndonesiaLocation(loc)) return "fits";
  if (regionOpensIndonesia && c.locations.some(l => isIndonesiaLocation(l) || APAC.test(l) || SG_RE.test(l))) return "fits";
  return foreign || regionOpensIndonesia ? "outside" : "unknown";
}

function roleRemoteRegion(job: SearchGeography, c: Ctx): RegionFit {
  const rawLocation = normaliseRegion(job.location || "");
  const alternatives = c.indonesiaOnly ? rawLocation.split(";").map(option => remoteRegion(option, c)) : [remoteRegion(rawLocation, c)];
  const location = alternatives.includes("fits") ? "fits" : alternatives.includes("outside") ? "outside" : "unknown";
  const title = TITLE_REMOTE_REGION.exec(normaliseRegion(job.title))?.[1];
  const titleRegion = title ? remoteRegion(title, c) : "unknown";
  if (location === "outside" || titleRegion === "outside") return "outside";
  const posting = normaliseRegion(`${job.title}\n${job.description ?? ""}`);
  if (c.indonesiaOnly && (EXCLUDES_INDONESIA.test(posting) || foreignEligibility(posting) ||
      EXCLUDES_INDONESIA.test(rawLocation) || foreignEligibility(rawLocation))) return "outside";
  const restrictions = [RESTRICTED_TO, ONLY_REGION, REGION_REQUIREMENT].flatMap(pattern => [...posting.matchAll(pattern)].map(m => remoteRegion(m[1], c)));
  if (c.indonesiaOnly) restrictions.push(...[RESTRICTED_TO, ONLY_REGION, REGION_REQUIREMENT].flatMap(pattern => [...rawLocation.matchAll(pattern)].map(m => remoteRegion(m[1], c))));
  if (c.indonesiaOnly) restrictions.push(...[...posting.matchAll(STATED_SCOPE)].map(m => remoteRegion(m[1] || "worldwide", c)));
  if (restrictions.includes("outside")) return "outside";
  if (location === "fits" || titleRegion === "fits" || restrictions.includes("fits")) return "fits";
  return "unknown";
}

function remoteRole(job: SearchGeography, c: Ctx): boolean {
  const geography = `${job.location} ${job.title}`;
  return !HYBRID.test(geography) && (job.remote || c.indonesiaOnly && (REMOTE_MODE.test(geography) || STATED_REMOTE.test(job.description)));
}

function outsideOnsite(job: SearchGeography, c: Ctx): boolean {
  const loc = (job.location || "").toLowerCase().trim();
  if (remoteRole(job, c)) return false;
  if (c.indonesiaOnly) return !isIndonesiaLocation(loc) || hasForeignLocation(loc) && !/\b(?:or|atau)\b/.test(loc);
  if (!loc) return false;
  const targets = c.locations.filter(l => l !== "remote");
  if (!targets.length || targets.some(l => hasWord(loc, l))) return false;
  return !(targets.some(isIndonesiaLocation) && isIndonesiaLocation(loc));
}

function geographyExclusion(job: SearchGeography, c: Ctx, remote = remoteRole(job, c), region = remote ? roleRemoteRegion(job, c) : "unknown"): string | undefined {
  if (!c.excludeOverseasOnsite) return undefined;
  const location = job.location || "see posting";
  if (c.indonesiaOnly) {
    const posting = normaliseRegion(`${job.title}\n${job.description ?? ""}`);
    if (EXCLUDES_INDONESIA.test(posting) || foreignEligibility(posting) ||
        !remote && [...posting.matchAll(RESTRICTED_TO)].some(m => remoteRegion(m[1], c) === "outside") ||
        [...posting.matchAll(ONSITE_REQUIREMENT)].some(m => hasForeignLocation(m[1]) && !isIndonesiaLocation(m[1]))) {
      return `Excluded role with an incompatible location requirement (${location})`;
    }
  }
  if (outsideOnsite(job, c)) return `Excluded non-remote overseas or unconfirmed location (${location})`;
  if (remote && region === "outside") return `Excluded remote role with an incompatible location requirement (${location})`;
  if (remote && c.indonesiaOnly && region === "unknown") return `Excluded remote role without confirmed Indonesia eligibility (${location})`;
  return undefined;
}

/** Enforce the locked geography consistently across discovery and application entry points. */
export function assertJobGeography(job: SearchGeography, profile = loadProfile()): void {
  const reason = geographyExclusion(job, ctxFor(profile));
  if (reason) throw new Error(`Cannot apply: ${reason}`);
}

export function isOutsideOnsite(job: SearchGeography, profile?: Profile): boolean {
  const c = ctxFor(profile);
  return c.excludeOverseasOnsite ? !!geographyExclusion(job, c) : outsideOnsite(job, c);
}

export function searchEligibleJobs(filters: JobFilters = {}, profile = loadProfile()) {
  const c = ctxFor(profile);
  return searchJobs(filters, c.excludeOverseasOnsite ? job => !geographyExclusion(job, c) : undefined);
}

export function scoreJob(job: Job, profile: Profile | undefined, resume: Resume | undefined): MatchResult {
  const c = ctxFor(profile, resume);
  const reasons: string[] = [];
  const titleLow = job.title.toLowerCase();
  const role = `${job.title} ${job.department ?? ""}`;
  const textLow = `${role} ${job.description}`.toLowerCase();
  const isRemote = remoteRole(job, c);
  const region = isRemote ? roleRemoteRegion(job, c) : "unknown";

  // hard exclusions
  const exclusion = geographyExclusion(job, c, isRemote, region);
  if (exclusion) return { job, score: 0, reasons: [exclusion] };
  const co = c.excludeCompanies.find(x => job.company.toLowerCase().includes(x));
  if (co) return { job, score: 0, reasons: [`Excluded company: ${co}`] };
  const kw = c.excludeKeywords.find(x => hasWord(textLow, x));
  if (kw) return { job, score: 0, reasons: [`Contains excluded keyword: ${kw}`] };

  if ((c.excludeTracks.has("mt") || c.isInternTarget) && MT_RE.test(job.title)) {
    return { job, score: 0, reasons: ["Excluded track: Management Trainee"] };
  }
  const excludeTechAudit = c.excludeTracks.has("swe") || c.excludeTracks.has("audit") || c.excludeTracks.has("tax") || c.excludeTracks.has("accounting") || (c.isInternTarget && !c.targetsTechOrAudit);
  if (excludeTechAudit && TECH_OR_AUDIT_RE.test(job.title) && !BUSINESS_RESCUE_RE.test(job.title)) {
    return { job, score: 0, reasons: ["Excluded technical/accounting role"] };
  }

  let score = 0;
  const companyLow = job.company.toLowerCase();
  const isTier1Consulting = c.tierCompanies.tier1Consulting.filter(Boolean).some(x => hasWord(companyLow, x));
  const isTier1Mnc = c.tierCompanies.tier1Mnc.filter(Boolean).some(x => hasWord(companyLow, x));
  const isTier2SeaTech = c.tierCompanies.tier2SeaTech.filter(Boolean).some(x => hasWord(companyLow, x));

  // title (40)
  const jt = new Set(sig(job.title));
  let bestTitle = 0;
  let bestTitleToks: string[] = [];
  const jtSeq = sig(job.title).join(" ");
  for (const tt of c.titles) {
    let frac = tt.filter(w => jt.has(w)).length / tt.length;
    // All words but not in order ("Product Security Engineer" for "product engineer"): partial credit.
    if (frac === 1 && tt.length > 1 && !` ${jtSeq} `.includes(` ${tt.join(" ")} `)) frac = 0.75;
    if (frac > bestTitle) { bestTitle = frac; bestTitleToks = tt; }
  }
  if (bestTitle > 0) {
    const w = c.titlesInferred ? 24 : 40;
    score += w * (bestTitle === 1 ? 1 : bestTitle * bestTitle * 0.8);
    reasons.push(bestTitle === 1
      ? `Title matches ${c.titlesInferred ? "your recent role" : "a target title"} (${bestTitleToks.join(" ")})`
      : `Title partly matches (${Math.round(bestTitle * 100)}% of "${bestTitleToks.join(" ")}")`);
  } else if ((isTier1Consulting || isTier1Mnc) && TIER1_ADJACENT_RE.test(role)) {
    score += 24;
    reasons.push("Adjacent business role at Tier-1 firm");
  } else if (c.titles.length) reasons.push("Title does not match your targets");

  // career track priority weights (EN + ID)
  const track = careerTrack(role);
  if (track) {
    score += track.weight;
    reasons.push(`Track: ${track.name} (+${track.weight})`);
  }

  // prestige tier boosts
  let tierBonus = 0;
  if (isTier1Consulting) { tierBonus = 16; reasons.push("Tier-1 Consulting prestige (+16)"); }
  else if (isTier1Mnc) { tierBonus = 12; reasons.push("Tier-1 MNC prestige (+12)"); }
  else if (isTier2SeaTech) { tierBonus = 8; reasons.push("Tier-2 SEA Tech prestige (+8)"); }
  score += tierBonus;

  // keywords (35): explicit keywords and skills count fully, resume bullet terms count a third
  if (c.keywords.length || c.bulletTerms.length) {
    const body = new Set(tokens(textLow));
    const titleToks = new Set(tokens(titleLow));
    let matched = 0;
    const hits: string[] = [];
    for (const k of c.keywords) {
      const ok = k.toks.length === 1 ? body.has(k.toks[0]) : textLow.includes(k.phrase);
      if (!ok) continue;
      matched += k.toks.every(t => titleToks.has(t)) ? 1.6 : 1;
      hits.push(k.phrase);
    }
    let bulletHits = 0;
    for (const w of c.bulletTerms) if (body.has(w)) bulletHits++;
    matched += bulletHits * 0.35;
    const denom = Math.min(Math.max(c.keywords.length, 4), 9);
    score += 35 * Math.min(1, matched / denom);
    if (hits.length) reasons.push(`Mentions ${hits.slice(0, 6).join(", ")}${hits.length > 6 ? ` and ${hits.length - 6} more` : ""}`);
    else if (bulletHits >= 3) reasons.push(`Shares ${bulletHits} terms with your resume bullets`);
  }

  // location (15, +6 Singapore stretch, -30 when clearly outside the user's targets)
  const loc = (job.location || "").toLowerCase();
  const locHit = c.locations.find(l => l !== "remote" && l && hasWord(loc, l));
  const hasIdTarget = c.locations.some(isIndonesiaLocation);
  const hasSeaTarget = hasIdTarget || c.locations.some(l => APAC.test(l) || SG_RE.test(l));
  const sgIdx = c.locations.findIndex(l => SG_RE.test(l));
  const idIdx = c.locations.findIndex(isIndonesiaLocation);
  const sgIsStretch = SG_RE.test(loc) && !isRemote &&
    ((hasIdTarget && (sgIdx === -1 || (idIdx !== -1 && idIdx < sgIdx))) || (hasSeaTarget && sgIdx === -1));

  if (isRemote) {
    if (region === "outside") {
      score -= 30;
      reasons.push(`Remote only in ${job.location}`);
    } else if (c.remoteOk) {
      score += region === "fits" ? 15 : 9;
      reasons.push(region === "fits" ? "Remote in a region you can work from" : "Remote (region not stated)");
      if (region === "unknown" && c.indonesiaOnly) reasons.push("Verify that candidates in Indonesia are eligible");
    } else reasons.push("Remote, but you prefer on-site");
  } else if (sgIsStretch) {
    score += 6;
    reasons.push("Stretch location: Singapore on-site");
  } else if (locHit) {
    score += 15;
    reasons.push(`Location matches ${locHit}`);
  } else if (hasIdTarget && isIndonesiaLocation(loc)) {
    score += 15;
    reasons.push("Location matches Jabodetabek / Indonesia");
  } else if (!c.locations.length) score += 7;
  else { score -= 30; reasons.push(`Location (${job.location || "unspecified"}) is outside your targets`); }

  // seniority (-15..+5)
  const jl = levelOf(job.title);
  if (c.seniority.length) {
    const level = jl ?? 2;
    const dist = Math.min(...c.seniority.map(s => Math.abs(s - level)));
    if (dist === 0) { score += 5; if (jl !== undefined) reasons.push("Seniority fits"); }
    else { score -= Math.min(15, dist * 7); reasons.push(`Seniority mismatch (${job.title})`); }
  }

  // salary floor
  if (c.minSalary && (!job.salaryCurrency || job.salaryCurrency.toUpperCase() === "USD") && job.salaryPeriod !== "hour") {
    const raw = job.salaryMax ?? job.salaryMin;
    const top = raw === undefined ? undefined : raw * (job.salaryPeriod === "month" ? 12 : 1);
    if (top && top < c.minSalary) { score -= 20; reasons.push(`Pays up to ${money(top)}, below your ${money(c.minSalary)} floor`); }
    else if (top) { score += 5; reasons.push(`Pays up to ${money(top)}`); }
  }

  // recency (10)
  const posted = Date.parse(job.postedAt ?? job.firstSeen);
  if (!Number.isNaN(posted)) {
    const days = (Date.now() - posted) / 86400e3;
    const pts = days <= 3 ? 10 : days <= 7 ? 8 : days <= 14 ? 6 : days <= 30 ? 4 : days <= 60 ? 2 : 0;
    score += pts;
    if (days <= 7) reasons.push(`Posted ${Math.max(0, Math.round(days))} day${Math.round(days) === 1 ? "" : "s"} ago`);
  }

  // Compress high scores uniformly for intern/tier profiles so track/tier ordering stays monotonic without saturating at 100.
  const compress = c.isInternTarget || c.tierCompanies.tier1Consulting.length > 0 || c.tierCompanies.tier1Mnc.length > 0 || c.tierCompanies.tier2SeaTech.length > 0;
  const finalScore = compress && score > 60 ? 60 + (score - 60) * 0.5 : score;
  return { job, score: Math.max(0, Math.min(100, Math.round(finalScore))), reasons };
}

/** Candidate pool: one FTS search per target title / top keyword, merged. Falls back to recent open jobs. */
type MatchOptions = Pick<JobFilters, "postedWithinDays" | "query" | "location" | "remote" | "region"> & {
  limit?: number;
  minScore?: number;
};

function candidates(c: Ctx, profile: Profile | undefined, opts: MatchOptions): Job[] {
  const byId = new Map<string, Job>();
  const add = (jobs: Job[]) => { for (const j of jobs) byId.set(j.id, j); };
  const filters = { postedWithinDays: opts.postedWithinDays, location: opts.location, remote: opts.remote, region: opts.region };
  if (opts.query) {
    add(searchEligibleJobs({ ...filters, query: opts.query, limit: 200 }, profile).jobs);
    return [...byId.values()];
  }
  const hasTier = c.tierCompanies.tier1Consulting.length + c.tierCompanies.tier1Mnc.length + c.tierCompanies.tier2SeaTech.length > 0;
  const queries = [...new Set([
    ...list(profile?.targets?.titles).slice(0, 8),
    ...list(profile?.targets?.keywords).slice(0, 8),
    ...(c.isInternTarget || hasTier ? [
      "intern", "magang", "operations", "research", "commercial", "communication", "sustainability",
      "msib", "kampus merdeka", "studi independen", "co-op",
    ] : []),
    ...(c.isInternTarget || hasTier || c.locations.some(isIndonesiaLocation) ? [
      "konsultan", "konsultasi", "strategi", "pemasaran", "komunikasi", "humas", "keberlanjutan",
      "pengembangan bisnis", "riset", "analis bisnis",
    ] : []),
  ])];
  for (const q of queries) add(searchEligibleJobs({ ...filters, query: q, limit: 200 }, profile).jobs);
  if (!queries.length) {
    for (let offset = 0; offset < 600; offset += 200) {
      const page = searchEligibleJobs({ ...filters, limit: 200, offset }, profile).jobs;
      add(page);
      if (page.length < 200) break;
    }
  }
  return [...byId.values()];
}

export function listMatches(opts: MatchOptions = {}): MatchResult[] {
  const profile = loadProfile();
  const resume = loadResume();
  const c = ctxFor(profile, resume);
  const minScore = opts.minScore ?? 25;
  return candidates(c, profile, opts)
    .map(j => scoreJob(j, profile, resume))
    .filter(m => m.score >= minScore && m.score > 0)
    .sort((a, b) => b.score - a.score || (b.job.postedAt ?? "").localeCompare(a.job.postedAt ?? ""))
    .slice(0, opts.limit ?? 25);
}
