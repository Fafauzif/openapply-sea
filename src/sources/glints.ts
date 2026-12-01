/**
 * Glints GraphQL job search feed (POST https://glints.com/api/v2-alc/graphql).
 * Throws cleanly on 403/Cloudflare so sync.ts records the error without wiping existing DB rows.
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, toIso } from "../text.js";
import { getJson, mapSafe, str } from "./http.js";

const ENDPOINT = "https://glints.com/api/v2-alc/graphql";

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

  for (const { CountryCode, SearchTerm } of PROBES) {
    const res = await getJson<{ data?: { searchJobsV3?: { jobsInPage?: unknown } } }>(ENDPOINT, {
      body: {
        query: SEARCH_JOBS_V3,
        variables: {
          data: {
            SearchTerm,
            CountryCode,
            includeExternalJobs: true,
            pageSize: 50,
            page: 1,
          },
        },
      },
    });

    const jobs = mapSafe<any, NormalizedJob>(res?.data?.searchJobsV3?.jobsInPage, j => {
      if (!j || typeof j !== "object" || !j.id || !j.title) return undefined;
      const jid = str(j.id);
      const cc = str(j.country?.code || CountryCode).toLowerCase();
      const location = [str(j.city?.name), str(j.country?.name || j.country?.code)].filter(Boolean).join(", ");
      const url = `https://glints.com/${cc}/opportunities/jobs/${encodeURIComponent(jid)}`;
      const sal = Array.isArray(j.salaries) ? j.salaries[0] : undefined;
      const minAmt = Number(sal?.minAmount ?? 0);
      const maxAmt = Number(sal?.maxAmount ?? 0);

      return {
        id: `glints:glints:${jid}`,
        ats: "glints",
        boardSlug: "glints",
        company: str(j.company?.brandName || j.company?.name).trim(),
        title: str(j.title).trim(),
        location,
        remote: detectRemote(location, str(j.title)),
        description: "",
        descriptionComplete: false,
        url,
        applyUrl: url,
        ...(minAmt > 0 ? { salaryMin: minAmt } : {}),
        ...(maxAmt > 0 ? { salaryMax: maxAmt } : {}),
        ...(sal?.CurrencyCode && (minAmt > 0 || maxAmt > 0) ? { salaryCurrency: str(sal.CurrencyCode) } : {}),
        postedAt: toIso(j.createdAt),
      };
    });

    for (const job of jobs) {
      if (!byId.has(job.id)) byId.set(job.id, job);
    }
  }

  return [...byId.values()];
}
