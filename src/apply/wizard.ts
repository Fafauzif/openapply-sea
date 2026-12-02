import type { ElementHandle, Page } from "playwright";
import type { FormField } from "../types.js";
import type { Adapter } from "./adapters/common.js";
import { controlLabels, isQuickSubmitControl } from "./detect.js";

const NEXT = /^(next|continue|save (and|&) continue|lanjut|lanjutkan|simpan dan lanjutkan)$/i;
const FINAL = /^(submit|send|kirim)(\b|$)/i;

/** Stable step evidence with values excluded, so writing an answer is never mistaken for advancing. */
export async function wizardSnapshot(page: Page, rootSelector: string) {
  return page.evaluate(selector => {
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
    const active = (el: Element) => !el.closest('[hidden], [inert], [aria-hidden="true"]');
    const choices = 'button[type="button"][role="combobox"], .ashby-application-form-input-yesno';
    const fieldSelector = 'input:not([type=hidden], [type=submit], [type=button], [type=search]), select, textarea';
    const count = (root: Element) => Array.from(root.querySelectorAll(`${fieldSelector}, ${choices}`)).filter(el => shown(el) && active(el)).length;
    const roots = Array.from(document.querySelectorAll(selector)).filter(shown);
    const root = roots.sort((a, b) => count(b) - count(a))[0];
    if (!root) return undefined;
    const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const headings = Array.from(root.querySelectorAll('h1, h2, [role="heading"]')).filter(shown).map(text).filter(Boolean);
    const markers = Array.from(document.querySelectorAll('[aria-current="step"], [aria-selected="true"][role="tab"]'))
      .filter(shown).map(text).filter(Boolean);
    const fields = Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(fieldSelector))
      .filter(el => active(el) && (shown(el) || el.type === "file" && !!el.parentElement && shown(el.parentElement)));
    const fieldNames = fields.map(el => [el.type, el.id || el.name, Array.from(el.labels ?? []).map(text), el.required, el.getAttribute("aria-required")]);
    const comboNames = Array.from(root.querySelectorAll(choices)).filter(el => shown(el) && active(el))
      .map(el => [el.id, el.getAttribute("aria-label"), el.getAttribute("aria-labelledby"), el.getAttribute("aria-required")]);
    const checkedGroups = new Set(fields.filter(el => el instanceof HTMLInputElement && el.type === "checkbox" && el.checked)
      .map(el => el.getAttribute("data-oa-key")).filter(Boolean));
    const invalid = fields.some(el => {
      if (el.validity.valid) return false;
      if (el.type === "checkbox" && el.validity.valueMissing && checkedGroups.has(el.getAttribute("data-oa-key"))) return false;
      return true;
    }) || fields.some(el => el.getAttribute("aria-invalid") === "true");
    const unresolved = Array.from(root.querySelectorAll(
      '[aria-required="true"]:is(button, [role="combobox"], [role="textbox"], [role="checkbox"], [role="radiogroup"]):not(input, select, textarea)',
    )).some(el => shown(el) && !el.matches('[data-oa-key], [aria-checked="true"], [aria-valuetext]:not([aria-valuetext=""])') &&
      !el.querySelector('[data-oa-key], [aria-checked="true"], [aria-selected="true"]'));
    const validation = Array.from(root.querySelectorAll('[role="alert"], [aria-invalid="true"], .error-message, [data-automation-id*="error" i]'))
      .some(el => shown(el) && (el.getAttribute("aria-invalid") === "true" || /error|invalid|required|please (correct|enter|select)|wajib|tidak valid/i.test(text(el))));
    return {
      signature: JSON.stringify([headings, markers, fieldNames, comboNames]),
      stepKey: JSON.stringify([headings[0] ?? "", markers]), invalid: invalid || validation,
      unresolved,
      ready: headings.length > 0 || markers.length > 0,
      review: [...headings, ...markers].some(label => /^(review( (and submit|your application|application))?|application summary|tinjau( lamaran)?|ringkasan lamaran)$/i.test(label)),
    };
  }, rootSelector).catch(() => undefined);
}

type Target = ElementHandle<SVGElement | HTMLElement>;
type Controls = { next?: Target; final?: Target; ambiguity?: string };
export type UploadExpectation = { name: string; size: number; sha256: string };

/** A labeled Next in the adapter's navigation is safe only if it cannot invoke a native form submit. */
export async function wizardControls(page: Page, adapter: Adapter): Promise<Controls> {
  if (!adapter.wizard || !adapter.finalControl) return {};
  const finals = await adapter.finalControl(page);
  const choices = [];
  for (const candidate of await page.locator(adapter.wizard.next).filter({ visible: true }).all()) {
    const labels = await candidate.evaluate(controlLabels).catch(() => []);
    if (!labels.some(label => NEXT.test(label))) continue;
    const safe =
      !labels.some(label => isQuickSubmitControl(label) || FINAL.test(label)) &&
      await candidate.isEnabled() &&
      await candidate.evaluate(el =>
        el instanceof HTMLButtonElement && el.type === "button" && !el.matches('[formaction], [formmethod], [formtarget]'),
      ).catch(() => false);
    choices.push({ candidate, safe });
  }
  if (choices.length > 1 || (choices.length && finals)) {
    await finals?.dispose();
    return { ambiguity: "Ambiguous application controls. Continue in the open browser, then fill again." };
  }
  if (!choices.length) return { final: finals };
  if (!choices[0].safe) return { ambiguity: "The next control requires manual review. Continue in the open browser, then fill again." };
  const next = await choices[0].candidate.elementHandle({ timeout: 2000 }).catch(() => undefined);
  return next ? { next } : { ambiguity: "The next control changed. Continue in the open browser, then fill again." };
}

/** Form controls are inspected as held; pre-populated required values can carry a step forward. */
export async function hasRequiredValue(page: Page, field: FormField, upload?: UploadExpectation): Promise<boolean> {
  return page.locator(`[data-oa-key="${field.key}"]`).evaluateAll(async (controls, { type, upload }) => {
    if (type === "radio" || type === "checkbox") {
      return controls.some(el => el instanceof HTMLInputElement && el.checked) ||
        controls.some(el => el.querySelector('button[aria-pressed="true"]'));
    }
    const input = controls[0] as HTMLInputElement | undefined;
    if (!input) return false;
    if (input.getAttribute("aria-invalid") === "true") return false;
    if (type === "file") {
      const files = Array.from(input.files ?? []);
      if (!upload) return files.some(file => file.size > 0);
      const file = files.find(file => file.name === upload.name && file.size === upload.size && file.size > 0);
      if (!file || !globalThis.crypto?.subtle) return false;
      const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
      return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("") === upload.sha256;
    }
    if (type === "combobox") {
      if (input.tagName === "BUTTON") return !!input.getAttribute("aria-valuetext")?.trim();
      const chosen = input.closest(".select__value-container")?.querySelector(".select__single-value")?.textContent?.trim();
      if (chosen) return true;
    }
    return !!input.value?.trim() && input.validity.valid && input.getAttribute("aria-invalid") !== "true";
  }, { type: field.type, upload }).catch(() => false);
}
