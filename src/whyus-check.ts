/**
 * "Why us" questions ("Why do you want to work at X?", "What interests you in X?") and the checks a drafted answer
 * to one must pass. Pure: no database, no files, so the pack guard (tailor.ts) and the drafter (whyus.ts) share it.
 */
import { figures, ID_CLICHES, mentions } from "./truth.js";

const WHY_US: RegExp[] = [
  /\bwhy (?:do|would) you (?:want|like|wish) to (?:work|join|be)\b/i,
  /\bwhy (?:are you|you're) (?:interested|excited|applying)\b/i,
  /\bwhat (?:interests|excites|draws|attracts|motivates) you (?:in|about|to)\b/i,
  /\bwhat (?:makes|made) you (?:want to|interested in) (?:work|join|apply)/i,
  /\bwhy (?:this|our|the) (?:role|company|team|position|job|opportunity)\b/i,
  /\bwhy (?:us|here)\b\??\s*$/i,
  /\b(?:mengapa|kenapa|apa alasan)\s+(?:(?:anda|kamu|saudara)\s+)?(?:tertarik|melamar|memilih|(?:ingin|mau|hendak)\s+(?:bergabung|bekerja|melamar))\b/i,
  /\bapa yang (?:membuat|mendorong) (?:anda|kamu) (?:tertarik|(?:ingin|mau) (?:bergabung|melamar|bekerja))\b/i,
  /\bapa yang menarik (?:minat|perhatian) (?:anda|kamu)\b/i,
  /\b(?:jelaskan|ceritakan|sebutkan)\s+(?:secara singkat\s+)?(?:alasan|motivasi)\s+(?:(?:anda|kamu)\s+)?(?:tertarik|melamar|memilih|bergabung|bekerja)\b/i,
  /\b(?:mengapa|kenapa) (?:perusahaan|posisi|peran|lowongan|kesempatan|tim) ini\b/i,
  /\b(?:mengapa|kenapa) kami\b\??\s*$/i,
];
/** "Why are you a good fit", "Why should we hire you": about the person, not the company. */
const NOT_WHY_US = /\bwhy (?:are you a|are you the|should we|you\b)|\bgood fit\b|\bqualif|\bkualifikasi\b|\b(?:anda|kamu) (?:cocok|layak)\b|\bkami (?:harus|perlu) (?:memilih|menerima|merekrut)\b/i;

/**
 * Whether a form question asks why the user wants this company or role. "Why X?" counts only when X names the
 * company, so "Why Rust?" or "Why are you a good fit?" never do.
 */
export function isWhyUs(question: string, company?: string): boolean {
  const q = question.trim();
  if (!q || NOT_WHY_US.test(q)) return false;
  if (WHY_US.some(re => re.test(q))) return true;
  const bare = /^(?:why|mengapa|kenapa)\s+(.{1,60}?)\s*\??$/i.exec(q)?.[1];
  return !!(bare && company && bare.split(/\s+/).length <= 5 && mentions(bare, company));
}

export const whyUsQuestions = (answers: Record<string, string> | undefined, company?: string): string[] =>
  Object.keys(answers ?? {}).filter(q => isWhyUs(q, company));

export const WHY_US_WORDS = { min: 60, max: 110 } as const;

const figKey = (f: string) => f.replace(/^usd:/, "").replace(/\+$/, "");
const flat = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ");

/** The avoid-list entries the text uses: a bare figure matches the same figure anywhere ("$300K" = "300k+"), anything else as a phrase. */
export function avoidedClaims(text: string, avoid: string[] = []): string[] {
  const known = new Set(figures(text).map(f => figKey(f.key)));
  const low = flat(text);
  return avoid.map(a => a.trim()).filter(Boolean).filter(a => {
    const [figure] = figures(a);
    return figure?.raw === a ? known.has(figKey(figure.key)) : low.includes(flat(a));
  });
}

/**
 * Checks for one why-us answer, on top of the pack-wide truth and voice guards: length, names the company, no em
 * dash, never "honestly", no three-item list, nothing from the user's avoid list. Each warning names the answer, so
 * the dashboard shows it under that field.
 */
export function whyUsCheck(text: string, o: { question: string; company: string; avoid?: string[] }): string[] {
  const where = `the answer to "${o.question}"`;
  const w: string[] = [];
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words < WHY_US_WORDS.min || words > WHY_US_WORDS.max) w.push(`Why-us: ${where} is ${words} words; aim for ${WHY_US_WORDS.min} to ${WHY_US_WORDS.max}`);
  if (!mentions(text, o.company)) w.push(`Why-us: ${where} never names ${o.company}`);
  if (/[—]|\s–\s/.test(text)) w.push(`Why-us: dash in ${where}; use a comma, colon or period`);
  const filler = /\bhonestly\b|\bthe honest answer\b|\b(?:sejujurnya|jujur saja)\b/i.exec(text);
  if (filler) w.push(`Why-us: "${filler[0].toLowerCase()}" in ${where}; cut it`);
  const triple = text.match(/[\p{L}\p{N}'’-]+(?: [\p{L}\p{N}'’-]+){0,2}, [\p{L}\p{N}'’-]+(?: [\p{L}\p{N}'’-]+){0,2},? (?:and|or|dan|atau|serta) [\p{L}\p{N}'’-]+/iu);
  if (triple) w.push(`Why-us: three-item list ("${triple[0]}") in ${where}; keep one thing`);
  for (const a of avoidedClaims(text, o.avoid)) w.push(`Why-us: "${a}" in ${where} is on your avoid list (your records do not back it)`);
  for (const [re, label] of ID_CLICHES) {
    if (re.test(text)) w.push(`Why-us: "${label}" in ${where} reads as AI boilerplate; say it plainly or cut it`);
  }
  return w;
}
