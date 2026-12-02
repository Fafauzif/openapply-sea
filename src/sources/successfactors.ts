/**
 * SAP SuccessFactors Recruiting Marketing SSR adapter.
 * Slug format: "<host>" or "<host>|<queryPath>" (e.g. "jobs.sea.deloitte.com" or "careers.ey.com|/search/?q=intern").
 */
import type { NormalizedJob } from "../types.js";
import { decodeEntities, detectRemote, htmlToText, titleCase, toIso } from "../text.js";
import { expectArray, fetchText, getJson, markTruncated, str } from "./http.js";
import { classBodies, itempropDescription, parsePostingPage, type PostingDetails } from "./posting-page.js";

const MAX_PAGES = 20;

export function parseSuccessFactorsSlug(slug: string): { host: string; queryPath?: string } {
  const idx = slug.indexOf("|");
  if (idx === -1) return { host: slug.trim() };
  return { host: slug.slice(0, idx).trim(), queryPath: slug.slice(idx + 1).trim() };
}

function extractReqId(href: string): string {
  const clean = href.split(/[?#]/)[0].replace(/\/+$/, "");
  const num = /\/(\d+)$/.exec(clean);
  if (num) return num[1];
  return clean.split("/").filter(Boolean).pop() || clean;
}

/** Current search tiles publish location and city fields keyed by requisition ID. */
function tileLocations(html: string): Map<string, string> {
  const cities = new Map<string, string>();
  const locations = new Map<string, string>();
  const values = /<div\b[^>]*\sid\s*=\s*(["'])job-(\d+)-(?:desktop|tablet|mobile)-section-(location|city)-value\1[^>]*>([\s\S]*?)<\/div\s*>/gi;
  for (const [, , id, field, body] of html.matchAll(values)) {
    const location = htmlToText(body).replace(/\s+/g, " ").trim();
    const entries = field.toLowerCase() === "city" ? cities : locations;
    if (location && !entries.has(id)) entries.set(id, location);
  }
  return new Map([...cities, ...locations]);
}

function parseSearchHtml(html: string, host: string, boardSlug: string, company: string): NormalizedJob[] {
  const out: NormalizedJob[] = [];
  const seen = new Set<string>();
  const base = `https://${host}`;

  // Match either table rows / tiles or standalone jobTitle-link anchors
  const rowRe = /<(tr|li)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const rows = html.match(rowRe) ?? [];
  const candidates = [...rows, html];
  const tiles = tileLocations(html);

  const anchorRe = /<a\b([^>]*href=["']([^"']*\/job\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  for (const block of candidates) {
    const locMatch = /class=["'][^"']*jobLocation[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(block);
    const dateMatch = /class=["'][^"']*jobDate[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(block);
    const blockLoc = locMatch && block !== html ? decodeEntities(htmlToText(locMatch[1])).trim() : "";
    const blockDate = dateMatch && block !== html ? toIso(decodeEntities(htmlToText(dateMatch[1])).trim()) : undefined;

    for (const m of block.matchAll(anchorRe)) {
      const attrs = m[1];
      const href = decodeEntities(m[2]).trim();
      const title = decodeEntities(htmlToText(m[3])).trim();
      if (!href || !title) continue;
      // Prefer jobTitle-link when present inside a block, or accept any /job/ link with text
      if (/class=["'][^"']*jobTitle-link/i.test(attrs) || !/class=["']/i.test(attrs) || rows.length === 0) {
        const reqId = extractReqId(href);
        if (seen.has(reqId)) continue;
        let url: string;
        try {
          const target = new URL(href, base);
          if (target.origin !== base) continue;
          url = target.href;
        } catch { continue; }
        const location = blockLoc || tiles.get(reqId) || "";
        seen.add(reqId);
        out.push({
          id: `successfactors:${boardSlug}:${reqId}`,
          ats: "successfactors",
          boardSlug,
          company,
          title,
          location,
          remote: detectRemote(location, title),
          description: "",
          descriptionComplete: false,
          url,
          applyUrl: url,
          postedAt: blockDate,
        });
      }
    }
  }
  return out;
}

function nextStartRow(html: string, url: URL, current: number, results: string): number | undefined {
  let next = Infinity;
  const pathname = url.pathname.replace(/\/$/, "");
  const query = url.searchParams.get("q");
  for (const link of html.matchAll(/<a\b[^>]*\shref\s*=\s*["']([^"']+)["']/gi)) {
    let target: URL;
    try { target = new URL(decodeEntities(link[1]), url); } catch { continue; }
    if (target.origin !== url.origin || target.pathname.replace(/\/$/, "") !== pathname) continue;
    if (target.searchParams.has("q") && target.searchParams.get("q") !== query) continue;
    const offset = Number(target.searchParams.get("startrow"));
    if (Number.isSafeInteger(offset) && offset > current) next = Math.min(next, offset);
  }
  const range = /\bresults?\s+\d[\d,]*\s*[-–—]\s*(\d[\d,]*)\s+of\s+(\d[\d,]*)\b/i.exec(results);
  if (range) {
    const end = Number(range[1].replace(/,/g, ""));
    const total = Number(range[2].replace(/,/g, ""));
    if (Number.isSafeInteger(end) && end > current && end < total) next = Math.min(end, next);
  }
  return Number.isFinite(next) ? next : undefined;
}

async function fetchCsbBoard(host: string, slug: string, company: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let total = Infinity;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    let data: any;
    try {
      data = await getJson<any>(`https://${host}/services/recruiting/v1/jobs`, {
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: { keywords: "", locale: "en_GB", location: "", pageNumber: page, sortBy: "recent" },
      });
    } catch (e) {
      if (page === 0) throw e;
      truncated = true;
      break;
    }
    if (page > 0 && data?.jobSearchResult == null) {
      if (byId.size < total) truncated = true;
      break;
    }
    const items = expectArray<any>(data?.jobSearchResult);
    if (page === 0 && typeof data?.totalJobs === "number") total = data.totalJobs;
    if (items.length === 0) break;
    const before = byId.size;
    for (const row of items) {
      const r = row?.response ?? row;
      const reqId = str(r?.id).trim();
      const title = decodeEntities(str(r?.unifiedStandardTitle)).trim();
      if (!reqId || !title) continue;
      const location = htmlToText(str(r?.jobLocationShort)).replace(/\s+/g, " ").trim();
      const safeTitleSlug = encodeURIComponent(title.replace(/\//g, "-"));
      const url = `https://${host}/job/${safeTitleSlug}/${encodeURIComponent(reqId)}-en_GB`;
      const id = `successfactors:${slug}:${reqId}`;
      if (!byId.has(id)) {
        byId.set(id, {
          id, ats: "successfactors", boardSlug: slug, company, title, location,
          remote: detectRemote(location, title),
          description: "", descriptionComplete: false,
          url, applyUrl: url,
          postedAt: toIso(str(r?.unifiedStandardStart)),
        });
      }
    }
    if (byId.size >= total || byId.size === before) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

export async function fetchBoard(slug: string, opts?: { searchQueries?: string[] }): Promise<NormalizedJob[]> {
  const { host, queryPath } = parseSuccessFactorsSlug(slug);
  const company = titleCase(host.split(".")[0]);
  const urls = queryPath
    ? [`https://${host}${queryPath.startsWith("/") ? queryPath : `/${queryPath}`}`]
    : (opts?.searchQueries?.length ? opts.searchQueries : ["intern"])
        .map(q => `https://${host}/search/?q=${encodeURIComponent(q)}`);

  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  let explicitNoResults = false;
  for (const initialUrl of urls) {
    const url = new URL(initialUrl);
    const seen = new Set<string>();
    let offset = Number(url.searchParams.get("startrow")) || 0;
    if (offset > 0) truncated = true;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const html = await fetchText(url.href);
      const before = seen.size;
      for (const job of parseSearchHtml(html, url.host, slug, company)) {
        seen.add(job.id);
        if (!byId.has(job.id)) byId.set(job.id, job);
      }
      const results = htmlToText(html);
      const next = nextStartRow(html, url, offset, results);
      const noResults = page === 1 && /\b(?:no (?:matching )?(?:jobs|results) (?:were )?found|0 results)\b/i.test(results);
      if (noResults) explicitNoResults = true;
      if (before === seen.size && !noResults) {
        truncated = true;
        break;
      }
      if (next === undefined) break;
      if (page === MAX_PAGES) {
        truncated = true;
        break;
      }
      offset = next;
      url.searchParams.set("startrow", String(offset));
    }
  }
  if (byId.size === 0 && !explicitNoResults) {
    return fetchCsbBoard(host, slug, company);
  }
  const jobs = [...byId.values()];
  return truncated ? markTruncated(jobs) : jobs;
}

/** Hydrate full description and JSON-LD validThrough from a SuccessFactors detail page. */
export async function successfactorsPostingDetails(url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(url);
  const detail = parsePostingPage(html, () =>
    itempropDescription(html) || classBodies(html, "jobdescription").next().value || "");
  if (!detail?.validThrough) return detail;
  const date = detail.validThrough.replace(/T00:00:00\.000Z$/, "");
  return { ...detail, description: `${detail.description}\n\nPosting valid through: ${date}` };
}
