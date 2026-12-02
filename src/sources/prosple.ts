import type { NormalizedJob } from "../types.js";
import { htmlToText, LIST_CHARS, toIso, truncateWords } from "../text.js";
import { expectArray, fetchText, markTruncated, nonempty } from "./http.js";
import { nextPageProps, portalPostingUrl, workLocation } from "./next-page.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";

const ORIGIN = "https://id.prosple.com";
const JOB_PATH = /^\/graduate-employers\/[\w-]+\/jobs-internships\/[\w-]+\/?$/i;
const MAX_PAGES = 3;

interface Opportunity {
  id?: string;
  title?: string;
  detailPageURL?: string;
  parentEmployer?: { title?: string; advertiserName?: string };
  workMode?: string;
  remoteCountries?: Array<string | { label?: string; name?: string }>;
  geoAddresses?: Array<{ label?: string; locality?: string; country?: string }>;
  expired?: boolean;
  applicationsOpen?: boolean;
  opportunityTypes?: Array<{ label?: string }>;
  applicationsCloseDate?: string;
  overview?: { summary?: string };
}
interface ProspleProps {
  initialResult?: { opportunities: Opportunity[]; resultCount: number };
}

function normalize(item: Opportunity, slug: string): NormalizedJob | undefined {
  const id = nonempty(item?.id);
  const title = nonempty(item?.title);
  const company = nonempty(item?.parentEmployer?.title) || nonempty(item?.parentEmployer?.advertiserName);
  if (!/^\d+$/.test(id) || !title || !company || !item.detailPageURL) return;
  let url: string;
  try { url = portalPostingUrl(item.detailPageURL, ORIGIN, JOB_PATH).href; } catch { return; }

  const remote = item.workMode === "REMOTE";
  const hybrid = item.workMode === "HYBRID";
  const offices = Array.isArray(item.geoAddresses) ? item.geoAddresses.map(a => nonempty(a?.label) ||
    [nonempty(a?.locality), nonempty(a?.country)].filter(Boolean).join(", ")) : [];
  const remoteCountries = Array.isArray(item.remoteCountries) ? item.remoteCountries
    .map(c => typeof c === "string" ? nonempty(c) : nonempty(c?.label) || nonempty(c?.name)).filter(Boolean) : [];
  const location = workLocation(remote ? "remote" : hybrid ? "hybrid" : "onsite",
    remote && remoteCountries.length ? remoteCountries : offices);

  return {
    id: `prosple:${slug}:${id}`, ats: "prosple", boardSlug: slug,
    company, title, location, remote, url, applyUrl: url,
    description: truncateWords(htmlToText(nonempty(item.overview?.summary)), LIST_CHARS),
    descriptionComplete: false,
    validThrough: toIso(item.applicationsCloseDate),
    employmentType: Array.isArray(item.opportunityTypes)
      ? item.opportunityTypes.map(t => nonempty(t?.label)).filter(Boolean).join("; ") || undefined : undefined,
  };
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  if (slug !== "indonesia") throw new Error("Unknown Prosple board");
  const jobs = new Map<string, NormalizedJob>();
  let rowCount = 0;
  let total: number | undefined;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = `defaults_applied=1&location=Indonesia${rowCount ? `&start=${rowCount}` : ""}`;
    const html = await fetchText(`${ORIGIN}/search-jobs?${query}`);
    const result = nextPageProps<ProspleProps>(html, "/search-jobs").initialResult;
    if (!result || !Number.isInteger(result.resultCount) || result.resultCount < 0) {
      throw new Error("Unexpected Prosple search result");
    }
    total ??= result.resultCount;
    if (result.resultCount !== total) truncated = true;
    const items = expectArray<Opportunity>(result.opportunities);
    rowCount += items.length;
    for (const item of items) {
      if (item?.expired || item?.applicationsOpen === false) continue;
      const job = normalize(item, slug);
      if (!job || jobs.has(job.id)) { truncated = true; continue; }
      jobs.set(job.id, job);
    }
    if (rowCount >= total || items.length === 0) break;
  }
  const list = [...jobs.values()];
  return truncated || rowCount !== total ? markTruncated(list) : list;
}

export async function prosplePostingDetails(url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(portalPostingUrl(url, ORIGIN, JOB_PATH).href);
  return parsePostingPage(html, () => "");
}
