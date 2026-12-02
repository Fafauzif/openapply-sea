import { htmlToText, toIso } from "../text.js";
import type { NormalizedJob } from "../types.js";
import { str } from "./http.js";

export type PostingDetails = Pick<NormalizedJob, "description" | "language" | "validThrough">;

/** Get the body of a matched opening tag. Track nested tags of the same name. */
function elementBody(html: string, opening: RegExpMatchArray): string {
  const contentStart = (opening.index ?? 0) + opening[0].length;
  const tags = new RegExp(`<(/?)${opening[1]}(?=[\\s/>])[^>]*>`, "gi");
  tags.lastIndex = contentStart;
  let depth = 1;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    if (tag[1] === "/") {
      if (--depth === 0) return html.slice(contentStart, tag.index);
    } else if (!tag[0].endsWith("/>")) depth++;
  }
  return "";
}

export function* classBodies(html: string, name: string): Generator<string> {
  const pattern = new RegExp(`<([a-z][\\w-]*)\\b[^>]*\\sclass\\s*=\\s*["'](?:[^"']*\\s)?${name}(?=[\\s"'])[^"']*["'][^>]*>`, "gi");
  for (const opening of html.matchAll(pattern)) yield elementBody(html, opening);
}

export function itempropDescription(html: string): string {
  const opening = /<(div|section|article|span|p)\b[^>]*\sitemprop\s*=\s*["']description["'][^>]*>/i.exec(html);
  return opening ? elementBody(html, opening) : "";
}

function findPosting(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const posting = findPosting(item);
      if (posting) return posting;
    }
  } else if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
    if (types.some(type => /^(?:https?:\/\/schema\.org\/)?JobPosting$/i.test(str(type)))) return item;
    return findPosting(item["@graph"]);
  }
  return undefined;
}

function postingJsonLd(html: string): Record<string, unknown> | undefined {
  for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const posting = findPosting(JSON.parse(script[1]));
      if (posting) return posting;
    } catch { /* skip malformed JSON-LD */ }
  }
  return undefined;
}

function languageOf(value: unknown): PostingDetails["language"] {
  const code = str(value).trim().toLowerCase().split(/[-_]/, 1)[0];
  return code === "en" || code === "id" ? code : undefined;
}

/** Prefer JobPosting metadata. Only use the provider's description fragment when metadata omits the text. */
export function parsePostingPage(html: string, fallback: () => string): PostingDetails | undefined {
  const posting = postingJsonLd(html);
  const description = htmlToText(str(posting?.description)) || htmlToText(fallback());
  if (!description) return undefined;
  const pageLang = /<html\b[^>]*\slang\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
  return {
    description,
    language: languageOf(posting?.inLanguage ?? pageLang),
    validThrough: toIso(posting?.validThrough),
  };
}
