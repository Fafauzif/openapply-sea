/**
 * Breezy HR public board JSON adapter (https://<slug>.breezy.hr/json).
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, titleCase, toIso } from "../text.js";
import { expectArray, fetchText, getJson, mapSafe, str } from "./http.js";
import { classBodies, parsePostingPage, type PostingDetails } from "./posting-page.js";

function formatLoc(loc: any): string {
  if (!loc || typeof loc !== "object") return "";
  if (typeof loc.name === "string" && loc.name.trim()) return loc.name.trim();
  return [str(loc.city), str(loc.state?.name), str(loc.country?.name)].filter(Boolean).join(", ");
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const data = expectArray(await getJson<unknown>(`https://${slug}.breezy.hr/json`));
  const fallbackCompany = titleCase(slug);

  return mapSafe<any, NormalizedJob>(data, p => {
    if (!p || typeof p !== "object") return undefined;
    const pid = str(p.id);
    const title = str(p.name).trim();
    if (!pid || !title) return undefined;

    const locList: any[] = Array.isArray(p.locations) ? p.locations : [];
    const primaryLoc = formatLoc(p.location);
    const location = primaryLoc || locList.map(formatLoc).filter(Boolean).join("; ");
    const remote = Boolean(p.location?.is_remote) || locList.some(l => Boolean(l?.is_remote)) || detectRemote(location, title);
    const url = str(p.url) || `https://${slug}.breezy.hr/p/${str(p.friendly_id || pid)}`;

    return {
      id: `breezyhr:${slug}:${pid}`,
      ats: "breezyhr",
      boardSlug: slug,
      company: str(p.company?.name ?? p.company).trim() || fallbackCompany,
      title,
      location,
      remote,
      description: "",
      descriptionComplete: false,
      url,
      applyUrl: str(p.application_url) || url,
      department: str(p.department) || undefined,
      employmentType: str(p.type?.name ?? p.type) || undefined,
      postedAt: toIso(p.published_date),
    };
  });
}

/** The public posting page carries the description omitted from the /json feed. */
export async function breezyPostingDetails(url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(url);
  return parsePostingPage(html, () => classBodies(html, "description").next().value ?? "");
}
