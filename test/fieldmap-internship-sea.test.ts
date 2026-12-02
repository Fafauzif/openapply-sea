import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inferJurisdiction, isConsentPrompt, lookup, suggest, type MapContext } from "../src/apply/fieldmap.js";
import type { FormField, Job, Profile, Resume } from "../src/types.js";

const PROFILE: Profile = {
  firstName: "Example", lastName: "Student", email: "example@example.test",
  phone: "+62 812 3456 7890", location: "Depok, Indonesia", linkedin: "https://example.test/linkedin",
  github: "https://example.test/github", website: "https://example.test/portfolio",
  workAuthByCountry: { ID: true, SG: false }, sponsorshipByCountry: { ID: false, SG: true },
  academicAvailability: {
    gpa: "3.51", gpaScale: "4.00", toeflItp: "633", yearOfStudy: "Year 3 / Semester 5",
    earliestStartNote: "I can discuss a start date after 18 December 2026, subject to my academic schedule.",
  },
  education: [{ school: "Universitas Indonesia", degree: "Bachelor's (in progress)", discipline: "English Studies", startYear: 2024, endYear: 2028 }],
  savedAnswers: {
    "Jurusan": "Sastra Inggris",
    "Are you currently enrolled as an undergraduate student?": "Yes",
    "Apakah Anda berstatus mahasiswa aktif S1?": "Ya",
    "Degree(s) expected": "Bachelor's degree in English Studies (in progress).",
    "How long are you available to commit to this internship?": "I can discuss an internship lasting 3 to 6 months, subject to my academic schedule.",
    "Which areas of Internship are you interested in?": "Consulting and strategy.",
    "What is your expected monthly internship allowance?": "Negotiable, in line with the published monthly allowance.",
    "Will you require employer sponsorship now or in the future?": "No",
  },
};
const RESUME: Resume = {
  name: "Example Student", contact: {}, experience: [],
  education: [{ school: "Universitas Indonesia", end: "2028-08" }],
};

function value(label: string, options: Partial<FormField> = {}, context: Partial<MapContext> = {}) {
  return suggest({ key: "test-input", label, type: "text", required: true, ...options }, {
    answers: {}, files: {}, profile: PROFILE, resume: RESUME, job: { location: "Jakarta, Indonesia", remote: false }, ...context,
  })?.value;
}

// Exact labels recorded from public Greenhouse questions and the linked official forms.
// Sources: boards-api.greenhouse.io, intern.itpln.ac.id, magang.polsri.ac.id, magang.dpr.go.id,
// magang.unesa.ac.id, aks-eng.com (2026 intern application), floridadep.gov (intern application).
test("published EN and ID internship labels get the applicant value or an intentional manual blank", () => {
  const start = PROFILE.academicAvailability!.earliestStartNote;
  const labelRows: Array<[string, string | undefined]> = [
    ["First Name", "Example"],
    ["Last Name", "Student"],
    ["Preferred First Name", "Example"],
    ["Email", PROFILE.email],
    ["Phone", PROFILE.phone],
    ["Full Legal Name (as per identity doc)", "Example Student"],
    ["LinkedIn Profile", PROFILE.linkedin],
    ["LinkedIn Profile URL", PROFILE.linkedin],
    ["GitHub URL", PROFILE.github],
    ["Location (City)?", "Depok"],
    ["What is your country of residence?", "Indonesia"],
    ["Where are you currently based?", PROFILE.location],
    ["Available Start Date", start],
    ["How long are you available to commit to this internship?", PROFILE.savedAnswers!["How long are you available to commit to this internship?"]],
    ["Which areas of Internship are you interested in? ", "Consulting and strategy."],
    ["Are you eligible to work in the country for the role you are applying for?", "Yes"],
    ["Are you lawfully authorized to work in the country where this job is located?", "Yes"],
    ["Are you legally authorized to work in the country you are applying?", "Yes"],
    ["Do you have the right to work in the country where you are applying for the role?", "Yes"],
    ["Will you now or at any point in the future require sponsorship to maintain lawful employment in the country where this job is located?", "No"],
    ["Will you now or in the future require immigration sponsorship for employment visa status?", "No"],
    ["Will you require employer sponsorship now or in the future?", "No"],
    ["Will you require visa sponsorship in the country in which this position is located?", "No"],
    ["Portfolio / Website (if any)", PROFILE.website],
    ["Website", PROFILE.website],
    ["How did you first hear about StraitsX?", undefined],
    ["How did you hear about this job?", undefined],
    ["How many days per week are you available to work?", undefined],
    ["How would you rate your English proficiency?", undefined],
    ["How long is your notice period?", undefined],
    ["Which internship period are you applying for?", undefined],
    ["Are you currently an employee of a WPP agency?", undefined],
    ["Current WPP Agency (if applicable)", undefined],
    ["What is your highest level of education?", undefined],
    ["If you are comfortable in doing so, please share your expected monthly gross salary", undefined],
    ["What are your salary expectations gross per annum?", undefined],
    ["Current salary", undefined],
    ["PDPA Notice", undefined],
    ["Point of data transfer", undefined],
    ["Jurusan", "Sastra Inggris"],
    ["Angkatan", "2024"],
    ["Nama Lengkap", "Example Student"],
    ["No. Handphone / WhatsApp", PROFILE.phone],
    ["IPK Terakhir", "3.51"],
    ["Kota/Kabupaten", "Depok"],
    ["Tautan Profil LinkedIn", PROFILE.linkedin],
    ["Semester", "5"],
    ["Program Studi", "Sastra Inggris"],
    ["Nomor HP / WhatsApp", PROFILE.phone],
    ["Alamat Email", PROFILE.email],
    ["Asal Institusi / Universitas", "Universitas Indonesia"],
    ["E-Mail", PROFILE.email],
    ["Kontak (No. HP / WhatsApp)", PROFILE.phone],
    ["E -Mail Dosen/Guru/Penanggung Jawab", undefined],
    ["Kontak Dosen/Guru/Penanggung Jawab (No. HP/WA)", undefined],
    ["Alamat Institusi", undefined],
    ["Program studi/jurusan", "Sastra Inggris"],
    ["Semester saat ini", "5"],
    ["IPK", "3.51"],
    ["Degree(s) expected", PROFILE.savedAnswers!["Degree(s) expected"]],
    ["Expected graduation date", "August 2028"],
    ["Year of graduation", "2028"],
    ["Current GPA", "3.51"],
    ["Cumulative GPA", "3.51"],
    ["Major subjects of study", "English Studies"],
    ["List any honors, scholarships, or awards you have received", undefined],
    ["Please describe any previous work experience you may have had, either paid or volunteer.", undefined],
    ["Are you currently enrolled in a College or University", "Yes"],
    ["If Yes, what is the name of the College or University", "Universitas Indonesia"],
    ["Major", "English Studies"],
    ["Contact Phone", PROFILE.phone],
    ["City", "Depok"],
  ];
  assert.equal(labelRows.length, 72);
  for (const [label, expected] of labelRows) assert.equal(value(label), expected, label);
});

test("Indonesian abbreviated phone labels without dot map cleanly", () => {
  for (const label of ["No HP", "No WA", "No. Telp", "No Telp"]) {
    assert.equal(value(label), PROFILE.phone, label);
  }
});

test("graduation gets the known year or month, while complete dates require a sourced day", () => {
  assert.equal(value("Graduation month", { type: "select", options: ["July", "August", "September"] }), "August");
  assert.equal(value("Bulan perkiraan kelulusan", { type: "select", options: ["07", "08", "09"] }), "08");
  assert.equal(value("Graduation year", { type: "number" }), "2028");
  assert.equal(value("Please provide your expected graduation month and year."), "August 2028");
  assert.equal(value("Sebutkan bulan dan tahun perkiraan kelulusan Anda."), "Agustus 2028");
  assert.equal(value("Expected graduation date (MM/YYYY)"), "08/2028");
  assert.equal(value("Expected graduation date (Aug 2028)"), "Aug 2028");
  assert.equal(value("Expected graduation date", { type: "date", datePrecision: "month" }), "2028-08");
  assert.equal(value("Expected graduation date", { type: "date" }), undefined);
  assert.equal(value("Expected graduation date (DD/MM/YYYY)"), undefined);
  assert.equal(value("Expected graduation date", { type: "date" }, { answers: { "test-input": "August 2028" } }), undefined);
  assert.equal(value("Expected graduation date", { type: "date" }, { answers: { "test-input": "2 weeks" } }), undefined);
  assert.equal(value("Tanggal perkiraan kelulusan", { type: "date" }, { answers: { "test-input": "07/08/2028" } }), "2028-08-07");
  assert.equal(value("Expected graduation date", { type: "date" }, { answers: { "test-input": "2028-08-07" } }), "2028-08-07");
  assert.equal(value("Expected graduation date", { type: "date", datePrecision: "month" }, { answers: { "test-input": "08/2028" } }), "2028-08");
  assert.equal(value("Expected graduation date", { type: "date", datePrecision: "month" }, { answers: { "test-input": "2028-08-99" }, resume: undefined }), undefined);
  assert.equal(value("Expected graduation date", { type: "date", datePrecision: "month" }, { resume: undefined }), undefined);
});

test("a score, grade scale, language result, year and semester stay attributable to the requested field", () => {
  const select = { type: "select", options: ["Ya", "Tidak"] } as const;
  assert.equal(value("GPA scale", { type: "number" }), "4.00");
  assert.equal(value("Berapa skala IPK Anda?", { type: "number" }), "4.00");
  assert.equal(value("TOEFL ITP Score", { type: "number" }), "633");
  assert.equal(value("Berapa skor TOEFL ITP Anda?", { type: "number" }), "633");
  assert.equal(value("What is your current TOEFL ITP test date?"), undefined);
  assert.equal(value("Tanggal tes TOEFL ITP", { type: "date" }), undefined);
  assert.equal(value("TOEFL certificate number"), undefined);
  assert.equal(value("What is the minimum GPA to qualify?"), undefined);
  assert.equal(value("What is your current year of study?", { type: "number" }), "3");
  assert.equal(value("What semester are you currently in?", { type: "number" }), "5");
  assert.equal(value("Are you an active undergraduate student?", { type: "radio", options: ["Yes", "No"] }), "Yes");
  assert.equal(value("Status mahasiswa"), "Mahasiswa Aktif S1 Semester 5");
  assert.equal(value("Current student status", { type: "select", options: ["Graduated", "Currently Enrolled"] }), "Currently Enrolled");
  assert.equal(value("Apakah Anda berstatus mahasiswa aktif S1?", { ...select, options: [...select.options] }), "Ya");
  assert.equal(value("Are you not currently enrolled as an undergraduate student?", { ...select, options: [...select.options] }), undefined);
  assert.equal(value("Which areas of internship are you not interested in?"), undefined);
  assert.equal(value("Are you currently enrolled as a graduate student?", { ...select, options: [...select.options] }), undefined);
  assert.equal(value("Are you currently enrolled as an undergraduate student?", {}, { profile: { ...PROFILE, savedAnswers: {} } }), undefined);
});

test("a nearby answer cannot supply someone else's details, a source, credit, or consent", () => {
  for (const question of [
    "Reference Phone", "University's Email", "University Address", "Emergency Contact Name",
    "Parent Full Name", "Supervisor email", "Applicant's NIM", "Copy of reference CV",
    "Have you been referred by an Employee of OLIVER? If YES, please share their name.",
    "Apakah magang ini dikonversi menjadi SKS?", "Apakah Anda terdaftar dalam program MSIB?",
    "Will this internship count toward academic credit?", "Berapa hari per minggu dapat magang?",
    "Are you able to work full time in our office?", "How did you hear about us?",
    "Apakah Anda menyetujui kebijakan privasi?", "I consent to receiving job marketing emails.",
  ]) {
    assert.equal(value(question, {}, { answers: { "Phone": PROFILE.phone!, "Email": PROFILE.email, "I consent to processing my personal data.": "Yes", "How long are you available to commit to this internship?": "3 to 6 months" } }), undefined, question);
  }
  assert.equal(value("Copy of reference CV", { type: "file" }, { files: { resume: "resume.pdf" } }), undefined);
  assert.equal(value("How did you hear about us?", {}, { answers: { "How did you hear about us?": "University portal" } }), "University portal");
  assert.equal(value("Apakah magang ini dikonversi menjadi SKS?", { type: "radio", options: ["Ya", "Tidak"] }, { answers: { "test-input": "Tidak" } }), "Tidak");
  assert.equal(value("Consent to receive job alerts", { type: "checkbox" }, { answers: { "test-input": "No" } }), "No");
  assert.equal(value("Consent to receive job alerts", { type: "checkbox" }, { answers: { "test-input": "Ya" } }), "Yes");
  assert.equal(value("Consent to receive job alerts", { type: "checkbox" }, {
    profile: { ...PROFILE, savedAnswers: { "Consent to receive job alerts": "Yes" } },
  }), undefined);
  assert.equal(value("Do you have a disability?", { type: "radio", options: ["Yes", "No"] }), undefined);
  assert.equal(value("Do you have a disability?", { type: "radio", options: ["Yes", "No", "Decline to self-identify"] }), "Decline to self-identify");
  assert.equal(value("Veteran Status", { type: "radio", options: ["I am not a protected veteran", "I prefer not to answer"] }, {
    profile: { ...PROFILE, eeo: { veteran: "No" } },
  }), "I am not a protected veteran");
  assert.equal(isConsentPrompt("PDPA Notice"), true);
  assert.equal(isConsentPrompt("When can you start?"), false);
});

test("jurisdictions are scoped, and dial-code widgets use an explicit phone prefix", () => {
  assert.equal(value("Are you authorized to work in Singapore?"), "No");
  assert.equal(value("Apakah Anda memiliki izin untuk bekerja di Singapura?"), "No");
  assert.equal(value("Will you need visa sponsorship in Singapore?"), "Yes");
  assert.equal(value("Are you authorized to work in Canada?"), undefined);
  assert.equal(value("Are you authorized to work in Morocco?"), undefined);
  assert.equal(value("Will you need visa sponsorship in Morocco?"), undefined);
  assert.equal(value("Are you authorized to work in Indonesia or Spain?"), undefined);
  assert.equal(value("Are you authorized to work in Indonesia and Singapore?"), undefined);
  assert.equal(value("Are you legally allowed to work without a visa?"), undefined);
  assert.equal(value("What is the type of visa you hold in Indonesia?"), undefined);
  assert.equal(value("What is the expiration date of your work authorization in Indonesia?"), undefined);
  assert.equal(value("Are you authorized to work where this job is based?", {}, { job: { location: "Remote - Worldwide", remote: true } }), undefined);
  assert.equal(inferJurisdiction("", { location: "Boise, ID", remote: false }), "US");
  assert.equal(inferJurisdiction("", { location: "ID", remote: false }), "ID");
  assert.equal(value("Are you authorized to work in Indonesia?", { type: "select", options: ["Maybe", "No"] }), undefined);
  assert.equal(value("Where are you currently based?", { type: "select", options: ["Singapore", "Indonesia"] }), "Indonesia");
  const us = { ...PROFILE, location: "Brooklyn, NY", phone: "+1 555 010 0000" };
  assert.equal(value("Country", { type: "combobox" }, { profile: us }), "United States");
  assert.equal(value("Location (City)", { type: "combobox" }, { profile: us }), "Brooklyn, NY");
  const payroll = "Where do you plan on working from (for payroll tax purposes)?";
  assert.equal(value(payroll, { type: "combobox" }, { profile: us, job: { location: "New York, NY", remote: false } }), "Brooklyn, NY");
  assert.equal(value(payroll, { type: "combobox" }, { profile: us }), undefined);
  assert.equal(value("Phone country code", { type: "select", options: ["Indonesia (+62)", "Singapore (+65)"] }), "Indonesia (+62)");
  assert.equal(value("Phone country code", { type: "select", options: ["India (+91)", "Singapore (+65)"] }), undefined);
  assert.equal(value("Phone country code", {}, { profile: { ...PROFILE, phone: "081234567890" } }), undefined);
  assert.equal(value("Phone country code", { type: "select", options: ["Indonesia (+62)", "Singapore (+65)"] }, {
    profile: { ...PROFILE, phone: "+6281234567890" },
  }), "Indonesia (+62)");
});

test("monthly stipend, annual salary and currency preserve only the explicitly configured scope", () => {
  const monthly = { ...PROFILE, salaryExpectation: "IDR 3500000/month" };
  const annual = { ...PROFILE, salaryExpectation: "USD 40000/year" };
  const requested = "What is your expected monthly internship allowance in IDR?";
  const number = { type: "number" } as const;
  assert.equal(value("What is your expected monthly internship allowance?"), PROFILE.savedAnswers!["What is your expected monthly internship allowance?"]);
  assert.equal(value("What is your expected monthly internship allowance?", number), undefined);
  assert.equal(value(requested, number, { profile: monthly }), "3500000");
  assert.equal(value(requested, number, { profile: annual }), undefined);
  assert.equal(value("What is your expected monthly internship allowance in USD?", number, { profile: monthly }), undefined);
  assert.equal(value("What is your target compensation (USD/Year)?", number, { profile: annual }), "40000");
  assert.equal(value("What is your target compensation (USD/Year)?", number, { profile: monthly }), undefined);
  assert.equal(value("Berapa uang saku magang bulanan yang Anda harapkan dalam Rupiah?", number, { profile: monthly }), "3500000");
  assert.equal(value("Current monthly salary", number, { profile: monthly }), undefined);
  assert.equal(value(requested, number, { answers: { [requested]: "USD 40000/year" } }), undefined);
  assert.equal(value(requested, number, { answers: { [requested]: "3500000" } }), "3500000");
  assert.equal(lookup({ "Expected stipend ($/month)": "800" }, "Expected stipend (€/month)"), undefined);
  assert.equal(lookup({ "Expected salary (USD/year)": "40000" }, "Expected salary (USD/month)"), undefined);
});

test("public Lever reads preserve month control precision and fallback hints stay bilingual", async () => {
  const home = mkdtempSync(join(tmpdir(), "oa-wave3b-questions-"));
  const oldHome = process.env.OPENAPPLY_HOME;
  const oldFetch = globalThis.fetch;
  process.env.OPENAPPLY_HOME = home;
  const job: Job = {
    id: "lever:example:month", ats: "lever", company: "Example", boardSlug: "example", title: "Strategy Intern",
    location: "Jakarta, Indonesia", remote: false, description: "Strategy internship", url: "https://jobs.lever.co/example/00000000-0000-0000-0000-000000000000",
    applyUrl: "https://jobs.lever.co/example/00000000-0000-0000-0000-000000000000/apply",
    descriptionComplete: true, firstSeen: "2026-01-01", lastSeen: "2026-01-01", open: true,
  };
  const fields = [
    ["native", "Expected graduation date", 'type="month"'],
    ["masked", "Graduation date (MM/YYYY)", 'type="text" placeholder="MM/YYYY"'],
    ["full", "Available Start Date", 'type="date"'],
  ];
  globalThis.fetch = async () => new Response(`<form id="application-form">${fields.map(([name, label, attrs]) =>
    `<li class="application-question"><div class="application-label">${label}</div><div class="application-field"><input name="${name}" ${attrs} required></div></li>`).join("")}</form>`);
  try {
    const { formQuestions, applicationQuestionHints } = await import("../src/questions.js");
    assert.deepEqual((await formQuestions(job))?.map(({ key, type, datePrecision }) => [key, type, datePrecision]), [
      ["native", "date", "month"], ["masked", "date", "month"], ["full", "date", undefined],
    ]);
    const en = applicationQuestionHints(job, "en", PROFILE);
    const id = applicationQuestionHints(job, "id", PROFILE);
    assert.ok(en.some(hint => /academic credit.*Confirm/.test(hint)));
    assert.ok(id.some(hint => /SKS.*Konfirmasi/.test(hint)));
  } finally {
    const { closeDb } = await import("../src/db.js");
    closeDb();
    globalThis.fetch = oldFetch;
    if (oldHome === undefined) delete process.env.OPENAPPLY_HOME;
    else process.env.OPENAPPLY_HOME = oldHome;
    rmSync(home, { recursive: true, force: true });
  }
});
