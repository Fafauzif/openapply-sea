import type { NormalizedJob } from "../types.js";
import { htmlToText } from "../text.js";
import { expectArray, getJson, markTruncated, nonempty } from "./http.js";
import type { PostingDetails } from "./posting-page.js";

const API = "https://api.rippling.com/platform/api/ats";
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

interface RipplingLocation {
  name?: string;
  country?: string;
  city?: string;
  workplaceType?: "ON_SITE" | "HYBRID" | "REMOTE";
}

interface RipplingPosting {
  id?: string;
  name?: string;
  url?: string;
  department?: { name?: string; displayName?: string };
  locations?: RipplingLocation[];
  language?: string;
}

interface RipplingPage {
  items: RipplingPosting[];
  page: number;
  totalItems: number;
  totalPages: number;
}

interface RipplingDetail {
  uuid?: string;
  description?: { company?: string; role?: string };
  language?: string;
}

function boardSlug(slug: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) throw new Error("Invalid Rippling board slug");
  return slug;
}

function languageOf(language: unknown): NormalizedJob["language"] {
  if (typeof language !== "string") return undefined;
  const code = language.split(/[-_]/)[0].toLowerCase();
  return code === "en" || code === "id" ? code : undefined;
}

function locationLabel(loc: RipplingLocation): string {
  const name = nonempty(loc.name) || nonempty(loc.city);
  const country = nonempty(loc.country);
  const place = country && !name.toLowerCase().includes(country.toLowerCase())
    ? [name, country].filter(Boolean).join(", ") : name;
  if (loc.workplaceType === "HYBRID" && !/\bhybrid\b/i.test(place)) {
    return [place, "Hybrid"].filter(Boolean).join(" · ");
  }
  if (loc.workplaceType === "REMOTE" && !/\bremote\b/i.test(place)) {
    return ["Remote", place].filter(Boolean).join(" - ");
  }
  return place;
}

function normalize(item: RipplingPosting, slug: string): NormalizedJob | undefined {
  if (typeof item?.id !== "string" || !/^[\da-f-]+$/i.test(item.id) ||
      typeof item.name !== "string" || !item.name.trim() || typeof item.url !== "string") return;
  let url: URL;
  try { url = new URL(item.url); } catch { return; }
  if (url.origin !== "https://ats.rippling.com" || url.username || url.password ||
      url.pathname !== `/${slug}/jobs/${item.id}`) return;
  const locations = Array.isArray(item.locations) ? item.locations.filter(Boolean) : [];
  return {
    id: `rippling:${slug}:${item.id}`, ats: "rippling", boardSlug: slug,
    company: slug, title: item.name.trim(), location: [...new Set(locations.map(locationLabel).filter(Boolean))].join("; "),
    remote: locations.some(loc => loc.workplaceType === "REMOTE"),
    description: "", descriptionComplete: false, url: url.href, applyUrl: url.href,
    department: item.department?.displayName || item.department?.name || undefined,
    language: languageOf(item.language),
  };
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const tenant = boardSlug(slug);
  const jobs = new Map<string, NormalizedJob>();
  let truncated = false;
  let initialTotal: number | undefined;
  let rowsSeen = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await getJson<RipplingPage>(`${API}/v2/board/${tenant}/jobs?page=${page}&pageSize=${PAGE_SIZE}`);
    const items = expectArray<RipplingPosting>(response?.items);
    if (!Number.isInteger(response.totalPages) || response.totalPages < 0 || response.page !== page ||
        !Number.isInteger(response.totalItems) || response.totalItems < 0) {
      throw new Error("Unexpected Rippling pagination");
    }
    initialTotal ??= response.totalItems;
    if (initialTotal !== response.totalItems) truncated = true;
    rowsSeen += items.length;
    let advanced = false;
    for (const item of items) {
      const job = normalize(item, slug);
      if (!job) { truncated = true; continue; }
      const previous = jobs.get(job.id);
      if (!previous) { jobs.set(job.id, job); advanced = true; continue; }
      // The public API may return one entry per workplace for the same job.
      const merged = [...new Set([previous.location, job.location].flatMap(value => value.split("; "))
        .filter(Boolean))].join("; ");
      advanced ||= merged !== previous.location || job.remote && !previous.remote;
      previous.location = merged;
      previous.remote ||= job.remote;
    }
    if (items.length > 0 && !advanced) { truncated = true; break; }
    if (page + 1 >= response.totalPages) break;
    if (items.length === 0 || page === MAX_PAGES - 1) { truncated = true; break; }
  }
  const result = [...jobs.values()];
  return truncated || rowsSeen !== initialTotal ? markTruncated(result) : result;
}

export async function ripplingPostingDetails(slug: string, id: string): Promise<PostingDetails | undefined> {
  const response = await getJson<RipplingDetail>(`${API}/v1/board/${boardSlug(slug)}/jobs/${encodeURIComponent(id)}`);
  if (response?.uuid !== id) throw new Error("Unexpected Rippling posting identity");
  const description = [response.description?.company, response.description?.role]
    .map(section => typeof section === "string" ? htmlToText(section) : "").filter(Boolean).join("\n\n");
  return description ? { description, language: languageOf(response.language) } : undefined;
}
