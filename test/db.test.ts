import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-db-"));
const db = await import("../src/db.js");

const job = (id: string, title: string, extra: any = {}) => ({
  id: `greenhouse:acme:${id}`, ats: "greenhouse" as const, boardSlug: "acme", company: "Acme",
  title, location: "New York, NY", remote: false, description: "Build agents with TypeScript",
  url: "https://x", applyUrl: "https://x", ...extra,
});

test("upsert, search, close missing", () => {
  assert.equal(db.upsertJobs([job("1", "Forward Deployed Engineer"), job("2", "Account Executive", { remote: true })]), 2);
  assert.equal(db.upsertJobs([job("1", "Forward Deployed Engineer")]), 0);
  assert.equal(db.searchJobs({ query: "forward deployed" }).total, 1);
  assert.equal(db.searchJobs({ query: "typescript" }).total, 2);
  assert.equal(db.searchJobs({ remote: true }).jobs[0].title, "Account Executive");
  assert.equal(db.searchJobs({ query: 'a"b OR (' }).total >= 0, true);
  assert.equal(db.closeMissing("greenhouse", "acme", ["greenhouse:acme:1"]), 1);
  assert.equal(db.searchJobs({}).total, 1);
});

test("applications + events", () => {
  db.setApplication("greenhouse:acme:1", { status: "drafted" });
  db.setApplication("greenhouse:acme:1", { notes: "hi" });
  const a = db.getApplication("greenhouse:acme:1")!;
  assert.equal(a.status, "drafted");
  assert.equal(a.notes, "hi");
  assert.equal(db.listEvents("greenhouse:acme:1").length, 1);
  assert.equal(db.listApplications("drafted")[0].job?.title, "Forward Deployed Engineer");
});

test("Kalibrr employer observations adopt the feed's stable ID without losing their scope", () => {
  const feedPosting = {
    ...job("legacy-kalibrr", "Indonesian Operations Intern"), id: "kalibrr:kalibrr:2345",
    ats: "kalibrr" as const, boardSlug: "kalibrr", location: "Jakarta, Indonesia",
  };
  assert.equal(db.upsertJobs([feedPosting]), 1);
  assert.equal(db.upsertJobs([{ ...feedPosting, boardSlug: "example-company" }]), 0);
  assert.equal(db.upsertJobs([feedPosting]), 0);
  assert.equal(db.getJob(feedPosting.id)?.boardSlug, "example-company");
  db.closeMissing("kalibrr", "kalibrr", []);
  assert.equal(db.getJob(feedPosting.id)?.open, true);
  db.closeMissing("kalibrr", "example-company", []);
  assert.equal(db.getJob(feedPosting.id)?.open, false);
});

test("searchJobs clamps limits and treats stopword-only queries as no match", () => {
  db.upsertJobs([job("clamp1", "Clamp Engineer"), job("clamp2", "Clamp Designer")]);
  const all = db.searchJobs({}).total;
  assert.ok(all >= 2);
  assert.equal(db.searchJobs({ query: "AND" }).total, 0);
  assert.equal(db.searchJobs({ query: "and or not" }).jobs.length, 0);
  assert.equal(db.searchJobs({ query: "   " }).total, all);
  assert.equal(db.searchJobs({ limit: -5 }).jobs.length, 1);
  assert.equal(db.searchJobs({ limit: 0 }).jobs.length, 1);
  assert.equal(db.searchJobs({ limit: 1e9 }).jobs.length, all);
  assert.equal(db.searchJobs({ limit: NaN }).jobs.length, Math.min(all, 20));
  assert.equal(db.searchJobs({ offset: -3 }).jobs[0].id, db.searchJobs({}).jobs[0].id);
  // postedWithinDays: negative / NaN / huge never crash or exclude everything wrongly
  assert.equal(db.searchJobs({ postedWithinDays: NaN }).total, all);
  assert.equal(db.searchJobs({ postedWithinDays: Infinity }).total, all);
  assert.equal(db.searchJobs({ postedWithinDays: 1e12 }).total, all);
  assert.equal(db.searchJobs({ postedWithinDays: -10 }).total, all); // clamps to 1 day; freshly seen jobs stay
});

test("regional filters run before pagination and retain explicit monthly stipends", () => {
  const jakarta = job("jakarta", "Regional Analyst", {
    location: "Depok", salaryMin: 4_000_000, salaryMax: 5_000_000, salaryCurrency: "IDR", salaryPeriod: "month",
    language: "id", validThrough: "2027-01-31",
  });
  db.upsertJobs([
    jakarta,
    job("bali", "Regional Analyst", { location: "Bali", postedAt: "2027-01-01" }),
    job("remote", "Regional Analyst", { location: "Worldwide", remote: true }),
    job("overseas", "Regional Analyst", { location: "Singapore" }),
  ]);
  assert.equal(db.searchJobs({ query: "regional analyst", region: "indonesia", limit: 1 }).total, 2);
  assert.deepEqual(db.searchJobs({ query: "regional analyst", region: "jakarta" }).jobs.map(j => j.id), [jakarta.id]);
  assert.equal(db.searchJobs({ query: "regional analyst", region: "remote" }).total, 1);
  assert.equal(db.searchJobs({ query: "regional analyst", region: "jakarta", remote: true }).total, 0);
  assert.equal(db.searchJobs({ region: "jakarta", minSalary: 58_000_000 }).jobs[0].salaryPeriod, "month");
  assert.equal(db.searchJobs({ region: "jakarta", minSalary: 61_000_000 }).total, 0);
  db.setFullDescription(jakarta.id, "Full bilingual description", { language: "en" });
  const stored = db.getJob(jakarta.id)!;
  assert.equal(stored.salaryMax, 5_000_000);
  assert.equal(stored.language, "en");
  assert.equal(stored.validThrough, "2027-01-31");
});
