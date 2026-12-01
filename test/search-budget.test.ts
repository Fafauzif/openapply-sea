import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-search-budget-"));

const db = await import("../src/db.js");
const exa = await import("../src/sources/exa.js");
const jsearch = await import("../src/sources/jsearch.js");
const { sync } = await import("../src/sync.js");

const realFetch = globalThis.fetch;
const savedExaKey = process.env.EXA_API_KEY;
const savedJsearchKey = process.env.JSEARCH_API_KEY;

beforeEach(() => {
  delete process.env.EXA_API_KEY;
  delete process.env.JSEARCH_API_KEY;
  db.getDb().exec("DELETE FROM api_usage; DELETE FROM jobs;");
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (savedExaKey === undefined) delete process.env.EXA_API_KEY;
  else process.env.EXA_API_KEY = savedExaKey;
  if (savedJsearchKey === undefined) delete process.env.JSEARCH_API_KEY;
  else process.env.JSEARCH_API_KEY = savedJsearchKey;
});

test("skips Exa and JSearch with 0 network calls when API keys are unset or empty", async () => {
  const calledUrls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes("kalibrr.com")) return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    if (url.includes("glints.com")) return new Response(JSON.stringify({ data: { searchJobsV3: { jobsInPage: [] } } }), { status: 200 });
    throw new Error(`Unexpected network call: ${url}`);
  }) as typeof fetch;

  assert.deepEqual(await exa.fetchFeed(), []);
  assert.deepEqual(await jsearch.fetchFeed(), []);
  assert.equal(calledUrls.length, 0);

  process.env.EXA_API_KEY = "   ";
  process.env.JSEARCH_API_KEY = "";
  assert.deepEqual(await exa.fetchFeed(), []);
  assert.deepEqual(await jsearch.fetchFeed(), []);
  assert.equal(calledUrls.length, 0);

  const report = await sync({ boards: [], feeds: true });
  assert.equal(report.feeds.exa, "skipped (no key)");
  assert.equal(report.feeds.jsearch, "skipped (no key)");
  assert.equal(calledUrls.some(u => u.includes("exa.ai") || u.includes("rapidapi.com")), false);
});

test("canSpend and recordSpend enforce monthly caps and reset on new month key (fail closed)", () => {
  assert.equal(db.canSpend("exa", 0.007, "2026-12"), true);
  assert.equal(db.canSpend("jsearch", 1, "2026-12"), true);

  // Invalid / negative units fail closed
  assert.equal(db.canSpend("exa", -1, "2026-12"), false);
  assert.equal(db.canSpend("exa", Number.NaN, "2026-12"), false);
  assert.equal(db.canSpend("jsearch", Number.POSITIVE_INFINITY, "2026-12"), false);

  // Exa $4.00 monthly cap
  assert.equal(db.recordSpend("exa", 3.995, "2026-12"), 3.995);
  assert.equal(db.canSpend("exa", 0.007, "2026-12"), false);
  assert.equal(db.canSpend("exa", 0.005, "2026-12"), true);
  assert.equal(db.recordSpend("exa", 0.005, "2026-12"), 4.0);
  assert.equal(db.canSpend("exa", 0.001, "2026-12"), false);
  assert.equal(db.canSpend("exa", 0, "2026-12"), false);

  // JSearch 190 requests/month cap
  assert.equal(db.recordSpend("jsearch", 189, "2026-12"), 189);
  assert.equal(db.canSpend("jsearch", 1, "2026-12"), true);
  assert.equal(db.canSpend("jsearch", 2, "2026-12"), false);
  assert.equal(db.recordSpend("jsearch", 1, "2026-12"), 190);
  assert.equal(db.canSpend("jsearch", 1, "2026-12"), false);

  // New month resets budget
  assert.equal(db.canSpend("exa", 0.007, "2027-01"), true);
  assert.equal(db.canSpend("jsearch", 1, "2027-01"), true);
});

test("refuses API calls when current monthly cap is already exhausted", async () => {
  process.env.EXA_API_KEY = "exa-test-key";
  process.env.JSEARCH_API_KEY = "jsearch-test-key";

  const currentMonth = new Date().toISOString().slice(0, 7);
  db.recordSpend("exa", 4.0, currentMonth);
  db.recordSpend("jsearch", 190, currentMonth);

  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  assert.deepEqual(await exa.fetchFeed(), []);
  assert.deepEqual(await jsearch.fetchFeed(), []);
  assert.equal(fetchCalls, 0);
});

test("exa: normalizes POST /search results, records cost with $0.007 fallback, and caps at 16 queries per run", async () => {
  process.env.EXA_API_KEY = "exa-test-key";
  const currentMonth = new Date().toISOString().slice(0, 7);

  const requests: Array<{ url: string; method?: string; headers: Record<string, string>; body: any }> = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ url, method: init?.method, headers, body });

    if (requests.length === 1) {
      return new Response(JSON.stringify({
        results: [
          {
            id: "https://jobs.lever.co/acme-sea/123",
            url: "https://jobs.lever.co/acme-sea/123",
            title: "Strategy & Consulting Intern - Acme SEA",
            publishedDate: "2026-11-28T00:00:00.000Z",
            text: "Join Acme SEA in Jakarta, Indonesia for our consulting internship.",
          },
        ],
        costDollars: { total: 0.012 },
      }), { status: 200 });
    }
    if (requests.length === 2) {
      return new Response(JSON.stringify({
        results: [
          {
            url: "https://www.kalibrr.com/c/beta-group/jobs/999/marketing-intern",
            title: "Marketing Intern at Beta Group",
            publishedDate: "2026-11-29T05:00:00.000Z",
            text: "Work remotely from Singapore or Jakarta.",
          },
        ],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  }) as typeof fetch;

  const jobs = await exa.fetchFeed({
    queries: [
      { query: "consulting intern Jakarta", userLocation: "ID" },
      { query: "marketing intern Singapore", userLocation: "SG" },
    ],
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://api.exa.ai/search");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers["x-api-key"], "exa-test-key");
  assert.equal(requests[0].body.query, "consulting intern Jakarta");
  assert.equal(requests[0].body.userLocation, "ID");

  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].ats, "exa");
  assert.equal(jobs[0].boardSlug, "exa");
  assert.ok(jobs[0].id.startsWith("exa:exa:"));
  assert.equal(jobs[0].title, "Strategy & Consulting Intern - Acme SEA");
  assert.equal(jobs[0].company, "Acme Sea");
  assert.match(jobs[0].location, /Jakarta/);
  assert.equal(jobs[0].url, "https://jobs.lever.co/acme-sea/123");
  assert.equal(jobs[0].postedAt, "2026-11-28T00:00:00.000Z");

  assert.equal(jobs[1].company, "Beta Group");
  assert.equal(jobs[1].remote, true);

  // 0.012 (explicit) + 0.007 (fallback) = 0.019; check remaining budget boundary
  assert.equal(db.canSpend("exa", 3.981, currentMonth), true);
  assert.equal(db.canSpend("exa", 3.982, currentMonth), false);

  // Enforce maxPerRun: 16
  requests.length = 0;
  const manyQueries = Array.from({ length: 20 }, (_, i) => ({ query: `q${i}`, userLocation: "ID" }));
  await exa.fetchFeed({ queries: manyQueries });
  assert.equal(requests.length, 16);
});

test("jsearch: normalizes GET /search results, caps at 5 queries per run, and integrates with sync()", async () => {
  process.env.JSEARCH_API_KEY = "rapidapi-test-key";
  const currentMonth = new Date().toISOString().slice(0, 7);

  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    if (url.includes("kalibrr.com")) return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    if (url.includes("glints.com")) return new Response(JSON.stringify({ data: { searchJobsV3: { jobsInPage: [] } } }), { status: 200 });

    requests.push({ url, headers });
    return new Response(JSON.stringify({
      status: "OK",
      data: {
        jobs: [
          {
            job_id: `js-${requests.length}`,
            employer_name: "Kearney",
            job_title: "Management Consulting Intern",
            job_employment_type: "INTERN",
            job_apply_link: `https://example.com/jobs/${requests.length}`,
            job_description: "<p>Support consulting engagements in Jakarta.</p>",
            job_is_remote: false,
            job_posted_at_datetime_utc: "2026-11-27T12:00:00.000Z",
            job_city: "Jakarta",
            job_state: "Jakarta",
            job_country: "ID",
            job_min_salary: 6000000,
            job_max_salary: 9000000,
            job_salary_currency: "IDR",
          },
        ],
      },
    }), { status: 200 });
  }) as typeof fetch;

  const manyQueries = Array.from({ length: 8 }, (_, i) => ({
    query: `consulting intern ${i}`,
    country: "id",
    datePosted: "month",
  }));
  const jobs = await jsearch.fetchFeed({ queries: manyQueries });

  assert.equal(requests.length, 5, "must cap JSearch at 5 queries per run");
  const u = new URL(requests[0].url);
  assert.equal(u.origin + u.pathname, "https://jsearch.p.rapidapi.com/search-v2");
  assert.equal(u.searchParams.get("query"), "consulting intern 0");
  assert.equal(u.searchParams.get("country"), "id");
  assert.equal(u.searchParams.get("date_posted"), "month");
  assert.equal(requests[0].headers["x-rapidapi-key"], "rapidapi-test-key");
  assert.equal(requests[0].headers["x-rapidapi-host"], "jsearch.p.rapidapi.com");

  assert.equal(jobs.length, 5);
  assert.equal(jobs[0].id, "jsearch:jsearch:js-1");
  assert.equal(jobs[0].ats, "jsearch");
  assert.equal(jobs[0].boardSlug, "jsearch");
  assert.equal(jobs[0].company, "Kearney");
  assert.equal(jobs[0].title, "Management Consulting Intern");
  assert.equal(jobs[0].location, "Jakarta, ID");
  assert.equal(jobs[0].salaryMin, 6000000);
  assert.equal(jobs[0].salaryMax, 9000000);
  assert.equal(jobs[0].salaryCurrency, "IDR");
  assert.equal(jobs[0].postedAt, "2026-11-27T12:00:00.000Z");

  // 5 requests recorded in SQLite -> 185 remaining out of 190
  assert.equal(db.canSpend("jsearch", 185, currentMonth), true);
  assert.equal(db.canSpend("jsearch", 186, currentMonth), false);

  // End-to-end sync() with JSEARCH_API_KEY set and EXA_API_KEY unset
  requests.length = 0;
  const report = await sync({ boards: [], feeds: true });
  assert.equal(report.feeds.exa, "skipped (no key)");
  assert.equal(typeof report.feeds.jsearch, "number");
  assert.ok((report.feeds.jsearch as number) > 0);
  assert.ok(db.searchJobs({ ats: "jsearch" }).total >= 1);
});
