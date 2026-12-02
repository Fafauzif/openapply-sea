/**
 * Optional budget-guarded Exa wide-net search source (POST https://api.exa.ai/search).
 * Skips with 0 network calls when EXA_API_KEY is unset or monthly budget ($4.00) is reached.
 */
import { createHash } from "node:crypto";
import type { NormalizedJob } from "../types.js";
import { canSpend, recordSpend } from "../db.js";
import { detectRemote, htmlToText, salaryFromDescription, salaryProps, titleCase, toIso } from "../text.js";
import { getJson, mapSafe, str } from "./http.js";

const ENDPOINT = "https://api.exa.ai/search";
export const FALLBACK_COST_USD = 0.007;
export const MAX_PER_RUN = 16;

export interface ExaQuery {
  query: string;
  userLocation?: string;
}

export const DEFAULT_QUERIES: ExaQuery[] = [
  { query: "consulting strategy intern Jakarta Indonesia", userLocation: "ID" },
  { query: "marketing brand intern Jakarta Indonesia", userLocation: "ID" },
  { query: "business development partnerships intern Jakarta Indonesia", userLocation: "ID" },
  { query: "public relations communications intern Jakarta Indonesia", userLocation: "ID" },
  { query: "sustainability ESG intern Jakarta Indonesia", userLocation: "ID" },
  { query: "magang konsultasi pemasaran Jakarta", userLocation: "ID" },
  { query: "consulting strategy intern Singapore", userLocation: "SG" },
  { query: "marketing brand intern Singapore", userLocation: "SG" },
  { query: "business development partnerships intern Singapore", userLocation: "SG" },
  { query: "public relations communications intern Singapore", userLocation: "SG" },
  { query: "sustainability ESG intern Singapore", userLocation: "SG" },
  { query: "policy research public affairs intern Jakarta Singapore", userLocation: "ID" },
];

interface ExaResult {
  id?: string;
  url?: string;
  title?: string;
  publishedDate?: string;
  author?: string;
  text?: string;
  highlights?: string[];
}

interface ExaResponse {
  results?: ExaResult[];
  costDollars?: { total?: number };
}

const GENERIC_SITES = new Set([
  "linkedin", "indeed", "glassdoor", "jobstreet", "kalibrr", "glints", "techinasia", "tech in asia",
  "google", "karir", "loker", "indeed.com", "linkedin.com",
]);

function inferCompany(title: string, url: string, author: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const segs = u.pathname.split("/").filter(Boolean);
    if ((host === "jobs.lever.co" || host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host === "jobs.ashbyhq.com" || host === "apply.workable.com") && segs[0]) {
      return titleCase(segs[0]);
    }
    if (host.endsWith("kalibrr.com") && segs[0] === "c" && segs[1]) {
      return titleCase(segs[1]);
    }
    if (host.endsWith(".breezy.hr") || host.includes(".myworkdayjobs.com")) {
      const sub = host.split(".")[0];
      if (sub && sub !== "www") return titleCase(sub);
    }
  } catch { /* ignore malformed URL */ }

  const cleanTitle = title.replace(/\s*\|\s*(LinkedIn|Indeed|Glassdoor|JobStreet|Kalibrr|Glints)\s*$/i, "").trim();
  const atMatch = cleanTitle.match(/\bat\s+([^|\-–—]{2,60})$/i);
  if (atMatch) {
    const candidate = atMatch[1].trim();
    if (!GENERIC_SITES.has(candidate.toLowerCase())) return candidate;
  }
  const dashMatch = cleanTitle.match(/\s[-–—|]\s([^|\-–—]{2,60})$/);
  if (dashMatch) {
    const candidate = dashMatch[1].trim();
    if (!GENERIC_SITES.has(candidate.toLowerCase())) return candidate;
  }

  if (author && !GENERIC_SITES.has(author.toLowerCase())) return author;

  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Exa";
  }
}

function inferLocation(title: string, text: string, userLocation?: string): string {
  const sample = `${title}\n${text.slice(0, 600)}`;
  if (/\bjakarta\b/i.test(sample)) return "Jakarta, Indonesia";
  if (/\bsingapore\b/i.test(sample)) return "Singapore";
  if (/\bbandung\b/i.test(sample)) return "Bandung, Indonesia";
  if (/\bsurabaya\b/i.test(sample)) return "Surabaya, Indonesia";
  if (/\bkuala lumpur\b/i.test(sample)) return "Kuala Lumpur, Malaysia";
  if (/\bindonesia\b/i.test(sample)) return "Indonesia";
  if (userLocation === "ID") return "Indonesia";
  if (userLocation === "SG") return "Singapore";
  return userLocation ?? "";
}

export async function fetchFeed(opts?: { queries?: ExaQuery[] }): Promise<NormalizedJob[]> {
  const apiKey = process.env.EXA_API_KEY?.trim();
  if (!apiKey) return [];

  const queries = (opts?.queries ?? DEFAULT_QUERIES).slice(0, MAX_PER_RUN);
  const byId = new Map<string, NormalizedJob>();

  for (const q of queries) {
    if (!canSpend("exa", FALLBACK_COST_USD)) break;

    const res = await getJson<ExaResponse>(ENDPOINT, {
      headers: { "x-api-key": apiKey },
      body: {
        query: q.query,
        type: "auto",
        numResults: 20,
        contents: { text: { maxCharacters: 1500 } },
        ...(q.userLocation ? { userLocation: q.userLocation } : {}),
      },
    });

    const rawCost = Number(res?.costDollars?.total);
    const cost = Number.isFinite(rawCost) && rawCost > 0 ? rawCost : FALLBACK_COST_USD;
    recordSpend("exa", cost);

    const jobs = mapSafe<ExaResult, NormalizedJob>(res?.results, r => {
      const url = str(r?.url).trim();
      const title = str(r?.title).trim();
      if (!url.startsWith("http") || !title) return undefined;

      const nativeId = createHash("sha256").update(url).digest("hex").slice(0, 16);
      const description = htmlToText(str(r.text || (Array.isArray(r.highlights) ? r.highlights.join("\n") : "")));
      const location = inferLocation(title, description, q.userLocation);
      const company = inferCompany(title, url, str(r.author).trim());

      return {
        id: `exa:exa:${nativeId}`,
        ats: "exa",
        boardSlug: "exa",
        company,
        title,
        location,
        remote: detectRemote(location, `${title}\n${description}`),
        description,
        descriptionComplete: false,
        url,
        applyUrl: url,
        ...salaryProps(salaryFromDescription(description)),
        postedAt: toIso(r.publishedDate),
      };
    });

    for (const job of jobs) {
      if (!byId.has(job.id)) byId.set(job.id, job);
    }
  }

  return [...byId.values()];
}
