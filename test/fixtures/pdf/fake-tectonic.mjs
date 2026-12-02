import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const cache = process.env.TECTONIC_CACHE_DIR || process.env.OPENAPPLY_TEST_TEX_CACHE;
if (!cache) throw new Error("Missing fake Tectonic cache");
const [, action] = args;
if (action === "show" && args[2] === "user-cache-dir") {
  process.stdout.write(join(cache, "bundles") + "\n");
} else if (action === "compile" && args[2] === "--outdir" && args[4] === "letter.tex") {
  const dir = args[3];
  const source = readFileSync(join(dir, "letter.tex"), "utf8");
  mkdirSync(cache, { recursive: true });
  const event = event => appendFileSync(join(cache, "events.jsonl"), JSON.stringify({ event, source, pid: process.pid }) + "\n");
  const format = join(cache, "texput.fmt");
  event("compile-start");
  if (!existsSync(format)) {
    const initializing = join(cache, "building-format");
    try { mkdirSync(initializing); }
    catch { console.error("error: cannot write format file texput.fmt"); process.exit(1); }
    event("cold-start");
    try {
      await sleep(Number(process.env.OPENAPPLY_TEST_TEX_DELAY || 300));
      writeFileSync(format, "initialized");
    } finally { rmSync(initializing, { recursive: true, force: true }); }
  }
  if (source === "intentionally fail") {
    console.error("error: fake compiler failed");
    process.exit(1);
  }
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n` +
    offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(join(dir, "letter.pdf"), pdf);
  event("compile-end");
} else {
  console.error("error: unexpected fake Tectonic arguments");
  process.exitCode = 1;
}
