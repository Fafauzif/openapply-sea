import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Job, Profile, Resume } from "../src/types.js";
import "./offline.js";

const tmpHome = mkdtempSync(join(tmpdir(), "oa-id-"));
process.env.OPENAPPLY_HOME = tmpHome;
const { saveProfile, saveResume } = await import("../src/profile.js");
const db = await import("../src/db.js");
const { resumeHtml } = await import("../src/render/resume.js");
const { coverLetterHtml, letterParts } = await import("../src/render/cover.js");
const { coverLetterTex } = await import("../src/render/cover-tex.js");
const { texEngine, texToPdf } = await import("../src/pdf.js");
const { mentions, truthCheck } = await import("../src/truth.js");
const { isWhyUs, whyUsCheck, avoidedClaims } = await import("../src/whyus-check.js");
const { whyUsBrief, saveWhyUs } = await import("../src/whyus.js");
const { savePack, tailoringBrief } = await import("../src/tailor.js");
after(() => db.closeDb());

const person: Profile = { firstName: "Alya", lastName: "Putri", email: "alya@example.com" };
const idResume: Resume = {
  name: "Alya Putri", contact: person,
  experience: [{ company: "PT Lentera", title: "Analis", start: "Februari 2023", bullets: [
    "Menyusun jadwal pameran.", "Riset pemasaran merek dengan biaya Rp1,5 juta dan penghematan SGD 250.",
  ] }],
  education: [{ school: "Universitas Contoh" }],
  skills: ["Riset Pemasaran"],
  projects: [{ name: "Riset Usaha", bullets: [] }],
  extras: [{ heading: "Awards & Certifications", items: ["Penghargaan Contoh"] }],
};

const job = {
  company: "PT Cahaya Timur", title: "Magang Pemasaran", location: "Jakarta",
  description: "Posisi magang pemasaran untuk membantu tim mengembangkan strategi merek dan menyusun riset pemasaran.",
} as Job;

test("Indonesian resume and both letter formats localize headings, dates and closing", () => {
  const html = resumeHtml(idResume, "id");
  for (const heading of ["Pengalaman", "Proyek", "Pendidikan", "Keahlian", "Penghargaan &amp; Sertifikasi"]) {
    assert.ok(html.includes(`<h2>${heading}</h2>`), heading);
  }
  const unsigned = "Kami membahas riset pemasaran.\r\nSaya menyiapkan bahan.\r\n\r\nAlya Putri";
  const cover = coverLetterHtml(unsigned, person, job, "id");
  const date = new Intl.DateTimeFormat("id-ID", { year: "numeric", month: "long", day: "numeric" }).format(new Date());
  assert.match(cover, /<html lang="id">/);
  assert.ok(cover.includes(date));
  assert.match(cover, /Hormat saya,<br>Alya Putri/);
  const tex = coverLetterTex(unsigned, person, "id");
  assert.match(tex, /indonesian/);
  assert.ok(tex.includes(date));
  assert.ok(!tex.includes("\r"));
  assert.match(tex, /Hormat saya,\\newline\nAlya Putri/);
  assert.deepEqual(letterParts("Isi surat.\n\nHormat saya", person, "id").sig, ["Alya Putri"]);
});

test("Indonesian TeX compiles and keeps the localized date and closing", { skip: !texEngine() && "no TeX engine on this machine" }, async () => {
  const file = join(tmpHome, "letter.pdf");
  assert.equal((await texToPdf(coverLetterTex("Saya menyiapkan riset pemasaran.", person, "id"), file)).pages, 1);
  const { getDocumentProxy, extractText } = await import("unpdf");
  const { readFileSync } = await import("node:fs");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(readFileSync(file))), { mergePages: true });
  assert.match(text, /Hormat saya,/);
  assert.ok(text.includes(new Intl.DateTimeFormat("id-ID", { year: "numeric", month: "long", day: "numeric" }).format(new Date())));
});

test("truth guard recognizes exact Indonesian money and dates without accepting changed currencies, magnitudes or units", () => {
  const tailored = structuredClone(idResume);
  tailored.experience[0].start = "Pebruari 2023";
  assert.deepEqual(truthCheck(idResume, "Biaya lain IDR 450 ribu.", tailored, "Rp1.500.000, IDR 1,500,000, IDR 450 rb, SGD250."), []);
  const invalid = truthCheck(idResume, "There were 90,000 views.", tailored, "Rp90 rb, Rp1,5 miliar, Rp250, SGD1,5 juta.");
  for (const phrase of ["Rp90 rb", "Rp1,5 miliar", "Rp250", "SGD1,5 juta"]) assert.ok(invalid.some(x => x.includes(`"${phrase}"`)), invalid.join("\n"));
  const q = "Apakah Anda bisa bekerja di kantor 5 hari setiap minggu selama 3 bulan dan 7 jam per hari?";
  assert.deepEqual(truthCheck(idResume, "", tailored, undefined, { [q]: "Bisa, 5 hari, 3 bulan dan 7 jam." }), []);
  assert.ok(truthCheck(idResume, "", tailored, undefined, { [q]: "Bisa, 5 bulan." }).some(w => w.includes('"5"')));
});

test("Indonesian Why Us detects prompts, company short names and three-item prose", () => {
  for (const q of ["Mengapa Anda tertarik dengan posisi ini?", "Apa yang membuat Anda ingin bergabung?", "Kenapa Cahaya Timur?", "Jelaskan alasan Anda melamar posisi ini."]) {
    assert.ok(isWhyUs(q, job.company), q);
  }
  for (const q of ["Mengapa kami harus memilih Anda?", "Apa kualifikasi Anda?", "Kenapa React?", "Mengapa Anda tertarik dan apa kualifikasi Anda?"]) {
    assert.ok(!isWhyUs(q, job.company), q);
  }
  assert.ok(mentions("Saya ingin bekerja di Cahaya.", "PT. Cahaya Timur Tbk"));
  assert.ok(mentions("Saya ingin bekerja di Cipta Karya.", "CV Cipta Karya"));
  assert.ok(!mentions("Saya pernah bekerja di PT lain.", "PT Cahaya Timur"));
  assert.ok(!mentions("Saya membaca tentang CahayaTimurBlog.", "PT Cahaya Timur"));
  const answer = "Di Cahaya Timur saya menghargai analisis data, komunikasi jelas, serta kerja tim.";
  const warnings = whyUsCheck(answer, { question: "Mengapa Anda tertarik?", company: job.company });
  assert.ok(warnings.some(w => w.includes("three-item list")));
  assert.ok(!warnings.some(w => w.includes("never names")));
  assert.deepEqual(avoidedClaims("Direncanakan Rp1.500.000.", ["IDR 1,5 juta"]), ["IDR 1,5 juta"]);
});

test("tailoring and Why Us use Indonesian questions, translation and relevant evidence", async () => {
  const id = "kalibrr:cahaya:1";
  const question = "Mengapa Anda tertarik dengan posisi ini?";
  db.upsertJobs([{ ...job, id, ats: "kalibrr", boardSlug: "cahaya", remote: false, url: "https://example.org/job", applyUrl: "https://example.org/job" }]);
  saveProfile(person);
  saveResume({ ...idResume, experience: [{ company: "Lentera", title: "Analyst", bullets: ["The English master."] }], translations: { id: idResume } });
  const own = join(tmpHome, "own.pdf");
  writeFileSync(own, "%PDF-1.5");
  await savePack(id, { resume: idResume, resumePdf: own, answers: { [question]: "TODO (you): one specific, true reason." } });
  const brief = await tailoringBrief(id);
  assert.equal(brief.language, "id");
  assert.match(brief.questionsHint[0], /Mengapa/);
  assert.ok(brief.questionsHint.some(x => x.includes("Indonesia")));
  const why = await whyUsBrief(id);
  assert.deepEqual(why.questions.map(q => q.question), [question]);
  assert.match(why.evidence[0].text, /Riset pemasaran/);
  assert.equal(why.evidence[0].id, "exp1.2");
  const draft = await saveWhyUs(id, { question, noLink: true });
  assert.match(draft.answer, /Saya melamar/);
  assert.deepEqual(draft.todos, [question]);
});
