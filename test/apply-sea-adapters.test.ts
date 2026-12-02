import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, before, after } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { greenhouse } from "../src/apply/adapters/greenhouse.js";
import { smartrecruiters } from "../src/apply/adapters/smartrecruiters.js";
import { successfactors } from "../src/apply/adapters/successfactors.js";
import { detectCaptcha } from "../src/apply/captcha.js";
import { adapterFor, clickApplyIfLanding, detectLoginWall, refineForPage } from "../src/apply/detect.js";
import { wizardControls } from "../src/apply/wizard.js";

let browser: Browser;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.OPENAPPLY_TEST_BROWSER_PATH || process.env.OPENAPPLY_BROWSER_PATH || undefined });
});
after(async () => { await browser?.close(); });

async function fixturePage(content: string): Promise<Page> {
  const page = await browser.newPage();
  await page.addInitScript("globalThis.__name ??= (f) => f;");
  await page.goto("about:blank");
  await page.setContent(content);
  return page;
}

const fixture = (name: string) => readFileSync(new URL(`./fixtures/ats/${name}.html`, import.meta.url), "utf8");

test("routes hosted SuccessFactors and SmartRecruiters job and apply URLs by hostname", () => {
  assert.equal(adapterFor("https://career5.successfactors.eu/career?career_ns=job_listing&jobId=123"), "successfactors");
  assert.equal(adapterFor("https://jobs.smartrecruiters.com/company/strategy-intern"), "smartrecruiters");
  assert.equal(adapterFor("https://apply.smartrecruiters.com/company/roles/application"), "smartrecruiters");
  assert.equal(adapterFor("https://apply.smartrecruiters.com.example.org/company/roles/application"), "generic");
});

test("SuccessFactors locates Indonesian fields, opaque select values and a hidden resume dropzone", async () => {
  const page = await fixturePage(fixture("successfactors"));
  try {
    const fields = await successfactors.discover(page);
    assert.deepEqual(fields.map(({ label, required }) => [label, required]), [
      ["Nama Depan", true], ["Nama Belakang", true], ["Alamat Email", true], ["Pendidikan Terakhir", true], ["Unggah CV / Resume", true],
    ]);
    const select = fields.find(f => f.type === "select")!;
    assert.deepEqual(select.options, ["Diploma III", "S1"]);
    await successfactors.fill(page, select, "S1", {});
    assert.equal(await page.locator("#educationLevel").inputValue(), "education-008");
    assert.equal(await page.locator("select option:checked").textContent(), " S1 * ");
    const input = page.locator('input[type="file"]');
    assert.equal(await input.isVisible(), false);
    assert.equal(await input.getAttribute("data-oa-key"), fields.find(f => f.type === "file")?.key);
    assert.equal(await successfactors.confirmSubmitted(page), false);
  } finally { await page.close(); }
});

test("SmartRecruiters fills a combobox with multiple escaped aria-controls and an escaped radio label", async () => {
  const page = await fixturePage(fixture("smartrecruiters"));
  try {
    const fields = await smartrecruiters.discover(page);
    const city = fields.find(f => f.type === "combobox")!;
    const radio = fields.find(f => f.type === "radio")!;
    assert.deepEqual(city.options, ["Jakarta", "Singapore"]);
    assert.deepEqual(radio.options, ["Yes", "No"]);
    await smartrecruiters.fill(page, city, "Jakarta", {});
    await smartrecruiters.fill(page, radio, "Yes", {});
    assert.equal(await page.locator("#candidateCity").inputValue(), "Jakarta");
    assert.equal(await page.locator('input[name="work-auth"]:checked').inputValue(), "yes");
    assert.equal(fields.find(f => f.type === "file")?.label, "Upload Resume");
  } finally { await page.close(); }
});

test("dedicated adapters distinguish a safe progression button from final review", async () => {
  for (const adapter of [successfactors, smartrecruiters]) {
    const page = await fixturePage(fixture(adapter.name));
    try {
      const initial = await wizardControls(page, adapter);
      assert.ok(initial.next, adapter.name);
      assert.equal(initial.final, undefined, adapter.name);
      await initial.next.click();
      const review = await wizardControls(page, adapter);
      assert.ok(review.final, adapter.name);
      assert.equal(review.next, undefined, adapter.name);
    } finally { await page.close(); }
  }
});

test("a visible Indonesian login dialog wins over an underlying application form and hidden upload", async () => {
  const page = await fixturePage('<form><input><input><input><input type="file" hidden></form><div role="dialog"><h2>Buat Akun</h2><input type="email"></div>');
  try {
    assert.equal(await detectLoginWall(page), true);
    for (const heading of ["Masuk", "Daftar", "Lupa Kata Sandi"]) {
      await page.setContent(`<main><h1>${heading}</h1><input type="file" hidden><input type="email"></main>`);
      assert.equal(await detectLoginWall(page), true, heading);
    }
    await page.setContent('<main><h1>Daftar lowongan</h1><input type="search"></main>');
    assert.equal(await detectLoginWall(page), false);
  } finally { await page.close(); }
});

test("landing Apply skips quick controls, including conflicting accessible names and native form submits", async () => {
  const page = await fixturePage(`<main><h1>Strategy Intern</h1>
    <button data-automation-id="adventureButton" aria-label="Quick Apply" onclick="window.bad = true">Apply</button>
    <form><button data-automation-id="adventureButton" onclick="window.bad = true">Apply</button></form>
    <button data-automation-id="adventureButton" type="button" onclick="window.good = true">Apply Now</button>
    </main>`);
  try {
    assert.equal((await clickApplyIfLanding(page)).clicked, true);
    assert.deepEqual(await page.evaluate("({ good: window.good, bad: window.bad })"), { good: true, bad: undefined });
  } finally { await page.close(); }
});

test("embedded form navigation requires one visible provider application route", async () => {
  const target = "https://apply.smartrecruiters.com/company/job/application";
  const alternate = "https://jobs.lever.co/company/job/apply";
  const page = await fixturePage("");
  try {
    await page.route("**/*", route => route.fulfill({ body: "<title>Local response</title>", contentType: "text/html" }));
    await page.setContent(`<iframe src="${target}"></iframe><iframe src="${alternate}"></iframe>`);
    assert.equal(await refineForPage(page, "generic"), "generic");
    assert.equal(page.url(), "about:blank");
    await page.locator("iframe").last().evaluate(el => { el.setAttribute("hidden", ""); });
    assert.equal(await refineForPage(page, "generic"), "smartrecruiters");
    assert.equal(page.url(), target);
  } finally { await page.close(); }
});

test("CAPTCHA detection visits child frames and respects hidden ancestor frames", async () => {
  const page = await fixturePage('<iframe srcdoc="&lt;form id=challenge-form&gt;&lt;button&gt;Verify&lt;/button&gt;&lt;/form&gt;"></iframe>');
  try {
    const challenge = page.frameLocator("iframe").locator("#challenge-form");
    await challenge.waitFor({ state: "attached" });
    assert.deepEqual(await detectCaptcha(page), { interactive: true, invisible: false, kinds: ["cloudflare"] });
    await page.locator("iframe").evaluate(el => { el.setAttribute("hidden", ""); });
    assert.equal((await detectCaptcha(page)).interactive, false);
  } finally { await page.close(); }
});

test("CAPTCHA detection flags visible DataDome challenge frames", async () => {
  const page = await fixturePage('<iframe style="width:400px;height:500px" src="https://geo.captcha-delivery.com/captcha/?initialCid=test"></iframe>');
  try {
    assert.deepEqual(await detectCaptcha(page), { interactive: true, invisible: false, kinds: ["datadome"] });
    await page.locator("iframe").evaluate(el => { el.setAttribute("hidden", ""); });
    assert.equal((await detectCaptcha(page)).interactive, false);
  } finally { await page.close(); }
});

test("greenhouse.discover unwraps an embedded Greenhouse iframe even when host URL carries gh_jid", async () => {
  const hostUrl = "https://anymindgroup.example/career/job/?gh_jid=7061528";
  const embedUrl = "https://job-boards.greenhouse.io/embed/job_app?for=adasiaholdings&token=7061528";
  const page = await browser.newPage();
  await page.addInitScript("globalThis.__name ??= (f) => f;");
  try {
    await page.route("**/*", route => {
      const u = route.request().url();
      if (u === embedUrl) return route.fulfill({ contentType: "text/html", body: '<form id="application-form"><div class="field-wrapper"><label class="label" for="first_name">First Name</label><input id="first_name" type="text"></div></form>' });
      return route.fulfill({ contentType: "text/html", body: `<main><h1>Strategy Intern</h1><iframe id="grnhse_iframe" src="${embedUrl}" width="600" height="800"></iframe></main>` });
    });
    await page.goto(hostUrl, { waitUntil: "domcontentloaded" });
    const fields = await greenhouse.discover(page);
    assert.equal(page.url(), embedUrl);
    assert.equal(fields.length, 1);
    assert.equal(fields[0].label, "First Name");
  } finally { await page.close(); }
});
