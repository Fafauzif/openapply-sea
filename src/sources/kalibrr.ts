/**
 * Kalibrr public job board JSON feed (https://www.kalibrr.com/kjs/job_board/search).
 */
import type { NormalizedJob } from "../types.js";
import { detectRemote, htmlToText, toIso } from "../text.js";
import { getJson, mapSafe, str } from "./http.js";

const QUERIES = ["internship", "magang"];

function formatGoogleLocation(gl: unknown): string {
  if (typeof gl === "string") return gl.trim();
  if (!gl || typeof gl !== "object") return "";
  const o = gl as Record<string, any>;
  if (typeof o.formatted_address === "string" && o.formatted_address) return o.formatted_address;
  const comps = o.address_components;
  if (comps && typeof comps === "object" && !Array.isArray(comps)) {
    return [comps.city, comps.region, comps.country].map(str).filter(Boolean).join(", ");
  }
  return [o.city, o.country].map(str).filter(Boolean).join(", ");
}

export async function fetchFeed(): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();

  for (const text of QUERIES) {
    const url = `https://www.kalibrr.com/kjs/job_board/search?limit=50&offset=0&text=${encodeURIComponent(text)}`;
    const data = await getJson<{ jobs?: unknown }>(url);
    const jobs = mapSafe<any, NormalizedJob>(data?.jobs, j => {
      if (!j || typeof j !== "object" || !j.id || !j.name) return undefined;
      const jid = str(j.id);
      const companyCode = str(j.company?.code || j.company_info?.code || j.company_slug || "company");
      const slug = str(j.slug);
      const canonical = `https://www.kalibrr.com/c/${encodeURIComponent(companyCode)}/jobs/${encodeURIComponent(jid)}${slug ? `/${encodeURIComponent(slug)}` : ""}`;
      const location = formatGoogleLocation(j.google_location) || str(j.location);
      const description = [htmlToText(str(j.description)), htmlToText(str(j.qualifications))].filter(Boolean).join("\n\n");

      return {
        id: `kalibrr:kalibrr:${jid}`,
        ats: "kalibrr",
        boardSlug: "kalibrr",
        company: str(j.company?.name || j.company_name).trim(),
        title: str(j.name).trim(),
        location,
        remote: Boolean(j.is_work_from_home) || detectRemote(location, description),
        description,
        url: canonical,
        applyUrl: str(j.apply_redirect_url) || canonical,
        employmentType: str(j.tenure) || undefined,
        postedAt: toIso(j.activation_date) ?? toIso(j.created_at),
      };
    });
    for (const job of jobs) {
      if (!byId.has(job.id)) byId.set(job.id, job);
    }
  }

  return [...byId.values()];
}
