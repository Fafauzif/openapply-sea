import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "oa-bootstrap-"));
process.env.OPENAPPLY_HOME = home;

const { loadProfile, loadResumeForLang } = await import("../src/profile.js");
const { bootstrapFromReport } = await import("../scripts/bootstrap-fauzi.js");

after(() => {
  rmSync(home, { recursive: true, force: true });
});

const FIXTURE_MD = `# Synthetic Report

## Part 4 · OpenApply master resume and bilingual framing

### English master resume

\`\`\`json
{
  "name": "Test Candidate",
  "headline": "English Studies Undergraduate | Strategy, Research, and Marketing",
  "contact": {
    "email": "test.candidate@example.com",
    "phone": "+62 800 0000 0000",
    "location": "Depok, Indonesia",
    "links": [
      "https://www.linkedin.com/in/test-candidate"
    ]
  },
  "summary": "English Studies undergraduate at Universitas Indonesia with an IPK of 3.51/4.00.",
  "experience": [
    {
      "company": "Example Org",
      "title": "Director of Marketing",
      "start": "2026-06",
      "end": "Present",
      "bullets": [
        "Directed 17 posts with measurable reach."
      ]
    }
  ],
  "education": [
    {
      "school": "Universitas Indonesia",
      "degree": "English Studies, undergraduate",
      "start": "2024-07",
      "end": "2028-08",
      "details": [
        "IPK: 3.51/4.00.",
        "TOEFL ITP Level 1: 633, May 2026."
      ]
    }
  ],
  "skills": ["Strategic marketing", "Research synthesis"]
}
\`\`\`

### Master resume in Bahasa Indonesia

\`\`\`json
{
  "name": "Test Candidate",
  "headline": "Mahasiswa Studi Inggris | Strategi, Riset, dan Pemasaran",
  "contact": {
    "email": "test.candidate@example.com",
    "phone": "+62 800 0000 0000",
    "location": "Depok, Indonesia",
    "links": [
      "https://www.linkedin.com/in/test-candidate"
    ]
  },
  "summary": "Mahasiswa Studi Inggris di Universitas Indonesia dengan IPK 3,51 dari 4,00.",
  "experience": [
    {
      "company": "Example Org",
      "title": "Direktur Pemasaran",
      "start": "2026-06",
      "end": "Present",
      "bullets": [
        "Mengarahkan 17 unggahan dengan jangkauan terukur."
      ]
    }
  ],
  "education": [
    {
      "school": "Universitas Indonesia",
      "degree": "S1 Studi Inggris, sedang ditempuh",
      "start": "2024-07",
      "end": "2028-08",
      "details": [
        "IPK 3,51 dari 4,00.",
        "TOEFL ITP Level 1: 633, Mei 2026."
      ]
    }
  ],
  "skills": ["Pemasaran strategis", "Sintesis hasil riset"]
}
\`\`\`
`;

test("bootstrapFromReport seeds bilingual profile and resumes into OPENAPPLY_HOME", () => {
  const fixturePath = join(home, "fixture-report.md");
  writeFileSync(fixturePath, FIXTURE_MD, "utf8");

  const result = bootstrapFromReport(fixturePath);
  assert.ok(result.profile);
  assert.ok(result.resume);

  const profile = loadProfile();
  assert.ok(profile, "profile.json should be saved");
  assert.equal(profile.firstName, "Test");
  assert.equal(profile.lastName, "Candidate");
  assert.equal(profile.email, "test.candidate@example.com");
  assert.equal(profile.phone, "+62 800 0000 0000");

  assert.equal(profile.workAuthByCountry?.ID, true);
  assert.equal(profile.workAuthByCountry?.SG, false);
  assert.equal(profile.sponsorshipByCountry?.ID, false);
  assert.equal(profile.sponsorshipByCountry?.SG, true);

  assert.equal(profile.academicAvailability?.gpa, "3.51");
  assert.equal(profile.academicAvailability?.gpaScale, "4.00");
  assert.equal(profile.academicAvailability?.toeflItp, "633");
  assert.equal(profile.academicAvailability?.semesterEnd, "2026-12-18");

  assert.ok(profile.targets?.excludeTracks?.includes("mt"));
  assert.ok(profile.targets?.tierCompanies?.tier1Consulting?.includes("McKinsey"));
  assert.ok(profile.targets?.tierCompanies?.tier1Consulting?.includes("Accenture"));
  assert.equal(profile.education?.[0]?.school, "Universitas Indonesia");
  assert.ok((profile.proofPoints?.length ?? 0) > 0);
  assert.ok(profile.savedAnswers && Object.keys(profile.savedAnswers).length > 0);

  const enResume = loadResumeForLang("en");
  const idResume = loadResumeForLang("id");
  assert.ok(enResume, "English resume should be saved");
  assert.ok(idResume, "Indonesian resume should be saved");
  assert.ok(enResume.experience.length > 0);
  assert.ok(enResume.education.length > 0);
  assert.ok(idResume.experience.length > 0);
  assert.ok(idResume.education.length > 0);
  assert.equal(idResume.experience[0].title, "Direktur Pemasaran");
});
