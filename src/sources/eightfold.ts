/**
 * Eightfold Career Site public frontend JSON adapter (/api/pcsx/search & /api/pcsx/position_details).
 * Slug format: "<host>|<domain>" (e.g. "jobs.kraftheinz.com|kraftheinz.com").
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, htmlToText, titleCase, toIso } from "../text.js";
import { getJson, markTruncated, str } from "./http.js";

const MAX_PAGES = 20;

export function parseEightfoldSlug(slug: string): { host: string; domain: string } {
  const idx = slug.indexOf("|");
  if (idx === -1) {
    const host = slug.trim();
    return { host, domain: host.replace(/^jobs\./i, "") };
  }
  return { host: slug.slice(0, idx).trim(), domain: slug.slice(idx + 1).trim() };
}

export async function fetchBoard(slug: string, opts?: { searchQueries?: string[] }): Promise<NormalizedJob[]> {
  const { host, domain } = parseEightfoldSlug(slug);
  const company = titleCase(domain.split(".")[0]);
  const queries = opts?.searchQueries?.length ? opts.searchQueries : ["intern"];

  const byId = new Map<string, NormalizedJob>();
  let truncated = false;

  for (const query of queries) {
    let start = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = `https://${host}/api/pcsx/search?domain=${encodeURIComponent(domain)}&query=${encodeURIComponent(query)}&location=&start=${start}`;
      const res = await getJson<any>(url);
      const positions = res?.data?.positions;
      if (!Array.isArray(positions)) throw new Error("unexpected response shape");
      if (positions.length === 0) break;

      for (const p of positions) {
        if (!p || typeof p !== "object") continue;
        const pid = str(p.id ?? p.positionId ?? p.atsJobId);
        const title = str(p.name).trim();
        if (!pid || !title) continue;
        const locs = Array.isArray(p.locations) && p.locations.length
          ? p.locations
          : Array.isArray(p.standardizedLocations) ? p.standardizedLocations : [];
        const location = locs.map(str).filter(Boolean).join("; ");
        const relUrl = str(p.positionUrl);
        const fullUrl = relUrl ? new URL(relUrl, `https://${host}`).toString() : `https://${host}/careers?pid=${encodeURIComponent(pid)}`;
        const id = `eightfold:${slug}:${pid}`;
        if (!byId.has(id)) {
          byId.set(id, {
            id,
            ats: "eightfold",
            boardSlug: slug,
            company,
            title,
            location,
            remote: /remote/i.test(str(p.workLocationOption)) || detectRemote(location, title),
            description: "",
            descriptionComplete: false,
            url: fullUrl,
            applyUrl: fullUrl,
            department: str(p.department) || undefined,
            postedAt: toIso(p.postedTs),
          });
        }
      }

      start += positions.length;
      const total = Number(res?.data?.total ?? 0);
      if (total > 0 && start >= total) break;
      if (page === MAX_PAGES - 1) truncated = true;
    }
  }

  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

export async function eightfoldPostingText(slug: string, id: string): Promise<string | undefined> {
  const { host, domain } = parseEightfoldSlug(slug);
  const url = `https://${host}/api/pcsx/position_details?domain=${encodeURIComponent(domain)}&position_id=${encodeURIComponent(id)}`;
  const res = await getJson<any>(url);
  return htmlToText(str(res?.data?.jobDescription)) || undefined;
}
