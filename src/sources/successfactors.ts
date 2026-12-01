/**
 * SAP SuccessFactors Recruiting Marketing SSR adapter.
 * Slug format: "<host>" or "<host>|<queryPath>" (e.g. "jobs.sea.deloitte.com" or "careers.ey.com|/search/?q=intern").
 */
import type { NormalizedJob } from "../types.js";
import { decodeEntities, detectRemote, htmlToText, titleCase, toIso } from "../text.js";
import { fetchText, str } from "./http.js";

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

function parseSearchHtml(html: string, host: string, boardSlug: string, company: string): NormalizedJob[] {
  const out: NormalizedJob[] = [];
  const seen = new Set<string>();
  const base = `https://${host}`;

  // Match either table rows / tiles or standalone jobTitle-link anchors
  const rowRe = /<(tr|li)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const rows = html.match(rowRe) ?? [];
  const candidates = rows.length ? rows : [html];

  const anchorRe = /<a\b([^>]*href=["']([^"']*\/job\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  for (const block of candidates) {
    const locMatch = /class=["'][^"']*jobLocation[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(block);
    const dateMatch = /class=["'][^"']*jobDate[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(block);
    const blockLoc = locMatch ? decodeEntities(htmlToText(locMatch[1])).trim() : "";
    const blockDate = dateMatch ? toIso(decodeEntities(htmlToText(dateMatch[1])).trim()) : undefined;

    for (const m of block.matchAll(anchorRe)) {
      const attrs = m[1];
      const href = decodeEntities(m[2]).trim();
      const title = decodeEntities(htmlToText(m[3])).trim();
      if (!href || !title) continue;
      // Prefer jobTitle-link when present inside a block, or accept any /job/ link with text
      if (/class=["'][^"']*jobTitle-link/i.test(attrs) || !/class=["']/i.test(attrs) || rows.length === 0) {
        const reqId = extractReqId(href);
        if (seen.has(reqId)) continue;
        seen.add(reqId);
        let url: string;
        try { url = new URL(href, base).toString(); } catch { continue; }
        out.push({
          id: `successfactors:${boardSlug}:${reqId}`,
          ats: "successfactors",
          boardSlug,
          company,
          title,
          location: blockLoc,
          remote: detectRemote(blockLoc, title),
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

export async function fetchBoard(slug: string, opts?: { searchQueries?: string[] }): Promise<NormalizedJob[]> {
  const { host, queryPath } = parseSuccessFactorsSlug(slug);
  const company = titleCase(host.split(".")[0]);
  const urls = queryPath
    ? [`https://${host}${queryPath.startsWith("/") ? queryPath : `/${queryPath}`}`]
    : (opts?.searchQueries?.length ? opts.searchQueries : ["intern"])
        .map(q => `https://${host}/search/?q=${encodeURIComponent(q)}`);

  const byId = new Map<string, NormalizedJob>();
  for (const url of urls) {
    const html = await fetchText(url);
    for (const job of parseSearchHtml(html, host, slug, company)) {
      if (!byId.has(job.id)) byId.set(job.id, job);
    }
  }
  return [...byId.values()];
}

/** Hydrate full description and JSON-LD validThrough from a SuccessFactors detail page. */
export async function successfactorsPostingText(url: string): Promise<string | undefined> {
  const html = await fetchText(url);
  let desc = "";
  let validThrough = "";

  for (const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const ld = JSON.parse(m[1].trim());
      const items = Array.isArray(ld) ? ld : [ld];
      for (const item of items) {
        if (item?.["@type"] === "JobPosting" || item?.description) {
          if (item.description && !desc) desc = htmlToText(str(item.description));
          if (item.validThrough && !validThrough) validThrough = str(item.validThrough);
        }
      }
    } catch { /* ignore malformed JSON-LD */ }
  }

  if (!desc) {
    const bodyMatch = /class=["'][^"']*jobdescription[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|span|section)>/i.exec(html);
    if (bodyMatch) desc = htmlToText(bodyMatch[1]);
  }
  if (!desc) return undefined;
  return validThrough ? `${desc}\n\nPosting valid through: ${validThrough}` : desc;
}
