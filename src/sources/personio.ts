import type { NormalizedJob } from "../types.js";
import { decodeEntities, detectRemote, htmlToText, LIST_CHARS, toIso, truncateWords } from "../text.js";
import { fetchText, markTruncated, NotFoundError } from "./http.js";
import type { PostingDetails } from "./posting-page.js";
import { xmlEntries, xmlFeed, xmlValue } from "./xml-feed.js";

function host(slug: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) throw new Error("Invalid Personio board slug");
  return `${slug}.jobs.personio.de`;
}

async function positions(slug: string): Promise<string[]> {
  const xml = await fetchText(`https://${host(slug)}/xml?language=en`, {
    headers: { Accept: "application/xml, text/xml" },
  });
  return xmlEntries(xmlFeed(xml, "workzag-jobs"), "position");
}

function descriptionOf(position: string): string {
  return xmlEntries(position, "jobDescription").map(section => {
    const body = htmlToText(xmlValue(section, "value"));
    const heading = xmlValue(section, "name");
    return body && [heading, body].filter(Boolean).join("\n");
  }).filter(Boolean).join("\n\n");
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const records = await positions(slug);
  const jobs = new Map<string, NormalizedJob>();
  for (const position of records) {
    const id = xmlValue(position, "id");
    const title = xmlValue(position.split(/<jobDescriptions(?=[\s>])/, 1)[0], "name");
    if (!/^\d+$/.test(id) || !title) continue;
    const url = `https://${host(slug)}/job/${id}?language=en`;
    const location = [...new Set(xmlEntries(position, "office").map(value => decodeEntities(value.trim()))
      .filter(Boolean))].join("; ");
    const description = descriptionOf(position);
    const key = `personio:${slug}:${id}`;
    jobs.set(key, {
      id: key, ats: "personio", boardSlug: slug, company: xmlValue(position, "subcompany") || slug,
      title, location, remote: detectRemote(location), url, applyUrl: url,
      description: truncateWords(description, LIST_CHARS),
      descriptionComplete: description.length <= LIST_CHARS && description !== "",
      department: xmlValue(position, "department") || undefined,
      employmentType: xmlValue(position, "employmentType") || undefined,
      postedAt: toIso(xmlValue(position, "createdAt")),
    });
  }
  const result = [...jobs.values()];
  return result.length !== records.length ? markTruncated(result) : result;
}

/** The documented XML feed contains the complete description for each published position. */
export async function personioPostingDetails(slug: string, id: string): Promise<PostingDetails | undefined> {
  const position = (await positions(slug)).find(row => xmlValue(row, "id") === id);
  if (position === undefined) throw new NotFoundError(`Personio posting ${id} is no longer on ${slug}`);
  const description = descriptionOf(position);
  return description ? { description } : undefined;
}
