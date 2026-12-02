import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isTruncated, NotFoundError } from "../src/sources/http.js";
import { fetchBoard, oraclePostingDetails } from "../src/sources/oracle.js";

const host = "sample.fa.ap2.oraclecloud.com";
const site = "CX_1001";
const slug = `${host}|${site}`;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function reply(handler: (url: URL, request?: RequestInit) => Response): void {
  globalThis.fetch = (async (input, request) => handler(new URL(String(input)), request)) as typeof fetch;
}

function listing(offset: number, total: number, rows: unknown[], number = site): Response {
  return Response.json({ items: [{ SiteNumber: number, Offset: offset, TotalJobsCount: total, requisitionList: rows }] });
}

function row(id: number) {
  return {
    Id: String(id), Title: "Commercial Analyst", LegalEmployer: "Example Bank", PrimaryLocation: "Jakarta, Indonesia",
    WorkplaceTypeCode: "ORA_HYBRID", PostedDate: "2026-11-30", PostingEndDate: "2026-12-30",
    secondaryLocations: [{ Name: "Surabaya, Indonesia" }, { Name: "Jakarta, Indonesia" }],
    Department: "Business Development", JobSchedule: "Full time", ShortDescriptionStr: "<p>Analyze customer needs.</p>",
  };
}

test("Oracle reads separate result pages and maps employer, source locations and deadline", async () => {
  const seen: number[] = [];
  reply((url, req) => {
    assert.equal(url.host, host);
    assert.equal(url.pathname, "/hcmRestApi/resources/latest/recruitingCEJobRequisitions");
    assert.equal(req?.method, undefined);
    assert.equal(url.searchParams.get("onlyData"), "true");
    assert.equal(url.searchParams.get("expand"), "requisitionList.secondaryLocations");
    const finder = url.searchParams.get("finder")!;
    assert.match(finder, /^findReqs;siteNumber=CX_1001,limit=30,offset=\d+,sortBy=POSTING_DATES_DESC$/);
    const offset = Number(/offset=(\d+)/.exec(finder)![1]);
    seen.push(offset);
    const items = offset === 0 ? Array.from({ length: 30 }, (_, index) => row(index + 1)) : [row(31)];
    return listing(offset, 31, items);
  });
  const jobs = await fetchBoard(slug);
  assert.deepEqual(seen, [0, 30]);
  assert.equal(jobs.length, 31);
  assert.equal(isTruncated(jobs), false);
  assert.deepEqual(jobs[0], {
    id: `oracle:${slug}:1`, ats: "oracle", boardSlug: slug, company: "Example Bank", title: "Commercial Analyst",
    location: "Jakarta, Indonesia; Surabaya, Indonesia", remote: false,
    url: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/1`,
    applyUrl: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/1`,
    description: "Analyze customer needs.", descriptionComplete: false,
    department: "Business Development", employmentType: "Full time", postedAt: "2026-11-30T00:00:00.000Z",
    validThrough: "2026-12-30",
  });
});

test("Oracle guards against closing jobs on repeated pagination, incorrect sites and malformed dates", async () => {
  let calls = 0;
  reply(() => listing(calls++ * 30, 64, Array.from({ length: 30 }, (_, index) => ({
    ...row(index + 1), PostingEndDate: "2026-02-30", PrimaryLocation: "Remote - APAC", WorkplaceTypeCode: "ORA_REMOTE",
  }))));
  const jobs = await fetchBoard(slug);
  assert.equal(calls, 2);
  assert.equal(isTruncated(jobs), true);
  assert.equal(jobs[0].validThrough, undefined);
  assert.equal(jobs[0].remote, true);

  reply(() => listing(0, 1, [row(1)], "CX_1234"));
  await assert.rejects(fetchBoard(slug), /board identity or paging metadata/);

  reply(() => listing(0, 0, []));
  const empty = await fetchBoard(slug);
  assert.deepEqual(empty, []);
  assert.equal(isTruncated(empty), false);
});

test("Oracle fetches public details and preserves explicit end times and supported language", async () => {
  reply((url, req) => {
    assert.equal(url.host, host);
    assert.equal(req?.method, undefined);
    assert.equal(url.pathname, "/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails");
    assert.equal(url.searchParams.get("finder"), 'ById;Id="12",siteNumber=CX_1001');
    assert.equal(url.searchParams.get("onlyData"), "true");
    return Response.json({ items: [{
      Id: "12", ContentLocale: "id-ID", ExternalDescriptionStr: "<p>Analisis pasar.</p>",
      ExternalResponsibilitiesStr: "<p>Analisis pasar.</p>", ExternalQualificationsStr: "<p>Mahasiswa aktif.</p>",
      ExternalPostedEndDate: "2026-12-31T00:00:00+07:00",
    }] });
  });
  assert.deepEqual(await oraclePostingDetails(slug, "12"), {
    description: "Analisis pasar.\n\nMahasiswa aktif.", language: "id", validThrough: "2026-12-30T17:00:00.000Z",
  });
  reply(() => Response.json({ items: [] }));
  await assert.rejects(oraclePostingDetails(slug, "12"), NotFoundError);
  reply(() => Response.json({ items: [{ Id: "13", ExternalDescriptionStr: "Another requisition." }] }));
  await assert.rejects(oraclePostingDetails(slug, "12"), /Unexpected Oracle posting identity/);
});

test("Oracle validates configuration before dispatching requests", async () => {
  reply(() => { throw new Error("unexpected request"); });
  await assert.rejects(fetchBoard("example.com|CX_1001"), /Invalid Oracle board slug/);
  await assert.rejects(fetchBoard(`${slug}\n`), /Invalid Oracle board slug/);
  await assert.rejects(oraclePostingDetails(slug, "missing"), /Invalid Oracle posting id/);
  await assert.rejects(oraclePostingDetails(slug, "12\n"), /Invalid Oracle posting id/);
});

test("Oracle supports path-safe named career sites and checks exact identity", async () => {
  for (const named of ["CX", "company-en"]) {
    reply(url => {
      assert.match(url.searchParams.get("finder")!, new RegExp(`siteNumber=${named},`));
      return listing(0, 1, [row(9)], named);
    });
    const [job] = await fetchBoard(`${host}|${named}`);
    assert.equal(new URL(job.url).pathname, `/hcmUI/CandidateExperience/en/sites/${named}/job/9`);
  }
});

test("Oracle sends a verified career location filter and rejects a silently unfiltered result", async () => {
  const locationId = "300000000000001";
  const scoped = `${slug}|${locationId}`;
  reply(url => {
    assert.equal(url.searchParams.get("finder"), `findReqs;siteNumber=${site},limit=30,offset=0,sortBy=POSTING_DATES_DESC,locationId=${locationId}`);
    return Response.json({ items: [{ SiteNumber: site, LocationId: locationId, Offset: 0, TotalJobsCount: 1, requisitionList: [row(9)] }] });
  });
  assert.equal((await fetchBoard(scoped))[0].boardSlug, scoped);
  reply(() => listing(0, 2, [row(1), row(2)]));
  await assert.rejects(fetchBoard(scoped), /board identity or paging metadata/);
});
