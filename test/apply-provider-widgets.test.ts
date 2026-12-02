import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "oa-provider-widgets-"));
process.env.OPENAPPLY_HOME = home;
process.env.OPENAPPLY_HEADLESS = "1";
if (process.env.OPENAPPLY_TEST_BROWSER_PATH) process.env.OPENAPPLY_BROWSER_PATH = process.env.OPENAPPLY_TEST_BROWSER_PATH;

const db = await import("../src/db.js");
const { paths, packDir } = await import("../src/paths.js");
const engine = await import("../src/apply/engine.js");
const { closePage, openPage } = await import("../src/apply/browser.js");
const { adapterFor } = await import("../src/apply/detect.js");

const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
const providers = ["workable", "recruitee", "avature", "teamtailor"] as const;
type Provider = typeof providers[number];
const fixtures = new Map(providers.map(name => [
  `/${name}`, readFileSync(new URL(`./fixtures/ats/${name}-hosted.html`, import.meta.url), "utf8"),
]));
const opened = new Set<string>();
const requests: string[] = [];
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    requests.push(req.method ?? "");
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const page = fixtures.get(path);
    if (req.method !== "GET" || !page) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  writeFileSync(paths.profile, JSON.stringify({ firstName: "Test", lastName: "Candidate", email: "test@example.com" }));
});

afterEach(async () => {
  await Promise.all([...opened].map(closePage));
  opened.clear();
  delete process.env.OPENAPPLY_ADAPTER;
});

after(async () => {
  await engine.closeBrowser();
  await new Promise<void>(resolve => server?.close(() => resolve()));
  db.closeDb();
  rmSync(home, { recursive: true, force: true });
  assert.ok(requests.every(method => method === "GET"), "fixtures cannot perform a submission request");
});

function application(provider: Provider, variant = "normal"): string {
  process.env.OPENAPPLY_ADAPTER = provider;
  const id = `${provider}:example:${variant}`;
  const url = `${base}/${provider}${variant === "normal" ? "" : `?${variant}=1`}`;
  db.upsertJobs([{
    id, ats: provider, boardSlug: "example", company: "Fixture Company", title: `Fixture ${provider} ${variant}`,
    location: "Jakarta, Indonesia", remote: false, description: "Synthetic local role.", url, applyUrl: url,
  }]);
  opened.add(id);
  const dir = packDir(id);
  const resumePdf = join(dir, "tailored-fixture.pdf");
  writeFileSync(resumePdf, PDF);
  writeFileSync(join(dir, "pack.json"), JSON.stringify({
    jobId: id, resumePdf, answers: {}, warnings: [], createdAt: "2026-01-01T00:00:00.000Z",
    resume: { name: "Test Candidate", contact: {}, education: [], experience: [] },
  }));
  return id;
}

async function fillToReview(jobId: string, answers: Record<string, string>, heading: string) {
  const filled = await engine.fillForm(jobId, answers);
  const page = openPage(jobId)!;
  assert.equal(filled.status, "filled", filled.message ?? JSON.stringify(filled.skipped));
  assert.equal(await page.getByRole("heading", { name: heading, exact: true }).count(), 1);
  assert.deepEqual(filled.blanks, []);
  assert.deepEqual(filled.failed, []);
  assert.match(filled.confirmationCode, /^[A-Z2-9]{6}$/);
  assert.equal(await page.evaluate("window.fixtureSubmitted"), false);
  return page;
}

const training = {
  "Have you completed a training course?": "Yes",
  "Describe a training activity and what you learned": "I completed a sample course in workshop planning.",
};

test("Provider adapters dispatch on explicit hosted domains", () => {
  delete process.env.OPENAPPLY_ADAPTER;
  assert.equal(adapterFor("https://apply.workable.com/j/example/apply"), "workable");
  assert.equal(adapterFor("https://example.recruitee.com/o/role/apply"), "recruitee");
  assert.equal(adapterFor("https://example.avature.net/careers/JobDetail/role/123"), "avature");
  assert.equal(adapterFor("https://example.teamtailor.com/jobs/123-role"), "teamtailor");
  assert.equal(adapterFor("https://apply.workable.com.example.org/j/example/apply"), "generic");
});

test("Workable fills a same-step follow-up and retains the tailored upload at review", async () => {
  const id = application("workable");
  const initial = await engine.inspectForm(id);
  assert.equal(initial.adapter, "workable");
  assert.ok(initial.fields.some(field => field.label === "Upload Resume"));
  assert.ok(!initial.fields.some(field => field.label === "Describe a training activity and what you learned"));
  const page = await fillToReview(id, training, "Review application");
  assert.equal(await page.locator("#training").inputValue(), training["Describe a training activity and what you learned"]);
  assert.equal(await page.locator("#review-resume").textContent(), "tailored-fixture.pdf");
  assert.equal(await page.locator("#resume").evaluate(el => (el as HTMLInputElement).files?.[0]?.text()), PDF);
});

test("Workable holds the review ticket when the application clears the selected file", async () => {
  const id = application("workable", "drop");
  await engine.inspectForm(id);
  const filled = await engine.fillForm(id, training);
  assert.equal(filled.status, "needs_human", JSON.stringify(filled));
  assert.ok(filled.failed.includes("Upload Resume"));
  assert.equal(filled.confirmationCode, "");
  assert.equal(engine.canSubmit(id), false);
  const page = openPage(id)!;
  assert.equal(await page.locator("#upload-status").textContent(), "tailored-fixture.pdf");
  assert.equal(await page.locator("#resume").evaluate(el => (el as HTMLInputElement).files?.length), 0);
  assert.equal(await page.evaluate("window.fixtureAdvanced || window.fixtureSubmitted"), false);
});

test("Recruitee selects the Indonesian calling code, graduation month and year, and all requested checkboxes", async () => {
  const id = application("recruitee");
  const initial = await engine.inspectForm(id);
  assert.equal(initial.adapter, "recruitee");
  assert.deepEqual(initial.fields.find(field => field.label === "Graduation month")?.options, ["July", "August", "September"]);
  const page = await fillToReview(id, {
    "Phone country code": "Indonesia (+62)", "Graduation month": "August", "Graduation year": "2028",
    "Which teams interest you?": "Marketing; Sustainability",
  }, "Application summary");
  assert.equal(await page.locator("#code").inputValue(), "ind");
  assert.equal(await page.locator("#month").inputValue(), "m08");
  assert.equal(await page.locator("#year").inputValue(), "y28");
  assert.deepEqual(await page.locator('input[name="tracks"]:checked').evaluateAll(items => items.map(input => (input as HTMLInputElement).value)), ["marketing", "sustainability"]);
});

test("Avature preserves GPA and scale and uses month-only graduation data in the date mask", async () => {
  const id = application("avature");
  const initial = await engine.inspectForm(id);
  assert.equal(initial.adapter, "avature");
  assert.equal(initial.fields.find(field => field.label === "Expected graduation date")?.datePrecision, "month");
  const page = await fillToReview(id, { GPA: "3.51", "GPA scale": "4.00", "Expected graduation date": "2028-08" }, "Review your application");
  assert.equal(await page.locator("#gpa").inputValue(), "3.51");
  assert.equal(await page.locator("#scale").inputValue(), "4.00");
  assert.equal(await page.locator("#grad").inputValue(), "08/2028");
});

const referralAndConsent = {
  "How did you hear about us?": "University careers fair",
  "I agree to the candidate privacy notice": "Yes",
};

test("Teamtailor chooses a stated referral and explicit consent while leaving the Connect form untouched", async () => {
  const id = application("teamtailor");
  const initial = await engine.inspectForm(id);
  assert.equal(initial.adapter, "teamtailor");
  assert.ok(!initial.fields.some(field => field.label === "Email address"));
  assert.equal(initial.fields.find(field => field.label === "I agree to the candidate privacy notice")?.suggested, undefined);
  const page = await fillToReview(id, referralAndConsent, "Review application");
  assert.equal(await page.locator("#community").inputValue(), "");
  assert.equal(await page.locator("#referral").inputValue(), "University careers fair");
  assert.equal(await page.locator("#consent").isChecked(), true);
});

test("Teamtailor leaves an unsupported required prompt empty and withholds approval", async () => {
  const id = application("teamtailor", "unknown");
  const initial = await engine.inspectForm(id);
  assert.ok(initial.missing.includes("Professional license number"));
  const filled = await engine.fillForm(id, referralAndConsent);
  assert.equal(filled.status, "needs_human");
  assert.ok(filled.blanks.includes("Professional license number"));
  assert.equal(engine.canSubmit(id), false);
  const page = openPage(id)!;
  assert.equal(await page.locator("#license").inputValue(), "");
  assert.equal(await page.evaluate("window.fixtureSubmitted"), false);
});
