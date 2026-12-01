import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-workday-apply-"));
process.env.OPENAPPLY_HEADLESS = "1";
process.env.OPENAPPLY_ADAPTER = "workday";

const db = await import("../src/db.js");
const { paths, packDir } = await import("../src/paths.js");
const engine = await import("../src/apply/engine.js");
const { openPage } = await import("../src/apply/browser.js");
const { adapterFor, isQuickSubmitControl } = await import("../src/apply/detect.js");

const PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";

const LOGIN_HTML = `<!doctype html>
<html>
<head><title>Sign In - Workday</title></head>
<body>
  <main data-automation-id="authView">
    <h1>Sign In</h1>
    <form>
      <div>
        <label for="email">Email Address</label>
        <input id="email" type="email" name="email" />
      </div>
      <div>
        <label for="pw">Password</label>
        <input id="pw" type="password" name="password" />
      </div>
      <button type="submit" data-automation-id="signInSubmitButton">Sign In</button>
    </form>
  </main>
</body>
</html>`;

const APPLY_HTML = `<!doctype html>
<html>
<head><title>Application - Acme</title></head>
<body>
  <main data-automation-id="applyFlowPage">
    <h1>My Information</h1>
    <script>
      window.__submitted = false;
      window.__quickSubmitClicked = false;
    </script>
    <form onsubmit="event.preventDefault(); window.__submitted = true;">
      <div data-automation-id="formField-firstName">
        <label for="fn">First Name *</label>
        <input id="fn" type="text" required />
      </div>
      <div data-automation-id="formField-lastName">
        <label for="ln">Last Name *</label>
        <input id="ln" type="text" required />
      </div>
      <div data-automation-id="formField-email">
        <label for="em">Email *</label>
        <input id="em" type="email" required />
      </div>
      <div data-automation-id="formField-school">
        <label for="sch">School</label>
        <input id="sch" type="text" />
      </div>
      <div data-automation-id="formField-resume">
        <label for="cv">Resume/CV *</label>
        <input id="cv" type="file" required />
      </div>
      <button type="button" onclick="window.__quickSubmitClicked = true;">Lamar Cepat</button>
      <button type="submit" data-automation-id="bottom-navigation-next-button">Submit Application</button>
    </form>
  </main>
</body>
</html>`;

const LANDING_HTML = `<!doctype html>
<html>
<head><title>Job Details - Acme</title></head>
<body>
  <main>
    <h1>Product Intern</h1>
    <p>Join Acme in Jakarta.</p>
    <a href="/workday/login" data-automation-id="adventureButton">Apply</a>
  </main>
</body>
</html>`;

let server: Server;
let base = "";

before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (path === "/workday/job") return res.end(LANDING_HTML);
    if (path === "/workday/login") return res.end(LOGIN_HTML);
    if (path === "/workday/apply") return res.end(APPLY_HTML);
    res.end("<!doctype html><title>blank</title>");
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  writeFileSync(paths.profile, JSON.stringify({
    firstName: "Test",
    lastName: "Person",
    email: "test@example.com",
    phone: "+1 555 010 0000",
    education: [{ school: "Universitas Indonesia", degree: "Bachelor's Degree", discipline: "Computer Science", endYear: 2026 }],
  }));
  writeFileSync(paths.resume, JSON.stringify({
    name: "Test Person",
    contact: { email: "test@example.com" },
    education: [{ school: "Universitas Indonesia" }],
    experience: [{ company: "Example Corp", title: "Intern", bullets: [] }],
  }));

  const id = "workday:acme.wd1/AcmeCareers:PM_R1";
  db.upsertJobs([{
    id,
    ats: "workday",
    boardSlug: "acme.wd1/AcmeCareers",
    company: "Acme",
    title: "Product Intern",
    location: "Jakarta",
    remote: false,
    description: "Product intern role.",
    url: `${base}/workday/login`,
    applyUrl: `${base}/workday/login`,
  }]);
  const dir = packDir(id);
  writeFileSync(join(dir, "resume.pdf"), PDF);
  writeFileSync(join(dir, "pack.json"), JSON.stringify({
    jobId: id,
    resume: { name: "Test Person", contact: {}, experience: [], education: [] },
    answers: {},
    resumePdf: join(dir, "resume.pdf"),
    warnings: [],
    createdAt: new Date().toISOString(),
  }));
});

after(async () => {
  await engine.closeBrowser();
  server.close();
});

test("isQuickSubmitControl detects one-click submit labels and ignores navigation labels", () => {
  assert.equal(isQuickSubmitControl("Lamar Cepat"), true);
  assert.equal(isQuickSubmitControl("Easy Apply"), true);
  assert.equal(isQuickSubmitControl("Quick Apply"), true);
  assert.equal(isQuickSubmitControl("1-Click Apply"), true);
  assert.equal(isQuickSubmitControl("Submit Application"), true);
  assert.equal(isQuickSubmitControl("Next"), false);
  assert.equal(isQuickSubmitControl("Continue"), false);
});

test("adapterFor routes Workday URLs to the workday adapter", () => {
  const prev = process.env.OPENAPPLY_ADAPTER;
  delete process.env.OPENAPPLY_ADAPTER;
  try {
    assert.equal(adapterFor("https://acme.wd1.myworkdayjobs.com/en-US/AcmeCareers/job/NYC/PM_R7"), "workday");
  } finally {
    if (prev !== undefined) process.env.OPENAPPLY_ADAPTER = prev;
  }
});

test("Workday login wall returns login_required, keeps page open, and resumes fill after sign-in", async () => {
  const id = "workday:acme.wd1/AcmeCareers:PM_R1";

  const first = await engine.fillApplication(id);
  assert.equal(first.status, "login_required");
  assert.match(first.url ?? "", /\/workday\/login$/);
  assert.ok(openPage(id), "browser page remains open for user login");
  assert.equal(engine.canSubmit(id), false, "no approval ticket recorded on login_required");

  // Simulate user signing in inside the open browser window
  await openPage(id)!.goto(`${base}/workday/apply`, { waitUntil: "domcontentloaded" });

  const second = await engine.fillApplication(id);
  assert.equal(second.status, "filled");
  assert.match(second.approvalCode ?? "", /^[A-Z2-9]{6}$/);
  assert.equal(second.confirmationCode, second.approvalCode);
  assert.ok(second.screenshot && existsSync(second.screenshot), "screenshot saved");
  assert.equal(engine.canSubmit(id), true, "approval ticket active after resume fill");

  const state = await openPage(id)!.evaluate(() => ({
    fn: (document.getElementById("fn") as HTMLInputElement).value,
    ln: (document.getElementById("ln") as HTMLInputElement).value,
    em: (document.getElementById("em") as HTMLInputElement).value,
    sch: (document.getElementById("sch") as HTMLInputElement).value,
    cvCount: (document.getElementById("cv") as HTMLInputElement).files?.length ?? 0,
    submitted: (window as unknown as { __submitted: boolean }).__submitted,
    quickClicked: (window as unknown as { __quickSubmitClicked: boolean }).__quickSubmitClicked,
  }));
  assert.equal(state.fn, "Test");
  assert.equal(state.ln, "Person");
  assert.equal(state.em, "test@example.com");
  assert.equal(state.sch, "Universitas Indonesia");
  assert.equal(state.cvCount, 1);
  assert.equal(state.submitted, false, "must stop before Submit");
  assert.equal(state.quickClicked, false, "must never auto-click quick-submit control");
});

test("Landing page with Apply button auto-clicks Apply and immediately pauses at login_required", async () => {
  const id = "workday:acme.wd1/AcmeCareers:PM_LANDING";
  db.upsertJobs([{
    id,
    ats: "workday",
    boardSlug: "acme.wd1/AcmeCareers",
    company: "Acme",
    title: "Product Intern Landing",
    location: "Jakarta",
    remote: false,
    description: "Product intern role.",
    url: `${base}/workday/job`,
    applyUrl: `${base}/workday/job`,
  }]);
  const dir = packDir(id);
  writeFileSync(join(dir, "resume.pdf"), PDF);
  writeFileSync(join(dir, "pack.json"), JSON.stringify({
    jobId: id,
    resume: { name: "Test Person", contact: {}, experience: [], education: [] },
    answers: {},
    resumePdf: join(dir, "resume.pdf"),
    warnings: [],
    createdAt: new Date().toISOString(),
  }));

  const res = await engine.fillApplication(id);
  assert.equal(res.status, "login_required");
  assert.match(res.url ?? "", /\/workday\/login$/);
  assert.ok(openPage(id), "browser page stays open at login screen");
});
