import type { Page } from "playwright";

export type AdapterName = "greenhouse" | "lever" | "ashby" | "workday" | "generic";
const NAMES: AdapterName[] = ["greenhouse", "lever", "ashby", "workday", "generic"];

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

/** Which adapter drives a form URL. OPENAPPLY_ADAPTER forces one (tests use it for local fixtures). */
export function adapterFor(url: string): AdapterName {
  const forced = process.env.OPENAPPLY_ADAPTER as AdapterName | undefined;
  if (forced && NAMES.includes(forced)) return forced;
  if (isGreenhouse(url)) return "greenhouse";
  if (isLever(url)) return "lever";
  if (isAshby(url)) return "ashby";
  if (isWorkday(url)) return "workday";
  return "generic";
}

const GH_FRAME = '#grnhse_app iframe, iframe[src*="greenhouse.io/embed/job_app"], iframe[src*="greenhouse.io/embed/job_board"]';

/**
 * Company career pages often embed the Greenhouse form in an iframe (#grnhse_app).
 * If so, navigate the page to the iframe's own URL and drive it as Greenhouse.
 */
export async function refineForPage(page: Page, name: AdapterName): Promise<AdapterName> {
  if (name !== "generic" || process.env.OPENAPPLY_ADAPTER) return name;
  const src = await page.locator(GH_FRAME).first().getAttribute("src", { timeout: 1500 }).catch(() => null);
  if (!src) return name;
  await page.goto(new URL(src, page.url()).href, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  return "greenhouse";
}

const QUICK_SUBMIT_RE = /\b(lamar\s+cepat|quick[\s-]+apply|easy[\s-]+apply|(?:1|one)[\s-]+click[\s-]+apply|instant[\s-]+apply|fast[\s-]+apply|submit\s+application)\b/i;

/** Detects one-click submit / quick-apply buttons so fill never auto-clicks them. */
export function isQuickSubmitControl(label: string): boolean {
  return QUICK_SUBMIT_RE.test(label.replace(/\s+/g, " ").trim());
}

/**
 * Detects a Workday / SuccessFactors / Avature / enterprise sign-in or create-account wall
 * when no application form fields (like file uploads or multi-field profile inputs) are present.
 */
export async function detectLoginWall(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const hasFileInput = document.querySelectorAll('input[type="file"]').length > 0;
    if (hasFileInput) return false;

    const visible = (el: Element) => {
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };

    const inputs = Array.from(document.querySelectorAll("input, select, textarea")).filter(visible);
    const pwInputs = inputs.filter(el => el.tagName === "INPUT" && (el as HTMLInputElement).type.toLowerCase() === "password");
    const nonAuthInputs = inputs.filter(el => {
      if (el.tagName !== "INPUT") return true;
      const t = (el as HTMLInputElement).type.toLowerCase();
      return !["password", "hidden", "submit", "button", "reset", "checkbox", "radio"].includes(t);
    });

    if (pwInputs.length > 0 && nonAuthInputs.length <= 2) return true;

    const wdAuth = document.querySelector(
      '[data-automation-id="signInSubmitButton"], [data-automation-id="createAccountSubmitButton"], [data-automation-id="signInContent"], [data-automation-id="authView"]'
    );
    if (wdAuth && nonAuthInputs.length <= 2) return true;

    const authHeadingRe = /\b(sign\s*in|log\s*in|create\s*account|candidate\s*(login|sign\s*in)|returning\s*user|forgot\s*(your\s*)?password)\b/i;
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))
      .filter(visible)
      .map(h => h.textContent || "");
    const hasAuthHeading = headings.some(t => authHeadingRe.test(t));

    return hasAuthHeading && nonAuthInputs.length <= 1;
  }).catch(() => false);
}

const APPLY_CTA_RE = /^\s*(apply(\s+(now|here|online|manually|for\s+this\s+(job|position|role)))?|start\s+application|lamar(\s+sekarang)?)\s*$/i;
const APPLY_PRIORITY_SELS = [
  '[data-automation-id="adventureButton"]',
  '[data-automation-id="applyManually"]',
  'a[data-automation-id="applyButton"]',
];

/**
 * If a job URL opens a posting/description page with an "Apply" CTA instead of the form or login wall,
 * click it once (plus Workday's "Apply Manually" modal if it appears) so the user lands directly on the
 * application form or sign-in screen. Never clicks quick-submit controls.
 */
export async function clickApplyIfLanding(page: Page): Promise<{ clicked: boolean; newPage?: Page }> {
  if (await detectLoginWall(page)) return { clicked: false };

  const alreadyForm = await page.evaluate(() => {
    if (document.querySelector('input[type="file"]')) return true;
    const inputs = Array.from(document.querySelectorAll("form input, form select, form textarea"))
      .filter(el => {
        const s = window.getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden" || el.getClientRects().length === 0) return false;
        const t = (el as HTMLInputElement).type?.toLowerCase();
        return !["hidden", "submit", "button", "reset", "search"].includes(t);
      });
    return inputs.length >= 3;
  }).catch(() => false);
  if (alreadyForm) return { clicked: false };

  const findTarget = async () => {
    for (const sel of APPLY_PRIORITY_SELS) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    return page.evaluateHandle((reSrc: string) => {
      const re = new RegExp(reSrc, "i");
      const els = Array.from(document.querySelectorAll('a, button, [role="button"]'));
      return els.find(el => {
        const s = window.getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden" || el.getClientRects().length === 0) return false;
        const txt = (el.textContent || (el as HTMLElement).getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
        return txt.length > 0 && txt.length <= 45 && re.test(txt);
      }) ?? null;
    }, APPLY_CTA_RE.source);
  };

  const target = await findTarget();
  const isHandle = !("click" in target);
  if (isHandle && !(await target.asElement())) {
    await target.dispose().catch(() => {});
    return { clicked: false };
  }

  const label = isHandle
    ? await target.evaluate(el => (el?.textContent || "").trim()).catch(() => "")
    : await target.innerText().catch(() => "");
  if (label && isQuickSubmitControl(label)) {
    if (isHandle) await target.dispose().catch(() => {});
    return { clicked: false };
  }

  const popupPromise = page.context().waitForEvent("page", { timeout: 3000 }).catch(() => undefined);
  if (isHandle) {
    await target.asElement()!.click({ timeout: 5000 }).catch(() => {});
    await target.dispose().catch(() => {});
  } else {
    await target.click({ timeout: 5000 }).catch(() => {});
  }

  const newPage = await popupPromise;
  if (newPage) {
    await newPage.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
    await newPage.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    return { clicked: true, newPage };
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(1200);

  // Workday often opens an "Autofill with Resume / Apply Manually" modal after clicking Apply.
  const wdManual = page.locator('[data-automation-id="applyManually"]').first();
  if (await wdManual.isVisible().catch(() => false)) {
    await wdManual.click({ timeout: 5000 }).catch(() => {});
    await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(1200);
  }
  return { clicked: true };
}
