import { decodeEntities } from "../text.js";

/** Read the small element-only vocabularies of the documented Teamtailor and Personio feeds. */
export function xmlFeed(xml: string, root: string): string {
  const input = xml.trim().replace(/^<\?xml[^?]*\?>\s*/i, "")
    .replace(/<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>/g, (_, text?: string) => (text ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"))
    .trim();
  if (/<!DOCTYPE/i.test(input)) throw new Error("Unexpected XML feed document type");
  if (!new RegExp(`^<${root}(?:\\s[^>]*?)?(?:/>|>[^]*</${root}>)$`).test(input)) {
    throw new Error(`Unexpected ${root} feed response`);
  }
  return input;
}

export function xmlEntries(xml: string, name: string): string[] {
  const tag = `(?:[\\w.-]+:)?${name}`;
  const opening = `(${tag})(?:\\s[^>]*?)?(?<!/)>`;
  const openCount = Array.from(xml.matchAll(new RegExp(`<${opening}`, "g"))).length;
  const closeCount = Array.from(xml.matchAll(new RegExp(`</${tag}\\s*>`, "g"))).length;
  const malformed = () => new Error(`Unbalanced <${name}> in XML feed`);
  if (openCount !== closeCount) throw malformed();
  const pattern = new RegExp(`<${opening}([^]*?)</\\1\\s*>`, "g");
  const entries = Array.from(xml.matchAll(pattern), match => match[2]);
  if (entries.length !== openCount) throw malformed();
  return entries;
}

export function xmlValue(xml: string, name: string): string {
  return decodeEntities((xmlEntries(xml, name)[0] ?? "").trim());
}
