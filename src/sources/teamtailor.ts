import type { NormalizedJob } from "../types.js";
import { htmlToText, LIST_CHARS, toIso, truncateWords } from "../text.js";
import { fetchText, markTruncated } from "./http.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";
import { xmlEntries, xmlFeed, xmlValue } from "./xml-feed.js";

const RSS_CAP = 100;

const CUSTOM_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const PRIVATE_TLD_RE = /\.(?:local|internal|localhost|lan|home|arpa|invalid|test)$/i;

function boardHost(slug: string): string {
  const clean = slug.toLowerCase();
  if (clean.includes(".")) {
    if (!CUSTOM_HOST_RE.test(clean) || PRIVATE_TLD_RE.test(clean)) throw new Error("Invalid Teamtailor board slug");
    return clean;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(clean)) throw new Error("Invalid Teamtailor board slug");
  return `${clean}.teamtailor.com`;
}

function postingUrl(url: string, slug: string): URL {
  const candidate = new URL(url);
  if (candidate.origin !== `https://${boardHost(slug)}` || candidate.username || candidate.password ||
      !/^\/jobs\/\d+(?:-[^/]+)?\/?$/.test(candidate.pathname)) {
    throw new Error("Unexpected Teamtailor posting URL");
  }
  return candidate;
}

function locationLabel(xml: string): string {
  const name = xmlValue(xml, "name");
  const city = xmlValue(xml, "city");
  const country = xmlValue(xml, "country");
  if (name && country && name.toLowerCase().includes(country.toLowerCase())) return name;
  return [...new Set([name || city, country].filter(Boolean))].join(", ");
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const xml = await fetchText(`https://${boardHost(slug)}/jobs.rss`, {
    headers: { Accept: "application/rss+xml, application/xml" },
  });
  const channel = xmlEntries(xmlFeed(xml, "rss"), "channel")[0];
  const company = channel ? xmlValue(channel.split(/<item(?=[\s>])/, 1)[0], "title") : "";
  if (!channel || !company) throw new Error("Unexpected Teamtailor RSS response");
  const items = xmlEntries(channel, "item");
  const jobs = new Map<string, NormalizedJob>();
  for (const item of items) {
    const id = xmlValue(item, "guid");
    const title = xmlValue(item, "title");
    const link = xmlValue(item, "link");
    if (!id || !title || !link) continue;
    let url: string;
    try { url = postingUrl(link, slug).href; } catch { continue; }
    const rawLocation = [...new Set(xmlEntries(item, "location").map(locationLabel).filter(Boolean))].join("; ");
    const status = xmlValue(item, "remoteStatus");
    const remote = status === "fully";
    const location = status === "hybrid" ? [rawLocation, "Hybrid"].filter(Boolean).join(" · ")
      : remote ? ["Remote", rawLocation].filter(Boolean).join(" - ") : rawLocation;
    const description = htmlToText(xmlValue(item, "description"));
    const key = `teamtailor:${slug}:${id}`;
    jobs.set(key, {
      id: key, ats: "teamtailor", boardSlug: slug, company, title, location, remote, url, applyUrl: url,
      description: truncateWords(description, LIST_CHARS),
      descriptionComplete: false,
      department: xmlValue(item, "department") || undefined,
      postedAt: toIso(xmlValue(item, "pubDate")),
    });
  }
  const result = [...jobs.values()];
  return items.length >= RSS_CAP || result.length !== items.length ? markTruncated(result) : result;
}

export async function teamtailorPostingDetails(slug: string, url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(postingUrl(url, slug).href);
  return parsePostingPage(html, () => "");
}
