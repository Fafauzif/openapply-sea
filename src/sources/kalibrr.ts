/**
 * Kalibrr marketplace feed and public employer-specific careers pages.
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, htmlToText, toIso } from "../text.js";
import { expectArray, fetchText, getJson, mapSafe, markTruncated, NotFoundError, str, nonempty } from "./http.js";
import { nextPageProps, portalPostingUrl, workLocation } from "./next-page.js";
import type { PostingDetails } from "./posting-page.js";

const ORIGIN = "https://www.kalibrr.com";
const QUERIES = ["internship", "magang"];
const PAGE_SIZE = 50;
const MAX_PAGES = 20;
const CODE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const JOB_PATH = /^\/c\/([a-z0-9]+(?:-[a-z0-9]+)*)\/jobs\/(\d+)(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/;

function formatGoogleLocation(gl: unknown): string {
  if (typeof gl === "string") return gl.trim();
  if (!gl || typeof gl !== "object") return "";
  const o = gl as Record<string, any>;
  if (typeof o.formatted_address === "string" && o.formatted_address) return o.formatted_address;
  const comps = o.address_components ?? o.addressComponents;
  if (comps && typeof comps === "object" && !Array.isArray(comps)) {
    const location = [comps.city, comps.region, comps.country].map(str).filter(Boolean).join(", ");
    if (location || !o.addressComponents) return location;
  }
  return nonempty(o.formattedAddress) || [o.city, o.country].map(str).filter(Boolean).join(", ");
}

const descriptionOf = (job: { description?: unknown; qualifications?: unknown }): string =>
  [htmlToText(str(job.description)), htmlToText(str(job.qualifications))].filter(Boolean).join("\n\n");

export async function fetchFeed(): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;

  for (const text of QUERIES) {
    const seen = new Set<string>();
    let offset = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `https://www.kalibrr.com/kjs/job_board/search?limit=${PAGE_SIZE}&offset=${offset}&text=${encodeURIComponent(text)}`;
      const data = await getJson<{ count?: unknown; jobs?: unknown }>(url);
      const items = expectArray(data?.jobs);
      const jobs = mapSafe<any, NormalizedJob>(items, j => {
        if (!j || typeof j !== "object" || !j.id || !j.name) return undefined;
        const jid = str(j.id);
        const companyCode = str(j.company?.code || j.company_info?.code || j.company_slug || "company");
        const slug = str(j.slug);
        const canonical = `https://www.kalibrr.com/c/${encodeURIComponent(companyCode)}/jobs/${encodeURIComponent(jid)}${slug ? `/${encodeURIComponent(slug)}` : ""}`;
        const location = formatGoogleLocation(j.google_location) || str(j.location);
        const description = descriptionOf(j);

        return {
          id: `kalibrr:kalibrr:${jid}`, ats: "kalibrr", boardSlug: "kalibrr",
          company: str(j.company?.name || j.company_name).trim(), title: str(j.name).trim(),
          location, remote: Boolean(j.is_work_from_home) || detectRemote(location, description),
          description, url: canonical, applyUrl: str(j.apply_redirect_url) || canonical,
          employmentType: str(j.tenure) || undefined,
          postedAt: toIso(j.activation_date) ?? toIso(j.created_at),
          validThrough: toIso(j.application_end_date),
        };
      });
      const before = seen.size;
      for (const job of jobs) {
        seen.add(job.id);
        if (!byId.has(job.id)) byId.set(job.id, job);
      }
      offset += items.length;
      const total = Number(data?.count ?? NaN);
      const hasTotal = Number.isSafeInteger(total) && total >= 0;
      const complete = hasTotal ? offset >= total : items.length < PAGE_SIZE;
      const repeated = items.length > 0 && before === seen.size;
      if (complete && !repeated && (!hasTotal || seen.size >= total)) break;
      if (complete || before === seen.size || page === MAX_PAGES) {
        truncated = true;
        break;
      }
    }
  }

  const jobs = [...byId.values()];
  return truncated ? markTruncated(jobs) : jobs;
}

interface EmployerJob {
  id?: string | number;
  companyId?: string | number;
  companyInfo?: { code?: string };
  name?: string;
  slug?: string;
  description?: string;
  qualifications?: string;
  googleLocation?: unknown;
  location?: string;
  isWorkFromHome?: boolean;
  isHybrid?: boolean;
  active?: boolean;
  visibility?: string;
  isDraft?: boolean;
  isTest?: boolean;
  forceIsTest?: boolean;
  isPrivateUnlisted?: boolean;
  function?: string;
  tenure?: string;
  activationDate?: string;
  createdAt?: string;
  applicationEndDate?: string;
}

interface Employer {
  id?: string | number;
  code?: string;
  name?: string;
  isTest?: boolean;
  visible?: boolean;
  jobsInfo?: { totalCount: number; jobs: unknown };
}

function isPublic(job: EmployerJob): boolean {
  const deadline = toIso(job.applicationEndDate);
  return job.active === true && job.visibility === "public" && !job.isDraft && !job.isTest &&
    !job.forceIsTest && !job.isPrivateUnlisted && (!deadline || Date.parse(deadline) > Date.now());
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  if (!CODE.test(slug) || slug === "kalibrr") throw new Error("Invalid Kalibrr employer slug");
  const html = await fetchText(`${ORIGIN}/c/${slug}/jobs`);
  const { company } = nextPageProps<{ company?: Employer }>(html, "/c/[code]/jobs");
  const companyId = str(company?.id);
  const companyName = nonempty(company?.name);
  if (company?.code !== slug || !/^\d+$/.test(companyId) || !companyName ||
      company.isTest !== false || company.visible !== true) {
    throw new Error("Unexpected Kalibrr employer identity");
  }
  const data = company.jobsInfo;
  if (!data || !Number.isSafeInteger(data.totalCount) || data.totalCount < 0) {
    throw new Error("Unexpected Kalibrr employer jobs data");
  }
  const items = expectArray<EmployerJob>(data.jobs);
  const jobs = new Map<string, NormalizedJob>();
  let truncated = data.totalCount !== items.length;
  for (const item of items) {
    const nativeId = str(item?.id);
    const title = nonempty(item?.name);
    const roleSlug = nonempty(item?.slug);
    const id = `kalibrr:kalibrr:${nativeId}`;
    if (!/^\d+$/.test(nativeId) || !title || !CODE.test(roleSlug) || jobs.has(id) ||
        typeof item.active !== "boolean" || typeof item.visibility !== "string" ||
        item.companyInfo?.code !== slug || str(item.companyId) !== companyId) {
      truncated = true;
      continue;
    }
    if (!isPublic(item)) continue;
    const url = `${ORIGIN}/c/${slug}/jobs/${nativeId}/${roleSlug}`;
    const description = descriptionOf(item);
    const remote = item.isWorkFromHome === true && item.isHybrid !== true;
    const mode = remote ? "remote" : item.isHybrid === true ? "hybrid" : "onsite";
    const location = workLocation(mode, [formatGoogleLocation(item.googleLocation) || nonempty(item.location)]);
    jobs.set(id, {
      id, ats: "kalibrr", boardSlug: slug, company: companyName, title, location, remote, description,
      descriptionComplete: Boolean(description), url, applyUrl: url,
      department: nonempty(item.function) || undefined,
      employmentType: nonempty(item.tenure) || undefined,
      postedAt: toIso(item.activationDate) ?? toIso(item.createdAt),
      validThrough: toIso(item.applicationEndDate),
    });
  }
  const result = [...jobs.values()];
  return truncated ? markTruncated(result) : result;
}

export async function kalibrrPostingDetails(slug: string, id: string, value: string): Promise<PostingDetails | undefined> {
  const url = portalPostingUrl(value, ORIGIN, JOB_PATH);
  const [, code, postingId] = JOB_PATH.exec(url.pathname)!;
  if (code === "company" && slug === "kalibrr") return undefined;
  if (id !== postingId || (slug !== "kalibrr" && slug !== code)) throw new Error("Unexpected Kalibrr posting URL");
  const html = await fetchText(url.href);
  const { job, isExpired } = nextPageProps<{ job?: EmployerJob; isExpired?: boolean }>(html, "/c/[code]/jobs/[...param]");
  if (!job || str(job.id) !== id || job.companyInfo?.code !== code || typeof isExpired !== "boolean" ||
      typeof job.active !== "boolean" || typeof job.visibility !== "string") {
    throw new Error("Unexpected Kalibrr posting identity");
  }
  if (isExpired || !isPublic(job)) throw new NotFoundError(`Kalibrr posting ${id} is no longer public`);
  const description = descriptionOf(job);
  return description ? { description, validThrough: toIso(job.applicationEndDate) } : undefined;
}
