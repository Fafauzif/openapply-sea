import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./offline.js";

const tmpHome = mkdtempSync(join(tmpdir(), "oa-bilingual-"));
process.env.OPENAPPLY_HOME = tmpHome;

const db = await import("../src/db.js");
const profile = await import("../src/profile.js");
const tailor = await import("../src/tailor.js");
const { detectJobLanguage, truthCheck, voiceCheck } = await import("../src/truth.js");
const { whyUsCheck } = await import("../src/whyus-check.js");
const { resumeHtml } = await import("../src/render/resume.js");
const { htmlToPdf, closePdfBrowser } = await import("../src/pdf.js");

after(async () => {
  await closePdfBrowser();
});

const MASTER_ID = {
  name: "Fauzi Rahman",
  headline: "Mahasiswa Strategi & Pemasaran",
  contact: { email: "fauzi@example.com", phone: "+62 812-3456-7890", location: "Jakarta, Indonesia" },
  summary: "Mengelola kampanye digital dengan 471.738 tayangan.",
  experience: [
    {
      company: "Himpunan Mahasiswa",
      title: "Direktur Pemasaran",
      location: "Jakarta",
      start: "Jan 2024",
      end: "Sekarang",
      bullets: ["Mencapai 471.738 tayangan organik pada kampanye tahunan."],
    },
  ],
  education: [
    {
      school: "Universitas Indonesia",
      degree: "S1 Manajemen",
      start: "2022",
      end: "2026",
      details: ["IPK 3,51 / 4,00"],
    },
  ],
  skills: ["Riset Pasar", "Strategi Komunikasi"],
};

const MASTER_BILINGUAL = {
  name: "Fauzi Rahman",
  headline: "Strategy & Marketing Student",
  contact: { email: "fauzi@example.com", phone: "+62 812-3456-7890", location: "Jakarta, Indonesia" },
  summary: "Managed digital campaigns reaching 471,738 impressions.",
  experience: [
    {
      company: "Student Association",
      title: "Marketing Director",
      location: "Jakarta",
      start: "Jan 2024",
      end: "Present",
      bullets: ["Reached 471,738 organic impressions on annual campaign."],
    },
  ],
  education: [
    {
      school: "Universitas Indonesia",
      degree: "Bachelor of Management",
      start: "2022",
      end: "2026",
      details: ["GPA 3.51 / 4.00"],
    },
  ],
  skills: ["Market Research", "Communication Strategy"],
  translations: {
    id: MASTER_ID,
  },
};

test("detectJobLanguage identifies Indonesian vs English postings", () => {
  assert.equal(
    detectJobLanguage({
      title: "Lowongan Magang Strategi Komunikasi Jakarta",
      description: "Mengelola kampanye dan riset pasar untuk perusahaan.",
    }),
    "id",
  );
  assert.equal(
    detectJobLanguage({
      title: "Strategy & Consulting Intern - Jakarta",
      description: "Support consulting teams with market research and client decks.",
    }),
    "en",
  );
});

test("truthCheck normalizes Indonesian numbers (3,51 == 3.51 and 471.738 == 471,738) and flags unbacked figures", () => {
  const tailoredClean = structuredClone(MASTER_ID);
  assert.deepEqual(truthCheck(MASTER_ID, "", tailoredClean), []);

  // Also works when Indonesian tailored resume is checked against English master numbers
  const enMasterSameEntity = {
    ...MASTER_BILINGUAL,
    experience: [
      {
        company: "Himpunan Mahasiswa",
        title: "Direktur Pemasaran",
        location: "Jakarta",
        start: "Jan 2024",
        end: "Present",
        bullets: ["Reached 471,738 organic impressions."],
      },
    ],
    education: [
      {
        school: "Universitas Indonesia",
        degree: "S1 Manajemen",
        start: "2022",
        end: "2026",
        details: ["GPA 3.51 / 4.00"],
      },
    ],
  };
  assert.deepEqual(truthCheck(enMasterSameEntity, "", tailoredClean), []);

  const tailoredBad = structuredClone(MASTER_ID);
  tailoredBad.experience[0].bullets[0] = "Mencapai 999.000 tayangan organik pada kampanye tahunan.";
  const w = truthCheck(MASTER_ID, "", tailoredBad);
  assert.ok(w.some(x => x.includes("999.000")), w.join("\n"));
});

test("voiceCheck and whyUsCheck flag Indonesian AI cliches", () => {
  const badId = "Saya sangat bersemangat untuk melamar dan berkontribusi secara signifikan di lingkungan yang serba cepat dan dinamis dengan memanfaatkan keterampilan saya.";
  const vw = voiceCheck(badId);
  for (const phrase of [
    "sangat bersemangat",
    "berkontribusi secara signifikan",
    "lingkungan yang serba cepat",
    "dinamis",
    "memanfaatkan keterampilan",
  ]) {
    assert.ok(vw.some(x => x.includes(phrase)), `voiceCheck missing "${phrase}" in: ${vw.join(" | ")}`);
  }

  const ww = whyUsCheck(
    "Saya sangat antusias bergabung dengan Acme karena saya dapat berkontribusi secara signifikan di perusahaan yang dinamis ini setiap hari.",
    { question: "Mengapa Acme?", company: "Acme" },
  );
  assert.ok(ww.some(x => x.includes("sangat antusias")), ww.join("\n"));
  assert.ok(ww.some(x => x.includes("berkontribusi secara signifikan")), ww.join("\n"));
});

test("resumeHtml uses consulting serif CSS and lang attribute, htmlToPdf enforces 1-page check and savePack warns on overflow", async () => {
  const htmlId = resumeHtml(MASTER_ID, "id");
  assert.match(htmlId, /<html lang="id">/);
  assert.match(htmlId, /Georgia,\s*"Times New Roman"/);

  const tmpPdf = join(tmpHome, "concise.pdf");
  const res = await htmlToPdf(htmlId, tmpPdf);
  assert.equal(res.pages, 1);

  profile.saveResume(MASTER_BILINGUAL);
  const jobId = "kalibrr:pt-contoh:1";
  db.upsertJobs([
    {
      id: jobId,
      ats: "kalibrr",
      boardSlug: "pt-contoh",
      company: "PT Contoh",
      title: "Lowongan Magang Strategi Komunikasi Jakarta",
      location: "Jakarta, Indonesia",
      remote: false,
      description: "Mengelola kampanye dan riset pasar untuk klien korporat.",
      url: "https://example.com/job/1",
      applyUrl: "https://example.com/job/1",
    },
  ]);

  const brief = await tailor.tailoringBrief(jobId);
  assert.equal(brief.language, "id");
  assert.equal(brief.master.experience[0].title, "Direktur Pemasaran");

  // Oversized 2-page resume: 6 experiences + 19 awards
  const oversized = structuredClone(MASTER_ID);
  oversized.experience = Array.from({ length: 6 }, (_, i) => ({
    company: "Himpunan Mahasiswa",
    title: "Direktur Pemasaran",
    location: "Jakarta",
    start: "Jan 2024",
    end: "Sekarang",
    bullets: [
      `Mencapai 471.738 tayangan organik pada kampanye tahunan bagian ${i + 1}.`,
      "Mengelola tim lintas divisi untuk eksekusi program kerja semester.",
      "Menyusun laporan evaluasi mingguan dan presentasi eksekutif.",
    ],
  }));
  oversized.extras = [
    {
      heading: "Penghargaan",
      items: Array.from({ length: 19 }, (_, i) => `Juara ${i + 1} Kompetisi Strategi Nasional`),
    },
  ];

  const pack = await tailor.savePack(jobId, { resume: oversized });
  assert.ok(
    pack.warnings.some(w => /Resume renders at \d+ pages; cut it to one page/.test(w)),
    pack.warnings.join("\n"),
  );
});
