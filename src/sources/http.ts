export const USER_AGENT = "OpenApply/0.1 (+https://github.com/nturl/openapply)";

export class NotFoundError extends Error {}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type JsonOptions = {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
  redirect?: RequestRedirect;
  dispatch?: (request: () => Promise<Response>) => Promise<Response>;
};

/** Fetch with a timeout, retries with backoff on 429/5xx/network errors, and NotFoundError on 404. */
export async function fetchWithRetry(
  url: string,
  opts: JsonOptions = {},
  defaultAccept = "application/json",
): Promise<Response> {
  const { timeoutMs = 20_000, retries = 2, headers = {}, body, rawBody, redirect, dispatch } = opts;
  const serialized = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let wait = 500 * 2 ** attempt;
    try {
      const request = () => fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: defaultAccept,
          ...(serialized === undefined ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
        ...(serialized === undefined ? {} : { method: "POST", body: serialized }),
        ...(redirect ? { redirect } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const res = await (dispatch ? dispatch(request) : request());
      if (!res.ok && !(redirect === "manual" && res.status >= 300 && res.status < 400)) {
        await res.body?.cancel().catch(() => {});
        if (res.status === 404) throw new NotFoundError(`404 ${url}`);
        if (res.status === 429 || res.status >= 500) {
          const ra = Number(res.headers.get("retry-after"));
          if (ra > 0) wait = Math.min(ra * 1000, 10_000);
          lastErr = new Error(`HTTP ${res.status} ${url}`);
        } else {
          throw new HttpError(`HTTP ${res.status} ${url}`, res.status);
        }
      } else {
        return res;
      }
    } catch (e) {
      if (e instanceof NotFoundError || e instanceof HttpError) throw e;
      lastErr = e;
    }
    if (attempt < retries) await sleep(wait);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** GET (or POST when body is given) JSON with retries and NotFoundError on 404. */
export async function getJson<T>(
  url: string,
  opts: JsonOptions = {},
): Promise<T> {
  const res = await fetchWithRetry(url, opts, "application/json");
  return (await res.json()) as T;
}

/** GET text/HTML with retries and NotFoundError on 404. */
export async function fetchText(
  url: string,
  opts: { timeoutMs?: number; retries?: number; headers?: Record<string, string> } = {},
): Promise<string> {
  const res = await fetchWithRetry(url, opts, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
  return await res.text();
}

/** A non-retryable HTTP failure (4xx other than 404/429). */
export class HttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** The array a board API must return; anything else is a broken response, not an empty board. */
export function expectArray<T = any>(v: unknown): T[] {
  if (!Array.isArray(v)) throw new Error("unexpected response shape");
  return v as T[];
}

/** Flag a fetched list as cut short (non-enumerable, so it never leaks into JSON); sync then skips closing jobs. */
export function markTruncated<T extends unknown[]>(list: T): T {
  Object.defineProperty(list, "truncated", { value: true, enumerable: false });
  return list;
}

export const isTruncated = (list: unknown[]): boolean => (list as { truncated?: boolean }).truncated === true;

/** Map items, skipping any that throw or return undefined, so one bad posting never sinks a board. */
export function mapSafe<I, O>(items: unknown, fn: (item: I) => O | undefined): O[] {
  if (!Array.isArray(items)) return [];
  const out: O[] = [];
  for (const it of items as I[]) {
    try { const v = fn(it); if (v !== undefined) out.push(v); } catch { /* garbage posting: skip */ }
  }
  return out;
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));

/** Trim a provider text field without coercing unexpected objects into strings. */
export const nonempty = (value: unknown): string => typeof value === "string" ? value.trim() : "";
