import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-source-details-"));

const db = await import("../src/db.js");
const { fetchFullDescription, getJobFull } = await import("../src/details.js");
const { BOARD_SOURCES, SEA_FEED_SOURCES } = await import("../src/sources/index.js");
const { isTruncated } = await import("../src/sources/http.js");
const { fetchFeed: fetchHimalayas } = await import("../src/sources/himalayas.js");
const { fetchFeed: fetchJSearch } = await import("../src/sources/jsearch.js");
const { sync } = await import("../src/sync.js");

const realFetch = globalThis.fetch;
const realJSearchKey = process.env.JSEARCH_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realJSearchKey === undefined) delete process.env.JSEARCH_API_KEY;
  else process.env.JSEARCH_API_KEY = realJSearchKey;
});
after(() => {
  db.closeDb();
  rmSync(process.env.OPENAPPLY_HOME!, { recursive: true, force: true });
});

function mockFetch(handler: (url: URL, init?: RequestInit) => Response): void {
  globalThis.fetch = (async (input, init) => handler(new URL(String(input)), init)) as typeof fetch;
}

const AVATURE_URL = "https://careers.example.com/en/job/jakarta/marketing-intern/123";
const BREEZY_URL = "https://example.breezy.hr/p/abcd-procurement-intern";

test("Avature and Breezy HR fetch public posting text, cache it, and close a missing posting", async () => {
  const seen: string[] = [];
  mockFetch(url => {
    seen.push(url.href);
    if (url.pathname === "/search") {
      return new Response('<article class="article--result"><a href="/en/job/jakarta/marketing-intern/123">Marketing Intern</a></article>');
    }
    if (url.pathname === "/json") {
      return Response.json([
        { id: "abcd", name: "Procurement Intern", url: BREEZY_URL },
        { id: "gone", name: "Closed Intern", url: "https://example.breezy.hr/p/gone" },
      ]);
    }
    if (url.href === AVATURE_URL) return new Response(`
      <html lang="id-ID"><body>
        <div class="article__content__view__field">
          <div class="article__content__view__field__label">Description</div>
          <div class="article__content__view__field__value">
            <p>Bantu tim pemasaran.</p><div><p>Susun laporan mingguan.</p></div><p>Analisis kampanye.</p>
          </div>
        </div>
      </body></html>
    `);
    if (url.href === BREEZY_URL) return new Response(`
      <script type="application/ld+json">invalid</script>
      <script type="application/ld+json">
        {"@graph":[{"@type":"Organization","description":"Board chrome"},
          {"@type":"JobPosting","inLanguage":"en-GB","description":"<p>Support procurement &amp; operations.</p><ul><li>Review suppliers</li></ul>"}]}
      </script>
    `);
    return new Response(null, { status: 404 });
  });

  const [avature] = await BOARD_SOURCES.avature!("careers.example.com/search");
  const [breezy, gone] = await BOARD_SOURCES.breezyhr!("example");
  db.upsertJobs([avature, breezy, gone]);
  assert.match((await fetchFullDescription(db.getJob(avature.id)!))!, /Analisis kampanye/);
  const refreshedAvature = await getJobFull(avature.id);
  assert.equal(refreshedAvature?.descriptionComplete, true);
  assert.equal(refreshedAvature?.language, "id");
  assert.equal(db.getJob(avature.id)?.language, "id");
  const refreshedBreezy = await getJobFull(breezy.id);
  assert.equal(refreshedBreezy?.description, "Support procurement & operations.\n\n- Review suppliers");
  assert.equal(refreshedBreezy?.language, "en");
  assert.equal((await getJobFull(breezy.id))?.descriptionComplete, true);
  assert.equal(seen.filter(url => url === BREEZY_URL).length, 1);
  assert.equal((await getJobFull(gone.id))?.open, false);
});

test("Glints fetches details from its own public posting URLs and Exa keeps its search snippet", async () => {
  let requests = 0;
  const glintsUrl = "https://glints.com/id/opportunities/jobs/source-snippet";
  mockFetch(url => {
    requests++;
    assert.equal(url.href, glintsUrl);
    return new Response(`
      <html lang="id"><head>
        <script type="application/ld+json">{"@type":"BreadcrumbList"}</script>
        <script type="application/ld+json">
          {"@type":"JobPosting","description":"<p>Bantu tim pengembangan bisnis.</p>"}
        </script>
      </head></html>
    `);
  });
  for (const ats of ["glints", "exa"] as const) {
    const id = `${ats}:${ats}:source-snippet`;
    db.upsertJobs([{
      id, ats, boardSlug: ats, company: "Example", title: "Intern", location: "Indonesia",
      remote: false, description: "Known snippet", descriptionComplete: false,
      url: ats === "glints" ? glintsUrl : "https://careers.example.com/intern", applyUrl: "",
    }]);
    const job = await getJobFull(id);
    assert.equal(job?.description, ats === "glints" ? "Bantu tim pengembangan bisnis." : "Known snippet");
    assert.equal(job?.descriptionComplete, ats === "glints");
  }
  assert.equal(requests, 1);
});

function successFactorsPage(id: number, pagination = ""): Response {
  return new Response(`
    <table><tr><td><a class="jobTitle-link" href="/job/intern/${id}/">Intern ${id}</a></td></tr></table>
    ${pagination}
  `);
}

test("SuccessFactors follows startrow links and persists typed detail metadata", async () => {
  const offsets: string[] = [];
  mockFetch(url => {
    if (url.pathname.includes("/job/")) {
      return new Response(`
        <script type="application/ld+json">
          {"@type":"JobPosting","description":"<p>Help the strategy team.</p>","validThrough":"2027-02-15","inLanguage":"en-SG"}
        </script>
      `);
    }
    assert.equal(url.searchParams.get("q"), "business development");
    assert.equal(url.searchParams.get("locale"), "en_SG");
    const offset = url.searchParams.get("startrow") ?? "0";
    offsets.push(offset);
    return offset === "0"
      ? successFactorsPage(1, '<a href="?q=business%20development&amp;startrow=25">Next</a>')
      : successFactorsPage(2, '<a href="?startrow=0">Previous</a>');
  });
  const jobs = await BOARD_SOURCES.successfactors!("careers.example.com|/search/?q=business%20development&locale=en_SG");
  assert.deepEqual(offsets, ["0", "25"]);
  assert.deepEqual(jobs.map(j => j.title), ["Intern 1", "Intern 2"]);
  assert.equal(isTruncated(jobs), false);
  db.upsertJobs(jobs);
  const detail = await getJobFull(jobs[1].id);
  assert.match(detail!.description, /Help the strategy team/);
  assert.equal(detail?.validThrough, "2027-02-15T00:00:00.000Z");
  assert.equal(db.getJob(jobs[1].id)?.validThrough, detail?.validThrough);
});

test("SuccessFactors marks capped pages and repeated results truncated", async () => {
  let requests = 0;
  mockFetch(url => {
    const offset = Number(url.searchParams.get("startrow") ?? 0);
    requests++;
    return successFactorsPage(offset + 1, `<a href="?startrow=${offset + 25}">Next</a>`);
  });
  const capped = await BOARD_SOURCES.successfactors!("careers.example.com");
  assert.ok(requests > 1 && requests <= 50);
  assert.equal(isTruncated(capped), true);
  assert.equal(Object.keys(capped).includes("truncated"), false);

  requests = 0;
  mockFetch(() => {
    requests++;
    return successFactorsPage(1, '<a href="?startrow=25">Next</a>');
  });
  const repeat = await BOARD_SOURCES.successfactors!("careers.example.com");
  assert.equal(requests, 2);
  assert.equal(repeat.length, 1);
  assert.equal(isTruncated(repeat), true);
});

test("Glints paginates with hasMore, deduplicates probes, and labels salary periods", async () => {
  const calls: string[] = [];
  mockFetch((_url, init) => {
    const { CountryCode, SearchTerm, page, pageSize } = JSON.parse(String(init?.body)).variables.data;
    assert.equal(pageSize, 50);
    calls.push(`${CountryCode} ${SearchTerm} ${page}`);
    const second = SearchTerm === "magang" && page === 2;
    const job = second
      ? { id: "gl-2", title: "Other Intern", salaries: [{ minAmount: 1500, CurrencyCode: "SGD", salaryType: "MONTHLY" }] }
      : { id: "gl-1", title: "Policy Intern", salaries: [{ minAmount: 3000000, maxAmount: 4500000, CurrencyCode: "IDR", salaryMode: "MONTH" }] };
    return Response.json({ data: { searchJobsV3: { jobsInPage: [job], hasMore: SearchTerm === "magang" && page === 1 } } });
  });
  const jobs = await SEA_FEED_SOURCES.glints!();
  assert.deepEqual(calls, ["ID magang 1", "ID magang 2", "ID internship 1", "SG internship 1"]);
  assert.deepEqual(jobs.map(j => [j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod]), [
    [3000000, 4500000, "IDR", "month"],
    [1500, undefined, "SGD", "month"],
  ]);
  assert.equal(isTruncated(jobs), false);
});

test("Kalibrr paginates with limit and offset, deduplicates results, and keeps the deadline", async () => {
  const calls: string[] = [];
  mockFetch(url => {
    const query = url.searchParams.get("text");
    const offset = Number(url.searchParams.get("offset"));
    calls.push(`${query} ${offset}`);
    assert.equal(url.searchParams.get("limit"), "50");
    const job = (id: number) => ({ id, name: `Intern ${id}`, application_end_date: "2027-01-31" });
    const jobs = query === "magang" ? [job(1)] : offset === 0
      ? Array.from({ length: 50 }, (_, i) => job(i + 1)) : [job(50), job(51)];
    return Response.json({ jobs });
  });
  const jobs = await SEA_FEED_SOURCES.kalibrr!();
  assert.deepEqual(calls, ["internship 0", "internship 50", "magang 0"]);
  assert.equal(jobs.length, 51);
  assert.equal(jobs[0].validThrough, "2027-01-31T00:00:00.000Z");
  assert.equal(isTruncated(jobs), false);
});

test("a truncated SEA feed preserves an unseen recent posting during sync", async () => {
  const id = "glints:glints:recent";
  db.upsertJobs([{
    id, ats: "glints", boardSlug: "glints", company: "Example", title: "Intern", location: "Indonesia",
    remote: false, description: "", url: "https://glints.com/id/opportunities/jobs/recent", applyUrl: "",
  }]);
  mockFetch(url => url.hostname === "glints.com"
    ? Response.json({ data: { searchJobsV3: { jobsInPage: [{ id: "repeated", title: "Intern" }], hasMore: true } } })
    : Response.json({ jobs: [] }));
  const jobs = await SEA_FEED_SOURCES.glints!();
  assert.ok(isTruncated(jobs));
  await sync({ boards: [], feeds: true });
  assert.equal(db.getJob(id)?.open, true);
});

test("Glints and Kalibrr flag capped results when more pages are available", async () => {
  const calls = { glints: 0, kalibrr: 0 };
  mockFetch((url, init) => {
    if (url.hostname === "glints.com") {
      const { page } = JSON.parse(String(init?.body)).variables.data;
      calls.glints++;
      return Response.json({ data: { searchJobsV3: { jobsInPage: [{ id: `g-${page}`, title: "Intern" }], hasMore: true } } });
    }
    calls.kalibrr++;
    const id = Number(url.searchParams.get("offset")) + 1;
    return Response.json({ count: 1000, jobs: [{ id, name: "Intern" }] });
  });
  const glints = await SEA_FEED_SOURCES.glints!();
  const kalibrr = await SEA_FEED_SOURCES.kalibrr!();
  assert.ok(isTruncated(glints));
  assert.ok(isTruncated(kalibrr));
  assert.equal(calls.glints, glints.length * 3);
  assert.equal(calls.kalibrr, kalibrr.length * 2);
  assert.ok(glints.length > 1 && glints.length <= 50);
  assert.ok(kalibrr.length > 1 && kalibrr.length <= 50);
});

test("structured salary preserves original SEA stipends and distinguishes monthly, annual and hourly pay", async () => {
  process.env.JSEARCH_API_KEY = "test";
  mockFetch(url => {
    switch (url.hostname) {
      case "api.lever.co": return Response.json([
        { id: "1", text: "Intern", salaryRange: { min: 3000000, max: 4000000, currency: "Rp", interval: "per-month" } },
        { id: "2", text: "Analyst", salaryRange: { min: 60000, currency: "SGD", interval: "per-year" } },
      ]);
      case "api.ashbyhq.com": return Response.json({ jobs: [{
        id: "1", title: "Intern", compensation: {
          summaryComponents: [
            { compensationType: "Equity", minValue: 1000, currencyCode: "SGD", interval: "1 MONTH" },
            { compensationType: "Salary", minValue: 1100, maxValue: 1600, currencyCode: "S$", interval: "1 MONTH" },
          ],
        },
      }] });
      case "example.recruitee.com": return Response.json({ offers: [{
        id: 1, title: "Intern", salary: { min: "2500000", max: "4000000", currency: "idr", period: "monthly" },
      }] });
      case "himalayas.app": return Response.json({ jobs: [
        { guid: "monthly", title: "Intern", minSalary: 900, maxSalary: 1200, currency: "SGD", salaryPeriod: "monthly" },
        { guid: "hourly", title: "Intern", minSalary: 17, maxSalary: 23, currency: "SGD", salaryPeriod: "hourly" },
        { guid: "annual", title: "Analyst", minSalary: 24000, currency: "SGD" },
      ] });
      default: return Response.json({ data: [{
        job_id: "r1", job_title: "Intern", job_apply_link: AVATURE_URL, job_max_salary: "3500000",
        job_salary_currency: "IDR", job_salary_period: "MONTH",
      }] });
    }
  });
  const check = (jobs: Awaited<ReturnType<typeof fetchHimalayas>>) =>
    jobs.map(j => [j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod]);
  assert.deepEqual(check(await BOARD_SOURCES.lever!("example")), [
    [3000000, 4000000, "IDR", "month"], [60000, undefined, "SGD", "year"],
  ]);
  assert.deepEqual(check(await BOARD_SOURCES.ashby!("example")), [[1100, 1600, "SGD", "month"]]);
  assert.deepEqual(check(await BOARD_SOURCES.recruitee!("example")), [[2500000, 4000000, "IDR", "month"]]);
  assert.deepEqual(check(await fetchHimalayas()), [
    [900, 1200, "SGD", "month"], [17, 23, "SGD", "hour"], [24000, undefined, "SGD", "year"],
  ]);
  assert.deepEqual(check(await fetchJSearch({ queries: [{ query: "internship" }] })), [[undefined, 3500000, "IDR", "month"]]);
});
