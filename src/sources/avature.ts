/**
 * Avature & branded discovery frontend adapter.
 * Supports L'Oréal SSR country boards via HTTP, and McKinsey Next.js search via Playwright
 * when OPENAPPLY_AVATURE_BROWSER=1 (otherwise returns a truncated empty list on 403/empty shell
 * so sync.ts preserves existing DB rows).
 */
import type { NormalizedJob } from "../types.js";
import { decodeEntities, detectRemote, htmlToText, titleCase } from "../text.js";
import { fetchText, HttpError, markTruncated } from "./http.js";
import { classBodies, itempropDescription, parsePostingPage, type PostingDetails } from "./posting-page.js";

function extractId(href: string): string {
  const folder = /[?&]folderId=(\d+)/i.exec(href);
  if (folder) return folder[1];
  const clean = href.split(/[?#]/)[0].replace(/\/+$/, "");
  const trailingNum = /[-/](\d+)$/.exec(clean);
  if (trailingNum) return trailingNum[1];
  return clean.split("/").filter(Boolean).pop() || clean;
}

function parseAvatureHtml(html: string, baseUrl: string, boardSlug: string, company: string): NormalizedJob[] {
  const out: NormalizedJob[] = [];
  const seen = new Set<string>();
  const cardRe = /<(article|li|div)\b[^>]*class=["'][^"']*(?:article--result|article__result|list__item|job-card|search-result)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi;
  const cards = html.match(cardRe) ?? [];
  const blocks = cards.length ? cards : [html];

  const linkRe = /<a\b[^>]*href=["']([^"']*(?:\/jobs?\/|JobDetail|folderId=)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const block of blocks) {
    const locMatch = /class=["'][^"']*(?:subtitle|location|job-location)[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(block);
    const blockLoc = locMatch ? decodeEntities(htmlToText(locMatch[1])).trim() : "";

    for (const m of block.matchAll(linkRe)) {
      const href = decodeEntities(m[1]).trim();
      const title = decodeEntities(htmlToText(m[2])).trim();
      if (!href || !title) continue;
      let url: string;
      try { url = new URL(href, baseUrl).toString(); } catch { continue; }
      const nativeId = extractId(url);
      if (seen.has(nativeId)) continue;
      seen.add(nativeId);
      out.push({
        id: `avature:${boardSlug}:${nativeId}`,
        ats: "avature",
        boardSlug,
        company,
        title,
        location: blockLoc,
        remote: detectRemote(blockLoc, title),
        description: "",
        descriptionComplete: false,
        url,
        applyUrl: url,
      });
    }
  }
  return out;
}

const isEmptyShell = (html: string) =>
  /__next|__NEXT_DATA__|id=["']root["']/i.test(html) && !/\/jobs?\/|JobDetail|folderId=/i.test(html);

async function fetchWithPlaywright(url: string): Promise<string> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForSelector("a[href*='/jobs/'], a[href*='/job/'], a[href*='JobDetail']", { timeout: 10_000 }).catch(() => {});
    return await page.content();
  } finally {
    await browser.close();
  }
}

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const url = /^https?:\/\//i.test(slug) ? slug : `https://${slug}`;
  const host = new URL(url).hostname;
  const company = titleCase(host.replace(/^(www|careers|jobs)\./i, "").split(".")[0]);

  let html: string;
  try {
    html = await fetchText(url);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) {
      if (process.env.OPENAPPLY_AVATURE_BROWSER === "1") {
        html = await fetchWithPlaywright(url);
        return parseAvatureHtml(html, url, slug, company);
      }
      // Graceful non-wiping empty result on 403
      return markTruncated([] as NormalizedJob[]);
    }
    throw e;
  }

  const jobs = parseAvatureHtml(html, url, slug, company);
  if (jobs.length === 0 && isEmptyShell(html)) {
    if (process.env.OPENAPPLY_AVATURE_BROWSER === "1") {
      const rendered = await fetchWithPlaywright(url);
      return parseAvatureHtml(rendered, url, slug, company);
    }
    // Empty Next.js shell without browser rendering: mark truncated so sync preserves prior DB rows
    return markTruncated([] as NormalizedJob[]);
  }
  return jobs;
}

function avatureDescription(html: string): string {
  const direct = itempropDescription(html) || classBodies(html, "article__content--rich-text").next().value;
  if (direct) return direct;
  for (const [fieldClass, labelClass, valueClass] of [
    ["article__content__view__field", "article__content__view__field__label", "article__content__view__field__value"],
    ["fieldSet", "fieldSetLabel", "fieldSetValue"],
  ]) {
    for (const field of classBodies(html, fieldClass)) {
      const label = htmlToText(classBodies(field, labelClass).next().value ?? "").replace(/:$/, "");
      if (!/^(?:(?:job |position )?description(?:\s*(?:&|and)\s*requirements)?|deskripsi pekerjaan)$/i.test(label)) continue;
      const value = classBodies(field, valueClass).next().value;
      if (value) return value;
    }
  }
  return "";
}

export async function avaturePostingDetails(url: string): Promise<PostingDetails | undefined> {
  const html = await fetchText(url);
  return parsePostingPage(html, () => avatureDescription(html));
}
