import type { NormalizedJob } from "../types.js";
import { detectRemote, toIso } from "../text.js";
import { expectArray, getJson, mapSafe, markTruncated, str } from "./http.js";

const PAGE = 100;
/** Big employers list thousands; cap the pages so one board cannot dominate a sync. */
const MAX_PAGES = 30;

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let total = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await getJson<any>(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=${PAGE}&offset=${page * PAGE}`);
    const items = expectArray(data?.content);
    const previousSize = byId.size;
    if (page === 0) total = Number(data?.totalFound) || 0;
    const jobs = mapSafe<any, NormalizedJob>(items, j => {
      const loc = j.location ?? {};
      const location = str(loc.fullLocation) || [loc.city, loc.region, loc.country].map(str).filter(Boolean).join(", ");
      const company = str(j.company?.name) || slug;
      const department = str(j.department?.label);
      const postingId = str(j.id).trim();
      const title = str(j.name).trim();
      if (!postingId || !title) return undefined;
      const url = `https://jobs.smartrecruiters.com/${slug}/${encodeURIComponent(postingId)}`;
      return {
        id: `smartrecruiters:${slug}:${postingId}`, ats: "smartrecruiters", boardSlug: slug, company,
        title, location, remote: loc.remote === true || detectRemote(location),
        description: [`${title} at ${company}.`, department && `Department: ${department}.`,
          location && `Location: ${location}.`, str(j.function?.label) && `Function: ${str(j.function?.label)}.`]
          .filter(Boolean).join(" "),
        descriptionComplete: false, // list entries carry no posting text; details.ts fetches it
        url, applyUrl: url, department: department || undefined,
        employmentType: str(j.typeOfEmployment?.label) || undefined, postedAt: toIso(j.releasedDate),
      };
    });
    for (const job of jobs) if (!byId.has(job.id)) byId.set(job.id, job);
    if (items.length < PAGE || (total > 0 && (page + 1) * PAGE >= total)) break;
    if (byId.size === previousSize || page === MAX_PAGES - 1) {
      truncated = true;
      break;
    }
  }
  const out = [...byId.values()];
  // Concurrent changes to a large board can overlap pages and leave other postings unseen.
  if (truncated || byId.size < total) markTruncated(out);
  return out;
}
