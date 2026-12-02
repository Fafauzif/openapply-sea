/** Read the provider's public Pages Router JSON. DOM layout and localized markup are irrelevant. */
export function nextPageProps<T>(html: string, page: string): T {
  for (const script of html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)) {
    const attrs = script[1];
    if (!/\sid\s*=\s*["']__NEXT_DATA__["']/i.test(attrs) ||
        !/\stype\s*=\s*["']application\/json["']/i.test(attrs)) continue;
    const data = JSON.parse(script[2]);
    if (data?.page === page && data.props?.pageProps && typeof data.props.pageProps === "object") {
      return data.props.pageProps as T;
    }
    break;
  }
  throw new Error(`Unexpected ${page} public page data`);
}

export function portalPostingUrl(value: string, origin: string, path: RegExp): URL {
  const url = new URL(value, origin);
  if (url.origin !== origin || url.username || url.password || !path.test(url.pathname)) {
    throw new Error("Unexpected public posting URL");
  }
  return url;
}

export function workLocation(mode: "remote" | "hybrid" | "onsite", places: string[]): string {
  const location = [...new Set(places.filter(Boolean))].join("; ");
  if (mode === "remote" && !/^remote\b/i.test(location)) return ["Remote", location].filter(Boolean).join(" - ");
  if (mode === "hybrid") return [location, "Hybrid"].filter(Boolean).join(" · ");
  return location;
}
