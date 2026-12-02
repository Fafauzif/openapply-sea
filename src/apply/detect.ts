import type { Locator, Page } from "playwright";

export type AdapterName = "greenhouse" | "lever" | "ashby" | "workday" | "successfactors" | "smartrecruiters" |
  "workable" | "recruitee" | "avature" | "teamtailor" | "generic";
const NAMES: AdapterName[] = ["greenhouse", "lever", "ashby", "workday", "successfactors", "smartrecruiters",
  "workable", "recruitee", "avature", "teamtailor", "generic"];

function host(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

export function isGreenhouse(url: string): boolean {
  const h = host(url);
  if (/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/.test(h)) return true;
  try { return new URL(url).searchParams.has("gh_jid"); } catch { return false; }
}
export const isLever = (url: string) => /^jobs(\.eu)?\.lever\.co$/.test(host(url));
export const isAshby = (url: string) => host(url) === "jobs.ashbyhq.com";
export const isWorkday = (url: string) => /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/.test(host(url));
export const isSuccessFactors = (url: string) => /(^|\.)successfactors\.(com|eu)$/.test(host(url));
export const isSmartRecruiters = (url: string) => /^(jobs|careers|apply)\.smartrecruiters\.com$/.test(host(url));
export const isWorkable = (url: string) => host(url) === "apply.workable.com";
export const isRecruitee = (url: string) => /^[a-z0-9-]+\.recruitee\.com$/.test(host(url));
export const isAvature = (url: string) => /^[a-z0-9-]+\.avature\.net$/.test(host(url));
export const isTeamtailor = (url: string) => /^[a-z0-9-]+\.teamtailor\.com$/.test(host(url));

/** Which adapter drives a form URL. OPENAPPLY_ADAPTER forces one (tests use it for local fixtures). */
export function adapterFor(url: string): AdapterName {
  const forced = process.env.OPENAPPLY_ADAPTER as AdapterName | undefined;
  if (forced && NAMES.includes(forced)) return forced;
  if (isGreenhouse(url)) return "greenhouse";
  if (isLever(url)) return "lever";
  if (isAshby(url)) return "ashby";
  if (isWorkday(url)) return "workday";
  if (isSuccessFactors(url)) return "successfactors";
  if (isSmartRecruiters(url)) return "smartrecruiters";
  if (isWorkable(url)) return "workable";
  if (isRecruitee(url)) return "recruitee";
  if (isAvature(url)) return "avature";
  if (isTeamtailor(url)) return "teamtailor";
  return "generic";
}

function embeddedAdapter(url: URL): AdapterName {
  const path = url.pathname;
  if (/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/.test(url.hostname) && /^\/embed\/job_(app|board)\/?$/i.test(path)) return "greenhouse";
  if (isLever(url.href) && /\/apply\/?$/i.test(path)) return "lever";
  if (isAshby(url.href) && /\/application\/?$/i.test(path)) return "ashby";
  if (isWorkday(url.href) && /\/(apply|applyManually)\/?$/i.test(path)) return "workday";
  if (isSuccessFactors(url.href) && /\/career\/?$/i.test(path) && /^(apply|applyToJob)$/i.test(url.searchParams.get("career_ns") ?? "")) return "successfactors";
  if (isSmartRecruiters(url.href) && /\/(apply|application)(\/|$)/i.test(path)) return "smartrecruiters";
  return "generic";
}

/** Take over an unambiguous embedded ATS application on its own URL. */
export async function refineForPage(page: Page, name: AdapterName): Promise<AdapterName> {
  if ((name !== "generic" && name !== "greenhouse") || process.env.OPENAPPLY_ADAPTER) return name;
  if (name === "greenhouse" && await page.locator("#application-form, #application_form").count()) return name;
  const frames = await page.locator("iframe[src]").filter({ visible: true }).all();
  const matches = new Map<string, AdapterName>();
  for (const frame of frames) {
    const src = await frame.getAttribute("src").catch(() => null);
    if (!src) continue;
    let url: URL;
    try { url = new URL(src, page.url()); } catch { continue; }
    if (!["http:", "https:"].includes(url.protocol)) continue;
    const adapter = embeddedAdapter(url);
    if (adapter !== "generic") matches.set(url.href, adapter);
  }
  const target = matches.size === 1 ? [...matches][0] : undefined;
  if (!target) return name;
  await page.goto(target[0], { waitUntil: "domcontentloaded" });
  return adapterFor(page.url());
}

const QUICK_SUBMIT_RE = /\b(lamar\s+cepat|quick[\s-]+apply|easy[\s-]+apply|(?:1|one)[\s-]+click[\s-]+apply|instant[\s-]+apply|fast[\s-]+apply|submit\s+application|kirim\s+lamaran)\b/i;
export const isFinalSubmitLabel = (label: string): boolean =>
  /^(submit( (my |your )?application)?|send application|kirim( lamaran)?)$/i.test(label);

/** Detects one-click submit / quick-apply buttons so fill never auto-clicks them. */
export function isQuickSubmitControl(label: string): boolean {
  return QUICK_SUBMIT_RE.test(label.replace(/\s+/g, " ").trim());
}

/** Include all user-facing names so an accessible quick-apply or submit label can't hide behind short visible text. */
export function controlLabels(el: Element): string[] {
  const refs = (el.getAttribute("aria-labelledby") ?? "").trim().split(/\s+/)
    .map(id => el.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
  return [el.textContent, el.getAttribute("aria-label"), refs, el.getAttribute("title"), el.getAttribute("value")]
    .map(text => (text ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Detect an account wall, including a dialog over the original form. */
export async function detectLoginWall(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const visible = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
    const authHeading = /^(sign[ -]*in|log[ -]*in|login|create (an? )?account|candidate (login|sign[ -]*in)|returning user|forgot (your )?password|masuk|daftar|buat akun|lupa kata sandi)([.?!:]|\s+(to|untuk|ke|sebagai)\b|$)/i;
    const authMarker = '[data-automation-id="signInSubmitButton"], [data-automation-id="createAccountSubmitButton"], [data-automation-id="signInContent"], [data-automation-id="authView"]';

    const isWall = (root: ParentNode) => {
      const inputs = Array.from(root.querySelectorAll("input, select, textarea")).filter(visible);
      if (inputs.some(el => el.matches('input[type="file"]'))) return false;
      const password = inputs.some(el => el.matches('input[type="password"]'));
      const auth = Array.from(root.querySelectorAll(authMarker)).some(visible);
      const heading = Array.from(root.querySelectorAll('h1, h2, h3, [role="heading"]'))
        .some(el => visible(el) && authHeading.test((el.textContent ?? "").trim()));
      const fields = inputs.filter(el => !el.matches('input:is([type="password"], [type="hidden"], [type="submit"], [type="button"], [type="reset"], [type="checkbox"], [type="radio"], [type="search"])'));
      return ((password || auth) && fields.length <= 2) || (heading && fields.length <= 1);
    };

    const dialogs = Array.from(document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"]')).filter(visible);
    return dialogs.some(isWall) || isWall(document);
  }).catch(() => false);
}

const APPLY_CTA_RE = /^\s*(apply(\s+(now|here|online|manually|for\s+this\s+(job|position|role)))?|start\s+application|im interested|i[’']m interested|lamar(\s+sekarang)?)\s*$/i;
const APPLY_PRIORITY_SELS = [
  '[data-automation-id="adventureButton"]',
  '[data-automation-id="applyManually"]',
  'a[data-automation-id="applyButton"]',
];

/** A landing-page Apply CTA can open a form or login. The form's controls are never used here. */
export async function clickApplyIfLanding(page: Page): Promise<{ clicked: boolean; newPage?: Page }> {
  if (await detectLoginWall(page)) return { clicked: false };

  const alreadyForm = await page.evaluate(() => {
    const visible = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
    const file = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).some(el => {
      const dropzone = el.closest('[data-dropzone], [class*="dropzone" i], [role="button"]');
      return visible(el) || Array.from(el.labels ?? []).some(visible) || (!!dropzone && visible(dropzone));
    });
    const inputs = Array.from(document.querySelectorAll("form input, form select, form textarea"))
      .filter(el => visible(el) && !el.matches('input:is([type="hidden"], [type="submit"], [type="button"], [type="reset"], [type="search"])'));
    return file || inputs.length >= 3;
  }).catch(() => true);
  if (alreadyForm) return { clicked: false };

  const firstApply = async (selector: string): Promise<Locator | undefined> => {
    for (const loc of await page.locator(selector).filter({ visible: true }).all()) {
      const labels = await loc.evaluate(controlLabels).catch(() => []);
      if (!labels.some(label => APPLY_CTA_RE.test(label)) || labels.some(label => isQuickSubmitControl(label) || isFinalSubmitLabel(label))) continue;
      // An Apply control owned by a form is not a landing-page action, including type=button and script-driven controls.
      const submits = await loc.evaluate(el => !!el.closest('form, [role="form"]') ||
        ((el instanceof HTMLInputElement || el instanceof HTMLButtonElement) && !!el.form) ||
        el.matches('input[type="submit"], input[type="image"], [formaction], [formmethod], [formtarget]')).catch(() => true);
      if (!submits) return loc;
    }
    return undefined;
  };

  let target: Locator | undefined;
  for (const selector of [...APPLY_PRIORITY_SELS, 'a[href], button, [role="button"]']) {
    target = await firstApply(selector);
    if (target) break;
  }
  if (!target) return { clicked: false };

  const popupPromise = page.waitForEvent("popup", { timeout: 1500 }).catch(() => undefined);
  const clicked = await target.click({ timeout: 5000 }).then(() => true, () => false);
  const newPage = await popupPromise;
  if (!clicked) return { clicked: false };
  if (newPage) {
    await newPage.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
    return { clicked: true, newPage };
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  // Workday sometimes opens the apply method picker in a modal.
  const manual = await firstApply('[data-automation-id="applyManually"]');
  if (manual && !(await detectLoginWall(page))) await manual.click({ timeout: 5000 }).catch(() => {});
  return { clicked: true };
}
