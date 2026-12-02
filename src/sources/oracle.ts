import type { NormalizedJob } from "../types.js";
import { detectRemote, htmlToText, htmlSnippet, LIST_CHARS, toIso } from "../text.js";
import { expectArray, getJson, markTruncated, NotFoundError, nonempty } from "./http.js";
import type { PostingDetails } from "./posting-page.js";

const PAGE_SIZE = 30;
const MAX_PAGES = 20;
const SITE = /^(?<host>[a-z0-9-]+\.fa(?:\.[a-z0-9-]+)?\.oraclecloud\.com)\|(?<number>[a-zA-Z0-9][a-zA-Z0-9_-]{0,79})(?:\|(?<locationId>\d{1,32}))?$/;
const ID = /^\d{1,32}$/;

interface OraclePosting {
  Id?: unknown;
  Title?: unknown;
  PrimaryLocation?: unknown;
  PrimaryLocationCountry?: unknown;
  secondaryLocations?: Array<{ Name?: unknown }>;
  LegalEmployer?: unknown;
  JobSchedule?: unknown;
  Department?: unknown;
  JobFunction?: unknown;
  WorkplaceTypeCode?: unknown;
  ShortDescriptionStr?: unknown;
  PostedDate?: unknown;
  PostingEndDate?: unknown;
}

interface OraclePage {
  SiteNumber?: unknown;
  LocationId?: unknown;
  Offset?: unknown;
  TotalJobsCount?: unknown;
  requisitionList?: unknown;
}

interface OracleDetail {
  Id?: unknown;
  SiteNumber?: unknown;
  ContentLocale?: unknown;
  ExternalPostedEndDate?: unknown;
  ExternalDescriptionStr?: unknown;
  ExternalResponsibilitiesStr?: unknown;
  ExternalQualificationsStr?: unknown;
  CorporateDescriptionStr?: unknown;
  OrganizationDescriptionStr?: unknown;
}

/** The optional location ID comes from the employer's public Candidate Experience URL. */
function board(slug: string): { host: string; number: string; locationId?: string } {
  const match = SITE.exec(slug);
  if (!match?.groups || match[0] !== slug) throw new Error("Invalid Oracle board slug");
  return { host: match.groups.host, number: match.groups.number, locationId: match.groups.locationId };
}

function endpoint(host: string, resource: string, finder: string, expand: string): string {
  const query = new URLSearchParams({ onlyData: "true", expand, finder });
  return `https://${host}/hcmRestApi/resources/latest/${resource}?${query}`;
}

function nativeId(value: unknown): string {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : nonempty(value);
  return ID.test(id) ? id : "";
}

function deadline(value: unknown): string | undefined {
  const text = nonempty(value);
  const iso = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.exec(text);
  if (!iso || toIso(iso[1])?.slice(0, 10) !== iso[1]) return undefined;
  // Preserve a source date without assigning a closing time or timezone.
  return text.length === 10 ? text : toIso(text);
}

function normalize(item: OraclePosting, slug: string, host: string, number: string): NormalizedJob | undefined {
  const id = nativeId(item?.Id);
  const title = nonempty(item?.Title);
  if (!id || !title) return undefined;
  const additional = Array.isArray(item.secondaryLocations) ? item.secondaryLocations.map(loc => nonempty(loc?.Name)) : [];
  const primary = nonempty(item.PrimaryLocation) || nonempty(item.PrimaryLocationCountry);
  const location = [...new Set([primary, ...additional].filter(Boolean))].join("; ");
  const workplace = nonempty(item.WorkplaceTypeCode);
  const remote = workplace === "ORA_REMOTE" || (!workplace && detectRemote(location, title));
  const url = `https://${host}/hcmUI/CandidateExperience/en/sites/${number}/job/${id}`;
  return {
    id: `oracle:${slug}:${id}`, ats: "oracle", boardSlug: slug, company: nonempty(item.LegalEmployer) || host,
    title, location, remote, url, applyUrl: url,
    description: htmlSnippet(nonempty(item.ShortDescriptionStr), LIST_CHARS), descriptionComplete: false,
    department: nonempty(item.Department) || nonempty(item.JobFunction) || undefined,
    employmentType: nonempty(item.JobSchedule) || undefined,
    postedAt: toIso(item.PostedDate), validThrough: deadline(item.PostingEndDate),
  };
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const { host, number, locationId } = board(slug);
  const jobs = new Map<string, NormalizedJob>();
  let firstTotal: number | undefined;
  let incomplete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const scope = locationId ? `,locationId=${locationId}` : "";
    const finder = `findReqs;siteNumber=${number},limit=${PAGE_SIZE},offset=${offset},sortBy=POSTING_DATES_DESC${scope}`;
    const data = await getJson<{ items?: unknown }>(endpoint(host, "recruitingCEJobRequisitions", finder, "requisitionList.secondaryLocations"));
    const [result, extra] = expectArray<OraclePage>(data?.items);
    if (!result || extra || result.SiteNumber !== number || result.Offset !== offset ||
        (locationId && nativeId(result.LocationId) !== locationId) ||
        typeof result.TotalJobsCount !== "number" || !Number.isSafeInteger(result.TotalJobsCount) || result.TotalJobsCount < 0) {
      throw new Error("Unexpected Oracle board identity or paging metadata");
    }
    const items = expectArray<OraclePosting>(result.requisitionList);
    firstTotal ??= result.TotalJobsCount;
    incomplete ||= firstTotal !== result.TotalJobsCount;
    const before = jobs.size;
    for (const item of items) {
      const job = normalize(item, slug, host, number);
      if (!job) incomplete = true;
      else jobs.set(job.id, job);
    }
    const end = offset + items.length >= result.TotalJobsCount;
    if (end || items.length < PAGE_SIZE || jobs.size === before) {
      const complete = end && jobs.size === result.TotalJobsCount && !incomplete;
      const out = [...jobs.values()];
      return complete ? out : markTruncated(out);
    }
  }
  return markTruncated([...jobs.values()]);
}

export async function oraclePostingDetails(slug: string, id: string): Promise<PostingDetails | undefined> {
  const { host, number } = board(slug);
  if (!id || nativeId(id) !== id) throw new Error("Invalid Oracle posting id");
  const finder = `ById;Id="${id}",siteNumber=${number}`;
  const data = await getJson<{ items?: unknown }>(endpoint(host, "recruitingCEJobRequisitionDetails", finder, "all"));
  const [item, extra] = expectArray<OracleDetail>(data?.items);
  if (!item) throw new NotFoundError(`Oracle posting ${id} not found on ${slug}`);
  if (extra || nativeId(item.Id) !== id || (item.SiteNumber != null && item.SiteNumber !== number)) {
    throw new Error("Unexpected Oracle posting identity");
  }
  const description = [...new Set([
    item.ExternalDescriptionStr, item.ExternalResponsibilitiesStr, item.ExternalQualificationsStr,
    item.CorporateDescriptionStr, item.OrganizationDescriptionStr,
  ].map(section => htmlToText(nonempty(section))).filter(Boolean))].join("\n\n");
  if (!description) return undefined;
  const code = nonempty(item.ContentLocale).split(/[-_]/, 1)[0].toLowerCase();
  return {
    description, language: code === "en" || code === "id" ? code : undefined,
    validThrough: deadline(item.ExternalPostedEndDate),
  };
}
