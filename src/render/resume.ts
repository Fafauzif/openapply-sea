import type { Resume } from "../types.js";
import { BASE_CSS, esc, href } from "./style.js";

const CSS = BASE_CSS + `
@page { size: Letter; margin: 0.4in 0.45in; }
body { font: 9.5pt/1.25 Georgia, "Times New Roman", Times, serif; color: #111; }
h1 { font-size: 18pt; font-weight: 700; letter-spacing: 0.01em; }
header { padding-bottom: 5pt; border-bottom: 1.5pt solid #111; }
section { margin-top: 6pt; }
h2 { margin: 0 0 3pt; padding-bottom: 1.5pt; border-bottom: 0.75pt solid #222; font-size: 9pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #111; }
p { margin: 0; }
.entry + .entry { margin-top: 3.5pt; }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; }
.row b { font-weight: 700; }
.when, .where { font-size: 8.8pt; color: #444; white-space: nowrap; }
.sub { color: #222; }
.sub i { font-style: italic; }
ul { margin: 1.5pt 0 0; padding-left: 12pt; }
li { margin: 0 0 0.5pt; padding-left: 1pt; }
li::marker { color: #555; }
.summary { margin-top: 6pt; }
.skills p + p { margin-top: 1.5pt; }
`;

const dates = (a?: string, b?: string) => [a, b].filter(Boolean).join(" – ");

function list(items: string[]): string {
  return items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : "";
}

function row(left: string, right?: string, cls = "when"): string {
  return `<div class="row"><span>${left}</span>${right ? `<span class="${cls}">${esc(right)}</span>` : ""}</div>`;
}

const HEADINGS = {
  en: { experience: "Experience", projects: "Projects", education: "Education", skills: "Skills" },
  id: { experience: "Pengalaman", projects: "Proyek", education: "Pendidikan", skills: "Keahlian" },
};

const ID_EXTRA_HEADINGS: Record<string, string> = {
  awards: "Penghargaan",
  honors: "Penghargaan",
  certifications: "Sertifikasi",
  "awards & certifications": "Penghargaan & Sertifikasi",
  "honors & awards": "Penghargaan",
};

export function resumeHtml(r: Resume, lang: "en" | "id" = "en"): string {
  const headings = HEADINGS[lang];
  const c = r.contact;
  const contact = [
    c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`,
    c.phone && esc(c.phone),
    c.location && esc(c.location),
    ...(c.links ?? []).map(l => `<a href="${esc(href(l))}">${esc(l.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a>`),
  ].filter(Boolean).map(x => `<span>${x}</span>`).join("");

  const body: string[] = [];
  if (r.summary) body.push(`<p class="summary">${esc(r.summary)}</p>`);

  if (r.experience.length) {
    body.push(`<section><h2>${headings.experience}</h2>${r.experience.map(e => `<div class="entry">
      ${row(`<b>${esc(e.company)}</b>`, e.location, "where")}
      ${row(`<span class="sub"><i>${esc(e.title)}</i></span>`, dates(e.start, e.end))}
      ${list(e.bullets)}</div>`).join("")}</section>`);
  }
  if (r.projects?.length) {
    body.push(`<section><h2>${headings.projects}</h2>${r.projects.map(p => `<div class="entry">
      ${row(`<b>${esc(p.name)}</b>${p.description ? ` <span class="sub">${esc(p.description)}</span>` : ""}`,
        p.link?.replace(/^https?:\/\/(www\.)?/, ""), "where")}
      ${list(p.bullets)}</div>`).join("")}</section>`);
  }
  if (r.education.length) {
    body.push(`<section><h2>${headings.education}</h2>${r.education.map(e => `<div class="entry">
      ${row(`<b>${esc(e.school)}</b>${e.degree ? `<span class="sub">, ${esc(e.degree)}</span>` : ""}`, dates(e.start, e.end))}
      ${list(e.details ?? [])}</div>`).join("")}</section>`);
  }
  if (r.skills?.length) {
    const lines = r.skills.some(s => /^[^:]{1,30}:/.test(s)) ? r.skills : [r.skills.join(", ")];
    body.push(`<section class="skills"><h2>${headings.skills}</h2>${lines.map(l => `<p>${esc(l)}</p>`).join("")}</section>`);
  }
  for (const x of r.extras ?? []) {
    const key = x.heading.trim().toLowerCase().replace(/ and /g, " & ");
    const heading = lang === "id" ? ID_EXTRA_HEADINGS[key] ?? x.heading : x.heading;
    body.push(`<section><h2>${esc(heading)}</h2>${list(x.items)}</section>`);
  }

  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${esc(r.name)} ${lang === "id" ? "Daftar Riwayat Hidup" : "Resume"}</title><style>${CSS}</style></head>
<body><header><h1>${esc(r.name)}</h1>${r.headline ? `<p class="headline">${esc(r.headline)}</p>` : ""}<p class="contact">${contact}</p></header>
${body.join("\n")}</body></html>`;
}
