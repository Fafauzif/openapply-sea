import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TEST_HOME = mkdtempSync(join(tmpdir(), "oa-custom-id-"));
process.env.OPENAPPLY_HOME = TEST_HOME;

const { BOARD_SOURCES } = await import("../src/sources/index.js");
const { isTruncated, NotFoundError } = await import("../src/sources/http.js");
const { parseIdDate, customIdPostingDetails } = await import("../src/sources/custom-id.js");
const { manatalPostingDetails } = await import("../src/sources/manatal.js");
const { getJobFull } = await import("../src/details.js");
const db = await import("../src/db.js");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
after(() => {
  db.closeDb();
  rmSync(TEST_HOME, { recursive: true, force: true });
});

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = ((input: any, init?: RequestInit) => Promise.resolve(handler(String(input), init))) as typeof fetch;
}

test("teamtailor: supports verified custom Teamtailor hostnames alongside <slug>.teamtailor.com", async () => {
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:tt="https://teamtailor.com/locations">
      <channel>
        <title>99 Group</title>
        <item>
          <guid>8823007</guid>
          <title>Growth Marketing Intern</title>
          <link>https://careers.99.co/jobs/8823007-growth-marketing-intern</link>
          <description><![CDATA[<p>Join 99 Group in Jakarta.</p>]]></description>
          <tt:locations><tt:location><tt:name>Jakarta</tt:name><tt:country>Indonesia</tt:country></tt:location></tt:locations>
        </item>
      </channel>
    </rss>`;
  mockFetch(url => {
    assert.equal(url, "https://careers.99.co/jobs.rss");
    return new Response(rss, { status: 200 });
  });

  const jobs = await BOARD_SOURCES.teamtailor!("careers.99.co");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "teamtailor:careers.99.co:8823007");
  assert.equal(jobs[0].company, "99 Group");
  assert.equal(jobs[0].location, "Jakarta, Indonesia");
  await assert.rejects(() => BOARD_SOURCES.teamtailor!("evil.com/path"), /Invalid Teamtailor/);
});

test("successfactors: falls back to Recruiting v1 CSB JSON API when SSR HTML has no job links (Wings Group)", async () => {
  const seenUrls: string[] = [];
  mockFetch((url, init) => {
    seenUrls.push(url);
    if (url.includes("/search/")) {
      return new Response("<html><body><div id='csb-app'></div></body></html>", { status: 200 });
    }
    if (url.endsWith("/services/recruiting/v1/jobs")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.pageNumber === 0) {
        return Response.json({
          totalJobs: 2,
          jobSearchResult: [
            { response: { id: "2522", unifiedStandardTitle: "Brand Marketing Intern", jobLocationShort: "Jakarta Selatan, IDN<br/>", unifiedStandardStart: "2026-11-20" } },
          ],
        });
      }
      return Response.json({
        totalJobs: 2,
        jobSearchResult: [
          { response: { id: "2523", unifiedStandardTitle: "Management Trainee", jobLocationShort: "Surabaya, IDN", unifiedStandardStart: "2026-11-21" } },
        ],
      });
    }
    if (url.includes("/job/")) {
      return new Response('<html><body><div itemprop="description"><p>Build FMCG brands across Indonesia.</p></div></body></html>', { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });

  const jobs = await BOARD_SOURCES.successfactors!("www.wingscareer.com|/search/?q=");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].id, "successfactors:www.wingscareer.com|/search/?q=:2522");
  assert.equal(jobs[0].title, "Brand Marketing Intern");
  assert.equal(jobs[0].location, "Jakarta Selatan, IDN");
  assert.equal(jobs[0].url, "https://www.wingscareer.com/job/Brand%20Marketing%20Intern/2522-en_GB");
  assert.ok(seenUrls.some(u => u.endsWith("/services/recruiting/v1/jobs")));

  db.upsertJobs(jobs);
  const full = await getJobFull(jobs[0].id);
  assert.ok(full?.descriptionComplete);
  assert.match(full!.description, /Build FMCG brands/);
});

test("successfactors: returns [] when SSR page explicitly reports no matching jobs without hitting CSB", async () => {
  let postCalled = false;
  mockFetch(url => {
    if (url.endsWith("/services/recruiting/v1/jobs")) postCalled = true;
    return new Response("<html><body><p>No matching jobs were found.</p></body></html>", { status: 200 });
  });
  const jobs = await BOARD_SOURCES.successfactors!("careers.example.com");
  assert.equal(jobs.length, 0);
  assert.equal(postCalled, false);
});

test("manatal: fetches paginated careers-page.com JSON API (Meratus Group)", async () => {
  mockFetch(url => {
    if (url.includes("page=1")) {
      return Response.json({
        count: 2,
        next: "https://www.careers-page.com/api/v1.0/c/meratus/jobs/?page=2&page_size=50",
        results: [{
          id: 3394130,
          hash: "4RRY9V6V",
          organization_name: "Commercial & Strategy",
          position_name: "Corporate Strategy Intern",
          location_display: "Jakarta, Indonesia",
          description: "<p>Support maritime strategy projects.</p>",
        }],
      });
    }
    return Response.json({
      count: 2,
      next: null,
      results: [{
        id: 3394131,
        hash: "9XYZ1234",
        organization_name: "Marketing",
        position_name: "Brand Intern",
        location_display: "Surabaya, Indonesia",
        description: "",
      }],
    });
  });

  const jobs = await BOARD_SOURCES.manatal!("meratus");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].id, "manatal:meratus:4RRY9V6V");
  assert.equal(jobs[0].department, "Commercial & Strategy");
  assert.equal(jobs[0].url, "https://www.careers-page.com/meratus/job/4RRY9V6V");
  assert.equal(jobs[0].descriptionComplete, true);
  assert.match(jobs[0].description, /maritime strategy/);
  await assert.rejects(() => BOARD_SOURCES.manatal!("bad/slug"), /Invalid Manatal/);
});

test("custom_id: indofood decodes ASP.NET d payload split on [space2] and paginates TotalData", async () => {
  mockFetch((url, init) => {
    assert.equal(url, "https://career.indofood.com/default.aspx/OnGetAdvFilter");
    const reqBody = JSON.parse(String(init?.body ?? "{}"));
    const page = reqBody.advFilter.pageNumber;
    const rows = page === 1
      ? [{
          JobID: 101,
          JobPositionName: "Marketing Intern",
          CityList: "Jakarta Selatan",
          JobPublishedStr: "2026-11-25",
          JobValidUntilStr: "2026-12-31",
          JobFunctionName: "Marketing",
          ExpLevelName: "Internship",
          JobDivisionName: "Indofood CBP",
          JobDesc2: "<p>Brand analytics</p>",
          JobReq2: "<p>Final year student</p>",
          JobRedirectUrl: "",
          TotalData: 2,
        }]
      : [{
          JobID: 102,
          JobPositionName: "Sustainability Analyst",
          CityList: "Jakarta Pusat",
          JobPublishedStr: "2026-11-26",
          JobFunctionName: "ESG",
          ExpLevelName: "Fresh Graduate",
          JobDivisionName: "Indofood",
          JobDesc2: "<p>ESG reporting</p>",
          TotalData: 2,
        }];
    return Response.json({
      d: `${JSON.stringify({ MsgCode: 0 })}[space2]${JSON.stringify({ ListAdvFilterJob: rows })}`,
    });
  });

  const jobs = await BOARD_SOURCES.custom_id!("indofood");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].id, "custom_id:indofood:101");
  assert.equal(jobs[0].url, "https://career.indofood.com/vacancy_detail.aspx?id=101");
  assert.equal(jobs[0].location, "Jakarta Selatan");
  assert.equal(jobs[0].employmentType, "Internship");
  assert.match(jobs[0].description, /Brand analytics[\s\S]*Final year student/);
});

test("custom_id: orangtua performs anonymous session bootstrap and forwards cookies", async () => {
  const seenCookies: string[] = [];
  mockFetch((url, init) => {
    const cookie = (init?.headers as Record<string, string>)?.Cookie ?? "";
    seenCookies.push(cookie);
    if (url === "https://career.ot.id/") {
      return new Response("<html></html>", {
        status: 200,
        headers: { "set-cookie": "ASP.NET_SessionId=abc123; path=/; HttpOnly" },
      });
    }
    if (url.endsWith("/Job/WMGetVacancyList")) {
      return Response.json({ MsgCode: 0, MsgData: [] });
    }
    return Response.json({
      MsgCode: 0,
      MsgData: [{
        VacantId: 32,
        VacantBy: "Pos",
        VacantJobTtlName: "Brand Executive",
        VacantSpec: "Full Time\n",
        VacantNote: "<p>Ditempatkan di Jakarta Barat.</p>",
        ClientName: "OT Group",
        CityName: "Jakarta Barat",
        ActDateStr: "20261202 10:06:56",
      }],
    });
  });

  const jobs = await BOARD_SOURCES.custom_id!("orangtua");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, "custom_id:orangtua:32");
  assert.equal(jobs[0].url, "https://career.ot.id/Job/Details/32?vacantBy=Pos");
  assert.equal(jobs[0].location, "Jakarta Barat");
  assert.ok(seenCookies.some(c => c.includes("ASP.NET_SessionId=abc123")));
});

test("custom_id: sea resolves flatLocations cityId and filters to verified Indonesia roles, and seabank maps city_id", async () => {
  mockFetch(url => {
    if (url === "https://career.sea.com/jobs") {
      return new Response(
        `<script>self.__next_f.push([1,"{\\"flatLocations\\":[{\\"cityId\\":10,\\"cityName\\":\\"Jakarta\\",\\"regionName\\":\\"Indonesia\\"},{\\"cityId\\":2,\\"cityName\\":\\"Louveira\\",\\"regionName\\":\\"Brazil\\"}]}"])</script>`,
        { status: 200 },
      );
    }
    if (url.startsWith("https://career.sea.com/api/user/job/list")) {
      return Response.json({
        data: {
          total_count: 2,
          job_list: [
            { job_id: "J001", job_name: "Business Development Intern", city_id: 10, job_description: "<p>Shopee ID intern.</p>", requirements: "<p>Undergraduate.</p>" },
            { job_id: "J002", job_name: "Analista de Dados", city_id: 2, job_description: "<p>Brazil role.</p>" },
          ],
        },
      });
    }
    if (url.startsWith("https://hapi.seabank.co.id/api/karier/jobs")) {
      return Response.json({
        total: 1,
        jobs: [{ job_id: "J02217008", job_name: "Internship, Brand & Partnership, SeaBank", city_id: 10 }],
      });
    }
    return new Response("not found", { status: 404 });
  });

  const seaJobs = await BOARD_SOURCES.custom_id!("sea");
  assert.equal(seaJobs.length, 1);
  assert.equal(seaJobs[0].id, "custom_id:sea:J001");
  assert.equal(seaJobs[0].location, "Jakarta, Indonesia");
  assert.equal(seaJobs[0].url, "https://career.sea.com/position/J001");

  const sbJobs = await BOARD_SOURCES.custom_id!("seabank");
  assert.equal(sbJobs.length, 1);
  assert.equal(sbJobs[0].location, "Jakarta, Indonesia");
  assert.equal(sbJobs[0].url, "https://www.seabank.co.id/karier/job-detail?id=J02217008&source_from=10515");
});

test("custom_id: goto, pamapersada, pertamina-patra, toyota-astra, kantar-id, bisnis-id, forvis-mazars-id, ruangguru", async () => {
  mockFetch((url, init) => {
    if (url.includes("goinfra.co.id")) {
      return Response.json({
        data: {
          items: [{
            parent_department: "FinTech",
            job_list: [{
              id: "uuid-1",
              text: "Public Affairs Intern",
              full_location: "Jakarta",
              createdAt: 1796000000000,
              categories: { department: "Public Affairs", commitment: "Internship", location: "Jakarta" },
              content: { descriptionHtml: "<p>Policy & comms.</p>" },
              urls: { show: "https://jobs.lever.co/GoToGroup/uuid-1", apply: "https://jobs.lever.co/GoToGroup/uuid-1/apply" },
            }],
          }],
        },
      });
    }
    if (url.includes("career.pamapersada.com")) {
      return Response.json({
        data: [{
          job_posting_id: 77,
          ref_position_group: { position_group_name: "ESG Officer" },
          ref_job_location: { job_location_name: "Jakarta Timur" },
          ref_employment_status: { employment_status_name: "Full Time" },
          publish_at: "2026-12-01",
          closed_at: "2026-12-30",
          description: "<p>Sustainability mining role.</p>",
        }],
      });
    }
    if (url.includes("onefis.pertamina.com")) {
      return Response.json({
        data: {
          totalCount: 1,
          items: [{
            id: "pert-1",
            title: "Corporate Strategy Analyst",
            supplyPointName: "Jakarta",
            workingUnitName: "Strategy",
            openDate: "2026-11-28",
            closeDate: "2026-12-20",
            summary: "Support downstream strategy.",
            employmentType: "Full Time",
            companyName: "Pertamina Patra Niaga",
          }],
        },
      });
    }
    if (url === "https://recruitment.toyota.astra.co.id/vacancies/index") {
      return new Response(`<input name="__RequestVerificationToken" value="tok123" />`, {
        status: 200,
        headers: { "set-cookie": "ARRAffinity=xyz; path=/" },
      });
    }
    if (url === "https://recruitment.toyota.astra.co.id/api/vacancies/gets") {
      const hdrs = init?.headers as Record<string, string>;
      assert.equal(hdrs.RequestVerificationToken, "tok123");
      const params = new URLSearchParams(String(init?.body ?? ""));
      if (params.get("jobPostingType") === "freshgraduate") {
        return Response.json({
          Total: 1,
          Data: [{ Id: "tam-1", JobName: "Officer Development Program", Placement: "Jakarta", StartDate: "2026-11-20", EndDate: "2026-12-25", Description: "<p>ODP marketing</p>", JobPostingType: "Fresh Graduate" }],
        });
      }
      return Response.json({ Total: 0, Data: [] });
    }
    if (url.includes("careers.kantar.com")) {
      return Response.json({
        Pager: { CurrentPage: 1, TotalPages: 1 },
        Report_Entry: [
          { Job_Req_ID: "R1", Job_Post_Title: "Market Research Intern", Primary_Location: "Jakarta, Indonesia", Country: "Indonesia", Start_Date: "2026-11-29", Job_Family_Group: "Insights", Employee_Type: "Intern", Additional_Job_Description: "<p>Consumer panels.</p>", externalApplyURL: "https://kantar.wd3.myworkdayjobs.com/en/KANTAR/job/R1" },
          { Job_Req_ID: "R2", Job_Post_Title: "Director", Primary_Location: "London", Country: "United Kingdom", Start_Date: "2026-11-29", Employee_Type: "Regular" },
        ],
      });
    }
    if (url.includes("apikarier.bisnisindonesia.id")) {
      return Response.json([{
        id: 55,
        name: "Reporter Intern",
        nama_lokasi: "Jakarta Pusat",
        description: "<p>Editorial intern.</p>",
        min_publish_date: "2026-11-25",
        max_register_date: "2026-12-25",
        nama_kategori: "Editorial",
        nama_jenis: "Internship",
        perusahaan: "bisnis-indonesia",
      }]);
    }
    if (url.includes("forvismazars.com")) {
      return Response.json({
        status: 200,
        nextPage: false,
        html: `<a href="https://careers-asia.forvismazars.com/job-offer/consulting-intern/" class="job-card"><div class="job-card__inner"><div class="bg-dark-nova">Advisory</div><h3 class="job-card__title">Consulting Intern</h3><div class="job-card__details"><span class="caption">Jakarta</span></div></div></a>`,
      });
    }
    if (url.includes("career.ruangguru.com")) {
      return Response.json({
        data: [{
          display_name: "Marketing",
          top_vacancies: {
            data: [
              { serial: "101", title: "Brand Marketing Intern", location: "Jakarta", job_status: "Internship" },
              { serial: "102", title: "Tutor Bahasa Inggris", location: "Bandung", job_status: "Mitra" },
            ],
          },
        }],
      });
    }
    return new Response("404", { status: 404 });
  });

  const gotoJobs = await BOARD_SOURCES.custom_id!("goto");
  assert.equal(gotoJobs.length, 1);
  assert.equal(gotoJobs[0].applyUrl, "https://jobs.lever.co/GoToGroup/uuid-1/apply");

  const pamaJobs = await BOARD_SOURCES.custom_id!("pamapersada");
  assert.equal(pamaJobs[0].title, "ESG Officer");
  assert.equal(pamaJobs[0].location, "Jakarta Timur");

  const pertJobs = await BOARD_SOURCES.custom_id!("pertamina-patra");
  assert.equal(pertJobs[0].title, "Corporate Strategy Analyst");

  const tamJobs = await BOARD_SOURCES.custom_id!("toyota-astra");
  assert.equal(tamJobs.length, 1);
  assert.equal(tamJobs[0].url, "https://recruitment.toyota.astra.co.id/vacancies/tam-1");

  const kantarJobs = await BOARD_SOURCES.custom_id!("kantar-id");
  assert.equal(kantarJobs.length, 1);
  assert.equal(kantarJobs[0].id, "custom_id:kantar-id:R1");

  const bisnisJobs = await BOARD_SOURCES.custom_id!("bisnis-id");
  assert.equal(bisnisJobs[0].title, "Reporter Intern");

  const fmJobs = await BOARD_SOURCES.custom_id!("forvis-mazars-id");
  assert.equal(fmJobs[0].title, "Consulting Intern");
  assert.equal(fmJobs[0].location, "Jakarta");

  const rgJobs = await BOARD_SOURCES.custom_id!("ruangguru");
  assert.equal(rgJobs.length, 1);
  assert.equal(rgJobs[0].title, "Brand Marketing Intern");
});

test("custom_id: WP REST, kemenkeu, ecc, eria, and HTML portal families (karircom, trakstar, jazzhr, bca, djarum, lokr, magang-dpr, its, binus, asean, csis, erajaya)", async () => {
  mockFetch(url => {
    if (url.includes("climatepolicyinitiative.org")) {
      return Response.json([
        { id: 1, title: { rendered: "Program Associate &#8211; Indonesia" }, link: "https://www.climatepolicyinitiative.org/jobs/id-1/", date: "2026-11-28T00:00:00", content: { rendered: "<p>Based in Jakarta, Indonesia.</p>" } },
        { id: 2, title: { rendered: "US Office Manager" }, link: "https://www.climatepolicyinitiative.org/jobs/us-2/", date: "2026-11-28T00:00:00", content: { rendered: "<p>Located in San Francisco, California.</p>" } },
      ], { headers: { "X-WP-TotalPages": "1" } });
    }
    if (url.includes("alumni.ugm.ac.id")) {
      return Response.json([
        { id: 44, title: { rendered: "PT Astra International" }, link: "https://alumni.ugm.ac.id/2026/11/astra-intern/", date: "2026-11-30T10:00:00", content: { rendered: "<p>Marketing Internship. Placement: Jakarta.</p>" } },
      ], { headers: { "X-WP-TotalPages": "1" } });
    }
    if (url.includes("magang.kemenkeu.go.id")) {
      return Response.json([{ Kategori: "Magang Reguler", Data: [{ Id: "km-1", Judul: "PEMBUKAAN MAGANG PERIODE II 2026", TglTayang: "2026-11-15" }] }]);
    }
    if (url.includes("opa.ecc.co.id")) {
      return Response.json({
        currentPage: 1,
        lastPage: 1,
        positionsHtml: `<div class="job-card p-4 position-card" data-vacancy-id="88" data-location="Jakarta Selatan, INDONESIA" data-type="internship" data-edu="fresh"><h5>Strategy Intern</h5><p class="text-secondary">Sample Corp</p><p class="position-card-snippet">Analyze growth initiatives.</p><a href="https://opa.ecc.co.id/vacancies/detail/88">Detail</a></div>`,
      });
    }
    if (url.includes("eria.org")) {
      const payload = JSON.stringify({ props: { career_external: [{ id: 9, title: "Research Intern", uri: "research-intern", location: "Jakarta", closing_date: "2026-12-20", content: "&lt;p&gt;ASEAN economic research.&lt;/p&gt;" }] } }).replace(/"/g, "&quot;");
      return new Response(`<div id="app" data-page="${payload}"></div>`, { status: 200 });
    }
    if (url.includes("emtek.karir.com")) {
      return new Response(`<ul><li class="b-property-item masonry-item"><h2><a href="/opportunities/100216">Interns &amp; Fresh Graduates Talent Pool</a></h2><p><a>EMTEK</a></p><ul class="b-property-item__detail"><li><span class="b-property-item__ico-detail">Prov. DKI-Jakarta</span></li></ul></li></ul>`, { status: 200 });
    }
    if (url.includes("tsel.hire.trakstar.com")) {
      return new Response(`<div class="js-careers-page-job-list-item"><a href="/jobs/fk0xg2/"><h3 class="js-job-list-opening-name">Digital Marketing Intern</h3><div class="js-job-list-opening-loc">Jakarta, Indonesia</div></a></div>`, { status: 200 });
    }
    if (url.includes("populix.applytojob.com")) {
      return new Response(`<ul><li class="list-group-item"><h4 class="list-group-item-heading"><a href="https://populix.applytojob.com/apply/abc123/Research-Intern">Research Intern</a></h4><ul class="list-group-item-text"><li>Jakarta, Indonesia</li></ul></li></ul>`, { status: 200 });
    }
    if (url.includes("karir.bca.co.id")) {
      return new Response(`<div class="shadow-card"><a href="/candidate/id/career/bca-internship"></a><div><p class="font-[opensans-bold]">BCA Internship Program</p><p>Jakarta</p></div></div>`, { status: 200 });
    }
    if (url.includes("career.djarum.co.id")) {
      return new Response(`<a class="row result" href="https://career.djarum.co.id/jobs/139/show"><span class="position"><h5>Brand Intern</h5><p>Level : Internship</p></span></a>`, { status: 200 });
    }
    if (url.includes("karir.polytron.co.id")) {
      return new Response(`<div id="job-list"><div class="sm-margin"><div id="title">Product Marketing Intern</div><div id="description-font"><p>Build product GTM.</p></div><a href="https://karir.polytron.co.id/Karir_detil/pekerjaan/19/869"><button>INFO</button></a></div></div>`, { status: 200 });
    }
    if (url.includes("careers.stockbit.com")) {
      return new Response(`<ul><li><a href="/jobs/8508401"><div class="jobs-card"><p>Product Marketing - Jakarta</p><div class="jobs-card__body"><div class="jobs-card__body--desc"><p>Department</p><p>Marketing</p></div><div class="jobs-card__body--desc"><p>Employment Type</p><p>Internship</p></div></div></div></a></li></ul>`, { status: 200 });
    }
    if (url.includes("careers.vidio.com")) {
      return new Response(`<a id="career_34" class="b-job" href="/careers/34-data-analyst-jakarta-indonesia"><div class="b-job__name">Data Analyst</div><div class="b-job__location">Jakarta, Indonesia</div><div class="b-job__department">Data</div></a>`, { status: 200 });
    }
    if (url.includes("careers.haritanickel.com")) {
      return new Response(`<div class="job-box"><h5 class="card-title">Internship Human Resources</h5><div class="job-location">Others</div><div class="job-location">Jakarta</div><div class="job-box-btn-wrapper"><a href="https://careers.haritanickel.com/jobs/job-detail/1146">Apply</a></div></div>`, { status: 200 });
    }
    if (url.includes("banksinarmas.com")) {
      return new Response(`<table><tr><td><a href="https://www.banksinarmas.com/id/karir/lowongan/detail/18389"><span class="spanposisi">Digital Strategy Intern</span><div class="spanposisidetail">Support digital banking.</div><span>Expired : 2026-12-20</span></a></td></tr></table>`, { status: 200 });
    }
    if (url.includes("jobs.citi.com")) {
      return new Response(`<ul class="sr-results-list"><li class="sr-job-item"><h3><a class="sr-job-item__link" href="/job/jakarta/analyst/287/104025764672" data-job-id="104025764672">Citi Analyst Jakarta</a></h3><span class="sr-job-item__facet sr-job-location">Jakarta, Indonesia</span></li></ul>`, { status: 200 });
    }
    if (url.includes("career.erajaya.com")) {
      return new Response(`<script>self.__next_f.push([1,"9:[\\"$\\",\\"$L20\\",null,{\\"jobVacancyData\\":{\\"data\\":[{\\"id\\":4273,\\"job_title_aliases\\":\\"Marketing Intern\\",\\"published_date\\":\\"$D2026-11-28T17:00:00.000Z\\",\\"name\\":\\"Marketing\\",\\"locationName\\":\\"Jakarta - Erajaya Plaza\\",\\"position_level\\":\\"Intern\\"}]}}]\n"])</script>`, { status: 200 });
    }
    if (url.includes("lokr.id")) {
      return new Response(`<main><li><a href="/job-opening/creative-intern-intuism-abc123"><div><h3>Creative Content &amp; Motion Intern</h3><p>Intuism · Korporat Nasional · Jakarta · Magang</p></div><p>2 Desember 2026</p></a></li></main>`, { status: 200 });
    }
    if (url.includes("magang.dpr.go.id")) {
      return new Response(`<div class="lowongan-card"><p class="lowongan-company">BIRO ANALISIS</p><h3 class="lowongan-title">Research Intern</h3><p class="lowongan-deadline">Batas Akhir : <strong>20 Desember 2026</strong></p><a href="https://magang.dpr.go.id/register?lowongan=138">Lihat Detail</a></div>`, { status: 200 });
    }
    if (url.includes("careers.its.ac.id")) {
      return new Response(`<div class="job-block"><h4><a href="https://careers.its.ac.id/lowongan/F10C526B">Business Support Intern</a></h4><p><a href="https://careers.its.ac.id/perusahaan/1">Samator Group</a></p><ul class="job-info"><li title="Lokasi:">Jakarta</li><li title="Kategori">Business</li><li title="Deadline">4 Desember 2026</li></ul></div>`, { status: 200 });
    }
    if (url.includes("binuscareer.com")) {
      return new Response(`<article class="job" id="job-8526"><h3 class="job-title">Marketing Officer</h3><span class="job-location">Jakarta</span><div class="job-meta"><span class="meta-item">20/11/2026 - 16/02/2027</span></div><a href="https://binuscareer.com/job/8526/marketing-officer" class="job-permalink">Marketing Officer</a></article>`, { status: 200 });
    }
    if (url.includes("careers.asean.org")) {
      return new Response(`<table class="table-striped"><tbody><tr><td>EERD/01</td><td>Programme Intern</td><td>Support ASEAN initiatives</td><td>20 Nov 2026</td><td>20 Dec 2026</td><td><a href="/vacancy/1">Apply</a></td></tr></tbody></table>`, { status: 200 });
    }
    if (url.includes("csis.or.id")) {
      return new Response(`<div id="internship"><table><tbody><tr><td><h5><strong>Research Internship</strong></h5></td><td><h5><strong>Outreach Management Internship</strong></h5></td></tr></tbody></table></div>`, { status: 200 });
    }
    return new Response("404", { status: 404 });
  });

  const cpi = await BOARD_SOURCES.custom_id!("cpi-id");
  assert.equal(cpi.length, 1);
  assert.match(cpi[0].location, /Jakarta, Indonesia/);

  assert.equal((await BOARD_SOURCES.custom_id!("ugm-career"))[0].company, "PT Astra International");
  assert.equal((await BOARD_SOURCES.custom_id!("kemenkeu-magang"))[0].url, "https://magang.kemenkeu.go.id/in/pengumuman/km-1");
  assert.equal((await BOARD_SOURCES.custom_id!("ecc"))[0].location, "Jakarta Selatan, INDONESIA");
  assert.equal((await BOARD_SOURCES.custom_id!("eria"))[0].title, "Research Intern");
  assert.equal((await BOARD_SOURCES.custom_id!("emtek"))[0].location, "Prov. DKI-Jakarta");
  assert.equal((await BOARD_SOURCES.custom_id!("telkomsel"))[0].title, "Digital Marketing Intern");
  assert.equal((await BOARD_SOURCES.custom_id!("populix"))[0].title, "Research Intern");
  assert.equal((await BOARD_SOURCES.custom_id!("bca"))[0].url, "https://karir.bca.co.id/candidate/id/career/bca-internship");
  assert.equal((await BOARD_SOURCES.custom_id!("djarum"))[0].employmentType, "Internship");
  assert.equal((await BOARD_SOURCES.custom_id!("polytron"))[0].title, "Product Marketing Intern");
  assert.equal((await BOARD_SOURCES.custom_id!("stockbit"))[0].department, "Marketing");
  assert.equal((await BOARD_SOURCES.custom_id!("vidio"))[0].location, "Jakarta, Indonesia");
  assert.equal((await BOARD_SOURCES.custom_id!("harita-nickel"))[0].location, "Jakarta");
  assert.equal((await BOARD_SOURCES.custom_id!("bank-sinarmas"))[0].validThrough, "2026-12-20T00:00:00.000Z");
  assert.equal((await BOARD_SOURCES.custom_id!("citibank-id"))[0].id, "custom_id:citibank-id:104025764672");
  assert.equal((await BOARD_SOURCES.custom_id!("erajaya"))[0].location, "Jakarta - Erajaya Plaza");

  const lokr = await BOARD_SOURCES.custom_id!("lokr-magang");
  assert.equal(lokr[0].company, "Intuism");
  assert.equal(lokr[0].location, "Jakarta");
  assert.equal(lokr[0].postedAt, "2026-12-02T00:00:00.000Z");

  const dpr = await BOARD_SOURCES.custom_id!("magang-dpr");
  assert.equal(dpr[0].validThrough, "2026-12-20T00:00:00.000Z");
  assert.equal(dpr[0].url, "https://magang.dpr.go.id/register?lowongan=138");

  assert.equal((await BOARD_SOURCES.custom_id!("its-career"))[0].company, "Samator Group");
  assert.equal((await BOARD_SOURCES.custom_id!("binus-career"))[0].validThrough, "2027-02-16T00:00:00.000Z");
  assert.equal((await BOARD_SOURCES.custom_id!("asean-secretariat"))[0].title, "Programme Intern");
  assert.equal((await BOARD_SOURCES.custom_id!("csis-id")).length, 2);

  await assert.rejects(() => BOARD_SOURCES.custom_id!("unknown-portal"), NotFoundError);
});

test("SSRF & URL validation: posting details reject external/private/cleartext URLs and accept allowlisted origins", async () => {
  let fetched = 0;
  mockFetch(() => {
    fetched++;
    return new Response('<main><p>Full description of role at Lokr.</p></main>', { status: 200 });
  });

  await assert.rejects(() => customIdPostingDetails("lokr-magang", "http://169.254.169.254/latest/meta-data/"), /Unexpected custom_id/);
  await assert.rejects(() => customIdPostingDetails("lokr-magang", "https://evil.example.com/steal"), /Unexpected custom_id/);
  await assert.rejects(() => customIdPostingDetails("lokr-magang", "https://user:pass@lokr.id/job-opening/a"), /Unexpected custom_id/);
  await assert.rejects(() => manatalPostingDetails("meratus", "https://evil.example.com/meratus/job/123"), /Unexpected Manatal/);
  assert.equal(fetched, 0, "blocked URLs must never issue network requests");

  const okLokr = await customIdPostingDetails("lokr-magang", "https://lokr.id/job-opening/test-123");
  assert.match(okLokr?.description ?? "", /Full description of role at Lokr/);
  const okManatal = await manatalPostingDetails("meratus", "https://www.careers-page.com/meratus/job/4RRY9V6V");
  assert.match(okManatal?.description ?? "", /Full description/);

  mockFetch(() => new Response("", { status: 302, headers: { Location: "http://127.0.0.1:8080/admin" } }));
  await assert.rejects(() => customIdPostingDetails("lokr-magang", "https://lokr.id/job-opening/redirect-test"), /Unexpected custom_id redirect/);
});

test("successfactors CSB: rethrows page-0 failure instead of returning empty [], and replaces slashes in URL titles", async () => {
  mockFetch((url, init) => {
    if (url.includes("/search/")) return new Response("<html><div id='csb'></div></html>", { status: 200 });
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.pageNumber === 0 && url.includes("failhost")) return new Response("bad gateway", { status: 500 });
    return Response.json({
      totalJobs: 1,
      jobSearchResult: [{ response: { id: "9", unifiedStandardTitle: "UI/UX Intern", jobLocationShort: "Jakarta" } }],
    });
  });

  await assert.rejects(() => BOARD_SOURCES.successfactors!("failhost.com"), /HTTP 500/);
  const jobs = await BOARD_SOURCES.successfactors!("www.wingscareer.com|/search/?q=");
  assert.equal(jobs[0].url, "https://www.wingscareer.com/job/UI-UX%20Intern/9-en_GB");
});

test("teamtailor & manatal: handle uppercase slugs, .internal rejection, http->https cursor, and unexpected cursor truncation", async () => {
  await assert.rejects(() => BOARD_SOURCES.teamtailor!("svc.cluster.local"), /Invalid Teamtailor/);
  mockFetch(url => {
    if (url === "https://acmecorp.teamtailor.com/jobs.rss") {
      return new Response(`<rss><channel><title>Acme</title><item><guid>1</guid><title>Intern</title><link>https://acmecorp.teamtailor.com/jobs/1-intern</link></item></channel></rss>`, { status: 200 });
    }
    if (url.includes("manatal") || url.includes("careers-page.com")) {
      if (url.includes("page=1")) {
        return Response.json({
          count: 2,
          next: "http://www.careers-page.com/api/v1.0/c/acme/jobs/?page=2&page_size=50",
          results: [{ id: 1, hash: "H1", position_name: "Role 1", location_display: "Jakarta" }],
        });
      }
      return Response.json({
        count: 3,
        next: "https://other.evil.com/jobs?page=3",
        results: [{ id: 2, hash: "H2", position_name: "Role 2", location_display: "Jakarta" }],
      });
    }
    return new Response("404", { status: 404 });
  });

  const tt = await BOARD_SOURCES.teamtailor!("AcmeCorp");
  assert.equal(tt.length, 1);
  const man = await BOARD_SOURCES.manatal!("acme");
  assert.equal(man.length, 2);
  assert.equal(isTruncated(man), true, "unexpected next host must mark list truncated so sync preserves unseen jobs");
});

test("custom_id hardening: parseIdDate validation, cookie = preservation, Lokr non-colliding IDs & conditional truncation, TAM pagination", async () => {
  assert.equal(parseIdDate("0000-00-00"), undefined);
  assert.equal(parseIdDate("31-02-2026"), undefined);
  assert.equal(parseIdDate("12/31/2026"), undefined);
  assert.equal(parseIdDate("2 Desember 2026 10:00"), "2026-12-02T00:00:00.000Z");
  assert.equal(parseIdDate(1796000000), new Date(1796000000 * 1000).toISOString());

  let sentCookieOnPage = "";
  mockFetch((url, init) => {
    if (url === "https://career.ot.id/") {
      return new Response("<html></html>", { status: 200, headers: { "set-cookie": "TOK=abc=def==; path=/" } });
    }
    if (url.endsWith("/Job/WMGetVacancyList")) {
      return Response.json({ MsgCode: 0, MsgData: [] }, { headers: { "set-cookie": "S2=1=2=; path=/" } });
    }
    if (url.endsWith("/Job/WMGetVacancyListPage")) {
      sentCookieOnPage = (init?.headers as Record<string, string>)?.Cookie ?? "";
      return Response.json({ MsgCode: 0, MsgData: [{ VacantId: 1, VacantBy: "Pos", VacantJobTtlName: "Analyst", CityName: "Jakarta" }] });
    }
    if (url.startsWith("https://lokr.id/magang")) {
      return new Response(`<main><li><a href="/job-opening/marketing-intern"><h3>Marketing Intern</h3><p>CoA · ID · Jakarta</p></a></li><li><a href="/job-opening/finance-intern"><h3>Finance Intern</h3><p>CoB · ID · Jakarta</p></a></li></main>`, { status: 200 });
    }
    if (url === "https://recruitment.toyota.astra.co.id/vacancies/index") {
      return new Response(`<input value="tokRev" name="__RequestVerificationToken" />`, { status: 200 });
    }
    if (url === "https://recruitment.toyota.astra.co.id/api/vacancies/gets") {
      const p = new URLSearchParams(String(init?.body ?? ""));
      if (p.get("jobPostingType") !== "freshgraduate") return Response.json({ Total: 0, Data: [] });
      const pg = p.get("page");
      return Response.json({
        Total: 2,
        Data: [{ Id: `tam-${pg}`, JobName: `Role ${pg}`, Placement: "Jakarta", StartDate: "2026-12-01", Description: "Desc" }],
      });
    }
    return new Response("404", { status: 404 });
  });

  await BOARD_SOURCES.custom_id!("orangtua");
  assert.match(sentCookieOnPage, /TOK=abc=def==/);
  assert.match(sentCookieOnPage, /S2=1=2=/);

  const lokr = await BOARD_SOURCES.custom_id!("lokr-magang");
  assert.equal(lokr.length, 2, "different job slugs ending in -intern must not collide");
  assert.equal(isTruncated(lokr), true, "3 full pages ending with found > 0 must mark truncated");

  const tam = await BOARD_SOURCES.custom_id!("toyota-astra");
  assert.equal(tam.length, 2, "must paginate beyond page 1 when Total > page items and handle value-before-name input");
});
