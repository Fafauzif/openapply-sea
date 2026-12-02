import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-wd-sea-"));

const wd = await import("../src/sources/workday.js");
const { loadBoards } = await import("../src/sources/index.js");
const { isTruncated } = await import("../src/sources/http.js");
const { sync } = await import("../src/sync.js");

const realFetch = globalThis.fetch;
const prevGap = process.env.OPENAPPLY_WORKDAY_GAP_MS;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.OPENAPPLY_INCLUDE_US_FEEDS;
  if (prevGap === undefined) delete process.env.OPENAPPLY_WORKDAY_GAP_MS;
  else process.env.OPENAPPLY_WORKDAY_GAP_MS = prevGap;
});

function posting(id: string, title: string, location = "Jakarta, Indonesia") {
  return {
    title,
    externalPath: `/job/Jakarta/${id}`,
    locationsText: location,
    postedOn: "Posted Today",
    bulletFields: [id],
  };
}

test("workday.fetchBoard with searchQueries sends searchText sequentially, deduplicates by anchor, and preserves isTruncated", async () => {
  process.env.OPENAPPLY_WORKDAY_GAP_MS = "0";
  const seenBodies: Array<{ searchText: string; offset: number }> = [];
  globalThis.fetch = (async (_input: any, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    seenBodies.push({ searchText: body.searchText, offset: body.offset });
    if (body.searchText === "intern") {
      return new Response(
        JSON.stringify({
          total: 2,
          jobPostings: [
            posting("Strategy-Intern_R1", "Strategy Intern"),
            posting("Shared-Intern_R2", "Consulting Intern (Intern/Magang)"),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (body.searchText === "magang") {
      return new Response(
        JSON.stringify({
          total: 2,
          jobPostings: [
            posting("Shared-Intern_R2", "Consulting Intern (Intern/Magang)"),
            posting("Magang-Analyst_R3", "Program Magang Analyst"),
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ total: 0, jobPostings: [] }), { status: 200 });
  }) as typeof fetch;

  const jobs = await wd.fetchBoard("accenture.wd103/AccentureCareers", { searchQueries: ["intern", "magang"] });
  assert.deepEqual(
    seenBodies,
    [
      { searchText: "intern", offset: 0 },
      { searchText: "magang", offset: 0 },
    ],
  );
  assert.equal(jobs.length, 3);
  assert.deepEqual(
    jobs.map(j => j.id).sort(),
    [
      "workday:accenture.wd103/AccentureCareers:Magang-Analyst_R3",
      "workday:accenture.wd103/AccentureCareers:Shared-Intern_R2",
      "workday:accenture.wd103/AccentureCareers:Strategy-Intern_R1",
    ],
  );
  assert.equal(isTruncated(jobs), false);

  // Truncation preserved if any query hits TOTAL_CEILING (2000) or MAX_PAGES
  globalThis.fetch = (async (_input: any, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.searchText === "intern") {
      return new Response(
        JSON.stringify({
          total: 2000,
          jobPostings: [posting("Intern_R10", "Intern")],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        total: 1,
        jobPostings: [posting("Magang_R11", "Magang")],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const truncJobs = await wd.fetchBoard("accenture.wd103/AccentureCareers", { searchQueries: ["intern", "magang"] });
  assert.equal(truncJobs.length, 2);
  assert.equal(isTruncated(truncJobs), true);
});

test("loadBoards preserves all authored Workday query and tier settings in the verified registry", () => {
  const { workday } = JSON.parse(readFileSync(new URL("../data/boards.json", import.meta.url), "utf8"));
  const bySlug = new Map(loadBoards().filter(board => board.ats === "workday").map(board => [board.slug, board]));
  assert.ok(workday.some((row: { searchQueries?: string[]; tier?: string }) => row.searchQueries?.length && row.tier));
  for (const row of workday) {
    const board = bySlug.get(row.slug);
    assert.ok(board, row.slug);
    assert.equal(board.company, row.company);
    assert.deepEqual(board.searchQueries, row.searchQueries);
    assert.equal(board.tier, row.tier);
  }
});

test("sync skips US FEED_SOURCES by default even when feeds: true, unless includeGlobalFeeds or OPENAPPLY_INCLUDE_US_FEEDS=1", async () => {
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
  }) as typeof fetch;

  delete process.env.OPENAPPLY_INCLUDE_US_FEEDS;
  const rDefault = await sync({ boards: [], feeds: true });
  assert.ok("kalibrr" in rDefault.feeds && "glints" in rDefault.feeds, "SEA feeds run by default");
  assert.ok(!("remotive" in rDefault.feeds), "US FEED_SOURCES are skipped by default");

  const rGlobal = await sync({ boards: [], feeds: true, includeGlobalFeeds: true });
  assert.ok(fetchCalls > 0);
  assert.ok("remotive" in rGlobal.feeds);
});
