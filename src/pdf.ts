import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { Browser } from "playwright";

let browser: Promise<Browser> | undefined;

async function getBrowser(): Promise<Browser> {
  if (!browser) {
    browser = import("playwright").then(pw => pw.chromium.launch({ headless: true }));
    browser.catch(() => { browser = undefined; });
  }
  const b = await browser;
  if (!b.isConnected()) { browser = undefined; return getBrowser(); }
  return b;
}

/** Render HTML to a Letter PDF at outPath. Returns the page count. */
export async function htmlToPdf(html: string, outPath: string): Promise<{ pages: number }> {
  const page = await (await getBrowser()).newPage();
  try {
    await page.setContent(html, { waitUntil: "load" });
    const buf = await page.pdf({ format: "Letter", printBackground: true, preferCSSPageSize: true });
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    return { pages: await countPages(buf) };
  } finally {
    await page.close();
  }
}

async function countPages(buf: Uint8Array): Promise<number> {
  const { getDocumentProxy } = await import("unpdf");
  return (await getDocumentProxy(new Uint8Array(buf))).numPages;
}

const TEX_ENGINES = ["tectonic", "pdflatex", "xelatex", "lualatex"];
const TEX_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/Library/TeX/texbin"];
const TECTONIC_TIMEOUT_MS = 180_000;
const LOCK_GRACE_MS = 5_000;
const runTex = promisify(execFile);

/** The TeX engine to build LaTeX with: OPENAPPLY_TEX (a path, or "off"), else tectonic or a TeX Live engine on PATH or in the usual install dirs. */
export function texEngine(): string | undefined {
  const env = process.env.OPENAPPLY_TEX;
  if (env) return env === "off" ? undefined : env;
  const dirs = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...TEX_DIRS];
  for (const engine of TEX_ENGINES) {
    const name = process.platform === "win32" ? `${engine}.exe` : engine;
    for (const dir of dirs) {
      const path = join(dir, name);
      if (existsSync(path)) return path;
    }
  }
  return undefined;
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

function processIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return errorCode(error) !== "ESRCH"; }
}

function removeCacheLock(lock: string, markers: string[]): void {
  for (const marker of markers) {
    try { unlinkSync(join(lock, marker)); }
    catch (error) { if (errorCode(error) !== "ENOENT") throw error; }
  }
  // A different caller can acquire the path as soon as it is empty. Never recursively remove it.
  try { rmdirSync(lock); }
  catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCode(error) ?? "")) throw error; }
}

function recoverCacheLock(lock: string): void {
  let entries: string[];
  try { entries = readdirSync(lock); }
  catch (error) { if (errorCode(error) === "ENOENT") return; throw error; }
  if (!entries.length) { removeCacheLock(lock, []); return; }
  const identity = entries.map(name => /^owner-(\d+)-([0-9a-f-]{36})$/.exec(name)).find(Boolean);
  if (!identity) return;
  const [owner, pid, token] = identity;
  if (processIsAlive(Number(pid))) return;
  const child = entries.find(name => name.startsWith("child-") && name.endsWith(`-${token}`));
  const deadline = entries.find(name => name.startsWith("starting-") && name.endsWith(`-${token}`));
  // The parent can disappear between starting a compiler and recording its PID.
  if (child ? processIsAlive(Number(child.split("-")[1]))
    : deadline && Date.now() < Number(deadline.split("-")[1])) return;
  removeCacheLock(lock, [child, deadline, owner].filter((name): name is string => !!name));
}

async function acquireCacheLock(cache: string, timeout: number) {
  mkdirSync(cache, { recursive: true });
  const lock = join(cache, ".openapply-tectonic-lock");
  const token = randomUUID();
  const owner = `owner-${process.pid}-${token}`;
  const candidate = mkdtempSync(join(cache, ".openapply-tectonic-owner-"));
  const until = performance.now() + timeout;
  try {
    writeFileSync(join(candidate, owner), "");
    for (;;) {
      try {
        // This publishes a non-empty directory and its unique owner together.
        renameSync(candidate, lock);
        return { lock, token, owner };
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(errorCode(error) ?? "")) throw error;
      }
      recoverCacheLock(lock);
      const remaining = until - performance.now();
      if (remaining <= 0) throw new Error(`timed out waiting for the shared Tectonic cache after ${timeout / 1000}s`);
      await sleep(Math.min(remaining, 80));
    }
  } finally { rmSync(candidate, { recursive: true, force: true }); }
}

async function tectonicCache(engine: string): Promise<{ path: string; env?: NodeJS.ProcessEnv }> {
  const configured = process.env.TECTONIC_CACHE_DIR;
  if (configured) {
    const path = resolve(configured);
    return { path, env: { ...process.env, TECTONIC_CACHE_DIR: path } };
  }
  const { stdout } = await runTex(engine, ["-X", "show", "user-cache-dir"], { timeout: 5_000 })
    .catch((error: { killed?: boolean; message: string }) => {
      throw new Error(error.killed ? "cache directory lookup timed out after 5s" : error.message);
    });
  const location = stdout.trim();
  if (!isAbsolute(location) || /[\r\n]/.test(location)) throw new Error("cannot find Tectonic's cache directory");
  // Tectonic reports the bundles directory. The format cache lives next to it.
  return { path: basename(location) === "bundles" ? dirname(location) : location };
}

async function compileTex(engine: string, dir: string, timeout: number, isTectonic: boolean) {
  if (!isTectonic) {
    return runTex(engine, ["-interaction=nonstopmode", "-halt-on-error", `-output-directory=${dir}`, "letter.tex"],
      { cwd: dir, timeout });
  }
  const cache = await tectonicCache(engine);
  const { lock, token, owner } = await acquireCacheLock(cache.path, timeout + LOCK_GRACE_MS);
  const starting = `starting-${Date.now() + timeout + LOCK_GRACE_MS}-${token}`;
  let child: string | undefined;
  try {
    writeFileSync(join(lock, starting), "");
    const compilation = runTex(engine, ["-X", "compile", "--outdir", dir, "letter.tex"], {
      cwd: dir, env: cache.env, timeout,
    });
    if (compilation.child.pid !== undefined) {
      child = `child-${compilation.child.pid}-${token}`;
      try { writeFileSync(join(lock, child), ""); }
      catch (error) {
        compilation.child.kill();
        await compilation.catch(() => {});
        throw error;
      }
    }
    return await compilation;
  } finally { removeCacheLock(lock, [child, starting, owner].filter((name): name is string => !!name)); }
}

/** Compile a LaTeX document in a throwaway directory and return the final PDF's page count. */
export async function texToPdf(tex: string, outPath: string, timeoutMs?: number): Promise<{ pages: number }> {
  const configured = texEngine();
  if (!configured) throw new Error("no TeX engine found; install tectonic");
  const engine = /[/\\]/.test(configured) ? resolve(configured) : configured;
  const isTectonic = basename(engine).toLowerCase().startsWith("tectonic");
  const timeout = timeoutMs ?? (isTectonic ? TECTONIC_TIMEOUT_MS : 60_000);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647 - LOCK_GRACE_MS) {
    throw new RangeError("TeX timeout must be a positive integer within the timer range");
  }
  const dir = mkdtempSync(join(tmpdir(), "openapply-tex-"));
  try {
    writeFileSync(join(dir, "letter.tex"), tex);
    const { stdout, stderr } = await compileTex(engine, dir, timeout, isTectonic).catch((e: { stdout?: string; stderr?: string; killed?: boolean; message: string }) => {
      const line = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.split("\n").find(l => /^(!|error:)/.test(l));
      throw new Error(`${basename(engine)} failed: ${e.killed ? `timed out after ${timeout / 1000}s` : (line ?? e.message).slice(0, 200)}`);
    });
    // XeTeX drops a glyph the font lacks with only a warning; refuse rather than ship a PDF with holes in it
    const lost = [...new Set([...`${stdout}\n${stderr}`.matchAll(/Missing character: There is no .*?\(U\+([0-9A-F]+)\)/g)].map(m => m[1]))];
    if (lost.length) throw new Error(`the font has no glyph for ${lost.map(h => `${String.fromCodePoint(parseInt(h, 16))} U+${h}`).join(", ")}`);
    const buf = readFileSync(join(dir, "letter.pdf"));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, buf);
    return { pages: await countPages(buf) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function closePdfBrowser(): Promise<void> {
  const b = browser;
  browser = undefined;
  if (b) await (await b).close().catch(() => {});
}
