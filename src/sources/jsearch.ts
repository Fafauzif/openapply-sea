/**
 * Optional budget-guarded JSearch (RapidAPI) wide-net search source (GET https://jsearch.p.rapidapi.com/search-v2).
 * Skips with 0 network calls when JSEARCH_API_KEY is unset or monthly cap (190 requests) is reached.
 */
import type { NormalizedJob } from "../types.js";
import { canSpend, recordSpend } from "../db.js";
import { detectRemote, htmlToText, salaryFromDescription, salaryProps, toIso } from "../text.js";
import { getJson, mapSafe, str } from "./http.js";

const ENDPOINT = "https://jsearch.p.rapidapi.com/search-v2";
export const MAX_PER_RUN = 5;

export interface JSearchQuery {
  query: string;
  country?: string;
  datePosted?: string;
}

export const DEFAULT_QUERIES: JSearchQuery[] = [
  { query: "consulting strategy intern in Jakarta", country: "id", datePosted: "month" },
  { query: "marketing business development intern in Jakarta", country: "id", datePosted: "month" },
  { query: "public relations sustainability intern in Jakarta", country: "id", datePosted: "month" },
  { query: "consulting strategy marketing intern in Singapore", country: "sg", datePosted: "month" },
  { query: "business development sustainability intern in Singapore", country: "sg", datePosted: "month" },
];

function joinLocationParts(parts: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.join(", ");
}

export async function fetchFeed(opts?: { queries?: JSearchQuery[] }): Promise<NormalizedJob[]> {
  const apiKey = process.env.JSEARCH_API_KEY?.trim();
  if (!apiKey) return [];

  const queries = (opts?.queries ?? DEFAULT_QUERIES).slice(0, MAX_PER_RUN);
  const byId = new Map<string, NormalizedJob>();

  for (const q of queries) {
    if (!canSpend("jsearch", 1)) break;

    const url = new URL(ENDPOINT);
    url.searchParams.set("query", q.query);
    url.searchParams.set("page", "1");
    url.searchParams.set("num_pages", "1");
    if (q.country) url.searchParams.set("country", q.country);
    if (q.datePosted) url.searchParams.set("date_posted", q.datePosted);

    const res = await getJson<{ data?: unknown }>(url.toString(), {
      headers: {
        "x-rapidapi-key": apiKey,
        "x-rapidapi-host": "jsearch.p.rapidapi.com",
      },
    });
    recordSpend("jsearch", 1);

    const rawJobs = Array.isArray(res?.data) ? res.data : (res?.data as { jobs?: unknown } | undefined)?.jobs;
    const jobs = mapSafe<any, NormalizedJob>(rawJobs, j => {
      if (!j || typeof j !== "object" || !j.job_id || !j.job_title) return undefined;
      const applyUrl = str(j.job_apply_link || j.job_google_link).trim();
      if (!applyUrl.startsWith("http")) return undefined;

      const location = joinLocationParts([str(j.job_city), str(j.job_state), str(j.job_country)]);
      const description = htmlToText(str(j.job_description));
      const minSal = Number(j.job_min_salary ?? 0);
      const maxSal = Number(j.job_max_salary ?? 0);
      const hasSalary = (Number.isFinite(minSal) && minSal > 0) || (Number.isFinite(maxSal) && maxSal > 0);
      const salary = hasSalary
        ? {
            ...(Number.isFinite(minSal) && minSal > 0 ? { salaryMin: minSal } : {}),
            ...(Number.isFinite(maxSal) && maxSal > 0 ? { salaryMax: maxSal } : {}),
            ...(j.job_salary_currency ? { salaryCurrency: str(j.job_salary_currency) } : {}),
          }
        : salaryProps(salaryFromDescription(description));

      return {
        id: `jsearch:jsearch:${str(j.job_id)}`,
        ats: "jsearch",
        boardSlug: "jsearch",
        company: str(j.employer_name).trim() || "Unknown",
        title: str(j.job_title).trim(),
        location,
        remote: Boolean(j.job_is_remote) || detectRemote(location, description),
        description,
        url: applyUrl,
        applyUrl,
        employmentType: str(j.job_employment_type) || undefined,
        ...salary,
        postedAt: toIso(j.job_posted_at_datetime_utc),
      };
    });

    for (const job of jobs) {
      if (!byId.has(job.id)) byId.set(job.id, job);
    }
  }

  return [...byId.values()];
}
