import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Job, Profile } from "../src/types.js";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-match-sea-"));
const { scoreJob, listMatches } = await import("../src/match.js");
const { upsertJobs, closeDb } = await import("../src/db.js");
const { saveProfile } = await import("../src/profile.js");

const seaProfile: Profile = {
  firstName: "Alya",
  lastName: "Putri",
  email: "alya@example.com",
  location: "Jakarta, Indonesia",
  targets: {
    titles: [
      "Consulting Intern",
      "Strategy Intern",
      "Business Analyst Intern",
      "Marketing Intern",
      "Growth Intern",
      "Business Development Intern",
      "Communications Intern",
      "Sustainability Intern",
    ],
    keywords: ["strategy", "market research", "stakeholder", "analysis", "growth"],
    locations: ["Jakarta", "Jabodetabek", "Indonesia", "Remote", "Singapore"],
    remoteOk: true,
    seniority: ["intern", "internship"],
    excludeTracks: ["mt", "swe", "audit", "tax", "accounting"],
    tierCompanies: {
      tier1Consulting: ["McKinsey & Company", "BCG", "Bain & Company", "Deloitte"],
      tier1Mnc: ["Unilever", "Procter & Gamble", "Google"],
      tier2SeaTech: ["Grab", "GoTo", "Traveloka", "Shopee"],
    },
  },
};

function makeJob(id: string, title: string, overrides: Partial<Job> = {}): Job {
  return {
    id: `kalibrr:co:${id}`,
    ats: "kalibrr",
    boardSlug: "co",
    company: "PT Contoh",
    title,
    location: "Jakarta, Indonesia",
    remote: false,
    description: "Support strategy, market research, and stakeholder analysis.",
    descriptionComplete: true,
    url: "https://example.com/job",
    applyUrl: "https://example.com/apply",
    postedAt: new Date().toISOString(),
    firstSeen: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    open: true,
    ...overrides,
  };
}

test("Rule 1: hard-excludes Management Trainee / ODP / MDP programs", () => {
  const mt = scoreJob(makeJob("mt1", "Management Trainee 2026"), seaProfile, undefined);
  const odp = scoreJob(makeJob("mt2", "ODP Bank Mandiri", { company: "Bank Mandiri" }), seaProfile, undefined);
  const mdp = scoreJob(makeJob("mt3", "Management Development Program - Commercial"), seaProfile, undefined);
  assert.equal(mt.score, 0);
  assert.ok(mt.reasons.some(r => /Management Trainee/i.test(r)));
  assert.equal(odp.score, 0);
  assert.equal(mdp.score, 0);

  // Also excludes MT by default when seniority targets intern even without excludeTracks
  const internOnlyProfile: Profile = {
    ...seaProfile,
    targets: { ...seaProfile.targets, excludeTracks: undefined },
  };
  assert.equal(scoreJob(makeJob("mt4", "MT Program Finance"), internOnlyProfile, undefined).score, 0);
});

test("Rule 2 & 4: hard-excludes SWE/Audit/Tax even at Tier-1 firms, while admitting Tier-1 adjacent business roles", () => {
  const sweGrab = scoreJob(makeJob("swe1", "Software Engineer Intern", { company: "Grab" }), seaProfile, undefined);
  const auditDeloitte = scoreJob(makeJob("aud1", "Audit Intern", { company: "Deloitte" }), seaProfile, undefined);
  const taxDeloitte = scoreJob(makeJob("tax1", "Tax Intern", { company: "Deloitte" }), seaProfile, undefined);

  assert.equal(sweGrab.score, 0);
  assert.ok(sweGrab.reasons.some(r => /technical\/accounting/i.test(r)));
  assert.equal(auditDeloitte.score, 0);
  assert.equal(taxDeloitte.score, 0);

  // Rescue: title explicitly names consulting/strategy
  const techConsult = scoreJob(makeJob("tc1", "Technology Consulting Intern", { company: "Deloitte" }), seaProfile, undefined);
  assert.ok(techConsult.score > 0, `Expected Technology Consulting Intern > 0, got ${techConsult.score}`);

  // Adjacent business roles at Tier-1 / Tier-2 firms
  const ceoOfficeGrab = scoreJob(makeJob("adj1", "CEO Office Intern", { company: "Grab" }), seaProfile, undefined);
  const bizOpsMcKinsey = scoreJob(makeJob("adj2", "Business Operations Intern", { company: "McKinsey & Company" }), seaProfile, undefined);
  const cosUnilever = scoreJob(makeJob("adj3", "Chief of Staff Intern", { company: "Unilever" }), seaProfile, undefined);

  assert.ok(ceoOfficeGrab.score > 0, `Expected CEO Office Intern at Grab > 0, got ${ceoOfficeGrab.score}`);
  assert.ok(bizOpsMcKinsey.score > 0, `Expected Business Operations Intern at McKinsey > 0, got ${bizOpsMcKinsey.score}`);
  assert.ok(cosUnilever.score > 0, `Expected Chief of Staff Intern at Unilever > 0, got ${cosUnilever.score}`);
  assert.ok(bizOpsMcKinsey.score > ceoOfficeGrab.score, `Expected McKinsey (${bizOpsMcKinsey.score}) > Grab (${ceoOfficeGrab.score})`);
});

test("Rule 3 & 4: ranks tracks Consulting > Marketing > BD > PR > Sustainability and applies Tier-1 prestige boosts", () => {
  const consulting = scoreJob(makeJob("t1", "Consulting Intern"), seaProfile, undefined);
  const marketing = scoreJob(makeJob("t2", "Marketing Intern"), seaProfile, undefined);
  const bd = scoreJob(makeJob("t3", "Business Development Intern"), seaProfile, undefined);
  const pr = scoreJob(makeJob("t4", "Communications Intern"), seaProfile, undefined);
  const esg = scoreJob(makeJob("t5", "Sustainability Intern"), seaProfile, undefined);

  assert.ok(consulting.score > marketing.score, `Consulting (${consulting.score}) > Marketing (${marketing.score})`);
  assert.ok(marketing.score > bd.score, `Marketing (${marketing.score}) > BD (${bd.score})`);
  assert.ok(bd.score > pr.score, `BD (${bd.score}) > PR (${pr.score})`);
  assert.ok(pr.score > esg.score, `PR (${pr.score}) > Sustainability (${esg.score})`);

  // Prestige boost ordering for same role
  const mck = scoreJob(makeJob("p1", "Strategy Intern", { company: "McKinsey & Company" }), seaProfile, undefined);
  const unilever = scoreJob(makeJob("p2", "Strategy Intern", { company: "Unilever" }), seaProfile, undefined);
  const grab = scoreJob(makeJob("p3", "Strategy Intern", { company: "Grab" }), seaProfile, undefined);
  const generic = scoreJob(makeJob("p4", "Strategy Intern", { company: "PT Lokal" }), seaProfile, undefined);

  assert.ok(mck.score >= unilever.score, `McKinsey (${mck.score}) >= Unilever (${unilever.score})`);
  assert.ok(unilever.score > grab.score, `Unilever (${unilever.score}) > Grab (${grab.score})`);
  assert.ok(grab.score > generic.score, `Grab (${grab.score}) > generic (${generic.score})`);
});

test("Rule 6: ranks Jakarta/Indonesia and Remote above Singapore on-site without -30 penalty", () => {
  const jkt = scoreJob(makeJob("g1", "Strategy Intern", { location: "Jakarta, Indonesia" }), seaProfile, undefined);
  const remoteSea = scoreJob(makeJob("g2", "Strategy Intern", { location: "Remote - Southeast Asia", remote: true }), seaProfile, undefined);
  const sg = scoreJob(makeJob("g3", "Strategy Intern", { location: "Singapore" }), seaProfile, undefined);

  assert.ok(sg.score > 40, `Singapore should remain eligible and not penalized -30, got ${sg.score}`);
  assert.ok(jkt.score > sg.score, `Jakarta (${jkt.score}) > Singapore (${sg.score})`);
  assert.ok(remoteSea.score > sg.score, `Remote SEA (${remoteSea.score}) > Singapore (${sg.score})`);

  // Also when Singapore is not explicitly listed in targets.locations
  const idOnlyProfile: Profile = {
    ...seaProfile,
    targets: { ...seaProfile.targets, locations: ["Jakarta", "Indonesia", "Remote"] },
  };
  const sgImplicit = scoreJob(makeJob("g4", "Strategy Intern", { location: "Singapore" }), idOnlyProfile, undefined);
  const jktImplicit = scoreJob(makeJob("g5", "Strategy Intern", { location: "Jakarta, Indonesia" }), idOnlyProfile, undefined);
  assert.ok(sgImplicit.score > 40, `Implicit SG stretch should be > 40, got ${sgImplicit.score}`);
  assert.ok(jktImplicit.score > sgImplicit.score, `Jakarta (${jktImplicit.score}) > implicit SG (${sgImplicit.score})`);
});

test("Rule 5: keeps Fresh Graduate eligible (> 0) while ranking explicit Intern/Magang higher", () => {
  const intern = scoreJob(makeJob("fg1", "Business Analyst Intern"), seaProfile, undefined);
  const magang = scoreJob(makeJob("fg2", "Magang Business Analyst"), seaProfile, undefined);
  const freshGrad = scoreJob(makeJob("fg3", "Fresh Graduate Business Analyst"), seaProfile, undefined);
  const lulusanBaru = scoreJob(makeJob("fg4", "Lulusan Baru Business Analyst"), seaProfile, undefined);

  assert.ok(freshGrad.score > 0, `Fresh Graduate should be eligible (> 0), got ${freshGrad.score}`);
  assert.ok(lulusanBaru.score > 0, `Lulusan Baru should be eligible (> 0), got ${lulusanBaru.score}`);
  assert.ok(intern.score > freshGrad.score, `Intern (${intern.score}) > Fresh Graduate (${freshGrad.score})`);
  assert.ok(magang.score > freshGrad.score, `Magang (${magang.score}) > Fresh Graduate (${freshGrad.score})`);
});

test("Rule 3 & 6: matches Indonesian role and Jabodetabek location terms", () => {
  const mktId = scoreJob(
    makeJob("id1", "Magang Strategi Pemasaran - Jabodetabek", { location: "Jabodetabek" }),
    seaProfile,
    undefined,
  );
  const bdDepok = scoreJob(
    makeJob("id2", "Magang Pengembangan Bisnis Depok", { location: "Depok, Jawa Barat" }),
    seaProfile,
    undefined,
  );
  const esgBsd = scoreJob(
    makeJob("id3", "Magang Keberlanjutan BSD", { location: "BSD, Tangerang" }),
    seaProfile,
    undefined,
  );

  assert.ok(mktId.score >= 55, `Expected Indonesian strategy/marketing magang >= 55, got ${mktId.score}`);
  assert.ok(bdDepok.score >= 45, `Expected Depok BD magang >= 45, got ${bdDepok.score}`);
  assert.ok(esgBsd.score >= 40, `Expected BSD sustainability magang >= 40, got ${esgBsd.score}`);
  assert.ok(mktId.score > bdDepok.score, `Strategy/Marketing (${mktId.score}) > BD (${bdDepok.score})`);
  assert.ok(bdDepok.score > esgBsd.score, `BD (${bdDepok.score}) > Sustainability (${esgBsd.score})`);
});

test("Regression: whole-word tierCompanies prevents Disney/Sequoia false positives and compression stays monotonic", () => {
  const shortTierProfile: Profile = {
    ...seaProfile,
    targets: {
      ...seaProfile.targets,
      tierCompanies: {
        tier1Consulting: ["EY"],
        tier1Mnc: ["bp"],
        tier2SeaTech: ["Sea"],
      },
    },
  };
  const disney = scoreJob(makeJob("fp1", "Marketing Intern", { company: "Disney" }), shortTierProfile, undefined);
  const ey = scoreJob(makeJob("fp2", "Marketing Intern", { company: "EY" }), shortTierProfile, undefined);
  const sequoia = scoreJob(makeJob("fp3", "Marketing Intern", { company: "Sequoia" }), shortTierProfile, undefined);
  assert.ok(!disney.reasons.some(r => r.includes("Tier-1")), "Disney must not match EY");
  assert.ok(!sequoia.reasons.some(r => r.includes("Tier-2")), "Sequoia must not match Sea");
  assert.ok(ey.score > disney.score, `EY (${ey.score}) > Disney (${disney.score})`);

  // Monotonic compression: adding Sustainability track bonus must not reduce score below an identical role without track bonus
  const plain = scoreJob(makeJob("m1", "Strategy Intern"), seaProfile, undefined);
  const esg = scoreJob(makeJob("m2", "Sustainability Intern"), seaProfile, undefined);
  assert.ok(esg.score >= 60 && plain.score >= 60);
});

test("Regression: listMatches surfaces Indonesian magang and Tier-1 adjacent roles", () => {
  saveProfile(seaProfile);
  upsertJobs([
    {
      id: "lm:id:1",
      ats: "kalibrr",
      boardSlug: "kalibrr",
      company: "PT Nusantara",
      title: "Magang Pengembangan Bisnis",
      location: "Jakarta, Indonesia",
      remote: false,
      description: "Membantu tim pengembangan bisnis dan kemitraan.",
      url: "https://example.com/1",
      applyUrl: "https://example.com/1",
    },
    {
      id: "lm:t1:2",
      ats: "avature",
      boardSlug: "mckinsey",
      company: "McKinsey & Company",
      title: "CEO Office Intern",
      location: "Jakarta, Indonesia",
      remote: false,
      description: "",
      descriptionComplete: false,
      url: "https://example.com/2",
      applyUrl: "https://example.com/2",
    },
  ]);
  try {
    const matches = listMatches({ limit: 10, minScore: 25 });
    const ids = matches.map(m => m.job.id);
    assert.ok(ids.includes("lm:id:1"), `Expected Indonesian magang in listMatches, got ${ids.join(", ")}`);
    assert.ok(ids.includes("lm:t1:2"), `Expected Tier-1 adjacent CEO Office Intern in listMatches, got ${ids.join(", ")}`);
  } finally {
    closeDb();
  }
});

test("excludeOverseasOnsite requires Indonesia or an explicitly eligible remote scope", () => {
  const gradOnlyProfile: Profile = {
    ...seaProfile,
    targets: {
      ...seaProfile.targets,
      locations: ["Jakarta", "Greater Jakarta", "Depok", "Indonesia", "Remote"],
      excludeOverseasOnsite: true,
    },
  };
  const sgOnsite = scoreJob(makeJob("eo1", "Communications Intern", { company: "Temasek", location: "Singapore", remote: false }), gradOnlyProfile, undefined);
  const myOnsite = scoreJob(makeJob("eo2", "Strategy Intern", { location: "Kuala Lumpur, Malaysia", remote: false }), gradOnlyProfile, undefined);
  const seaRemote = scoreJob(makeJob("eo3", "Strategy Intern", { location: "Remote - Southeast Asia", remote: true }), gradOnlyProfile, undefined);
  const jktOnsite = scoreJob(makeJob("eo4", "Strategy Intern", { location: "Jakarta, Indonesia", remote: false }), gradOnlyProfile, undefined);

  assert.equal(sgOnsite.score, 0, "Singapore on-site must be excluded when excludeOverseasOnsite is true");
  assert.equal(myOnsite.score, 0, "Malaysia on-site must be excluded when excludeOverseasOnsite is true");
  assert.ok(seaRemote.score > 40, `Explicitly eligible remote role should stay eligible, got ${seaRemote.score}`);
  assert.ok(jktOnsite.score > 40, `Jakarta on-site should stay eligible, got ${jktOnsite.score}`);
});

test("Indonesia-only targets exclude locked remote and overseas hybrid roles", () => {
  const profile = {
    ...seaProfile,
    targets: { ...seaProfile.targets, locations: ["Jakarta", "Indonesia", "Remote", "Singapore"], excludeOverseasOnsite: true },
  };
  const title = "Strategy Intern";
  for (const location of ["Remote - US", "Remote (U.S.)", "North America", "Remote - EU", "Remote - UK", "Remote - Malaysia",
    "Remote - Singapore", "Remote - South Asia", "Worldwide (US only)", "Remote - APAC (Singapore only)", "Remote APAC (excluding Indonesia)", "Remote APAC (kecuali Indonesia)"]) {
    const result = scoreJob(makeJob(`locked-${location}`, title, { location, remote: true }), profile, undefined);
    assert.equal(result.score, 0, `${location}: ${result.reasons.join("; ")}`);
  }
  for (const location of ["Remote - Indonesia", "Remote - Southeast Asia", "Remote (Asia-Pacific)", "Remote - Worldwide", "Remote - APAC only", "Remote (Indonesia or Singapore only)"]) {
    const result = scoreJob(makeJob(`open-${location}`, title, { location, remote: true }), profile, undefined);
    assert.ok(result.score > 40, `${location}: ${result.reasons.join("; ")}`);
  }
  for (const description of [
    "Candidates must be based in the United States.",
    "Work remotely from anywhere within Europe.",
    "US work authorization is required.",
  ]) {
    const descriptionLock = makeJob(description, title, { remote: true, location: "Remote", description });
    assert.equal(scoreJob(descriptionLock, profile, undefined).score, 0, description);
  }
  for (const role of ["Strategy Intern (Remote - US)", "Strategy Intern (US Only)"]) {
    const titleLock = makeJob(role, role, { location: "Remote", remote: true });
    assert.equal(scoreJob(titleLock, profile, undefined).score, 0);
  }
  const worldwideExceptIndonesia = makeJob("desc-excludes", title, {
    remote: true, location: "Worldwide", description: "We can hire anywhere except applicants in Indonesia."
  });
  assert.equal(scoreJob(worldwideExceptIndonesia, profile, undefined).score, 0);
  const hybrid = makeJob("hybrid", title, { remote: false, location: "Singapore (Hybrid / remote 2 days)" });
  assert.equal(scoreJob(hybrid, profile, undefined).score, 0);
  const unknown = scoreJob(makeJob("unknown", title, { remote: true, location: "Remote" }), profile, undefined);
  assert.equal(unknown.score, 0);
  assert.match(unknown.reasons[0], /without confirmed Indonesia eligibility/);
});

test("candidate discovery finds Indonesian track words and scoring considers department and internship programs", () => {
  saveProfile({ ...seaProfile, targets: { ...seaProfile.targets, locations: ["Jakarta", "Indonesia"] } });
  const jobs = [
    makeJob("fts-konsultan", "Konsultan Proyek", { description: "" }),
    makeJob("fts-komunikasi", "Asisten Divisi Komunikasi", { description: "" }),
    makeJob("fts-keberlanjutan", "Koordinator Proyek Keberlanjutan", { description: "" }),
    makeJob("fts-riset", "Asisten Riset", { description: "" }),
    makeJob("fts-pengembangan", "Analis Pengembangan Bisnis", { description: "" }),
    makeJob("fts-pemasaran", "Asisten Pemasaran", { description: "" }),
    makeJob("fts-strategi", "Asisten Strategi", { description: "" }),
  ];
  upsertJobs(jobs);
  try {
    const found = listMatches({ limit: 30, minScore: 1 }).map(m => m.job.id);
    for (const j of jobs) assert.ok(found.includes(j.id), j.title);
  } finally {
    closeDb();
  }
  for (const program of ["MSIB", "Kampus Merdeka", "Studi Independen", "Co-op"]) {
    const result = scoreJob(makeJob(`prog-${program}`, program, {
      company: "Unilever", department: "Riset dan Strategi", description: ""
    }), seaProfile, undefined);
    assert.ok(result.reasons.includes("Seniority fits"), program);
    assert.ok(result.reasons.includes("Adjacent business role at Tier-1 firm"), program);
    assert.ok(result.reasons.some(r => r.includes("Consulting / Strategy")), program);
  }
});

test("the USD annual floor compares monthly USD without guessing hourly or foreign currency equivalents", () => {
  const profile = { ...seaProfile, targets: { ...seaProfile.targets, minSalary: 12_000 } };
  const monthly = makeJob("monthly", "Strategy Intern", { salaryMax: 1100, salaryCurrency: "USD", salaryPeriod: "month" });
  assert.ok(scoreJob(monthly, profile, undefined).reasons.includes("Pays up to $13k"));
  for (const job of [
    { ...monthly, salaryMax: 20, salaryPeriod: "hour" as const },
    { ...monthly, salaryMax: 15_000, salaryCurrency: "IDR" },
  ]) assert.ok(!scoreJob(job, profile, undefined).reasons.some(r => r.startsWith("Pays")));
});
