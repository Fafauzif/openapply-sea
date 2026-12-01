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
