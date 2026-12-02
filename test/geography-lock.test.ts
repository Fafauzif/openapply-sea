import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Job, Profile } from "../src/types.js";

const home = mkdtempSync(join(tmpdir(), "oa-geography-lock-"));
process.env.OPENAPPLY_HOME = home;
const db = await import("../src/db.js");
const { assertJobGeography, isOutsideOnsite, listMatches, scoreJob, searchEligibleJobs } = await import("../src/match.js");
const { saveProfile } = await import("../src/profile.js");
const engine = await import("../src/apply/engine.js");
const locked: Profile = { location: "Jakarta, Indonesia", targets: { titles: ["Strategy Intern"], locations: ["Indonesia", "Singapore", "Remote"], excludeOverseasOnsite: true } };
const unlocked: Profile = { ...locked, targets: { ...locked.targets, excludeOverseasOnsite: false } };
const job = (location: string, remote: boolean, description = "", title = "Strategy Intern"): Job => ({
  id: `test:${location}`, title, company: "Test Company", ats: "other", boardSlug: "test", location, remote, description, descriptionComplete: true,
  url: "https://fixture.invalid/role", applyUrl: "https://fixture.invalid/role", open: true,
  firstSeen: "2026-01-01T00:00:00.000Z", lastSeen: "2026-01-01T00:00:00.000Z",
});

after(() => { db.closeDb(); rmSync(home, { recursive: true, force: true }); });

const eligible: Array<[string, boolean, string?, string?]> = [
  ["Jakarta (Work from Office)", false], ["Hybrid - Jakarta", true], ["Jakarta Selatan, ID", false],
  ["Depok (WFO)", false], ["Bandung (Hibrida)", true], ["Bali - Remote", true],
  ["Palembang", false], ["Padang", false], ["Karawang Branch/HO", false], ["Pekanbaru", false],
  ["Lampung", false], ["Balikpapan", false], ["Samarinda", false], ["Serpong", false], ["ID", false],
  ["IDN", false], ["Remote - ID", true], ["Remote Indonesia", false], ["Remote – APAC", false],
  ["Remote: SEA", true], ["Remote - Southeast Asia", true], ["Remote (Asia-Pacific)", true],
  ["Remote - Worldwide", true], ["Remote - Anywhere", true], ["Worldwide", true],
  ["Remote - APAC only", true], ["Remote (Indonesia or Singapore only)", true],
  ["Remote - Worldwide (excluding US)", true], ["Remote APAC (UTC+7)", true],
  ["Remote", true, "Applicants must reside in Indonesia."],
  ["Remote", true, "This position is open to candidates based in Southeast Asia."],
  ["Remote", true, "Work remotely from anywhere within Indonesia."],
  ["Remote", true, "", "Strategy Intern (Remote - APAC)"],
  ["", false, "This role can be performed remotely from anywhere in the world."],
  ["Globally remote", true],
  ["Remote (Anywhere in the world)", true, "Remote-first (anywhere with at least 6 hr overlap with US west coast)",
    "Full-Stack Software Engineer (Remote, US West Timezone Overlap)"],
  ["Remote (APAC); Remote (Philippines)", true], ["Remote (APAC); Singapore", true],
  ["Global, Remote; Any of our Offices (Kyiv / Lviv / Warsaw)", true],
];

const excluded: Array<[string, boolean, string?, string?]> = [
  ["Hybrid - Kuala Lumpur", true], ["Singapore (Hybrid / remote 2 days)", false], ["Onsite - Singapore", false],
  ["Singapore", true], ["Kuala Lumpur", false], ["Ho Chi Minh City", false], ["Jakarta / Singapore Hybrid", true],
  ["Remote - Jakarta / WFO Singapore", true], ["Boise, ID", false], ["Twin Falls, ID (Remote)", true],
  ["Idaho", true], ["Jakarta Office (Idaho)", false], ["", false], ["", true], ["Remote", true],
  ["Papua New Guinea", false], ["Remote - Papua New Guinea", true],
  ["Remote", false], ["WFH", true], ["Remote Asia", true], ["Asia", true], ["Remote UK or EU", true],
  ["Remote from anywhere in Asia", true], ["Global remote - Asia", true],
  ["Remote (US/Canada)", true], ["Remote (U.S.)", true], ["Remote - LATAM", true],
  ["Remote - North America", true], ["Remote - Malaysia", true], ["Remote - South Asia", true],
  ["Worldwide (US only)", true], ["Remote - Worldwide (Canada citizens only)", true],
  ["Remote - APAC (Singapore Citizen Only)", true], ["Remote APAC (Singapore only)", true],
  ["Remote APAC (excluding Indonesia)", true], ["Remote SEA (kecuali Indonesia)", true],
  ["Remote APAC (excl. Indonesia)", true], ["Remote APAC (Indonesia ineligible)", true],
  ["Remote APAC (Singapore and Malaysia)", true], ["APAC", false],
  ["Remote - APAC", true, "Only Singaporean citizens may apply."],
  ["Remote - Worldwide", true, "US work authorization is required."],
  ["Remote - Worldwide", true, "Candidates must be based in the United States."],
  ["Remote - Worldwide", true, "Work remotely from anywhere within Europe."],
  ["Remote - Worldwide", true, "We can hire anywhere except applicants in Indonesia."],
  ["Remote - Worldwide", true, "Must work on-site in Singapore two days each week."],
  ["Remote - Worldwide", true, "Swiss citizens only."],
  ["Remote (APAC); Malaysia only", true],
  ["Remote (Worldwide); US work authorization is required", true],
  ["Remote (APAC); Singapore Citizen Only", true], ["Remote - APAC hours", true],
  ["Remote - APAC", true, "We welcome every qualified candidate eligible to work in the United States. Visa sponsorship is not available for this role."],
  ["Jakarta", false, "Kandidat harus berdomisili di Indonesia. UK work authorization required."],
  ["Jakarta", false, "", "Strategy Intern (Singapore Citizen Only)"],
  ["Remote", true, "", "Strategy Intern (Remote - EU)"],
];

for (const [location, remote, description, title] of eligible) {
  const listing = job(location, remote, description, title);
  test(`locked geography allows ${[location, description, title].filter(Boolean).join(" | ")}`, () => {
    assert.doesNotThrow(() => assertJobGeography(listing, locked));
    assert.equal(isOutsideOnsite(listing, locked), false);
    assert.ok(scoreJob(listing, locked, undefined).score > 0);
  });
}
for (const [location, remote, description, title] of excluded) {
  const listing = job(location, remote, description, title);
  test(`locked geography rejects ${[location, description, title].filter(Boolean).join(" | ") || "empty location"} (remote flag ${remote})`, () => {
    assert.throws(() => assertJobGeography(listing, locked), /Cannot apply: Excluded/);
    assert.equal(isOutsideOnsite(listing, locked), true);
    assert.equal(scoreJob(listing, locked, undefined).score, 0);
    assert.doesNotThrow(() => assertJobGeography(listing, unlocked));
  });
}

test("eligible search uses the same region guard before pagination, counts and explicit location filters", () => {
  db.upsertJobs([job("Worldwide", true), job("Remote - APAC (Singapore Citizen Only)", true), job("Karawang Branch/HO", false),
    job("Balikpapan", false), job("Boise, ID", false), job("Padang", false), job("Remote - Canada", true)]);
  assert.equal(searchEligibleJobs({ query: "strategy", limit: 1 }, locked).total, 4);
  assert.equal(searchEligibleJobs({ query: "strategy", limit: 1, offset: 3 }, locked).jobs.length, 1);
  assert.equal(searchEligibleJobs({ query: "strategy", limit: 1, offset: 4 }, locked).jobs.length, 0);
  assert.equal(searchEligibleJobs({ location: "Canada" }, locked).total, 0);
  assert.equal(searchEligibleJobs({ location: "Canada" }, unlocked).total, 1);
  assert.equal(searchEligibleJobs({ region: "indonesia" }, locked).total, 3);
  assert.equal(searchEligibleJobs({ region: "remote" }, locked).total, 1);
});

test("direct application job IDs are checked before any browser operation", async () => {
  saveProfile(locked);
  const id = "test:Remote - Canada";
  await assert.rejects(engine.inspectForm(id), /Cannot apply: Excluded remote role/);
  await assert.rejects(engine.fillForm(id), /Cannot apply: Excluded remote role/);
  await assert.rejects(engine.submitForm(id, "TEST234"), /Cannot apply: Excluded remote role/);
  assert.equal(db.getApplication(id), undefined);
});

test("multi-location semicolon 'Singapore only' and 200+ foreign-row recall under Indonesia lock", () => {
  const idLocked: Profile = { location: "Depok, Indonesia", targets: { titles: ["Strategy Intern"], locations: ["Jakarta", "Indonesia", "Remote"], excludeOverseasOnsite: true } };
  const sgOnly = job("Remote (APAC); Singapore only", true);
  assert.equal(isOutsideOnsite(sgOnly, idLocked), true);
  assert.equal(scoreJob(sgOnly, idLocked, undefined).score, 0);

  const foreignBatch = Array.from({ length: 220 }, (_, i) => ({
    ...job(`New York, US #${i}`, false, "Strategy Intern role in US", `Strategy Intern ${i}`),
    id: `test:foreign-flood-${i}`,
  }));
  const targetId = "test:jakarta-recall-check";
  db.upsertJobs([...foreignBatch, { ...job("Jakarta, Indonesia", false), id: targetId }]);
  const found = listMatches({ profile: idLocked, query: "Strategy", limit: 20 });
  assert.ok(found.some(m => m.job.id === targetId));
});
