import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const fixture = (name: string) => fileURLToPath(new URL(`fixtures/pdf/${name}`, import.meta.url));

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "oa-tectonic-shared-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function worker(cache: string, output: string, source: string, options: { cacheDefault?: boolean; relativeCache?: boolean; timeout?: number } = {}) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    OPENAPPLY_HOME: join(dirname(output), `worker-${randomUUID()}`),
    OPENAPPLY_TEX: join(dirname(output), "TECTONIC with spaces.exe"),
    OPENAPPLY_TEST_TEX_CACHE: cache,
  };
  if (options.cacheDefault) delete env.TECTONIC_CACHE_DIR;
  else env.TECTONIC_CACHE_DIR = options.relativeCache ? relative(process.cwd(), cache) : cache;
  const args = ["--import", "tsx", fixture("tectonic-cache-worker.mjs"), source, output];
  if (options.timeout !== undefined) args.push(String(options.timeout));
  return run(process.execPath, args, { env, timeout: 15_000 });
}

function events(cache: string): Array<{ event: string; source: string; pid: number }> {
  const path = join(cache, "events.jsonl");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}

function lockPath(cache: string): string { return join(cache, ".openapply-tectonic-lock"); }

async function retiredPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""]);
  const pid = child.pid!;
  await once(child, "exit");
  return pid;
}

test("independent Tectonic callers share one cold format initialization", { timeout: 20_000 }, async t => {
  const dir = scratch(t);
  const cache = join(dir, "shared cache");
  const callers = [
    worker(cache, join(dir, "cli.pdf"), "cli"),
    worker(cache, join(dir, "mcp.pdf"), "mcp", { cacheDefault: true }),
    worker(cache, join(dir, "tests.pdf"), "tests", { relativeCache: true }),
  ];
  const results = await Promise.all(callers);
  for (const data of results) assert.deepEqual(JSON.parse(data.stdout), { pages: 1 });
  const timeline = events(cache);
  assert.equal(timeline.filter(event => event.event === "cold-start").length, 1, JSON.stringify(timeline));
  assert.deepEqual(timeline.filter(entry => entry.event !== "cold-start").map(entry => entry.event),
    ["compile-start", "compile-end", "compile-start", "compile-end", "compile-start", "compile-end"]);
  assert.equal(existsSync(lockPath(cache)), false);
});

test("concurrent waiters reclaim an abandoned generation without removing each other's lock", { timeout: 20_000 }, async t => {
  const dir = scratch(t);
  const cache = join(dir, "cache");
  const path = lockPath(cache);
  const token = randomUUID();
  const pid = await retiredPid();
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, `owner-${pid}-${token}`), "");
  const results = await Promise.all([
    worker(cache, join(dir, "one.pdf"), "first"),
    worker(cache, join(dir, "two.pdf"), "second"),
  ]);
  assert.ok(results.every(result => JSON.parse(result.stdout).pages === 1));
  assert.equal(events(cache).filter(entry => entry.event === "cold-start").length, 1);
  assert.equal(existsSync(path), false);
});

test("a live compiler still owns its lock after the parent dies", { timeout: 20_000 }, async t => {
  const dir = scratch(t);
  const cache = join(dir, "cache");
  const path = lockPath(cache);
  const token = randomUUID();
  const pid = await retiredPid();
  const firstOutput = join(dir, "orphan");
  mkdirSync(path, { recursive: true });
  mkdirSync(firstOutput);
  writeFileSync(join(firstOutput, "letter.tex"), "orphan");
  writeFileSync(join(path, `owner-${pid}-${token}`), "");
  const compiler = run(process.execPath, [fixture("fake-tectonic.mjs"), "-X", "compile", "--outdir", firstOutput, "letter.tex"], {
    env: { ...process.env, TECTONIC_CACHE_DIR: cache, OPENAPPLY_TEST_TEX_DELAY: "900" },
    cwd: firstOutput,
    timeout: 10_000,
  });
  writeFileSync(join(path, `child-${compiler.child.pid}-${token}`), "");
  const following = worker(cache, join(dir, "follower.pdf"), "follower");
  await Promise.all([compiler, following]);
  const timeline = events(cache);
  assert.deepEqual(timeline.map(row => [row.source, row.event]), [
    ["orphan", "compile-start"], ["orphan", "cold-start"], ["orphan", "compile-end"],
    ["follower", "compile-start"], ["follower", "compile-end"],
  ]);
  assert.equal(existsSync(path), false);
});

test("cache waits are bounded and a failed compile releases only its own lock", { timeout: 20_000 }, async t => {
  const dir = scratch(t);
  const cache = join(dir, "cache");
  const path = lockPath(cache);
  const owner = join(path, `owner-${process.pid}-${randomUUID()}`);
  mkdirSync(path, { recursive: true });
  writeFileSync(owner, "");
  await assert.rejects(worker(cache, join(dir, "blocked.pdf"), "blocked", { timeout: 100 }),
    error => /timed out waiting for the shared Tectonic cache/.test((error as { stderr: string }).stderr));
  assert.ok(existsSync(owner), "an active generation was retained");
  rmSync(path, { recursive: true });
  await assert.rejects(worker(cache, join(dir, "failed.pdf"), "intentionally fail"),
    error => /fake compiler failed/.test((error as { stderr: string }).stderr));
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(join(dir, "failed.pdf")), false);
  assert.deepEqual(JSON.parse((await worker(cache, join(dir, "ok.pdf"), "recovery")).stdout), { pages: 1 });
});
