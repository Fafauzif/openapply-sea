import type { NormalizedJob } from "../types.js";
import { htmlToText, LIST_CHARS, toIso, truncateWords } from "../text.js";
import { expectArray, getJson, markTruncated, nonempty } from "./http.js";
import type { PostingDetails } from "./posting-page.js";

interface GemPosting {
  id?: string;
  title?: string;
  absolute_url?: string;
  location?: { name?: string };
  location_type?: "in_office" | "remote" | "hybrid";
  offices?: Array<{ location?: { name?: string } }>;
  departments?: Array<{ name?: string }>;
  content?: string;
  content_plain?: string;
  employment_type?: string;
  first_published_at?: string;
}

function endpoint(slug: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) throw new Error("Invalid Gem board slug");
  return `https://api.gem.com/job_board/v0/${slug}/job_posts/`;
}

function descriptionOf(item: GemPosting): string {
  return nonempty(item.content_plain) || htmlToText(nonempty(item.content));
}

function locationOf(item: GemPosting): string {
  const offices = Array.isArray(item.offices) ? item.offices.map(office => nonempty(office?.location?.name)) : [];
  const location = [...new Set([nonempty(item.location?.name), ...offices].filter(Boolean))].join("; ");
  if (item.location_type === "remote") return ["Remote", location].filter(Boolean).join(" - ");
  if (item.location_type === "hybrid") return [location, "Hybrid"].filter(Boolean).join(" · ");
  return location;
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const postings = expectArray<GemPosting>(await getJson<unknown>(endpoint(slug)));
  const jobs = new Map<string, NormalizedJob>();
  for (const item of postings) {
    const id = nonempty(item?.id);
    const title = nonempty(item?.title);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !title || !item.absolute_url) continue;
    let url: URL;
    try { url = new URL(item.absolute_url); } catch { continue; }
    if (url.origin !== "https://jobs.gem.com" || url.username || url.password ||
        url.pathname !== `/${slug}/${id}`) continue;
    const description = descriptionOf(item);
    const key = `gem:${slug}:${id}`;
    jobs.set(key, {
      id: key, ats: "gem", boardSlug: slug, company: slug, title, location: locationOf(item),
      remote: item.location_type === "remote", url: url.href, applyUrl: url.href,
      description: truncateWords(description, LIST_CHARS),
      descriptionComplete: description.length <= LIST_CHARS && description !== "",
      department: Array.isArray(item.departments)
        ? item.departments.map(dep => nonempty(dep?.name)).filter(Boolean).join("; ") || undefined : undefined,
      employmentType: item.employment_type,
      postedAt: toIso(item.first_published_at),
    });
  }
  const result = [...jobs.values()];
  return result.length !== postings.length ? markTruncated(result) : result;
}

export async function gemPostingDetails(slug: string, id: string): Promise<PostingDetails | undefined> {
  const item = await getJson<GemPosting>(endpoint(slug) + encodeURIComponent(id));
  if (item?.id !== id) throw new Error("Unexpected Gem posting identity");
  const description = descriptionOf(item);
  return description ? { description } : undefined;
}
