import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fetchFullDescription } from "../src/details.js";
import { BOARD_SOURCES } from "../src/sources/index.js";
import { isTruncated, NotFoundError } from "../src/sources/http.js";
import type { Ats, Job, NormalizedJob } from "../src/types.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockFetch(response: (url: URL) => Response): string[] {
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.method ?? "GET", "GET");
    requests.push(String(input));
    return response(new URL(String(input)));
  };
  return requests;
}

function asJob(source: NormalizedJob): Job {
  return { ...source, open: true } as Job;
}

const board = (ats: Ats, slug: string) => BOARD_SOURCES[ats]!(slug);
const next = (page: string, pageProps: object) => new Response(
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ page, props: { pageProps } })}</script>`,
);
const posting = (description: string, date = "2026-12-31") => new Response(
  `<html lang="id"><script type="application/ld+json">${JSON.stringify({
    "@type": "JobPosting", description, validThrough: date,
  })}</script></html>`,
);

test("Teamtailor reads official RSS and hydrates job detail from JSON-LD", async () => {
  const url = "https://sample.teamtailor.com/jobs/1234-marketing-intern";
  mockFetch(request => {
    if (request.pathname === "/jobs.rss") return new Response(
      `<rss xmlns:tt="https://teamtailor.com/locations"><channel><title>Example &amp; Co.</title>
       <item><title>Marketing Intern</title><guid>native-post</guid><link>${url}</link>
       <description><![CDATA[<p>Campaigns &amp; research</p>]]></description>
       <pubDate>Tue, 01 Dec 2026 18:15:00 +0700</pubDate><remoteStatus>hybrid</remoteStatus>
       <tt:locations><tt:location><tt:name>Jakarta</tt:name><tt:country>Indonesia</tt:country></tt:location></tt:locations>
       <tt:department>Marketing</tt:department></item></channel></rss>`,
    );
    assert.equal(request.href, url);
    return posting("<p>Bantu tim riset konsumen.</p>");
  });
  const [job] = await board("teamtailor", "sample");
  assert.equal(job.company, "Example & Co.");
  assert.equal(job.location, "Jakarta, Indonesia · Hybrid");
  assert.equal(job.remote, false);
  assert.equal(job.description, "Campaigns & research");
  assert.equal(job.applyUrl, url);
  assert.equal(job.postedAt, "2026-12-01T11:15:00.000Z");
  assert.equal(await fetchFullDescription(asJob(job)), "Bantu tim riset konsumen.");
});

test("Teamtailor preserves capped and malformed boards and rejects unexpected detail hosts", async () => {
  const response = Array.from({ length: 100 }, (_, i) =>
    `<item><title>Role ${i}</title><guid>${i}</guid><link>https://sample.teamtailor.com/jobs/${i}</link></item>`,
  ).join("");
  const requests = mockFetch(() => new Response(`<rss><channel><title>Company</title>${response}</channel></rss>`));
  const jobs = await board("teamtailor", "sample");
  assert.equal(jobs.length, 100);
  assert.equal(isTruncated(jobs), true);
  await assert.rejects(fetchFullDescription(asJob({ ...jobs[0], url: "https://wrong.teamtailor.com/jobs/1" })),
    /Unexpected Teamtailor posting URL/);
  assert.equal(requests.length, 1);
  mockFetch(() => new Response("<html>Board moved</html>"));
  await assert.rejects(board("teamtailor", "sample"), /Unexpected rss feed/);
});

test("Personio reads XML description blocks by exact job ID and keeps office alternatives", async () => {
  let include = true;
  const requests = mockFetch(url => {
    assert.equal(url.href, "https://sample.jobs.personio.de/xml?language=en");
    return new Response(include ? `<?xml version="1.0"?>
      <workzag-jobs>
        <position><id>452</id><name>ESG Intern</name><subcompany>Example Centre</subcompany>
        <office>Amsterdam</office><additionalOffices><office>Remote Jakarta, Indonesia</office></additionalOffices>
        <employmentType>intern</employmentType>
        <jobDescriptions>
          <jobDescription><name>Role</name><value><![CDATA[<p>Review a baseline.</p>]]></value></jobDescription>
          <jobDescription><name>Requirements</name><value><![CDATA[<p>Draft &amp; explain findings.</p>]]></value></jobDescription>
        </jobDescriptions></position>
      </workzag-jobs>` : "<workzag-jobs/>");
  });
  const [job] = await board("personio", "sample");
  assert.equal(job.title, "ESG Intern");
  assert.equal(job.company, "Example Centre");
  assert.equal(job.location, "Amsterdam; Remote Jakarta, Indonesia");
  assert.equal(job.employmentType, "intern");
  assert.equal(job.applyUrl, "https://sample.jobs.personio.de/job/452?language=en");
  assert.equal(await fetchFullDescription(asJob(job)), "Role\nReview a baseline.\n\nRequirements\nDraft & explain findings.");
  assert.equal(requests.length, 2);
  include = false;
  await assert.rejects(fetchFullDescription(asJob(job)), NotFoundError);
});

test("a malformed public XML response cannot be mistaken for a complete empty board", async () => {
  mockFetch(() => new Response("<workzag-jobs><position><id>12</id><name>Open role</name></workzag-jobs>"));
  await assert.rejects(board("personio", "sample"), /Unbalanced <position>/);
  mockFetch(() => new Response("<rss><channel><title>Sample</title><item><title>Open role</title></channel></rss>"));
  await assert.rejects(board("teamtailor", "sample"), /Unbalanced <item>/);
});

test("Gem reads public board and detail JSON and preserves explicit alternate offices", async () => {
  const id = "fixture_native-id";
  const url = `https://jobs.gem.com/example/${id}`;
  const item = {
    id, title: "Brand Intern", absolute_url: url,
    location: { name: "Brussels, Belgium" }, location_type: "remote",
    offices: [{ location: { name: "Jakarta, Indonesia" } }],
    departments: [{ name: "Brand" }], employment_type: "intern",
    first_published_at: "2026-12-01T05:00:00Z", content_plain: "Prepare a prospect list.",
  };
  const requests = mockFetch(request => {
    assert.equal(request.hostname, "api.gem.com");
    return Response.json(request.pathname.endsWith("/") ? [item] : { ...item, content_plain: "Run a brand study." });
  });
  const [job] = await board("gem", "example");
  assert.equal(job.applyUrl, url);
  assert.equal(job.location, "Remote - Brussels, Belgium; Jakarta, Indonesia");
  assert.equal(job.remote, true);
  assert.equal(job.department, "Brand");
  assert.equal(await fetchFullDescription(asJob(job)), "Run a brand study.");
  assert.deepEqual(requests.map(url => new URL(url).pathname), [
    "/job_board/v0/example/job_posts/", `/job_board/v0/example/job_posts/${id}`,
  ]);
});

test("Rippling follows v2 pagination, combines repeated work locations and hydrates v1 detail", async () => {
  const id = "e2876d68-b009-4be5-8b7a-856c15f3b436";
  const link = `https://ats.rippling.com/example/jobs/${id}`;
  const row = { id, name: "Business Development Intern", url: link, department: { name: "Business" }, language: "en-US" };
  const seen = mockFetch(url => {
    assert.equal(url.hostname, "api.rippling.com");
    if (url.pathname.includes("/v1/")) {
      assert.equal(url.pathname, `/platform/api/ats/v1/board/example/jobs/${id}`);
      return Response.json({ uuid: id, description: { company: "<p>Meet the team.</p>", role: "<p>Support partner research.</p>" } });
    }
    const page = Number(url.searchParams.get("page"));
    return Response.json({ page, totalPages: 2, totalItems: 2, items: [{
      ...row, locations: [page === 0 ? { name: "Kuala Lumpur", country: "Malaysia", workplaceType: "REMOTE" }
        : { name: "Jakarta", country: "Indonesia", workplaceType: "REMOTE" }],
    }] });
  });
  const jobs = await board("rippling", "example");
  assert.equal(jobs.length, 1);
  assert.equal(isTruncated(jobs), false);
  assert.equal(jobs[0].location, "Remote - Kuala Lumpur, Malaysia; Remote - Jakarta, Indonesia");
  assert.equal(jobs[0].url, link);
  assert.equal(await fetchFullDescription(asJob(jobs[0])), "Meet the team.\n\nSupport partner research.");
  assert.equal(seen.length, 3);
});

test("Rippling rejects a broken pagination response and cannot loop past its request cap", async () => {
  let seen = mockFetch(() => Response.json({ page: 8, totalPages: 4, totalItems: 400, items: [] }));
  await assert.rejects(board("rippling", "example"), /Unexpected Rippling pagination/);
  assert.equal(seen.length, 1);

  seen = mockFetch(url => {
    const page = Number(url.searchParams.get("page"));
    const id = `e2876d68-b009-4be5-8b7a-${String(page).padStart(12, "0")}`;
    const item = { id, name: "Intern", url: `https://ats.rippling.com/example/jobs/${id}`, locations: [] };
    return Response.json({ page, totalPages: 99, totalItems: 9900, items: [item] });
  });
  assert.equal(isTruncated(await board("rippling", "example")), true);
  assert.equal(seen.length, 20);
});

test("Rippling marks an exact repeated jobs page incomplete even if its counters advance", async () => {
  const id = "c29d8a58-b009-4be5-8b7a-856c15f3b436";
  const item = { id, name: "Intern", url: `https://ats.rippling.com/example/jobs/${id}`,
    locations: [{ name: "Jakarta", country: "Indonesia", workplaceType: "ON_SITE" }] };
  const seen = mockFetch(url => Response.json({ page: Number(url.searchParams.get("page")), totalPages: 2,
    totalItems: 2, items: [item] }));
  const jobs = await board("rippling", "example");
  assert.equal(jobs.length, 1);
  assert.equal(isTruncated(jobs), true);
  assert.equal(seen.length, 2);
});

test("Prosple reads provider JSON by offset and hydrates the selected job through its JSON-LD", async () => {
  const link = "https://id.prosple.com/graduate-employers/example/jobs-internships/strategy-intern";
  const requests = mockFetch(url => {
    if (url.pathname !== "/search-jobs") {
      assert.equal(url.href, link);
      return posting("<p>Support consulting research.</p>");
    }
    const start = Number(url.searchParams.get("start"));
    return next("/search-jobs", { initialResult: { resultCount: 42, opportunities: [{
      id: String(922 + start), title: "Strategy Intern", detailPageURL: new URL(link).pathname,
      parentEmployer: { title: "Example Indonesia" }, workMode: "ON_SITE",
      geoAddresses: [{ label: "Jakarta, Indonesia" }],
      opportunityTypes: [{ label: "Internship, Clerkship or Placement" }],
      applicationsCloseDate: "2026-12-31", overview: { summary: "Research for a strategy team." },
    }] } });
  });
  const jobs = await board("prosple", "indonesia");
  assert.equal(isTruncated(jobs), true);
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].company, "Example Indonesia");
  assert.equal(jobs[0].applyUrl, link);
  assert.equal(jobs[0].validThrough, "2026-12-31T00:00:00.000Z");
  assert.equal(await fetchFullDescription(asJob(jobs[0])), "Support consulting research.");
  assert.deepEqual(requests.slice(0, 3).map(url => new URL(url).searchParams.get("start")), [null, "1", "2"]);
});

test("Dealls reads its server job query with bounded pagination and no form endpoints", async () => {
  const link = "https://dealls.com/loker/marketing-intern~example";
  const requests = mockFetch(url => {
    if (url.pathname !== "/loker") {
      assert.equal(url.href, link);
      return posting("<p>Susun rencana kampanye.</p>");
    }
    const page = Number(url.searchParams.get("page") ?? "1");
    return next("/loker", { dehydratedState: { queries: [{ queryKey: ["/v1/explore-job/job"], state: {
      data: { pages: [{ page, totalDocs: 600, totalPages: 600, docs: [{
        id: String(page).padStart(24, "0"), role: "Marketing Intern", slug: "marketing-intern",
        company: { name: "Example Indonesia", slug: "example" },
        country: { name: "Indonesia" }, city: { name: "Jakarta" },
        workplaceType: "hybrid", employmentTypes: ["internship"], publishedAt: "2026-12-01T11:15:00Z",
      }] }] },
    } }] } });
  });
  const jobs = await board("dealls", "indonesia");
  assert.equal(jobs.length, 3);
  assert.equal(isTruncated(jobs), true);
  assert.equal(jobs[0].location, "Jakarta, Indonesia · Hybrid");
  assert.equal(jobs[0].applyUrl, link);
  assert.equal(await fetchFullDescription(asJob(jobs[0])), "Susun rencana kampanye.");
  assert.deepEqual(requests.slice(0, 3).map(url => new URL(url).searchParams.get("page")), [null, "2", "3"]);
});

test("Local portal adapters fail closed on missing public structured data", async () => {
  mockFetch(() => new Response("<html><h1>Search</h1><a href='/apply'>Apply</a></html>"));
  await assert.rejects(board("dealls", "indonesia"), /Unexpected \/loker public page data/);
  await assert.rejects(board("prosple", "indonesia"), /Unexpected \/search-jobs public page data/);
});
