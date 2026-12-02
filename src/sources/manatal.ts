/**
 * Manatal public career pages (`careers-page.com/api/v1.0/c/<slug>/jobs/`).
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, htmlToText, LIST_CHARS, titleCase, truncateWords } from "../text.js";
import { expectArray, fetchText, getJson, markTruncated, nonempty, str } from "./http.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";

const ORIGIN = "https://www.careers-page.com";
const MAX_PAGES = 10;

export function manatalPostingUrl(slug: string, rawUrl: string): URL {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(slug)) throw new Error(`Invalid Manatal board slug: ${slug}`);
  let u: URL;
  try { u = new URL(rawUrl, ORIGIN); } catch { throw new Error("Unexpected Manatal posting URL"); }
  if (u.origin !== ORIGIN || u.username || u.password || !u.pathname.startsWith(`/${slug}/job/`)) {
    throw new Error("Unexpected Manatal posting URL");
  }
  return u;
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(slug)) throw new Error(`Invalid Manatal board slug: ${slug}`);
  const byId = new Map<string, NormalizedJob>();
  let url: string | null = `${ORIGIN}/api/v1.0/c/${encodeURIComponent(slug)}/jobs/?page_size=50&page=1`;
  let truncated = false;

  for (let page = 0; page < MAX_PAGES && url; page++) {
    const data: any = await getJson<any>(url);
    const items = expectArray(data?.results);
    for (const r of items) {
      const hash = nonempty(r?.hash) || str(r?.id).trim();
      const title = nonempty(r?.position_name);
      if (!hash || !title) continue;
      const location = nonempty(r?.location_display) || [r?.city, r?.state, r?.country].map(nonempty).filter(Boolean).join(", ");
      const department = nonempty(r?.organization_name) || undefined;
      const rawDesc = htmlToText(str(r?.description));
      const postUrl = `${ORIGIN}/${encodeURIComponent(slug)}/job/${encodeURIComponent(hash)}`;
      const id = `manatal:${slug}:${hash}`;
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          ats: "manatal",
          boardSlug: slug,
          company: titleCase(slug),
          title,
          location,
          remote: r?.is_remote === true || detectRemote(location, rawDesc || title),
          description: truncateWords(rawDesc, LIST_CHARS) || `${title}${location ? ` (${location})` : ""}`,
          descriptionComplete: rawDesc.length > 0 && rawDesc.length <= LIST_CHARS,
          url: postUrl,
          applyUrl: postUrl,
          department,
        });
      }
    }
    const nextUrl = nonempty(data?.next);
    if (!nextUrl) {
      url = null;
    } else {
      let next: URL | undefined;
      try { next = new URL(nextUrl, ORIGIN); } catch { next = undefined; }
      if (!next || next.hostname !== "www.careers-page.com" || !/^https?:$/.test(next.protocol) ||
          !next.pathname.startsWith(`/api/v1.0/c/${slug}/jobs/`)) {
        truncated = true;
        url = null;
      } else if (page === MAX_PAGES - 1) {
        truncated = true;
        url = null;
      } else {
        next.protocol = "https:";
        url = next.href;
      }
    }
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

export async function manatalPostingDetails(slug: string, url: string): Promise<PostingDetails | undefined> {
  const safeUrl = manatalPostingUrl(slug, url);
  const html = await fetchText(safeUrl.href);
  return parsePostingPage(html, () => /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? "");
}
