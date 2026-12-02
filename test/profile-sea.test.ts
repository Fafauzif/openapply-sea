import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ats, Board, Profile, Resume } from "../src/types.js";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-profile-sea-"));
const profile = await import("../src/profile.js");

test("extended Ats and Board types accept SEA sources, searchQueries, and tier", () => {
  const seaAts: Ats[] = [
    "successfactors",
    "eightfold",
    "breezyhr",
    "kalibrr",
    "glints",
    "icims",
    "yello",
    "avature",
    "exa",
    "jsearch",
  ];
  const board: Board = {
    ats: seaAts[0],
    slug: "mckinsey-id",
    company: "McKinsey & Company",
    searchQueries: ["Business Analyst Intern Jakarta", "Management Consulting Intern"],
    tier: "tier_1_consulting",
  };
  assert.equal(seaAts.length, 10);
  assert.equal(board.tier, "tier_1_consulting");
  assert.equal(board.searchQueries?.length, 2);
});

test("saveProfile deep-merges country auth, sponsorship, academicAvailability, and targets.tierCompanies without clobbering", () => {
  const initialPatch: Partial<Profile> = {
    firstName: "Ayu",
    lastName: "Pratama",
    email: "ayu@example.com",
    workAuthByCountry: { ID: true },
    sponsorshipByCountry: { ID: false },
    academicAvailability: { semesterEnd: "2026-06", gpa: "3.85", gpaScale: "4.0" },
    targets: {
      titles: ["Product Intern"],
      tierCompanies: { tier1Consulting: ["McKinsey", "Accenture"] },
      excludeTracks: ["sales"],
    },
  };
  profile.saveProfile(initialPatch);

  const merged = profile.saveProfile({
    workAuthByCountry: { SG: false },
    sponsorshipByCountry: { SG: true },
    academicAvailability: { toeflItp: "610", yearOfStudy: "3rd Year" },
    targets: {
      tierCompanies: { tier1Mnc: ["Google", "Microsoft"], tier2SeaTech: ["Grab", "GoTo"] },
    },
  });

  const loaded = profile.loadProfile()!;
  assert.deepEqual(loaded, merged);
  assert.deepEqual(loaded.workAuthByCountry, { ID: true, SG: false });
  assert.deepEqual(loaded.sponsorshipByCountry, { ID: false, SG: true });
  assert.deepEqual(loaded.academicAvailability, {
    semesterEnd: "2026-06",
    gpa: "3.85",
    gpaScale: "4.0",
    toeflItp: "610",
    yearOfStudy: "3rd Year",
  });
  assert.deepEqual(loaded.targets, {
    titles: ["Product Intern"],
    tierCompanies: {
      tier1Consulting: ["McKinsey", "Accenture"],
      tier1Mnc: ["Google", "Microsoft"],
      tier2SeaTech: ["Grab", "GoTo"],
    },
    excludeTracks: ["sales"],
  });

  // Also preserves excludeTracks when coerced from comma-separated string
  const coerced = profile.saveProfile({
    targets: { excludeTracks: "customer support, telesales" as unknown as string[] },
  });
  assert.deepEqual(coerced.targets?.excludeTracks, ["customer support", "telesales"]);
  assert.deepEqual(coerced.targets?.tierCompanies?.tier1Consulting, ["McKinsey", "Accenture"]);
});

test("saveResume normalizes translations.id and loadResumeForLang falls back to English contact when omitted", () => {
  assert.equal(profile.loadResumeForLang("en"), undefined);
  assert.equal(profile.loadResumeForLang("id"), undefined);

  const enOnly: Resume = {
    name: "Ayu Pratama",
    contact: {
      email: "ayu@example.com",
      phone: "+62-812-0000-0000",
      location: "Jakarta, Indonesia",
      links: ["https://linkedin.com/in/ayu"],
    },
    experience: [{ company: "Acme ID", title: "Software Intern", bullets: ["Built API"] }],
    education: [{ school: "Universitas Indonesia", degree: "S.Kom" }],
  };
  profile.saveResume(enOnly);
  assert.equal(profile.loadResumeForLang("en")?.name, "Ayu Pratama");
  assert.equal(profile.loadResumeForLang("id"), undefined);

  // Save with translations.id omitting contact and using sloppy fields for normalizeResume
  profile.saveResume({
    ...enOnly,
    translations: {
      id: {
        name: " Ayu Pratama ",
        headline: "Mahasiswa Ilmu Komputer",
        contact: undefined as unknown as Resume["contact"],
        experience: [{ company: "Acme ID", title: "Magang Rekayasa Perangkat Lunak", bullets: [42, "Membangun API"] as unknown as string[] }],
        skills: "TypeScript, Python" as unknown as string[],
      } as unknown as Omit<Resume, "translations">,
    },
  });

  const saved = profile.loadResume()!;
  assert.equal(saved.translations?.id?.name, "Ayu Pratama");
  assert.deepEqual(saved.translations?.id?.experience[0].bullets, ["42", "Membangun API"]);
  assert.deepEqual(saved.translations?.id?.skills, ["TypeScript", "Python"]);
  assert.deepEqual(saved.translations?.id?.education, []);

  const idResume = profile.loadResumeForLang("id")!;
  assert.equal(idResume.name, "Ayu Pratama");
  assert.equal(idResume.headline, "Mahasiswa Ilmu Komputer");
  assert.deepEqual(idResume.contact, enOnly.contact);
  assert.equal(idResume.experience[0].title, "Magang Rekayasa Perangkat Lunak");

  // Partial contact on translations.id overrides provided fields and falls back for omitted ones
  profile.saveResume({
    ...enOnly,
    translations: {
      id: {
        name: "Ayu Pratama",
        contact: { location: "Bandung, Indonesia" },
        experience: [{ company: "Acme ID", title: "Magang", bullets: ["Membangun API"] }],
        education: [{ school: "Universitas Indonesia" }],
      },
    },
  });
  const idPartial = profile.loadResumeForLang("id")!;
  assert.deepEqual(idPartial.contact, {
    email: "ayu@example.com",
    phone: "+62-812-0000-0000",
    location: "Bandung, Indonesia",
    links: ["https://linkedin.com/in/ayu"],
  });
});
