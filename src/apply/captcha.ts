import type { Page } from "playwright";

/**
 * Detection only. OpenApply never solves, bypasses or evades a CAPTCHA or bot check:
 * an interactive challenge means needs_human, and the visible browser stays open for the user.
 */
export interface CaptchaState {
  /** A challenge or checkbox the user must interact with. */
  interactive: boolean;
  /** Background scoring (reCAPTCHA v3 badge, hidden hCaptcha). Usually does not block a real headed browser. */
  invisible: boolean;
  kinds: string[];
}

export async function detectCaptcha(page: Page): Promise<CaptchaState> {
  if (page.isClosed()) return { interactive: false, invisible: false, kinds: [] };
  const states = await Promise.all(page.frames().map(async frame => {
    // A collapsed frame cannot present a challenge, even when its own document has a visible widget.
    for (let child = frame; child.parentFrame(); child = child.parentFrame()!) {
      const el = await child.frameElement().catch(() => undefined);
      if (!el) return undefined;
      const shown = await el.evaluate(f => {
        if (!(f instanceof Element)) return false;
        const r = f.getBoundingClientRect();
        return r.width > 30 && r.height > 30 && f.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      }).catch(() => false);
      await el.dispose();
      if (!shown) return undefined;
    }
    return frame.evaluate(() => {
      const kinds = new Set<string>();
      let interactive = false, invisible = false;
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.width > 30 && r.height > 30 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      };
      const rules: Array<[string, RegExp]> = [
        ["recaptcha", /recaptcha\/(api2|enterprise)\/(anchor|bframe)|google\.com\/recaptcha|recaptcha\.net\/recaptcha/],
        ["hcaptcha", /hcaptcha\.com/],
        ["turnstile", /challenges\.cloudflare\.com/],
        ["datadome", /(?:geo\.)?captcha-delivery\.com\/(?:captcha|interstitial)/],
      ];
      for (const f of Array.from(document.querySelectorAll("iframe"))) {
        const src = f.getAttribute("src") || "";
        for (const [kind, re] of rules) {
          if (!re.test(src)) continue;
          if (/[?&]size=invisible/.test(src) || !shown(f)) { invisible = true; kinds.add(`${kind}:invisible`); }
          else { interactive = true; kinds.add(kind); }
        }
      }
      for (const w of Array.from(document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile"))) {
        const kind = w.matches(".g-recaptcha") ? "recaptcha" : w.matches(".h-captcha") ? "hcaptcha" : "turnstile";
        if (w.getAttribute("data-size") === "invisible" || !shown(w)) { invisible = true; kinds.add(`${kind}:invisible`); }
        else { interactive = true; kinds.add(kind); }
      }
      if (document.querySelector(".grecaptcha-badge")) { invisible = true; kinds.add("recaptcha:badge"); }
      if (/^(just a moment|attention required)/i.test(document.title) || document.querySelector("#challenge-running, #cf-challenge-running, #challenge-form")) {
        interactive = true; kinds.add("cloudflare");
      }
      if (/(?:geo\.)?captcha-delivery\.com\/(?:captcha|interstitial)/.test(location.href)) {
        interactive = true; kinds.add("datadome");
      }
      return { interactive, invisible, kinds: Array.from(kinds) };
    }).catch(() => undefined);
  }));
  return {
    interactive: states.some(s => s?.interactive),
    invisible: states.some(s => s?.invisible),
    kinds: [...new Set(states.flatMap(s => s?.kinds ?? []))],
  };
}
