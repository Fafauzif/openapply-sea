/**
 * Verified Indonesian corporate, fintech, FMCG, think-tank, campus, and public career portals.
 * Every portal id here is live-verified HTTP 200 without bypassing login or WAF/CAPTCHA walls.
 */
import type { NormalizedJob } from "../types.js";
import { decodeEntities, detectRemote, htmlToText, LIST_CHARS, toIso, truncateWords } from "../text.js";
import { expectArray, fetchWithRetry, markTruncated, NotFoundError, nonempty, str } from "./http.js";
import { parsePostingPage, type PostingDetails } from "./posting-page.js";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, januari: 0,
  feb: 1, february: 1, februari: 1,
  mar: 2, march: 2, maret: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, june: 5, juni: 5,
  jul: 6, july: 6, juli: 6,
  aug: 7, august: 7, agustus: 7, agt: 7, ags: 7,
  sep: 8, september: 8, sept: 8,
  oct: 9, october: 9, okt: 9, oktober: 9,
  nov: 10, november: 10,
  dec: 11, december: 11, des: 11, desember: 11,
};

function utcIso(year: number, month0: number, day: number, hh = 0, mm = 0, ss = 0): string | undefined {
  if (year < 1970 || year > 2100 || month0 < 0 || month0 > 11 || day < 1 || day > 31) return undefined;
  const d = new Date(Date.UTC(year, month0, day, hh, mm, ss));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month0 || d.getUTCDate() !== day) return undefined;
  return d.toISOString();
}

export function parseIdDate(raw: unknown): string | undefined {
  if (typeof raw === "number") return toIso(raw);
  const s = typeof raw === "string" ? decodeEntities(raw).replace(/\s+/g, " ").trim() : "";
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) return utcIso(+iso[1], +iso[2] - 1, +iso[3]);
  const compact = /^(\d{4})(\d{2})(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (compact) return utcIso(+compact[1], +compact[2] - 1, +compact[3], +(compact[4] || 0), +(compact[5] || 0), +(compact[6] || 0));
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(s);
  if (dmy) return utcIso(+dmy[3], +dmy[2] - 1, +dmy[1]);
  const named = /^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(s);
  if (named) {
    const m = MONTHS[named[2].toLowerCase()];
    if (m !== undefined) return utcIso(+named[3], m, +named[1]);
  }
  return toIso(s);
}

const PRIVATE_HOST_RE = /^(?:localhost|127\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?|0\.0\.0\.0)/i;

function resolveUrl(href: string, base: string, allowedOrigins?: readonly string[]): string | undefined {
  try {
    const u = new URL(decodeEntities(href).trim(), base);
    const baseOrigin = new URL(base).origin;
    if (u.protocol !== "https:" || u.username || u.password || PRIVATE_HOST_RE.test(u.hostname)) return undefined;
    if (allowedOrigins) {
      if (!allowedOrigins.includes(u.origin)) return undefined;
    } else if (u.origin !== baseOrigin) {
      return undefined;
    }
    return u.href;
  } catch {
    return undefined;
  }
}

function makeJob(slug: string, nativeId: string, fields: Omit<NormalizedJob, "id" | "ats" | "boardSlug" | "remote"> & { remote?: boolean }): NormalizedJob {
  const description = truncateWords(fields.description, LIST_CHARS);
  return {
    ...fields,
    id: `custom_id:${slug}:${nativeId}`,
    ats: "custom_id",
    boardSlug: slug,
    description,
    remote: fields.remote ?? detectRemote(fields.location, `${fields.title} ${description}`),
  };
}

function extractBalanced(text: string, marker: string, openChar: "[" | "{", closeChar: "]" | "}"): string | undefined {
  const idx = text.indexOf(marker);
  if (idx === -1) return undefined;
  const start = text.indexOf(openChar, idx + marker.length);
  if (start === -1) return undefined;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === openChar) depth++;
    else if (ch === closeChar && --depth === 0) return text.slice(start, i + 1);
  }
  return undefined;
}

function unescapeNextChunk(raw: string): string {
  try {
    return JSON.parse(`"${raw.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`);
  } catch {
    return raw.replace(/\\"/g, '"').replace(/\\u0026/gi, "&").replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
  }
}

function tagAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']*)\\1`, "i");
  return re.exec(tag)?.[2];
}

async function rawFetch(url: string, init: { headers?: Record<string, string>; body?: unknown; rawBody?: string; redirect?: RequestRedirect } = {}): Promise<Response> {
  return fetchWithRetry(url, {
    headers: { "User-Agent": BROWSER_UA, ...(init.headers ?? {}) },
    body: init.body,
    rawBody: init.rawBody,
    redirect: init.redirect,
  });
}

async function fetchPageText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetchWithRetry(
    url,
    { headers: { "User-Agent": BROWSER_UA, ...headers } },
    "text/html,application/xhtml+xml,*/*;q=0.8",
  );
  return await res.text();
}

async function fetchJsonData<T = any>(url: string, init: { headers?: Record<string, string>; body?: unknown; rawBody?: string } = {}): Promise<T> {
  const res = await rawFetch(url, { ...init, headers: { Accept: "application/json,*/*", ...(init.headers ?? {}) } });
  return (await res.json()) as T;
}

function collectCookies(res: Response, jar: string[]): string[] {
  const getSetCookie = (res.headers as any).getSetCookie;
  const raw: string[] = typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [res.headers.get("set-cookie") ?? ""].filter(Boolean);
  const byName = new Map<string, string>();
  for (const c of jar) {
    const eq = c.indexOf("=");
    if (eq > 0) byName.set(c.slice(0, eq), c.slice(eq + 1));
  }
  for (const entry of raw) {
    const pair = entry.split(";")[0]?.trim();
    const eq = pair?.indexOf("=") ?? -1;
    if (pair && eq > 0) byName.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return [...byName.entries()].map(([k, v]) => `${k}=${v}`);
}

const cookieHeader = (jar: string[]): Record<string, string> => (jar.length ? { Cookie: jar.join("; ") } : {});

const hashId = (s: string): string => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

// ---------------- Shared protocol families ----------------

async function fetchIndofood(slug: string): Promise<NormalizedJob[]> {
  const endpoint = "https://career.indofood.com/default.aspx/OnGetAdvFilter";
  const byId = new Map<string, NormalizedJob>();
  let total = Infinity;
  let truncated = false;
  for (let page = 1; page <= 15; page++) {
    const outer = await fetchJsonData<any>(endpoint, {
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: {
        advFilter: {
          NeedJobList: "Y", RefreshCE: "Y", SearchKeyword: "",
          CheckedAdvFilterEduLevel: [], CheckedAdvFilterFunction: [], CheckedAdvFilterExpLevel: [], CheckedAdvFilterCity: [],
          pageNumber: page, PageSize: 50, BindFuncANDJOB: false, SortedBy: "lastposted", Lang: "id",
        },
      },
    });
    const payloadStr = str(outer?.d);
    const segment = payloadStr.includes("[space2]") ? payloadStr.split("[space2]")[1] : payloadStr;
    const parsed = segment ? JSON.parse(segment) : null;
    const rows = expectArray<any>(parsed?.ListAdvFilterJob);
    if (!rows.length) break;
    if (page === 1 && typeof rows[0]?.TotalData === "number") total = rows[0].TotalData;
    const before = byId.size;
    for (const r of rows) {
      const id = str(r?.JobID).trim();
      const title = decodeEntities(str(r?.JobPositionName)).trim();
      if (!id || !title) continue;
      const location = decodeEntities(str(r?.CityList)).trim() || "Indonesia";
      const url = `https://career.indofood.com/vacancy_detail.aspx?id=${encodeURIComponent(id)}`;
      const applyUrl = resolveUrl(str(r?.JobRedirectUrl), "https://career.indofood.com", PORTAL_ORIGINS[slug]) ?? url;
      const desc = [htmlToText(str(r?.JobDesc2)), htmlToText(str(r?.JobReq2))].filter(Boolean).join("\n\n");
      const company = decodeEntities(str(r?.JobDivisionName)).trim() || "Indofood Sukses Makmur";
      byId.set(id, makeJob(slug, id, {
        company, title, location,
        description: desc || `${title} at ${company}.`,
        descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
        url, applyUrl,
        department: decodeEntities(str(r?.JobFunctionName)).trim() || undefined,
        employmentType: decodeEntities(str(r?.ExpLevelName)).trim() || undefined,
        postedAt: parseIdDate(r?.JobPublishedStr),
        validThrough: parseIdDate(r?.JobValidUntilStr),
        language: "id",
      }));
    }
    if (byId.size >= total) break;
    if (byId.size === before || page === 15) {
      truncated = true;
      break;
    }
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchOrangTua(slug: string): Promise<NormalizedJob[]> {
  let jar: string[] = [];
  const r0 = await rawFetch("https://career.ot.id/");
  await r0.body?.cancel().catch(() => {});
  jar = collectCookies(r0, jar);
  const r1 = await rawFetch("https://career.ot.id/Job/WMGetVacancyList", {
    headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json,*/*", ...cookieHeader(jar) },
    body: { param: {} },
  });
  await r1.body?.cancel().catch(() => {});
  jar = collectCookies(r1, jar);

  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (let skip = 0; skip < 300; skip += 30) {
    const res = await fetchJsonData<any>("https://career.ot.id/Job/WMGetVacancyListPage", {
      headers: { "Content-Type": "application/json; charset=utf-8", ...cookieHeader(jar) },
      body: { take: 30, skip },
    });
    const rows = expectArray<any>(res?.MsgData);
    if (!rows.length) break;
    for (const r of rows) {
      const id = str(r?.VacantId).trim();
      const title = decodeEntities(str(r?.VacantJobTtlName)).trim();
      if (!id || !title) continue;
      const loc = [r?.CityName, r?.StateName, r?.CountryName].map(nonempty).filter(Boolean).join(", ") || "Jakarta Barat, Indonesia";
      const vacantBy = encodeURIComponent(str(r?.VacantBy) || "Pos");
      const url = `https://career.ot.id/Job/Details/${encodeURIComponent(id)}?vacantBy=${vacantBy}`;
      const desc = htmlToText(str(r?.VacantNote) || str(r?.ContSummaryDetail));
      byId.set(id, makeJob(slug, id, {
        company: nonempty(r?.ClientName) || "OT Group",
        title, location: loc,
        description: desc || title,
        descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
        url, applyUrl: url,
        employmentType: nonempty(r?.VacantSpec).replace(/\s+/g, " ") || undefined,
        postedAt: parseIdDate(r?.ActDateStr),
        language: "id",
      }));
    }
    if (rows.length < 30) break;
    if (skip + 30 >= 300) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

const SEABANK_CITIES: Record<number, string> = {
  8: "Bandung, Indonesia", 9: "Bekasi, Indonesia", 10: "Jakarta, Indonesia",
  11: "Medan, Indonesia", 12: "Solo, Indonesia", 13: "Yogyakarta, Indonesia",
};

async function fetchSeaBank(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let total = Infinity;
  let truncated = false;
  for (let offset = 0; offset < 200; offset += 20) {
    const data = await fetchJsonData<any>(`https://hapi.seabank.co.id/api/karier/jobs?offset=${offset}&limit=20&post_type=7`);
    const rows = expectArray<any>(data?.jobs);
    if (offset === 0 && typeof data?.total === "number") total = data.total;
    if (!rows.length) break;
    for (const r of rows) {
      const id = str(r?.job_id || r?.id).trim();
      const title = decodeEntities(str(r?.job_name)).trim();
      if (!id || !title) continue;
      const location = SEABANK_CITIES[Number(r?.city_id)] ?? "Indonesia";
      const url = `https://www.seabank.co.id/karier/job-detail?id=${encodeURIComponent(id)}&source_from=10515`;
      byId.set(id, makeJob(slug, id, {
        company: "SeaBank Indonesia",
        title, location,
        description: `${title} at SeaBank Indonesia (${location}).`,
        descriptionComplete: true, // SPA route has no SSR posting text
        url, applyUrl: url,
        employmentType: /intern/i.test(title) ? "Internship" : undefined,
      }));
    }
    if (byId.size >= total || rows.length < 20) break;
    if (offset + 20 >= 200) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchSeaIndonesia(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://career.sea.com/jobs");
  const idLocs = new Map<number, string>();
  const rawIdx = html.indexOf("flatLocations");
  if (rawIdx !== -1) {
    const start = Math.max(0, rawIdx - 50);
    const slice = unescapeNextChunk(html.slice(start, start + 30_000));
    const rawLocs = extractBalanced(slice, "flatLocations", "[", "]");
    if (rawLocs) {
      try {
        for (const l of JSON.parse(rawLocs)) {
          const cid = Number(l?.cityId);
          const city = nonempty(l?.cityName);
          const region = nonempty(l?.regionName);
          if (cid && (/indonesia/i.test(region) || /^(?:jakarta|bandung|bekasi|medan|solo|yogyakarta|surabaya|tangerang|semarang|malang)$/i.test(city))) {
            idLocs.set(cid, [city, region || "Indonesia"].filter(Boolean).join(", "));
          }
        }
      } catch { /* fallback to hardcoded SEA Indonesia city IDs */ }
    }
  }
  if (idLocs.size === 0) {
    for (const [k, v] of Object.entries(SEABANK_CITIES)) idLocs.set(Number(k), v);
  }

  const byId = new Map<string, NormalizedJob>();
  const pageSize = 50;
  let total = Infinity;
  let truncated = false;
  for (let page = 0; page < 15; page++) {
    const offset = page * pageSize;
    const res = await fetchJsonData<any>(`https://career.sea.com/api/user/job/list?externalEntityId=3&limit=${pageSize}&offset=${offset}&postType=1`);
    const rows = expectArray<any>(res?.data?.job_list);
    if (page === 0 && typeof res?.data?.total_count === "number") total = res.data.total_count;
    if (!rows.length) break;
    for (const r of rows) {
      const location = idLocs.get(Number(r?.city_id));
      if (!location) continue;
      const id = str(r?.job_id || r?.id).trim();
      const title = decodeEntities(str(r?.job_name)).trim();
      if (!id || !title) continue;
      const desc = [htmlToText(str(r?.job_description)), htmlToText(str(r?.requirements))].filter(Boolean).join("\n\n");
      const url = `https://career.sea.com/position/${encodeURIComponent(id)}`;
      byId.set(id, makeJob(slug, id, {
        company: "Sea (Shopee / SPX / Sea Labs)",
        title, location,
        description: desc || `${title} (${location})`,
        descriptionComplete: true, // API already ships full description + requirements
        url, applyUrl: url,
      }));
    }
    if (offset + rows.length >= total || rows.length < pageSize) break;
    if (page === 14) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchGoTo(slug: string): Promise<NormalizedJob[]> {
  const res = await fetchJsonData<any>("https://content.goinfra.co.id/ent-hris/career/job?company=HoldCo,ODS,FinTech&search=&location=&department=");
  const groups = expectArray<any>(res?.data?.items);
  const byId = new Map<string, NormalizedJob>();
  for (const g of groups) {
    for (const r of Array.isArray(g?.job_list) ? g.job_list : []) {
      const id = str(r?.id).trim();
      const title = decodeEntities(str(r?.text)).trim();
      if (!id || !title) continue;
      const url = resolveUrl(str(r?.urls?.show), "https://jobs.lever.co", PORTAL_ORIGINS[slug]) ?? `https://jobs.lever.co/GoToGroup/${encodeURIComponent(id)}`;
      const applyUrl = resolveUrl(str(r?.urls?.apply), "https://jobs.lever.co", PORTAL_ORIGINS[slug]) ?? url;
      const location = decodeEntities(str(r?.full_location || r?.categories?.location)).trim() || "Jakarta, Indonesia";
      const desc = htmlToText(str(r?.content?.descriptionHtml));
      byId.set(id, makeJob(slug, id, {
        company: "GoTo Group",
        title, location,
        description: desc || title,
        descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
        url, applyUrl,
        department: nonempty(r?.categories?.department) || nonempty(g?.parent_department) || undefined,
        employmentType: nonempty(r?.categories?.commitment) || undefined,
        postedAt: toIso(r?.createdAt),
      }));
    }
  }
  return [...byId.values()];
}

async function fetchPamapersada(slug: string): Promise<NormalizedJob[]> {
  const res = await fetchJsonData<any>("https://career.pamapersada.com/api_colagio/get/job-posting", {
    headers: { "Content-Type": "application/json" },
    body: { domain: "career.pamapersada.com" },
  });
  const rows = expectArray<any>(res?.data);
  return rows.flatMap(r => {
    const id = str(r?.job_posting_id).trim();
    const title = decodeEntities(str(r?.ref_position_group?.position_group_name)).trim();
    if (!id || !title) return [];
    const location = decodeEntities(str(r?.ref_job_location?.job_location_name)).trim() || "Indonesia";
    const desc = [htmlToText(str(r?.description)), htmlToText(str(r?.requirements))].filter(Boolean).join("\n\n");
    const url = "https://career.pamapersada.com/";
    return [makeJob(slug, id, {
      company: "Pamapersada Nusantara",
      title, location,
      description: desc || title,
      descriptionComplete: true, // API already provides full description + no per-job detail URL
      url, applyUrl: url,
      employmentType: nonempty(r?.ref_employment_status?.employment_status_name) || undefined,
      postedAt: parseIdDate(r?.publish_at),
      validThrough: parseIdDate(r?.closed_at),
      language: "id",
    })];
  });
}

async function fetchPertaminaPatra(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let total = Infinity;
  let truncated = false;
  for (let page = 1; page <= 5; page++) {
    const res = await fetchJsonData<any>(`https://onefis.pertamina.com/Api/v1/Recruitment/Public/vacancies?page=${page}&pageSize=100`);
    const rows = expectArray<any>(res?.data?.items);
    if (page === 1 && typeof res?.data?.totalCount === "number") total = res.data.totalCount;
    if (!rows.length) break;
    const before = byId.size;
    for (const r of rows) {
      const id = str(r?.id).trim();
      const title = decodeEntities(str(r?.title)).trim();
      if (!id || !title) continue;
      const location = decodeEntities(str(r?.supplyPointName)).trim() || "Indonesia";
      const url = `https://onefis.pertamina.com/career?lowongan=${encodeURIComponent(id)}`;
      const desc = [htmlToText(str(r?.summary)), htmlToText(str(r?.description)), htmlToText(str(r?.responsibilities))].filter(Boolean).join("\n\n");
      byId.set(id, makeJob(slug, id, {
        company: nonempty(r?.companyName) || "Pertamina Patra Niaga",
        title, location,
        description: desc || title,
        descriptionComplete: true, // API carries summary + description + responsibilities; detail route is SPA query param
        url, applyUrl: url,
        department: nonempty(r?.workingUnitName) || undefined,
        employmentType: nonempty(r?.employmentType) || undefined,
        postedAt: parseIdDate(r?.openDate),
        validThrough: parseIdDate(r?.closeDate),
        language: "id",
      }));
    }
    if (byId.size >= total || rows.length < 100) break;
    if (byId.size === before || page === 5) {
      truncated = true;
      break;
    }
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchToyotaAstra(slug: string): Promise<NormalizedJob[]> {
  const resPage = await rawFetch("https://recruitment.toyota.astra.co.id/vacancies/index");
  const jar = collectCookies(resPage, []);
  const html = await resPage.text();
  const tokenTag = /<input\b[^>]*name=["']__RequestVerificationToken["'][^>]*>/i.exec(html)?.[0];
  const token = (tokenTag && tagAttr(tokenTag, "value"))
    ?? /RequestVerificationToken['":\s]+['"]([^'"]+)['"]/i.exec(html)?.[1];
  if (!token) throw new Error("TAM verification token missing");

  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (const jobPostingType of ["freshgraduate", "experienced"]) {
    let typeTotal = Infinity;
    let seenForType = 0;
    for (let page = 1; page <= 5; page++) {
      const data = await fetchJsonData<any>("https://recruitment.toyota.astra.co.id/api/vacancies/gets", {
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          Referer: "https://recruitment.toyota.astra.co.id/vacancies/index",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          RequestVerificationToken: token,
          ...cookieHeader(jar),
        },
        rawBody: new URLSearchParams({ sort: "OrderIndex-asc", page: String(page), pageSize: "50", group: "", filter: "", jobPostingType }).toString(),
      });
      const rows = expectArray<any>(data?.Data);
      if (page === 1 && typeof data?.Total === "number") typeTotal = data.Total;
      if (!rows.length) break;
      for (const r of rows) {
        const id = str(r?.Id).trim();
        const title = decodeEntities(str(r?.JobName)).trim();
        if (!id || !title || byId.has(id)) continue;
        const location = decodeEntities(str(r?.Placement)).trim() || "Jakarta, Indonesia";
        const url = `https://recruitment.toyota.astra.co.id/vacancies/${encodeURIComponent(id)}`;
        const desc = htmlToText(str(r?.Description));
        byId.set(id, makeJob(slug, id, {
          company: "Toyota Astra Motor",
          title, location,
          description: desc || title,
          descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
          url, applyUrl: url,
          employmentType: nonempty(r?.JobPostingType) || jobPostingType,
          postedAt: parseIdDate(r?.StartDate),
          validThrough: parseIdDate(r?.EndDate),
        }));
      }
      seenForType += rows.length;
      if (seenForType >= typeTotal) break;
      if (page === 5) truncated = true;
    }
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchKantarId(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let totalPages = 1;
  let truncated = false;
  for (let page = 1; page <= Math.min(totalPages, 10); page++) {
    const data = await fetchJsonData<any>(`https://careers.kantar.com/api/careers/GetJobs?PageNo=${page}&PageSize=25`);
    if (page === 1 && typeof data?.Pager?.TotalPages === "number") totalPages = data.Pager.TotalPages;
    const entries = expectArray<any>(data?.Report_Entry);
    for (const r of entries) {
      const location = decodeEntities(str(r?.Primary_Location)).trim();
      const country = decodeEntities(str(r?.Country)).trim();
      if (!/indonesia|jakarta|remote/i.test(`${country} ${location}`)) continue;
      const id = str(r?.Job_Req_ID).trim();
      const title = decodeEntities(str(r?.Job_Post_Title)).trim();
      if (!id || !title) continue;
      const extUrl = resolveUrl(str(r?.externalApplyURL), "https://careers.kantar.com", PORTAL_ORIGINS[slug]);
      const url = extUrl ?? "https://careers.kantar.com/opportunities";
      const desc = htmlToText(str(r?.Additional_Job_Description));
      byId.set(id, makeJob(slug, id, {
        company: "Kantar Indonesia",
        title, location: location || "Indonesia",
        description: desc || title,
        descriptionComplete: !extUrl || (desc.length > 0 && desc.length <= LIST_CHARS),
        url, applyUrl: url,
        department: nonempty(r?.Job_Family_Group) || undefined,
        employmentType: nonempty(r?.Employee_Type) || undefined,
        postedAt: parseIdDate(r?.Start_Date),
      }));
    }
    if (page === 10 && totalPages > 10) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchBisnisId(slug: string): Promise<NormalizedJob[]> {
  const rows = expectArray<any>(await fetchJsonData<any[]>("https://apikarier.bisnisindonesia.id/api/client-public/career/get-jobs", {
    headers: { "Content-Type": "application/json" },
    body: { keyword: "", filter_lokasi: [], filter_level: [], filter_jenis: [], filter_kategori: [] },
  }));
  return rows.flatMap(r => {
    const id = str(r?.id).trim();
    const title = decodeEntities(str(r?.name)).trim();
    if (!id || !title) return [];
    const location = decodeEntities(str(r?.nama_lokasi)).trim() || "Jakarta, Indonesia";
    const org = encodeURIComponent(str(r?.perusahaan) || "bisnis-indonesia");
    const url = `https://karier.bisnisindonesia.id/career/${org}/${encodeURIComponent(id)}`;
    const desc = [htmlToText(str(r?.description)), htmlToText(str(r?.qualification))].filter(Boolean).join("\n\n");
    return [makeJob(slug, id, {
      company: "Bisnis Indonesia",
      title, location,
      description: desc || title,
      descriptionComplete: true, // API already returns full description + qualification
      url, applyUrl: url,
      department: nonempty(r?.nama_kategori) || undefined,
      employmentType: nonempty(r?.nama_jenis) || undefined,
      postedAt: parseIdDate(r?.min_publish_date),
      validThrough: parseIdDate(r?.max_register_date ?? r?.max_publish_date),
      language: "id",
    })];
  });
}

async function fetchForvisMazars(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (let page = 1; page <= 5; page++) {
    const data = await fetchJsonData<any>(`https://careers-asia.forvismazars.com/wp-json/ForvisMazarsCareers/v1/filterJobs?filters%5Blocation%5D%5B%5D=jakarta&search=&page=${page}&archive=true`);
    if (typeof data?.html !== "string") throw new Error("Unexpected Forvis Mazars response shape");
    for (const m of data.html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*job-card[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const url = resolveUrl(m[1], "https://careers-asia.forvismazars.com");
      const title = htmlToText(/<h3[^>]*class=["'][^"']*job-card__title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(m[2])?.[1] ?? "");
      if (!url || !title) continue;
      const loc = htmlToText(/<[^>]*class=["'][^"']*caption[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i.exec(m[2])?.[1] ?? "") || "Jakarta, Indonesia";
      const dept = htmlToText(/bg-dark-nova["'][^>]*>([\s\S]*?)<\/div>/i.exec(m[2])?.[1] ?? "") || undefined;
      const id = hashId(url);
      byId.set(id, makeJob(slug, id, {
        company: "Forvis Mazars Indonesia",
        title, location: loc,
        description: `${title} at Forvis Mazars Indonesia (${loc}).`,
        descriptionComplete: false,
        url, applyUrl: url, department: dept,
      }));
    }
    if (!data?.nextPage) break;
    if (page === 5) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchRuangguru(slug: string): Promise<NormalizedJob[]> {
  const data = await fetchJsonData<any>("https://career.ruangguru.com/api/v3/career/vacancy_per_department?limit=350");
  const depts = expectArray<any>(data?.data);
  const byId = new Map<string, NormalizedJob>();
  for (const d of depts) {
    const dept = decodeEntities(str(d?.display_name)).trim() || undefined;
    for (const v of Array.isArray(d?.top_vacancies?.data) ? d.top_vacancies.data : []) {
      const id = str(v?.serial).trim();
      const title = decodeEntities(str(v?.title)).trim();
      const status = nonempty(v?.job_status);
      if (!id || !title || status === "Mitra" || /^(?:office boy|cleaning|security|satpam|driver)\b/i.test(title)) continue;
      const location = decodeEntities(str(v?.location)).trim() || "Jakarta, Indonesia";
      const url = "https://career.ruangguru.com/vacancies/";
      byId.set(id, makeJob(slug, id, {
        company: "Ruangguru",
        title, location,
        description: `${title}${dept ? ` — ${dept}` : ""} (${location}).`,
        descriptionComplete: true, // index SPA URL has no per-job SSR detail page
        url, applyUrl: url, department: dept,
        employmentType: status || undefined,
      }));
    }
  }
  return [...byId.values()];
}

async function fetchWpRest(slug: string, opts: {
  company: string;
  endpoint: string;
  defaultLocation: string;
  idFilter?: boolean;
  announcementPostCompanyAsTitle?: boolean;
}): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  const urlObj = new URL(opts.endpoint);
  let totalPages = 1;
  let truncated = false;
  for (let page = 1; page <= Math.min(totalPages, 5); page++) {
    urlObj.searchParams.set("page", String(page));
    const res = await rawFetch(urlObj.href, { headers: { Accept: "application/json" } });
    if (page === 1) {
      const tp = Number(res.headers.get("X-WP-TotalPages"));
      if (Number.isInteger(tp) && tp > 0) totalPages = tp;
    }
    const items = expectArray<any>(await res.json());
    if (!items.length) break;
    for (const p of items) {
      const id = str(p?.id).trim();
      const rawTitle = htmlToText(str(p?.title?.rendered));
      const url = resolveUrl(str(p?.link), opts.endpoint);
      if (!id || !rawTitle || !url) continue;
      const body = htmlToText(str(p?.content?.rendered) || str(p?.excerpt?.rendered));
      if (opts.idFilter && !/(?:indonesia|jakarta|remote)/i.test(`${rawTitle} ${body}`)) continue;
      const locMatch = /(?:placement|lokasi|location)\s*:\s*([^\n.;]+)/i.exec(body)?.[1]?.trim();
      const location = locMatch || opts.defaultLocation;
      let company = opts.company;
      let title = rawTitle;
      if (opts.announcementPostCompanyAsTitle) {
        const listRole = /<ol[^>]*>[\s\S]*?<li[^>]*>([\s\S]*?)<\/li>/i.exec(str(p?.content?.rendered))?.[1];
        const cleanListRole = listRole ? htmlToText(listRole).split(/\s*[=:\-–]\s*/)[0]?.trim() : "";
        const lineRole = !cleanListRole ? /^([^\n]{5,75}?(?:intern(?:ship)?|magang|analyst|associate|officer|specialist))(?:\s*[=.(]|$)/im.exec(body)?.[1]?.trim() : "";
        const pickedRole = cleanListRole || lineRole;
        if (pickedRole && !/\b(?:is hiring|we are)\b/i.test(pickedRole)) {
          company = rawTitle;
          title = pickedRole;
        }
      }
      byId.set(id, makeJob(slug, id, {
        company, title, location,
        description: body || title,
        descriptionComplete: body.length > 0 && body.length <= LIST_CHARS,
        url, applyUrl: url,
        postedAt: parseIdDate(p?.date),
      }));
    }
    if (page === 5 && totalPages > 5) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchKemenkeu(slug: string): Promise<NormalizedJob[]> {
  const groups = expectArray<any>(await fetchJsonData<any[]>("https://magang.kemenkeu.go.id/api/Pengumuman"));
  const out: NormalizedJob[] = [];
  for (const g of groups) {
    const dept = nonempty(g?.Kategori) || undefined;
    for (const r of Array.isArray(g?.Data) ? g.Data : []) {
      const id = str(r?.Id).trim();
      const title = decodeEntities(str(r?.Judul)).trim();
      if (!id || !title) continue;
      const url = `https://magang.kemenkeu.go.id/in/pengumuman/${encodeURIComponent(id)}`;
      out.push(makeJob(slug, id, {
        company: "Kementerian Keuangan",
        title, location: "Jakarta, Indonesia",
        description: `${title} — Program Magang Kementerian Keuangan.`,
        descriptionComplete: true, // announcement portal rendered client-side
        url, applyUrl: url, department: dept, employmentType: "Internship",
        postedAt: parseIdDate(r?.TglTayang), language: "id",
      }));
    }
  }
  return out;
}

async function fetchEcc(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let lastPage = 5;
  let truncated = false;
  for (let page = 1; page <= Math.min(lastPage, 5); page++) {
    const data = await fetchJsonData<any>(`https://opa.ecc.co.id/vacancies/load-more?page=${page}&per_page=20`);
    if (typeof data?.lastPage === "number") lastPage = data.lastPage;
    if (typeof data?.positionsHtml !== "string") throw new Error("Unexpected ECC response shape");
    const parts = data.positionsHtml.split(/(?=<div\b[^>]*class=["'][^"']*position-card)/i);
    for (const card of parts) {
      const id = /data-vacancy-id=["']([^"']+)["']/i.exec(card)?.[1]?.trim();
      const url = resolveUrl(/href=["']([^"']*\/vacancies\/detail\/[^"']+)["']/i.exec(card)?.[1] ?? "", "https://opa.ecc.co.id");
      const title = htmlToText(/<h5[^>]*>([\s\S]*?)<\/h5>/i.exec(card)?.[1] ?? "");
      if (!id || !url || !title) continue;
      const location = decodeEntities(/data-location=["']([^"']+)["']/i.exec(card)?.[1] ?? "").trim() || "Indonesia";
      const emp = decodeEntities(/data-type=["']([^"']+)["']/i.exec(card)?.[1] ?? "").trim() || undefined;
      const company = htmlToText(/<p[^>]*text-secondary[^>]*>([\s\S]*?)<\/p>/i.exec(card)?.[1] ?? "") || "ECC Partner Company";
      const snippet = htmlToText(/class=["'][^"']*position-card-snippet[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(card)?.[1] ?? "");
      byId.set(id, makeJob(slug, id, {
        company, title, location,
        description: snippet || title, descriptionComplete: false,
        url, applyUrl: url, employmentType: emp,
      }));
    }
    if (page === 5 && lastPage > 5) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchEria(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://www.eria.org/about-us/career-opportunities");
  const m = /data-page=(["'])([\s\S]*?)\1/i.exec(html);
  if (!m?.[2]) throw new Error("Unexpected ERIA Inertia page");
  const pageData = JSON.parse(decodeEntities(m[2]));
  const props = pageData?.props ?? {};
  const lists: unknown[] = [props.career_internal, props.career_external, props.jobs, props.vacancies, props.careers];
  const candidates = lists.flatMap(l => (Array.isArray(l) ? l : []));
  return candidates.flatMap((j: any) => {
    const slugOrUri = str(j?.uri || j?.slug).trim();
    const id = str(j?.id || slugOrUri).trim();
    const title = decodeEntities(str(j?.title || j?.job_title)).trim();
    if (!id || !title) return [];
    const url = resolveUrl(str(j?.url || (slugOrUri ? `/about-us/career-opportunities/${slugOrUri}` : "")), "https://www.eria.org") ?? "https://www.eria.org/about-us/career-opportunities";
    const location = decodeEntities(str(j?.location)).trim() || "Jakarta, Indonesia";
    const desc = htmlToText(decodeEntities(str(j?.content || j?.description || j?.short_desc || j?.summary)));
    return [makeJob(slug, id, {
      company: "ERIA",
      title, location, description: desc || title,
      descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
      url, applyUrl: url, validThrough: parseIdDate(j?.closing_date ?? j?.deadline),
    })];
  });
}

async function fetchKarirCom(slug: string, company: string, origin: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText(origin);
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<li\b[^>]*class=["'][^"']*b-property-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = m[1];
    const linkM = /<h2[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block);
    const href = linkM ? tagAttr(linkM[1], "href") : undefined;
    const url = href ? resolveUrl(href, origin) : undefined;
    const title = linkM ? htmlToText(linkM[2]) : "";
    if (!url || !title) continue;
    const id = /\/opportunities\/([^/?#]+)/i.exec(url)?.[1] ?? hashId(url);
    const location = htmlToText(/b-property-item__ico-detail["'][^>]*>([\s\S]*?)<\/span>/i.exec(block)?.[1] ?? "") || "Indonesia";
    out.push(makeJob(slug, id, {
      company, title, location,
      description: `${title} at ${company} (${location}).`,
      descriptionComplete: false, url, applyUrl: url,
      employmentType: /intern/i.test(title) ? "Internship" : undefined,
    }));
  }
  return out;
}

async function fetchTrakstar(slug: string, company: string, origin: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText(`${origin}/jobs`);
  const chunks = html.split(/class=["'][^"']*js-careers-page-job-list-item/i).slice(1);
  return chunks.flatMap(block => {
    const aTag = /<a\b[^>]*>/i.exec(block)?.[0] ?? block;
    const href = tagAttr(aTag, "href") ?? /href=["']([^"']*\/jobs\/[^"']+)["']/i.exec(block)?.[1];
    const url = href ? resolveUrl(href, origin) : undefined;
    const title = htmlToText(/js-job-list-opening-name[^>]*>([\s\S]*?)<\/h\d>/i.exec(block)?.[1] ?? "");
    if (!url || !title) return [];
    const id = /\/jobs\/([^/?#]+)/.exec(url)?.[1] ?? hashId(url);
    const location = htmlToText(/js-job-list-opening-loc[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? "").replace(/\s+/g, " ").trim() || "Indonesia";
    return [makeJob(slug, id, {
      company, title, location,
      description: `${title} at ${company} (${location}).`,
      descriptionComplete: false, url, applyUrl: url,
    })];
  });
}

async function fetchJazzHr(slug: string, company: string, origin: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText(`${origin}/apply`);
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<li\b[^>]*class=["'][^"']*list-group-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    const link = /list-group-item-heading[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(m[1]);
    const href = link ? tagAttr(link[1], "href") : undefined;
    const url = href ? resolveUrl(href, origin) : undefined;
    const title = link ? htmlToText(link[2]) : "";
    if (!url || !title) continue;
    const id = /\/apply\/([^/?#]+)/i.exec(url)?.[1] ?? hashId(url);
    const location = htmlToText(/list-group-item-text[\s\S]*?<li[^>]*>([\s\S]*?)<\/li>/i.exec(m[1])?.[1] ?? "") || "Jakarta, Indonesia";
    out.push(makeJob(slug, id, {
      company, title, location,
      description: `${title} at ${company} (${location}).`,
      descriptionComplete: false, url, applyUrl: url,
    }));
  }
  return out;
}

// ---------------- Custom HTML portals ----------------

async function fetchBca(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://karir.bca.co.id/candidate/id/career");
  const cards = html.split(/class=["'][^"']*shadow-card/i).slice(1);
  return cards.flatMap(card => {
    const href = /href=["'](\/candidate\/id\/career\/[^"']+)["']/i.exec(card)?.[1];
    const url = href ? resolveUrl(href, "https://karir.bca.co.id") : undefined;
    const title = htmlToText(/<p[^>]*opensans-bold[^>]*>([\s\S]*?)<\/p>/i.exec(card)?.[1] ?? "");
    if (!url || !title) return [];
    const id = href!.split("/").filter(Boolean).pop()!;
    return [makeJob(slug, id, {
      company: "BCA",
      title, location: "Indonesia",
      description: `${title} at Bank Central Asia (BCA).`,
      descriptionComplete: false, url, applyUrl: url, language: "id",
    })];
  });
}

async function fetchDjarum(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (let page = 1; page <= 4; page++) {
    let html: string;
    try {
      html = await fetchPageText(`https://career.djarum.co.id/jobs?page=${page}`);
    } catch (e) {
      if (page > 1 && e instanceof NotFoundError) break;
      throw e;
    }
    let found = 0;
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const attrs = m[1];
      const cls = tagAttr(attrs, "class") ?? "";
      const href = tagAttr(attrs, "href") ?? "";
      if (!/\brow\b/.test(cls) || !/\bresult\b/.test(cls) || !/\/jobs\/([^/"']+)\/show/i.test(href)) continue;
      const url = resolveUrl(href, "https://career.djarum.co.id");
      const id = /\/jobs\/([^/"']+)\/show/i.exec(href)?.[1];
      const title = htmlToText(/<h5[^>]*>([\s\S]*?)<\/h5>/i.exec(m[2])?.[1] ?? "");
      if (!url || !id || !title) continue;
      found++;
      const level = /Level\s*:\s*([^<\n]+)/i.exec(m[2])?.[1]?.trim();
      byId.set(id, makeJob(slug, id, {
        company: "Djarum",
        title, location: "Indonesia",
        description: `${title}${level ? ` — ${level}` : ""} at PT Djarum.`,
        descriptionComplete: false, url, applyUrl: url,
        employmentType: level || undefined,
      }));
    }
    if (!found) break;
    if (page === 4) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchPolytron(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://karir.polytron.co.id/");
  const jobArea = html.split(/id=["']job-list["']/i)[1]?.split(/<\/section>|<footer\b/i)[0] ?? html;
  const cards = jobArea.split(/class=["'][^"']*\bsm-margin\b/i).slice(1);
  return cards.flatMap(card => {
    const title = htmlToText(/id=["']title["'][^>]*>([\s\S]*?)<\/div>/i.exec(card)?.[1] ?? "");
    const href = /<a\b[^>]*href=["']([^"']*Karir_detil[^"']*|[^"']+)["'][^>]*>/i.exec(card)?.[1] ?? "";
    const url = resolveUrl(href, "https://karir.polytron.co.id");
    if (!title || !url) return [];
    const desc = htmlToText(/id=["']description-font["'][^>]*>([\s\S]*?)<\/div>/i.exec(card)?.[1] ?? "");
    const id = hashId(url);
    return [makeJob(slug, id, {
      company: "Polytron",
      title, location: "Indonesia",
      description: desc || title,
      descriptionComplete: desc.length > 0 && desc.length <= LIST_CHARS,
      url, applyUrl: url,
    })];
  });
}

async function fetchStockbit(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://careers.stockbit.com/jobs");
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = tagAttr(m[1], "href") ?? "";
    if (!href.startsWith("/jobs/")) continue;
    const url = resolveUrl(href, "https://careers.stockbit.com");
    const id = href.replace(/^\/jobs\//, "").split(/[/?#]/)[0];
    const card = m[2];
    if (!url || !id || !card.includes("jobs-card")) continue;
    const rawHeading = htmlToText(/class=["'][^"']*jobs-card["'][^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i.exec(card)?.[1] ?? "");
    const title = rawHeading.replace(/\s*-\s*Jakarta\s*$/i, "").trim();
    if (!title) continue;
    const vals = [...card.matchAll(/jobs-card__body--desc[^>]*>[\s\S]*?<p[^>]*>[^<]*<\/p>\s*<p[^>]*>([\s\S]*?)<\/p>/gi)].map(x => htmlToText(x[1]));
    const department = vals[0] || undefined;
    const employmentType = vals[1] || undefined;
    out.push(makeJob(slug, id, {
      company: "Stockbit / Bibit",
      title, location: /jakarta/i.test(rawHeading) ? "Jakarta, Indonesia" : "Indonesia",
      description: `${title}${department ? ` — ${department}` : ""}.`,
      descriptionComplete: false, url, applyUrl: url, department, employmentType,
    }));
  }
  return out;
}

async function fetchVidio(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://careers.vidio.com/careers");
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const cls = tagAttr(m[1], "class") ?? "";
    if (!/\bb-job\b/.test(cls)) continue;
    const href = tagAttr(m[1], "href") ?? "";
    const url = resolveUrl(href, "https://careers.vidio.com");
    const title = htmlToText(/b-job__name[^>]*>([\s\S]*?)<\/div>/i.exec(m[2])?.[1] ?? "");
    if (!url || !title) continue;
    const location = htmlToText(/b-job__location[^>]*>([\s\S]*?)<\/div>/i.exec(m[2])?.[1] ?? "") || "Jakarta, Indonesia";
    const department = htmlToText(/b-job__department[^>]*>([\s\S]*?)<\/div>/i.exec(m[2])?.[1] ?? "") || undefined;
    const id = /\/careers\/([^/?#]+)/.exec(url)?.[1] ?? hashId(url);
    out.push(makeJob(slug, id, {
      company: "Vidio",
      title, location,
      description: `${title}${department ? ` (${department})` : ""} at Vidio.`,
      descriptionComplete: false, url, applyUrl: url, department,
    }));
  }
  return out;
}

async function fetchHaritaNickel(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://careers.haritanickel.com/");
  const cards = html.split(/class=["'][^"']*\bjob-box(?=["'\s])/i).slice(1);
  return cards.flatMap(card => {
    const title = htmlToText(/card-title[^>]*>([\s\S]*?)<\/h\d>/i.exec(card)?.[1] ?? "");
    const url = resolveUrl(/href=["']([^"']*\/jobs\/job-detail\/[^"'?#]+)["']/i.exec(card)?.[1] ?? "", "https://careers.haritanickel.com");
    const id = /\/jobs\/job-detail\/([^/?#]+)/i.exec(url ?? "")?.[1];
    if (!title || !url || !id) return [];
    const locs = [...card.matchAll(/job-location[^>]*>([\s\S]*?)<\/div>/gi)].map(x => htmlToText(x[1])).filter(Boolean);
    const department = locs.length > 1 ? locs[0] : undefined;
    const location = locs.at(-1) || "Indonesia";
    return [makeJob(slug, id, {
      company: "Harita Nickel",
      title, location,
      description: `${title} at Harita Nickel (${location}).`,
      descriptionComplete: false, url, applyUrl: url, department,
    })];
  });
}

async function fetchBankSinarmas(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://www.banksinarmas.com/id/karir/lowongan");
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = tagAttr(m[1], "href") ?? "";
    const id = /\/lowongan\/detail\/([^"'/?#]+)/i.exec(href)?.[1];
    const url = id ? resolveUrl(href, "https://www.banksinarmas.com") : undefined;
    const title = htmlToText(/spanposisi[^>]*>([\s\S]*?)<\/span>/i.exec(m[2])?.[1] ?? "");
    if (!url || !id || !title) continue;
    const desc = htmlToText(/spanposisidetail[^>]*>([\s\S]*?)<\/div>/i.exec(m[2])?.[1] ?? "");
    const exp = /Expired\s*:\s*(\d{4}-\d{2}-\d{2})/i.exec(m[2])?.[1];
    out.push(makeJob(slug, id, {
      company: "Bank Sinarmas",
      title, location: "Indonesia",
      description: desc || title,
      descriptionComplete: false, url, applyUrl: url,
      validThrough: parseIdDate(exp), language: "id",
    }));
  }
  return out;
}

async function fetchCitibankId(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://jobs.citi.com/search-jobs/Indonesia/287/2/1643084/-5/120/50/2");
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<li\b[^>]*class=["'][^"']*sr-job-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    let url: string | undefined;
    let title = "";
    let dataId: string | undefined;
    for (const a of m[1].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const cls = tagAttr(a[1], "class") ?? "";
      if (!/sr-job-item__link/i.test(cls)) continue;
      url = resolveUrl(tagAttr(a[1], "href") ?? "", "https://jobs.citi.com");
      title = htmlToText(a[2]);
      dataId = tagAttr(a[1], "data-job-id");
      break;
    }
    if (!url || !title) continue;
    const id = dataId ?? hashId(url);
    const location = htmlToText(/sr-job-location[^>]*>([\s\S]*?)<\/span>/i.exec(m[1])?.[1] ?? "") || "Indonesia";
    out.push(makeJob(slug, id, {
      company: "Citibank Indonesia",
      title, location,
      description: `${title} at Citibank Indonesia (${location}).`,
      descriptionComplete: false, url, applyUrl: url,
    }));
  }
  return out;
}

async function fetchErajaya(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://career.erajaya.com/main/jobs");
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (const push of html.matchAll(/self\.__next_f\.push\(\[\s*1\s*,\s*"([\s\S]*?)"\s*\]\)/g)) {
    if (!push[1].includes("jobVacancyData")) continue;
    const unescaped = unescapeNextChunk(push[1]);
    const rawObj = extractBalanced(unescaped, '"jobVacancyData":', "{", "}");
    if (!rawObj) continue;
    const parsed = JSON.parse(rawObj);
    const total = Number(parsed?.total?.[0]?.total ?? 0);
    const rows = expectArray<any>(parsed?.data);
    for (const r of rows) {
      const id = str(r?.id).trim();
      const title = decodeEntities(str(r?.job_title_aliases || r?.title)).trim();
      if (!id || !title) continue;
      const location = decodeEntities(str(r?.locationName)).trim() || "Jakarta, Indonesia";
      const url = `https://career.erajaya.com/main/jobs/${encodeURIComponent(id)}`;
      byId.set(id, makeJob(slug, id, {
        company: "Erajaya",
        title, location,
        description: `${title} — ${str(r?.name) || "Corporate"} (${location}).`,
        descriptionComplete: false, url, applyUrl: url,
        department: nonempty(r?.name) || undefined,
        employmentType: nonempty(r?.position_level) || undefined,
        postedAt: parseIdDate(str(r?.published_date).replace(/^\$D/, "")),
      }));
    }
    if (total > rows.length) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchLokrMagang(slug: string): Promise<NormalizedJob[]> {
  const byId = new Map<string, NormalizedJob>();
  let truncated = false;
  for (let page = 1; page <= 3; page++) {
    let html: string;
    try {
      html = await fetchPageText(page === 1 ? "https://lokr.id/magang" : `https://lokr.id/magang?halaman=${page}`);
    } catch (e) {
      if (page > 1 && e instanceof NotFoundError) break;
      throw e;
    }
    let found = 0;
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = tagAttr(m[1], "href") ?? "";
      if (!href.startsWith("/job-opening/")) continue;
      const url = resolveUrl(href, "https://lokr.id");
      const title = htmlToText(/<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(m[2])?.[1] ?? "");
      if (!url || !title) continue;
      found++;
      const ps = [...m[2].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(x => htmlToText(x[1])).filter(Boolean);
      const parts = (ps[0] ?? "").split(/\s*·\s*/).filter(Boolean);
      const company = parts[0] || "Lokr Partner";
      const location = parts[2] || parts[1] || "Indonesia";
      const slugPart = href.replace(/^\/job-opening\//, "").replace(/[/?#].*$/, "");
      const id = slugPart ? hashId(slugPart) : hashId(url);
      byId.set(id, makeJob(slug, id, {
        company, title, location,
        description: `${title} at ${company} (${parts.join(" · ") || location}).`,
        descriptionComplete: false, url, applyUrl: url,
        employmentType: "Internship",
        postedAt: parseIdDate(ps[1]),
        language: "id",
      }));
    }
    if (!found) break;
    if (page === 3) truncated = true;
  }
  const out = [...byId.values()];
  return truncated ? markTruncated(out) : out;
}

async function fetchMagangDpr(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://magang.dpr.go.id/lowongan-khusus?q=&per_page=48");
  const cards = html.split(/class=["'][^"']*lowongan-card\b/i).slice(1);
  return cards.flatMap(card => {
    const company = htmlToText(/lowongan-company[^>]*>([\s\S]*?)<\/p>/i.exec(card)?.[1] ?? "") || "Setjen DPR RI";
    const title = htmlToText(/lowongan-title[^>]*>([\s\S]*?)<\/h\d>/i.exec(card)?.[1] ?? "");
    const url = resolveUrl(/href=["']([^"']*(?:register\?lowongan=|lowongan)[^"']*)["']/i.exec(card)?.[1] ?? "", "https://magang.dpr.go.id");
    if (!title || !url) return [];
    const id = /lowongan=(\d+)/.exec(url)?.[1] ?? hashId(url);
    const deadlineRaw = /Batas Akhir[\s\S]*?<strong>([\s\S]*?)<\/strong>/i.exec(card)?.[1];
    return [makeJob(slug, id, {
      company, title, location: "Jakarta, Indonesia",
      description: `${title} — ${company} (Program Magang DPR RI).`,
      descriptionComplete: false, url, applyUrl: url,
      employmentType: "Internship",
      validThrough: parseIdDate(htmlToText(deadlineRaw ?? "")),
      language: "id",
    })];
  });
}

async function fetchItsCareer(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://careers.its.ac.id/lowongan");
  const cards = html.split(/class=["'][^"']*job-block\b/i).slice(1);
  return cards.flatMap(card => {
    const link = /<h4[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(card);
    const href = link ? tagAttr(link[1], "href") : undefined;
    const id = href ? /\/lowongan\/([^"'/?#]+)/.exec(href)?.[1] : undefined;
    const url = href && id ? resolveUrl(href, "https://careers.its.ac.id") : undefined;
    const title = link ? htmlToText(link[2]) : "";
    if (!url || !id || !title) return [];
    const company = htmlToText(/\/perusahaan\/[^>]*>([\s\S]*?)<\/a>/i.exec(card)?.[1] ?? "") || "ITS Career Partner";
    const loc = htmlToText(/title=["']Lokasi:?["'][^>]*>([\s\S]*?)<\/li>/i.exec(card)?.[1] ?? "") || "Indonesia";
    const dept = htmlToText(/title=["']Kategori["'][^>]*>([\s\S]*?)<\/li>/i.exec(card)?.[1] ?? "") || undefined;
    const deadline = htmlToText(/title=["']Deadline["'][^>]*>([\s\S]*?)<\/li>/i.exec(card)?.[1] ?? "");
    return [makeJob(slug, id, {
      company, title, location: loc,
      description: `${title} at ${company}${dept ? ` (${dept})` : ""}.`,
      descriptionComplete: false, url, applyUrl: url, department: dept,
      validThrough: parseIdDate(deadline),
    })];
  });
}

async function fetchBinusCareer(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://binuscareer.com/job/");
  const out: NormalizedJob[] = [];
  for (const m of html.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/gi)) {
    const cls = tagAttr(m[1], "class") ?? "";
    const rawId = tagAttr(m[1], "id") ?? "";
    if (!/\bjob\b/.test(cls) || !rawId) continue;
    const id = rawId.replace(/^job-/, "");
    const title = htmlToText(/job-title[^>]*>([\s\S]*?)<\/h\d>/i.exec(m[2])?.[1] ?? "");
    let href: string | undefined;
    for (const a of m[2].matchAll(/<a\b([^>]*)>/gi)) {
      if (/\bjob-permalink\b/i.test(tagAttr(a[1], "class") ?? "")) {
        href = tagAttr(a[1], "href");
        break;
      }
    }
    const url = href ? resolveUrl(href, "https://binuscareer.com") : undefined;
    if (!id || !title || !url) continue;
    const loc = htmlToText(/job-location[^>]*>([\s\S]*?)<\/span>/i.exec(m[2])?.[1] ?? "") || "Indonesia";
    const metaDates = [...m[2].matchAll(/(\d{2}\/\d{2}\/\d{4})/g)].map(d => d[1]);
    out.push(makeJob(slug, id, {
      company: "BINUS Career Partner",
      title, location: loc,
      description: `${title} (${loc}) — via BINUS Career.`,
      descriptionComplete: false, url, applyUrl: url,
      postedAt: parseIdDate(metaDates[0]), validThrough: parseIdDate(metaDates[1]),
    }));
  }
  return out;
}

async function fetchAseanSecretariat(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://careers.asean.org/");
  const table = /<table[^>]*table-striped[\s\S]*?<\/table>/i.exec(html)?.[0] ?? "";
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(table)?.[1] ?? table;
  const out: NormalizedJob[] = [];
  for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const tds = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c => c[1]);
    if (tds.length < 5) continue;
    const ref = htmlToText(tds[0]);
    const title = htmlToText(tds[1]);
    const desc = htmlToText(tds[2]);
    const href = /href=["']([^"']+)["']/i.exec(tds.at(-1) ?? "")?.[1];
    const url = href ? resolveUrl(href, "https://careers.asean.org") : undefined;
    if (!title) continue;
    const resolvedUrl = url ?? "https://careers.asean.org/";
    const id = ref || hashId(title);
    out.push(makeJob(slug, id, {
      company: "ASEAN Secretariat",
      title, location: "Jakarta, Indonesia",
      description: desc || title, descriptionComplete: !url,
      url: resolvedUrl, applyUrl: resolvedUrl,
      postedAt: parseIdDate(htmlToText(tds[3])), validThrough: parseIdDate(htmlToText(tds[4])),
    }));
  }
  return out;
}

async function fetchCsisId(slug: string): Promise<NormalizedJob[]> {
  const html = await fetchPageText("https://www.csis.or.id/careers/");
  const tabSlice = html.split(/<div\b[^>]*id=["']internship["'][^>]*>/i)[1]?.split(/<div\b[^>]*class=["'][^"']*tab-pane/i)[0] ?? "";
  const table = /<table\b[\s\S]*?<\/table>/i.exec(tabSlice)?.[0] ?? "";
  const out: NormalizedJob[] = [];
  for (const h of table.matchAll(/<h5[^>]*>([\s\S]*?)<\/h5>/gi)) {
    const title = htmlToText(h[1]);
    if (!title) continue;
    const id = hashId(title);
    out.push(makeJob(slug, id, {
      company: "CSIS Indonesia",
      title, location: "Jakarta, Indonesia",
      description: `${title} at Centre for Strategic and International Studies (CSIS) Indonesia.`,
      descriptionComplete: true, // index page owns no dedicated per-role URL
      url: "https://www.csis.or.id/careers/", applyUrl: "https://www.csis.or.id/careers/",
      employmentType: "Internship",
    }));
  }
  return out;
}

// ---------------- Allowlisted Origins + Registry ----------------

const PORTAL_ORIGINS: Record<string, readonly string[]> = {
  indofood: ["https://career.indofood.com"],
  orangtua: ["https://career.ot.id"],
  seabank: ["https://www.seabank.co.id"],
  sea: ["https://career.sea.com"],
  goto: ["https://jobs.lever.co", "https://jobs.eu.lever.co"],
  pamapersada: ["https://career.pamapersada.com"],
  "pertamina-patra": ["https://onefis.pertamina.com"],
  "toyota-astra": ["https://recruitment.toyota.astra.co.id"],
  "kantar-id": ["https://careers.kantar.com", "https://kantar.wd3.myworkdayjobs.com"],
  "bisnis-id": ["https://karier.bisnisindonesia.id"],
  "forvis-mazars-id": ["https://careers-asia.forvismazars.com"],
  ruangguru: ["https://career.ruangguru.com"],
  "cpi-id": ["https://www.climatepolicyinitiative.org"],
  "konservasi-id": ["https://konservasi-id.org"],
  "ugm-career": ["https://alumni.ugm.ac.id"],
  "undip-career": ["https://komunikasi.fisip.undip.ac.id"],
  "kemenkeu-magang": ["https://magang.kemenkeu.go.id"],
  ecc: ["https://opa.ecc.co.id"],
  eria: ["https://www.eria.org"],
  emtek: ["https://emtek.karir.com"],
  hanabank: ["https://hanabank.karir.com"],
  telkomsel: ["https://tsel.hire.trakstar.com"],
  populix: ["https://populix.applytojob.com"],
  bca: ["https://karir.bca.co.id"],
  djarum: ["https://career.djarum.co.id"],
  polytron: ["https://karir.polytron.co.id"],
  stockbit: ["https://careers.stockbit.com"],
  vidio: ["https://careers.vidio.com"],
  "harita-nickel": ["https://careers.haritanickel.com"],
  "bank-sinarmas": ["https://www.banksinarmas.com"],
  "citibank-id": ["https://jobs.citi.com"],
  erajaya: ["https://career.erajaya.com"],
  "lokr-magang": ["https://lokr.id"],
  "magang-dpr": ["https://magang.dpr.go.id"],
  "its-career": ["https://careers.its.ac.id"],
  "binus-career": ["https://binuscareer.com"],
  "asean-secretariat": ["https://careers.asean.org"],
  "csis-id": ["https://www.csis.or.id"],
};

const CUSTOM_PORTALS: Record<string, (slug: string) => Promise<NormalizedJob[]>> = {
  indofood: fetchIndofood,
  orangtua: fetchOrangTua,
  seabank: fetchSeaBank,
  sea: fetchSeaIndonesia,
  goto: fetchGoTo,
  pamapersada: fetchPamapersada,
  "pertamina-patra": fetchPertaminaPatra,
  "toyota-astra": fetchToyotaAstra,
  "kantar-id": fetchKantarId,
  "bisnis-id": fetchBisnisId,
  "forvis-mazars-id": fetchForvisMazars,
  ruangguru: fetchRuangguru,
  "cpi-id": slug => fetchWpRest(slug, {
    company: "Climate Policy Initiative Indonesia",
    endpoint: "https://www.climatepolicyinitiative.org/wp-json/wp/v2/cpi_jobs?per_page=20&page=1",
    defaultLocation: "Jakarta, Indonesia",
    idFilter: true,
  }),
  "konservasi-id": slug => fetchWpRest(slug, {
    company: "Konservasi Indonesia",
    endpoint: "https://konservasi-id.org/wp-json/wp/v2/posts?per_page=20&page=1&categories=5",
    defaultLocation: "Indonesia",
  }),
  "ugm-career": slug => fetchWpRest(slug, {
    company: "UGM Career",
    endpoint: "https://alumni.ugm.ac.id/wp-json/wp/v2/posts?categories=379&per_page=20&page=1",
    defaultLocation: "Indonesia",
    announcementPostCompanyAsTitle: true,
  }),
  "undip-career": slug => fetchWpRest(slug, {
    company: "Undip Career",
    endpoint: "https://komunikasi.fisip.undip.ac.id/v1/wp-json/wp/v2/posts?categories=334&per_page=20&page=1",
    defaultLocation: "Indonesia",
  }),
  "kemenkeu-magang": fetchKemenkeu,
  ecc: fetchEcc,
  eria: fetchEria,
  emtek: slug => fetchKarirCom(slug, "EMTEK", "https://emtek.karir.com"),
  hanabank: slug => fetchKarirCom(slug, "Bank KEB Hana Indonesia", "https://hanabank.karir.com"),
  telkomsel: slug => fetchTrakstar(slug, "Telkomsel", "https://tsel.hire.trakstar.com"),
  populix: slug => fetchJazzHr(slug, "Populix", "https://populix.applytojob.com"),
  bca: fetchBca,
  djarum: fetchDjarum,
  polytron: fetchPolytron,
  stockbit: fetchStockbit,
  vidio: fetchVidio,
  "harita-nickel": fetchHaritaNickel,
  "bank-sinarmas": fetchBankSinarmas,
  "citibank-id": fetchCitibankId,
  erajaya: fetchErajaya,
  "lokr-magang": fetchLokrMagang,
  "magang-dpr": fetchMagangDpr,
  "its-career": fetchItsCareer,
  "binus-career": fetchBinusCareer,
  "asean-secretariat": fetchAseanSecretariat,
  "csis-id": fetchCsisId,
};

export async function fetchBoard(slug: string): Promise<NormalizedJob[]> {
  const fetcher = CUSTOM_PORTALS[slug];
  if (!fetcher) throw new NotFoundError(`Unknown custom_id portal: ${slug}`);
  return fetcher(slug);
}

/** Validate url against the portal's origin allowlist (including redirects) and extract PostingDetails. */
export async function customIdPostingDetails(slug: string, rawUrl: string): Promise<PostingDetails | undefined> {
  const allowed = PORTAL_ORIGINS[slug];
  if (!allowed) throw new Error(`Unexpected custom_id portal: ${slug}`);
  const initial = resolveUrl(rawUrl, allowed[0], allowed);
  if (!initial) throw new Error(`Unexpected custom_id posting URL for ${slug}`);
  let target: string = initial;

  for (let hop = 0; hop < 3; hop++) {
    const res = await rawFetch(target, {
      headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const loc = res.headers.get("location");
      const next: string | undefined = loc ? resolveUrl(loc, target, allowed) : undefined;
      if (!next) throw new Error(`Unexpected custom_id redirect for ${slug}`);
      target = next;
      continue;
    }
    const html = await res.text();
    return parsePostingPage(html, () => /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? "");
  }
  throw new Error(`Too many redirects fetching custom_id posting for ${slug}`);
}
