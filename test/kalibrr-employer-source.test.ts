import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fetchFullDescription } from "../src/details.js";
import { BOARD_SOURCES, SEA_FEED_SOURCES } from "../src/sources/index.js";
import { isTruncated, NotFoundError } from "../src/sources/http.js";
import { kalibrrPostingDetails } from "../src/sources/kalibrr.js";
import type { Job } from "../src/types.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const ORIGIN = "https://www.kalibrr.com";
const CODE = "sample-studio";
const AB_URL = `${ORIGIN}/c/${CODE}/jobs/1401/brand-intern`;
const BOARD_URL = `${ORIGIN}/c/${CODE}/jobs`;
const DEADLINE = "2099-01-31T17:00:00.000Z";
const primary = {
  id: 1401, companyId: 7, companyInfo: { code: CODE }, name: "Brand Intern",
  slug: "brand-intern", googleLocation: { addressComponents: { city: "Central Jakarta", region: "DKI Jakarta", country: "Indonesia" } },
  active: true, visibility: "public", isHybrid: true, isWorkFromHome: true, isDraft: false, isTest: false,
  forceIsTest: false, isPrivateUnlisted: false, description: "<p>Help plan campaigns.</p>",
  qualifications: "<p>Able to conduct interviews.</p>", applicationEndDate: DEADLINE,
  activationDate: "2026-12-01T10:11:32Z", function: "Marketing", tenure: "Internship",
};

function nextPage(page: string, pageProps: object): Response {
  return new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    page, props: { pageProps },
  })}</script>`);
}

function employerPage(jobs: unknown[], totalCount = jobs.length, code = CODE): Response {
  return nextPage("/c/[code]/jobs", { company: {
    id: 7, code, name: "Sample Studio", visible: true, isTest: false, jobsInfo: { totalCount, jobs },
  } });
}

function mockFetch(handler: (url: URL) => Response): string[] {
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method ?? "GET", "GET");
    calls.push(String(input));
    return handler(new URL(String(input)));
  };
  return calls;
}

test("Kalibrr employer listing retains canonical global job IDs and valid structured details", async () => {
  const calls = mockFetch(url => {
    if (url.href === BOARD_URL) return employerPage([primary], 25);
    assert.equal(url.href, AB_URL);
    return nextPage("/c/[code]/jobs/[...param]", { job: { ...primary, description: "<p>Lead campaign research.</p>" },
      isExpired: false });
  });
  const board = await BOARD_SOURCES.kalibrr!(CODE);
  assert.equal(board.length, 1);
  assert.equal(isTruncated(board), true);
  const [job] = board;
  assert.equal(job.id, "kalibrr:kalibrr:1401");
  assert.equal(job.boardSlug, CODE);
  assert.equal(job.location, "Central Jakarta, DKI Jakarta, Indonesia · Hybrid");
  assert.equal(job.remote, false);
  assert.equal(job.url, AB_URL);
  assert.equal(job.applyUrl, AB_URL);
  assert.equal(job.validThrough, DEADLINE);
  assert.equal(job.postedAt, "2026-12-01T10:11:32.000Z");
  assert.equal(job.company, "Sample Studio");
  assert.equal(job.department, "Marketing");
  assert.equal(await fetchFullDescription({ ...job, open: true } as Job), "Lead campaign research.\n\nAble to conduct interviews.");
  assert.deepEqual(calls, [BOARD_URL, AB_URL]);
});

test("Kalibrr employer listing excludes expired, inactive, test, private, and draft records", async () => {
  mockFetch(() => employerPage([
    primary,
    { ...primary, id: 1402, active: false },
    { ...primary, id: 1403, isDraft: true },
    { ...primary, id: 1404, isTest: true },
    { ...primary, id: 1405, visibility: "private" },
    { ...primary, id: 1406, isPrivateUnlisted: true },
    { ...primary, id: 1407, applicationEndDate: "2000-12-31T17:00:00Z" },
    { ...primary, id: 1408, forceIsTest: true },
  ]));
  const result = await BOARD_SOURCES.kalibrr!(CODE);
  assert.deepEqual(result.map(job => job.id), ["kalibrr:kalibrr:1401"]);
  assert.equal(isTruncated(result), false);
});

test("Kalibrr employer shape errors and foreign postings cannot close a complete board", async () => {
  mockFetch(() => employerPage([primary, { ...primary, id: 1402, companyId: 88 },
    { ...primary, id: 1403, active: undefined }]));
  const result = await BOARD_SOURCES.kalibrr!(CODE);
  assert.equal(result.length, 1);
  assert.equal(isTruncated(result), true);
  mockFetch(() => employerPage([primary], 1, "unexpected-employer"));
  await assert.rejects(BOARD_SOURCES.kalibrr!(CODE), /Unexpected Kalibrr employer identity/);
  mockFetch(() => new Response("<html>Loading</html>"));
  await assert.rejects(BOARD_SOURCES.kalibrr!(CODE), /Unexpected .*public page data/);
});

test("Kalibrr feed and employer listing share an ID while retaining their distinct board scopes", async () => {
  mockFetch(url => {
    if (url.href === BOARD_URL) return employerPage([primary]);
    assert.equal(url.pathname, "/kjs/job_board/search");
    return Response.json({ count: 1, jobs: [{
      id: primary.id, name: primary.name, slug: primary.slug,
      company: { name: "Sample Studio", code: CODE },
      google_location: { formatted_address: "Jakarta, Indonesia" },
      description: primary.description, qualifications: primary.qualifications,
    }] });
  });
  const [[company], [shared]] = await Promise.all([BOARD_SOURCES.kalibrr!(CODE), SEA_FEED_SOURCES.kalibrr!()]);
  assert.equal(company.id, shared.id);
  assert.equal(company.url, shared.url);
  assert.equal(company.boardSlug, CODE);
  assert.equal(shared.boardSlug, "kalibrr");
  assert.equal(shared.location, "Jakarta, Indonesia");
});

test("Kalibrr details reject mismatched scope before requesting and report explicit expiration", async () => {
  const calls = mockFetch(() => nextPage("/c/[code]/jobs/[...param]", { job: primary, isExpired: true }));
  await assert.rejects(kalibrrPostingDetails("different-employer", "1401", AB_URL), /Unexpected Kalibrr posting URL/);
  await assert.rejects(kalibrrPostingDetails(CODE, "1300", AB_URL), /Unexpected Kalibrr posting URL/);
  await assert.rejects(kalibrrPostingDetails(CODE, "1401", "https://example.invalid/c/sample-studio/jobs/1401/brand-intern"),
    /Unexpected public posting URL/);
  assert.equal(calls.length, 0);
  await assert.rejects(kalibrrPostingDetails(CODE, "1401", AB_URL), NotFoundError);
  assert.equal(calls.length, 1);
  mockFetch(() => nextPage("/c/[code]/jobs/[...param]", { job: { ...primary, active: undefined }, isExpired: false }));
  await assert.rejects(kalibrrPostingDetails(CODE, "1401", AB_URL), error => error instanceof Error && !(error instanceof NotFoundError));
});
