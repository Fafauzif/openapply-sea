import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "oa-core-ats-"));
process.env.OPENAPPLY_HOME = home;
process.env.OPENAPPLY_HEADLESS = "1";
if (process.env.OPENAPPLY_TEST_BROWSER_PATH) process.env.OPENAPPLY_BROWSER_PATH = process.env.OPENAPPLY_TEST_BROWSER_PATH;

const db = await import("../src/db.js");
const { paths, packDir } = await import("../src/paths.js");
const engine = await import("../src/apply/engine.js");
const track = await import("../src/track.js");
const { browserContext, closePage, openPage } = await import("../src/apply/browser.js");

const providers = ["ashby", "lever", "greenhouse", "generic"] as const;
type Provider = typeof providers[number];
const fixtures = new Map(providers.map(ats => [`/${ats}`, readFileSync(new URL(`./fixtures/ats/core-${ats}-conditional.html`, import.meta.url))]));
const requests: string[] = [];
let server: Server;
let base: string;
let activeJob: string | undefined;
const networkFetch = globalThis.fetch;
const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";

before(async () => {
  server = createServer((req, res) => {
    requests.push(req.method ?? "");
    const fixture = fixtures.get(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    if (req.method !== "GET" || !fixture) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(fixture);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.origin !== base) throw new Error(`Fixture blocked a nonlocal request to ${url.origin}`);
    return networkFetch(input, init);
  };
  await (await browserContext()).route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === base ? route.continue() : route.abort();
  });
  writeFileSync(paths.profile, JSON.stringify({
    firstName: "Test", lastName: "Candidate", phone: "+62 812 3456 7890",
    education: [{ school: "Example University", endYear: 2028 }],
    savedAnswers: { "Expected Graduation Month": "August" },
  }));
});

afterEach(async () => {
  if (activeJob) {
    const page = openPage(activeJob);
    if (page) assert.equal(await page.evaluate("window.fixtureSubmits"), 0);
    await closePage(activeJob);
  }
  activeJob = undefined;
  delete process.env.OPENAPPLY_ADAPTER;
});

after(async () => {
  globalThis.fetch = networkFetch;
  await engine.closeBrowser();
  await new Promise<void>(resolve => server.close(() => resolve()));
  db.closeDb();
  rmSync(home, { recursive: true, force: true });
  assert.ok(requests.every(method => method === "GET"));
});

function application(provider: Provider, variant: string, query = "") {
  process.env.OPENAPPLY_ADAPTER = provider;
  const id = `${provider}:fixture:${variant}`;
  const url = `${base}/${provider}${query}`;
  db.upsertJobs([{
    id, ats: "other", boardSlug: "fixture", company: "Fixture Company", title: `Fixture ${provider} ${variant}`,
    location: "Jakarta, Indonesia", remote: false, description: "Synthetic local role.", url, applyUrl: url,
  }]);
  activeJob = id;
  const dir = packDir(id);
  const resumePdf = join(dir, "tailored-fixture.pdf");
  const pack = join(dir, "pack.json");
  writeFileSync(resumePdf, PDF);
  writeFileSync(pack, JSON.stringify({
    jobId: id, resumePdf, answers: {}, warnings: [], createdAt: "2026-01-01T00:00:00.000Z",
    resume: { name: "Test Candidate", contact: {}, education: [], experience: [] },
  }));
  return { id, pack, resumePdf };
}

async function review(id: string, answers: Record<string, string>) {
  const result = await engine.fillForm(id, answers);
  assert.equal(result.status, "filled", result.message);
  assert.deepEqual(result.blanks, [], JSON.stringify(result.skipped));
  assert.deepEqual(result.failed, [], JSON.stringify(result.skipped));
  assert.match(result.confirmationCode, /^[A-Z2-9]{6}$/);
  await assert.rejects(engine.submitForm(id), /no user approval/);
  return { result, page: openPage(id)! };
}

test("Ashby rescans a revealed follow-up, preserves the numeric answer identity and fills a precise month", async () => {
  const { id } = application("ashby", "follow-up");
  const initial = await engine.inspectForm(id);
  assert.ok(!initial.fields.some(f => f.label === "What was your contribution to the case?"));
  const field = initial.fields.find(f => f.label === "Portfolio summary")!;
  assert.equal(initial.fields.find(f => f.label === "Expected Graduation Date")?.suggested, "2028-08");
  const { page } = await review(id, {
    [field.key]: "Two fictional samples",
    "Have you completed a case competition?": "Yes",
    "What was your contribution to the case?": "I categorized the example responses.",
  });
  assert.equal(await page.locator("#case").inputValue(), "I categorized the example responses.");
  assert.equal(await page.locator("#graduation").inputValue(), "08/2028");
  assert.equal(await page.locator("#portfolio").inputValue(), "Two fictional samples");
});

test("Ashby leaves an implicit submit button labeled Yes untouched", async () => {
  const { id } = application("ashby", "implicit", "?implicit=1");
  const result = await engine.fillForm(id, { "Have you completed a case competition?": "Yes" });
  assert.ok(result.failed.includes("Have you completed a case competition?"));
  await assert.rejects(engine.submitForm(id, result.confirmationCode), /required fields could not be filled/);
});

const academics = { "Current GPA": "3.51", "GPA Scale": "4.00", "Which research methods have you used?": "Survey, Interview" };
test("Lever preserves GPA precision, exact selected methods, and the tailored file", async () => {
  const { id } = application("lever", "widgets");
  const { page } = await review(id, academics);
  assert.equal(await page.locator("#gpa").inputValue(), "3.51");
  assert.equal(await page.locator("#scale").inputValue(), "4.00");
  assert.deepEqual(await page.locator('input[name="method"]:checked').evaluateAll(inputs => inputs.map(el => (el as HTMLInputElement).value)), ["Survey", "Interview"]);
  assert.deepEqual(await page.locator('#resume').evaluate(el => {
    const file = (el as HTMLInputElement).files?.[0];
    return file && [file.name, file.size];
  }), ["tailored-fixture.pdf", Buffer.byteLength(PDF)]);
});

test("Lever blocks a discarded file even if the uploader caption still shows its name", async () => {
  const { id } = application("lever", "discard", "?discard=1");
  const result = await engine.fillForm(id, academics);
  const page = openPage(id)!;
  assert.equal(await page.locator("#filename").textContent(), "tailored-fixture.pdf");
  assert.ok(result.failed.includes("Resume/CV"));
  await assert.rejects(engine.submitForm(id, result.confirmationCode), /required fields could not be filled/);
});

const referral = { "How did you hear about this job?": "University career center" };
test("Greenhouse uses +62, a separate national number and exact selected referral without opting in", async () => {
  const { id } = application("greenhouse", "split-phone");
  const { page } = await review(id, referral);
  assert.equal(await page.locator("#country").inputValue(), "62");
  assert.equal(await page.locator("#national").inputValue(), "81234567890");
  assert.equal(await page.locator("#referral").getAttribute("aria-valuetext"), "University career center");
  assert.equal(await page.locator("#consent").isChecked(), false);
});

test("Greenhouse blocks unsourced preselected consent and honors a sourced opt-out", async () => {
  const { id } = application("greenhouse", "prechecked", "?prechecked=1");
  const pending = await engine.fillForm(id, referral);
  assert.ok(pending.failed.includes("I agree to receive recruiting marketing emails"));
  await assert.rejects(engine.submitForm(id, pending.confirmationCode), /could not be filled/);
  const { page, result } = await review(id, { ...referral, "I agree to receive recruiting marketing emails": "No" });
  assert.equal(await page.locator("#consent").isChecked(), false);
  await page.locator("#consent").check();
  await assert.rejects(engine.submitForm(id, result.confirmationCode), /current selection .* differs from your answer/);
});

test("Approval refuses changes to the reviewed URL, files, requirements, answers or destination", async () => {
  for (const variant of ["fragment", "pack", "attachment", "browser-file", "required", "value", "destination"] as const) {
    const app = application("lever", variant);
    const { page, result } = await review(app.id, academics);
    if (variant === "fragment") await page.evaluate(() => { location.hash = "different-step"; });
    if (variant === "pack") writeFileSync(app.pack, readFileSync(app.pack, "utf8") + "\n");
    if (variant === "attachment") writeFileSync(app.resumePdf, PDF.replace("1.4", "1.5"));
    if (variant === "browser-file") await page.locator("#resume").setInputFiles({
      name: "tailored-fixture.pdf", mimeType: "application/pdf", buffer: Buffer.from(PDF.replace("1.4", "1.5")),
    });
    if (variant === "required") await page.locator("form").evaluate(form => {
      const input = document.createElement("input");
      input.required = true;
      input.id = "late-required";
      form.prepend(input);
    });
    if (variant === "value") await page.locator("#gpa").fill("3.72");
    if (variant === "destination") await page.locator("form").evaluate(form => { form.action = "/unexpected-destination"; });
    const error = {
      fragment: /page moved/, pack: /pack or selected attachment changed/,
      attachment: /pack or selected attachment changed/, "browser-file": /missing or has an invalid value for Resume\/CV/,
      required: /application step changed/,
      value: /application answers or destination changed/, destination: /application answers or destination changed/,
    }[variant];
    await assert.rejects(engine.submitForm(app.id, result.confirmationCode), error);
    assert.equal(await page.evaluate("window.fixtureSubmits"), 0);
    await closePage(app.id);
  }
});

test("Raw approved status and a manual status round trip cannot replace a current approval", async () => {
  const { id } = application("lever", "raw-approval");
  const { page, result } = await review(id, academics);
  db.setApplication(id, { status: "approved" });
  await assert.rejects(engine.submitForm(id), /no user approval/);
  db.setApplication(id, { status: "filled" });
  assert.equal(track.approve(id, result.confirmationCode).status, "approved");
  await assert.rejects(engine.submitForm(id, "WRONG2"), /no user approval/);
  track.updateStatus(id, "drafted");
  track.updateStatus(id, "filled");
  assert.equal(engine.canSubmit(id), false);
  await assert.rejects(engine.submitForm(id, result.confirmationCode), /no filled form awaiting approval/);
  assert.equal(await page.evaluate("window.fixtureSubmits"), 0);
});

test("A generic form never binds a final control from a different form", async () => {
  const { id } = application("generic", "different-form");
  const result = await engine.fillForm(id);
  assert.equal(result.status, "needs_human");
  assert.equal(result.confirmationCode, "");
  assert.equal(engine.canSubmit(id), false);
  await assert.rejects(engine.submitForm(id, "STALE2"), /no filled form awaiting approval/);
});

test("Direct fillForm unwraps embedded #grnhse_iframe on ?gh_jid= wrapper even with a host header form", async () => {
  const embedUrl = "https://job-boards.greenhouse.io/embed/job_app?for=fixture&token=7061528";
  const hostUrl = `${base}/gh-host?gh_jid=7061528`;
  const id = "greenhouse:fixture:embed-fill";
  db.upsertJobs([{
    id, ats: "other", boardSlug: "fixture", company: "Fixture Embed", title: "Strategy Intern",
    location: "Jakarta, Indonesia", remote: false, description: "Embed role.", url: hostUrl, applyUrl: hostUrl,
  }]);
  activeJob = id;
  const dir = packDir(id);
  const resumePdf = join(dir, "tailored-fixture.pdf");
  writeFileSync(resumePdf, PDF);
  writeFileSync(join(dir, "pack.json"), JSON.stringify({
    jobId: id, resumePdf, answers: {}, warnings: [], createdAt: "2026-01-01T00:00:00.000Z",
    resume: { name: "Test Candidate", contact: {}, education: [], experience: [] },
  }));
  const ctx = await browserContext();
  await ctx.route(url => url.href.startsWith(hostUrl) || url.href === embedUrl, route => {
    if (route.request().url() === embedUrl) {
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<script>window.fixtureSubmits=0</script><form id="application-form" onsubmit="window.fixtureSubmits++;return false"><div class="field-wrapper"><label class="label" for="first_name">First Name</label><input id="first_name" type="text" required></div><button type="submit">Submit application</button></form>',
      });
    }
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<header><form><input type="search" placeholder="Search"></form></header><iframe id="grnhse_iframe" src="${embedUrl}" width="600" height="800"></iframe>`,
    });
  });
  try {
    const result = await engine.fillForm(id);
    assert.equal(result.status, "filled", result.message);
    assert.equal(result.url, embedUrl);
    assert.ok(result.filled.some(f => f.label === "First Name" && f.value === "Test"));
  } finally {
    await ctx.unroute(url => url.href.startsWith(hostUrl) || url.href === embedUrl);
  }
});

test("Direct fillForm on conditional non-wizard adapter reports DataDome interstitial with captchaDetected: true", async () => {
  const challengeUrl = `${base}/datadome-block`;
  const id = "greenhouse:fixture:datadome-block";
  process.env.OPENAPPLY_ADAPTER = "greenhouse";
  db.upsertJobs([{
    id, ats: "other", boardSlug: "fixture", company: "Fixture DataDome", title: "Marketing Intern",
    location: "Jakarta, Indonesia", remote: false, description: "Blocked role.", url: challengeUrl, applyUrl: challengeUrl,
  }]);
  activeJob = id;
  const dir = packDir(id);
  const resumePdf = join(dir, "tailored-fixture.pdf");
  writeFileSync(resumePdf, PDF);
  writeFileSync(join(dir, "pack.json"), JSON.stringify({
    jobId: id, resumePdf, answers: {}, warnings: [], createdAt: "2026-01-01T00:00:00.000Z",
    resume: { name: "Test Candidate", contact: {}, education: [], experience: [] },
  }));
  const ctx = await browserContext();
  await ctx.route(challengeUrl, route => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: '<script>window.fixtureSubmits=0</script><iframe style="width:400px;height:500px" src="https://geo.captcha-delivery.com/interstitial/?initialCid=test"></iframe>',
  }));
  await ctx.route("https://geo.captcha-delivery.com/**", route => route.fulfill({ contentType: "text/html", body: "<html><body>Verify</body></html>" }));
  try {
    const result = await engine.fillForm(id);
    assert.equal(result.status, "needs_human");
    assert.equal(result.captchaDetected, true);
    assert.match(result.message ?? "", /CAPTCHA/i);
  } finally {
    await ctx.unroute(challengeUrl);
    await ctx.unroute("https://geo.captcha-delivery.com/**");
  }
});
