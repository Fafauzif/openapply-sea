import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-sea-src-"));

const { BOARD_SOURCES, SEA_FEED_SOURCES, loadBoards } = await import("../src/sources/index.js");
const { getJobFull } = await import("../src/details.js");
const { sync } = await import("../src/sync.js");
const db = await import("../src/db.js");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.OPENAPPLY_AVATURE_BROWSER;
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = ((input: any, init?: RequestInit) => Promise.resolve(handler(String(input), init))) as typeof fetch;
}

test("successfactors: deduplicates desktop/mobile anchors by requisition ID and resolves absolute URLs", async () => {
  const html = `
    <html><body>
      <table>
        <tr class="data-row">
          <td class="colTitle"><a class="jobTitle-link" href="/job/Singapore-T%26T-Consulting-Intern/1369805666/">T&amp;T Consulting Intern</a></td>
          <td class="colLocation"><span class="jobLocation">Singapore, SG</span></td>
          <td class="colDate"><span class="jobDate">2026-11-20</span></td>
        </tr>
        <tr class="data-row mobile">
          <td class="colTitle"><a class="jobTitle-link" href="/job/Singapore-T%26T-Consulting-Intern/1369805666/">T&amp;T Consulting Intern</a></td>
          <td class="colLocation"><span class="jobLocation">Singapore, SG</span></td>
        </tr>
        <tr class="data-row">
          <td class="colTitle"><a class="jobTitle-link" href="/job/Jakarta-Audit-Intern/1369809999/">Audit Intern</a></td>
          <td class="colLocation"><span class="jobLocation">Jakarta, ID</span></td>
        </tr>
      </table>
    </body></html>
  `;
  const detailHtml = `
    <html><head>
      <script type="application/ld+json">
        {"@type":"JobPosting","title":"T&T Consulting Intern","datePosted":"2026-11-20","validThrough":"2027-01-15","description":"<p>Join Deloitte Consulting in Singapore.</p>"}
      </script>
    </head><body></body></html>
  `;
  mockFetch(url => {
    if (url.includes("/job/")) return new Response(detailHtml, { status: 200 });
    return new Response(html, { status: 200 });
  });

  const fetchBoard = BOARD_SOURCES.successfactors!;
  assert.ok(fetchBoard, "successfactors must be registered in BOARD_SOURCES");
  const jobs = await fetchBoard("jobs.sea.deloitte.com", { searchQueries: ["intern"] });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].id, "successfactors:jobs.sea.deloitte.com:1369805666");
  assert.equal(jobs[0].url, "https://jobs.sea.deloitte.com/job/Singapore-T%26T-Consulting-Intern/1369805666/");
  assert.equal(jobs[0].applyUrl, "https://jobs.sea.deloitte.com/job/Singapore-T%26T-Consulting-Intern/1369805666/");
  assert.equal(jobs[0].location, "Singapore, SG");
  assert.equal(jobs[0].descriptionComplete, false);

  db.upsertJobs(jobs);
  const full = await getJobFull(jobs[0].id);
  assert.ok(full?.descriptionComplete);
  assert.match(full!.description, /Join Deloitte Consulting in Singapore/);
  assert.match(full!.description, /2027-01-15/);
});

test("avature: parses L'Oréal SSR HTML and handles 403/empty Next.js shell without wiping DB rows", async () => {
  const lorealHtml = `
    <html><body>
      <article class="article--result">
        <h3 class="article__header__text__title"><a href="/en/jobs/marketing-intern-jakarta/12345">Marketing Intern - Jakarta</a></h3>
        <div class="article__header__text__subtitle">Jakarta, Indonesia</div>
      </article>
      <article class="article__result">
        <h3 class="article__header__text__title"><a href="https://careers.loreal.com/en/jobs/supply-chain-intern/12346">Supply Chain Intern</a></h3>
        <div class="article__header__text__subtitle">Singapore</div>
      </article>
    </body></html>
  `;
  mockFetch(() => new Response(lorealHtml, { status: 200 }));
  const fetchBoard = BOARD_SOURCES.avature!;
  assert.ok(fetchBoard, "avature must be registered in BOARD_SOURCES");

  const slug = "careers.loreal.com/en/location/indonesia-jobs/3456/1643084/2";
  const jobs = await fetchBoard(slug);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].id, `avature:${slug}:12345`);
  assert.equal(jobs[0].url, "https://careers.loreal.com/en/jobs/marketing-intern-jakarta/12345");
  assert.equal(jobs[0].location, "Jakarta, Indonesia");

  // Seed a McKinsey row, then simulate 403 / empty Next.js shell
  const mcSlug = "www.mckinsey.com/careers/search-jobs?cities=Jakarta&query=intern";
  db.upsertJobs([{
    id: `avature:${mcSlug}:15275`, ats: "avature", boardSlug: mcSlug, company: "McKinsey & Company",
    title: "Business Analyst Intern", location: "Jakarta", remote: false, description: "d",
    url: "https://www.mckinsey.com/careers/search-jobs/jobs/businessanalystintern-15275",
    applyUrl: "https://jobs.mckinsey.com/en_US/careers/ApplicationMethods?folderId=15275",
  }]);

  mockFetch(() => new Response("<html><body><div id=\"__next\"></div></body></html>", { status: 200 }));
  const rShell = await sync({ boards: [{ ats: "avature", slug: mcSlug }], feeds: false });
  assert.equal(rShell.closed, 0, "empty Next.js shell must not close existing DB rows");
  assert.equal(db.getJob(`avature:${mcSlug}:15275`)?.open, true);

  mockFetch(() => new Response("Forbidden", { status: 403 }));
  const r403 = await sync({ boards: [{ ats: "avature", slug: mcSlug }], feeds: false });
  assert.equal(r403.closed, 0, "403 must not close existing DB rows");
  assert.equal(db.getJob(`avature:${mcSlug}:15275`)?.open, true);
});

test("eightfold: maps /api/pcsx/search positions and hydrates position_details in details.ts", async () => {
  mockFetch(url => {
    if (url.includes("/api/pcsx/search")) {
      return new Response(JSON.stringify({
        data: {
          total: 1,
          positions: [{
            id: "1970324837598131",
            name: "Commercial Intern (Jakarta)",
            locations: ["Jakarta, Indonesia"],
            standardizedLocations: ["Jakarta, ID"],
            postedTs: 1732924800,
            positionUrl: "/careers/job/1970324837598131",
            department: "Commercial",
          }],
        },
      }), { status: 200 });
    }
    if (url.includes("/api/pcsx/position_details")) {
      return new Response(JSON.stringify({
        data: { jobDescription: "<p>Support Kraft Heinz Indonesia commercial team.</p>" },
      }), { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  });

  const fetchBoard = BOARD_SOURCES.eightfold!;
  assert.ok(fetchBoard, "eightfold must be registered in BOARD_SOURCES");
  const jobs = await fetchBoard("jobs.kraftheinz.com|kraftheinz.com", { searchQueries: ["intern"] });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "eightfold:jobs.kraftheinz.com|kraftheinz.com:1970324837598131");
  assert.equal(jobs[0].title, "Commercial Intern (Jakarta)");
  assert.equal(jobs[0].location, "Jakarta, Indonesia");
  assert.equal(jobs[0].url, "https://jobs.kraftheinz.com/careers/job/1970324837598131");
  assert.equal(jobs[0].postedAt, "2024-11-30T00:00:00.000Z");
  assert.equal(jobs[0].descriptionComplete, false);

  db.upsertJobs(jobs);
  const full = await getJobFull(jobs[0].id);
  assert.ok(full?.descriptionComplete);
  assert.match(full!.description, /Support Kraft Heinz Indonesia commercial team/);
});

test("breezyhr: maps published_date and location arrays from /json", async () => {
  mockFetch(() => new Response(JSON.stringify([
    {
      id: "48c27714250c",
      name: "Procurement Asset Intern",
      company: { name: "Kredivo Group" },
      published_date: "2026-11-25T08:00:00.000Z",
      location: { city: "Jakarta", country: { name: "Indonesia" }, is_remote: false, name: "Jakarta, Indonesia" },
      locations: [{ city: "Jakarta", country: { name: "Indonesia" }, is_remote: false }],
      url: "https://kredivo-group.breezy.hr/p/48c27714250c-procurement-asset-intern",
      department: "Procurement",
      type: { name: "Internship" },
    },
  ]), { status: 200 }));

  const fetchBoard = BOARD_SOURCES.breezyhr!;
  assert.ok(fetchBoard, "breezyhr must be registered in BOARD_SOURCES");
  const jobs = await fetchBoard("kredivo-group");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "breezyhr:kredivo-group:48c27714250c");
  assert.equal(jobs[0].company, "Kredivo Group");
  assert.equal(jobs[0].location, "Jakarta, Indonesia");
  assert.equal(jobs[0].postedAt, "2026-11-25T08:00:00.000Z");
  assert.equal(jobs[0].url, "https://kredivo-group.breezy.hr/p/48c27714250c-procurement-asset-intern");
  assert.equal(jobs[0].remote, false);
});

test("kalibrr: maps is_work_from_home, activation_date, and falls back to canonical URL when apply_redirect_url is null", async () => {
  mockFetch(url => {
    if (url.includes("text=internship")) {
      return new Response(JSON.stringify({
        count: 1,
        jobs: [{
          id: 9001,
          slug: "software-engineer-intern",
          name: "Software Engineer Intern",
          company: { name: "Acme ID", code: "acme-id" },
          google_location: "Jakarta, Indonesia",
          is_work_from_home: true,
          activation_date: "2026-11-28T00:00:00Z",
          application_end_date: "2026-12-31T00:00:00Z",
          description: "<p>Build backend services.</p>",
          qualifications: "<p>Final year CS student.</p>",
          apply_redirect_url: null,
          tenure: "Part time",
        }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ count: 0, jobs: [] }), { status: 200 });
  });

  const fetchFeed = SEA_FEED_SOURCES.kalibrr!;
  assert.ok(fetchFeed, "kalibrr must be registered in SEA_FEED_SOURCES");
  const jobs = await fetchFeed();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "kalibrr:kalibrr:9001");
  assert.equal(jobs[0].remote, true);
  assert.equal(jobs[0].postedAt, "2026-11-28T00:00:00.000Z");
  assert.equal(jobs[0].url, "https://www.kalibrr.com/c/acme-id/jobs/9001/software-engineer-intern");
  assert.equal(jobs[0].applyUrl, "https://www.kalibrr.com/c/acme-id/jobs/9001/software-engineer-intern");
  assert.match(jobs[0].description, /Build backend services/);
});

test("glints: maps jobsInPage on 200 and throws cleanly on 403 so sync preserves prior DB rows", async () => {
  mockFetch((_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body?.variables?.data?.CountryCode === "ID" && body?.variables?.data?.SearchTerm === "magang") {
      return new Response(JSON.stringify({
        data: {
          searchJobsV3: {
            jobsInPage: [{
              id: "g-uuid-1",
              title: "Product Intern",
              company: { name: "PT Tech", brandName: "TechBrand" },
              city: { name: "Jakarta" },
              country: { code: "ID", name: "Indonesia" },
              salaries: [{ minAmount: 3000000, maxAmount: 5000000, CurrencyCode: "IDR" }],
              createdAt: "2026-11-29T10:00:00.000Z",
            }],
            hasMore: false,
          },
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { searchJobsV3: { jobsInPage: [], hasMore: false } } }), { status: 200 });
  });

  const fetchFeed = SEA_FEED_SOURCES.glints!;
  assert.ok(fetchFeed, "glints must be registered in SEA_FEED_SOURCES");
  const jobs = await fetchFeed();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "glints:glints:g-uuid-1");
  assert.equal(jobs[0].company, "TechBrand");
  assert.equal(jobs[0].location, "Jakarta, Indonesia");
  assert.equal(jobs[0].salaryMin, 3000000);
  assert.equal(jobs[0].salaryCurrency, "IDR");

  // Persist, then simulate 403 Cloudflare block during sync
  db.upsertJobs(jobs);
  mockFetch(url => {
    if (url.includes("glints.com")) return new Response("Cloudflare 403", { status: 403 });
    return new Response(JSON.stringify({ count: 0, jobs: [] }), { status: 200 });
  });
  const r = await sync({ boards: [], feeds: true });
  assert.match(String(r.feeds.glints), /^error:/);
  assert.equal(db.getJob("glints:glints:g-uuid-1")?.open, true, "403 must preserve prior Glints DB rows");
});

test("data/boards.json includes Deloitte, EY, KPMG SG, Nestlé, Indosat, L'Oréal, McKinsey, Kraft Heinz, and Kredivo", () => {
  const boards = loadBoards();
  const has = (ats: string, slugPart: string) => boards.some(b => b.ats === ats && b.slug.includes(slugPart));
  assert.ok(has("successfactors", "jobs.sea.deloitte.com"));
  assert.ok(has("successfactors", "careers.ey.com"));
  assert.ok(has("successfactors", "careers.kpmg.com.sg"));
  assert.ok(has("successfactors", "jobdetails.nestle.com"));
  assert.ok(has("successfactors", "careers.ioh.co.id"));
  assert.ok(has("avature", "careers.loreal.com"));
  assert.ok(has("avature", "mckinsey.com"));
  assert.ok(has("eightfold", "jobs.kraftheinz.com"));
  assert.ok(has("breezyhr", "kredivo-group"));
});
