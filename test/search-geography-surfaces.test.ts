import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import "./offline.js";

const home = mkdtempSync(join(tmpdir(), "oa-search-geo-"));
process.env.OPENAPPLY_HOME = home;
const db = await import("../src/db.js");
const { saveProfile } = await import("../src/profile.js");
const { startServer } = await import("../src/server/http.js");
const { registerTools } = await import("../src/tools.js");

const rows = [
  { key: "jakarta", location: "Jakarta (Work from Office)", remote: false },
  { key: "regional", location: "Remote – APAC", remote: true },
  { key: "ambiguous", location: "Remote", remote: true },
  { key: "singapore-citizens", location: "Remote – APAC (Singapore Citizen Only)", remote: true },
  { key: "overseas", location: "Hybrid – Kuala Lumpur", remote: false },
] as const;
db.upsertJobs(rows.map(({ key, ...geo }) => ({
  ...geo, id: `fixture:geo:${key}`, ats: "other", boardSlug: "geo", company: "Search Fixture",
  title: "Geography Analyst Intern", description: "Synthetic eligibility fixture",
  url: `https://example.invalid/${key}`, applyUrl: `https://example.invalid/${key}`,
})));
saveProfile({ location: "Depok, Indonesia", targets: { excludeOverseasOnsite: true, remoteOk: true } });

const server = new McpServer({ name: "search fixture", version: "1" });
registerTools(server);
const client = new Client({ name: "local test client", version: "1" });
const [clientConnection, serverConnection] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(serverConnection), client.connect(clientConnection)]);
const dashboard = await startServer(0);
after(async () => {
  await Promise.all([client.close(), server.close(), dashboard.close()]);
  db.closeDb();
  rmSync(home, { recursive: true, force: true });
});

type SearchResult = { total: number; jobs: { id: string }[] };

async function searchMcp(args: Record<string, unknown>): Promise<SearchResult> {
  const response = await client.callTool({ name: "search_jobs", arguments: args });
  assert.equal(response.isError, undefined);
  const content = response.content as { text: string }[];
  return JSON.parse(content[0].text);
}

async function searchDashboard(params: string): Promise<SearchResult> {
  const response = await fetch(`${dashboard.url}/api/jobs?${params}`);
  assert.equal(response.status, 200);
  return response.json() as Promise<SearchResult>;
}

test("dashboard and MCP apply the same eligibility gate before counting and paging", async () => {
  for (const search of [
    (offset: number) => searchDashboard(`q=geography&limit=1&offset=${offset}`),
    (offset: number) => searchMcp({ query: "geography", limit: 1, offset }),
  ]) {
    const first = await search(0);
    const second = await search(1);
    assert.equal(first.total, 2);
    assert.equal(second.total, 2);
    assert.equal(first.jobs.length, 1);
    assert.equal(second.jobs.length, 1);
    assert.deepEqual(new Set([first.jobs[0].id, second.jobs[0].id]), new Set(["fixture:geo:jakarta", "fixture:geo:regional"]));
    assert.deepEqual(await search(2), { total: 2, jobs: [] });
  }
  assert.deepEqual(await searchDashboard("location=Kuala%20Lumpur"), { total: 0, jobs: [] });
  assert.deepEqual(await searchMcp({ location: "Kuala Lumpur" }), { total: 0, jobs: [] });
});

test("CLI search hides ineligible roles while the raw index preserves imported job records", () => {
  const result = execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "search", "Geography"], { encoding: "utf8" });
  assert.match(result, /^2 matches/m);
  assert.match(result, /fixture:geo:jakarta/);
  assert.match(result, /fixture:geo:regional/);
  assert.doesNotMatch(result, /fixture:geo:(ambiguous|singapore-citizens|overseas)/);
  assert.equal(db.searchJobs({ query: "Geography" }).total, rows.length);
});

test("a known overseas posting cannot start dashboard or MCP application work", async () => {
  const id = "fixture:geo:overseas";
  for (const action of ["draft", "why-us", "fill", "approve"]) {
    const response = await fetch(`${dashboard.url}/api/jobs/${encodeURIComponent(id)}/${action}`, {
      method: "POST", headers: { "content-type": "application/json", "x-openapply": "1" }, body: '{"force":true}',
    });
    assert.equal(response.status, 409, action);
    assert.match(await response.text(), /geography|Indonesia|overseas/i);
  }
  const result = await client.callTool({ name: "get_tailoring_brief", arguments: { job_id: id } });
  assert.equal(result.isError, true);
  assert.match((result.content as { text: string }[])[0].text, /geography|Indonesia|overseas/i);
  assert.equal(db.getApplication(id), undefined);
});
