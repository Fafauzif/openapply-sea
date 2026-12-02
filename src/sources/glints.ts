/**
 * Glints GraphQL job search feed (POST https://glints.com/api/v2-alc/graphql).
 * Throws cleanly on 403/Cloudflare so sync.ts records the error without wiping existing DB rows.
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, toIso } from "../text.js";
import { expectArray, fetchText, getJson, mapSafe, markTruncated, str } from "./http.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";
import { salaryPeriodOf, structuredSalary } from "./salary.js";

const ENDPOINT = "https://glints.com/api/v2-alc/graphql";
const PAGE_SIZE = 50;
const MAX_PAGES = 20;

const SEARCH_JOBS_V3 = `query searchJobsV3($data: JobSearchConditionInput!) {
  searchJobsV3(data: $data) {
    jobsInPage {
      id
      title
      company {
        name
        brandName
      }
      city {
        name
      }
      country {
        code
        name
      }
      salaries {
        salaryType
        salaryMode
        maxAmount
        minAmount
        CurrencyCode
      }
      createdAt
    }
    expInfo
    hasMore
  }
}`;

const PROBES: Array<{ CountryCode: string; SearchTerm: string }> = [
  { CountryCode: "ID", SearchTerm: "magang" },
  { CountryCode: "ID", SearchTerm: "internship" },
  { CountryCode: "SG", SearchTerm: "internship" },
];

export async function fetchFeed(): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;

  for (const { CountryCode, SearchTerm } of PROBES) {
    const seen = new Set<string>();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await getJson<{ data?: { searchJobsV3?: { jobsInPage?: unknown; hasMore?: boolean } } }>(ENDPOINT, {
        body: {
          query: SEARCH_JOBS_V3,
          variables: {
            data: { SearchTerm, CountryCode, includeExternalJobs: true, pageSize: PAGE_SIZE, page },
          },
        },
      });
      const result = res?.data?.searchJobsV3;
      const items = expectArray(result?.jobsInPage);
      const jobs = mapSafe<any, NormalizedJob>(items, j => {
        if (!j || typeof j !== "object" || !j.id || !j.title) return undefined;
        const jid = str(j.id);
        const cc = str(j.country?.code || CountryCode).toLowerCase();
        const location = [str(j.city?.name), str(j.country?.name || j.country?.code)].filter(Boolean).join(", ");
        const url = `https://glints.com/${cc}/opportunities/jobs/${encodeURIComponent(jid)}`;
        const salary = (Array.isArray(j.salaries) ? j.salaries : [])
          .map((s: any) => structuredSalary(s?.minAmount, s?.maxAmount, s?.CurrencyCode,
            salaryPeriodOf(s?.salaryMode) ?? salaryPeriodOf(s?.salaryType)))
          .find(Boolean);

        return {
          id: `glints:glints:${jid}`, ats: "glints", boardSlug: "glints",
          company: str(j.company?.brandName || j.company?.name).trim(),
          title: str(j.title).trim(), location, remote: detectRemote(location, str(j.title)),
          description: "", descriptionComplete: false, url, applyUrl: url,
          ...salary, postedAt: toIso(j.createdAt),
        };
      });

      const before = seen.size;
      for (const job of jobs) {
        seen.add(job.id);
        if (!byId.has(job.id)) byId.set(job.id, job);
      }
      const repeated = items.length > 0 && before === seen.size;
      if (result?.hasMore === false && !repeated) break;
      if (result?.hasMore !== true || before === seen.size || page === MAX_PAGES) {
        truncated = true;
        break;
      }
    }
  }

  const jobs = [...byId.values()];
  return truncated ? markTruncated(jobs) : jobs;
}

/** The public Glints posting URL carries JobPosting JSON-LD, even though search carries no description. */
export async function glintsPostingDetails(url: string): Promise<PostingDetails | undefined> {
  const target = new URL(url);
  if (target.origin !== "https://glints.com" || !/^\/[a-z]{2}\/opportunities\/jobs\/.+/i.test(target.pathname)) return undefined;
  const html = await fetchText(target.href);
  return parsePostingPage(html, () => "");
}
