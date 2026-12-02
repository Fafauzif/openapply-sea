import type { NormalizedJob } from "../types.js";
import { toIso } from "../text.js";
import { expectArray, fetchText, markTruncated, nonempty } from "./http.js";
import { nextPageProps, portalPostingUrl, workLocation } from "./next-page.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";

const ORIGIN = "https://dealls.com";
const JOB_PATH = /^\/loker\/[\w-]+~[\w-]+\/?$/i;
const SLUG = /^[\w-]+$/i;
const MAX_PAGES = 3;

interface DeallsJob {
  id?: string;
  role?: string;
  slug?: string;
  country?: { name?: string };
  city?: { name?: string };
  company?: { name?: string; slug?: string };
  workplaceType?: "onSite" | "hybrid" | "remote";
  employmentTypes?: string[];
  publishedAt?: string;
}
interface DeallsProps {
  dehydratedState?: { queries: Array<{ queryKey?: unknown[]; state?: { data?: {
    pages?: Array<{ docs: DeallsJob[]; page: number; totalDocs: number; totalPages: number }>;
  } } }> };
}

function normalize(item: DeallsJob, slug: string): NormalizedJob | undefined {
  const nativeId = nonempty(item?.id);
  const title = nonempty(item?.role);
  const company = nonempty(item?.company?.name);
  const jobSlug = nonempty(item?.slug);
  const employerSlug = nonempty(item?.company?.slug);
  if (!/^[\da-f]{24}$/i.test(nativeId) || !title || !company || !SLUG.test(jobSlug) || !SLUG.test(employerSlug)) return;
  const url = `${ORIGIN}/loker/${jobSlug}~${employerSlug}`;
  const remote = item.workplaceType === "remote";
  const city = nonempty(item.city?.name);
  const country = nonempty(item.country?.name);
  const place = [...new Set([city, country].filter(Boolean))].join(", ");
  return {
    id: `dealls:${slug}:${nativeId}`, ats: "dealls", boardSlug: slug,
    company, title, location: workLocation(remote ? "remote" : item.workplaceType === "hybrid" ? "hybrid" : "onsite",
      [place]), remote, url, applyUrl: url,
    description: "", descriptionComplete: false,
    employmentType: Array.isArray(item.employmentTypes)
      ? item.employmentTypes.map(nonempty).filter(Boolean).join("; ") || undefined : undefined,
    postedAt: toIso(item.publishedAt),
  };
}

async function fetchPage(page: number) {
  const html = await fetchText(`${ORIGIN}/loker${page === 1 ? "" : `?page=${page}`}`);
  const props = nextPageProps<DeallsProps>(html, "/loker");
  const query = expectArray<NonNullable<DeallsProps["dehydratedState"]>["queries"][number]>(
    props.dehydratedState?.queries).find(q => q?.queryKey?.[0] === "/v1/explore-job/job");
  const result = query?.state?.data?.pages?.[0];
  if (!result || result.page !== page || !Number.isInteger(result.totalDocs) || result.totalDocs < 0 ||
      !Number.isInteger(result.totalPages) || result.totalPages < 0) {
    throw new Error("Unexpected Dealls pagination");
  }
  return result;
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  if (slug !== "indonesia") throw new Error("Unknown Dealls board");
  const jobs = new Map<string, NormalizedJob>();
  let total: number | undefined;
  let truncated = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await fetchPage(page);
    total ??= result.totalDocs;
    if (result.totalDocs !== total) truncated = true;
    const items = expectArray<DeallsJob>(result.docs);
    for (const item of items) {
      const job = normalize(item, slug);
      if (!job || jobs.has(job.id)) { truncated = true; continue; }
      jobs.set(job.id, job);
    }
    if (page >= result.totalPages || items.length === 0) break;
  }
  const out = [...jobs.values()];
  return truncated || jobs.size !== total ? markTruncated(out) : out;
}

export async function deallsPostingDetails(url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(portalPostingUrl(url, ORIGIN, JOB_PATH).href);
  return parsePostingPage(html, () => "");
}
