import type { ElementHandle, Locator, Page } from "playwright";
import type { FormField, Job } from "../../types.js";
import { controlLabels, isFinalSubmitLabel, isQuickSubmitControl } from "../detect.js";
import { bestOption, bestPlace, exactOption, pickOptions } from "../fieldmap.js";

export interface Adapter {
  name: string;
  matches(url: string): boolean;
  /** e.g. lever: `${url}/apply` */
  applyUrl(job: Job): string;
  discover(page: Page): Promise<FormField[]>;
  fill(page: Page, field: FormField, value: string, files: { resume?: string; cover?: string }): Promise<void>;
  wizard?: { root: string; next: string };
  conditionalRoot?: string;
  finalControl?(page: Page): Promise<ElementHandle<SVGElement | HTMLElement> | undefined>;
  /** Thank-you page / success message. */
  confirmSubmitted(page: Page): Promise<boolean>;
  /** Only confirmSubmitted counts as success (no generic thank-you heuristics). */
  strictSuccess?: boolean;
  /** After submit: why the ATS rejected the submission it was sent (e.g. Lever's verification banner), or null. */
  submitRejected?(page: Page): Promise<string | null>;
}

/** Selectors that describe one ATS's form layout to the shared scanner. */
export interface ScanConfig {
  /** Candidate form roots; the one holding the most controls wins. */
  root: string;
  /** A known ATS should not scan unrelated controls outside its form. */
  strictRoot?: boolean;
  /** One question's wrapper. Radios/checkboxes inside one wrapper form one group. */
  container: string;
  /** Question label inside a wrapper, tried before label[for]. */
  labelSel: string;
  /** Controls to ignore (and anything inside a match). */
  skip?: string;
  /** Wrapper marked required (besides required/aria-required/asterisk). */
  requiredSel?: string;
  /** Custom yes/no button groups (Ashby). */
  yesno?: string;
  /** Text or accessible name on a file dropzone when the input has no direct label. */
  uploadSel?: string;
}

/**
 * Runs in the page. Finds every question, tags its control(s) with data-oa-key and
 * returns FormFields. Self-contained: Playwright serializes it.
 */
function scan(cfg: ScanConfig): FormField[] {
  const clean = (s: string | null | undefined) => (s || "").replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
  const inactive = '[hidden], [inert], [aria-hidden="true"]';
  const visible = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
  const controlQuery = 'input, select, textarea, button[type="button"][role="combobox"][aria-controls]';
  const roots = Array.from(document.querySelectorAll(cfg.root)).filter(visible);
  if (!roots.length && cfg.strictRoot) return [];
  const count = (e: Element) => Array.from(e.querySelectorAll(controlQuery)).filter(visible).length;
  const root = roots.sort((a, b) => count(b) - count(a))[0] || document.body;
  const out: FormField[] = [];
  const at: Element[] = [];
  // Rescans re-key from scratch in DOM order, so keys stay stable between inspect and fill.
  document.querySelectorAll("[data-oa-key]").forEach(e => e.removeAttribute("data-oa-key"));
  let n = 0;
  const nextKey = () => `oa-${++n}`;
  const skipped = (el: Element) => !!cfg.skip && !!el.closest(cfg.skip);

  const rawLabel = (el: Element): string => {
    const c = el.closest(cfg.container);
    const own = c && cfg.labelSel ? c.querySelector(cfg.labelSel) : null;
    if (own && clean(own.textContent)) return own.textContent || "";
    if (el.id) {
      const lf = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lf && clean(lf.textContent)) return lf.textContent || "";
    }
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ");
      if (clean(t)) return t;
    }
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label") || "";
    const wrap = el.closest("label");
    if (wrap && clean(wrap.textContent)) return wrap.textContent || "";
    const any = c?.querySelector("label, legend");
    if (any && clean(any.textContent)) return any.textContent || "";
    if (el.matches('input[type="file"]')) {
      const sel = cfg.uploadSel || 'button, [role="button"], [data-dropzone], [class*="dropzone"]';
      const uploader = el.closest(sel) || c?.querySelector(sel) || el.parentElement?.querySelector(sel);
      const name = uploader?.getAttribute("aria-label") || uploader?.textContent;
      if (clean(name)) return name!;
    }
    return el.getAttribute("placeholder") || el.getAttribute("name") || el.id || "";
  };
  const isRequired = (el: Element, raw: string) => {
    const c = el.closest(cfg.container);
    return (el as HTMLInputElement).required || el.getAttribute("aria-required") === "true" ||
      /[*✱]/.test(raw) || !!(c && cfg.requiredSel && c.matches(cfg.requiredSel)) ||
      !!(c && cfg.requiredSel && c.querySelector(cfg.requiredSel));
  };
  const optionText = (inp: Element) => {
    if (inp.id) {
      const l = document.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
      if (l && clean(l.textContent)) return clean(l.textContent);
    }
    const w = inp.closest("label");
    if (w && clean(w.textContent)) return clean(w.textContent);
    return clean((inp as HTMLInputElement).value) || clean(inp.getAttribute("name"));
  };

  if (cfg.yesno) {
    for (const g of Array.from(root.querySelectorAll(cfg.yesno)).filter(g => visible(g) && !g.closest(inactive) && !skipped(g))) {
      if (g.hasAttribute("data-oa-key")) continue;
      const key = nextKey();
      g.setAttribute("data-oa-key", key);
      const raw = rawLabel(g);
      at.push(g);
      out.push({ key, label: clean(raw), type: "radio", required: isRequired(g, raw),
        options: Array.from(g.querySelectorAll("button")).map(b => clean(b.textContent)) });
    }
  }

  const groups = new Map<Element | string, HTMLInputElement[]>();
  for (const el of Array.from(root.querySelectorAll(controlQuery)) as HTMLInputElement[]) {
    if (el.hasAttribute("data-oa-key") || skipped(el) || (cfg.yesno && el.closest(cfg.yesno))) continue;
    const tag = el.tagName.toLowerCase();
    const t = (el.getAttribute("type") || "text").toLowerCase();
    if (tag === "input" && ["hidden", "submit", "button", "reset", "image", "search"].includes(t)) continue;
    // The visible wrapper still makes a visually hidden choice or upload an active field.
    const wrapper = el.closest(cfg.container) || el.parentElement;
    const choiceOrUpload = t === "file" || t === "radio" || t === "checkbox";
    const represented = choiceOrUpload &&
      (!!wrapper && visible(wrapper) || Array.from(el.labels ?? []).some(visible));
    if ((!choiceOrUpload && el.matches(inactive)) || el.parentElement?.closest(inactive) || (!visible(el) && !represented)) continue;
    if (t === "radio" || t === "checkbox") {
      const g = el.closest(cfg.container) || el.name || el.id;
      groups.set(g, [...(groups.get(g) || []), el]);
      continue;
    }
    const raw = rawLabel(el);
    const key = nextKey();
    el.setAttribute("data-oa-key", key);
    const f: FormField = { key, label: clean(raw), type: "text", required: isRequired(el, raw) };
    if (tag === "textarea") f.type = "textarea";
    else if (tag === "select") {
      f.type = "select";
      f.options = Array.from((el as unknown as HTMLSelectElement).options)
        .filter(o => !o.disabled && o.value !== "" && !/^(select|choose|--|please select|pilih)/i.test(clean(o.label)))
        .map(o => clean(o.label));
    } else if (t === "file") f.type = "file";
    else if (el.getAttribute("role") === "combobox") f.type = "combobox";
    else if (t === "month" || /^MM\s*\/\s*YYYY$/i.test(el.getAttribute("placeholder") ?? "")) {
      f.type = "date";
      f.datePrecision = "month";
    }
    else if (el.closest(".react-datepicker__input-container")) f.type = "date"; // a text input (Ashby "Pick date...")
    else if (["email", "tel", "url", "number", "date"].includes(t)) f.type = t as FormField["type"];
    at.push(el);
    out.push(f);
  }
  for (const inputs of groups.values()) {
    const key = nextKey();
    inputs.forEach(i => i.setAttribute("data-oa-key", key));
    const first = inputs[0];
    // Question label from the wrapper (or its legend); a lone unwrapped checkbox ("I agree...") uses its own text.
    const c = first.closest(cfg.container);
    const legend = c?.querySelector(cfg.labelSel || "legend") || c?.querySelector("legend");
    const raw = legend && clean(legend.textContent) ? legend.textContent || ""
      : c || inputs.length > 1 ? rawLabel(first) : optionText(first);
    at.push(first);
    out.push({
      key, label: clean(raw) || optionText(first),
      type: first.type === "radio" ? "radio" : "checkbox",
      required: inputs.some(i => isRequired(i, raw)),
      options: inputs.map(optionText),
    });
  }
  // DOM order, so fields read top to bottom like the form.
  return out.map((f, i) => [f, at[i]] as const)
    .sort((a, b) => a[1].compareDocumentPosition(b[1]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    .map(([f]) => f);
}

/** Visible listbox options, scoped to the combobox's aria-controls when it has one. */
async function visibleOptions(page: Page, input: Locator, optionSel: string, waitMs: number): Promise<Locator[]> {
  const end = Date.now() + waitMs;
  for (;;) {
    const ctl = await input.evaluate(el => (el.getAttribute("aria-controls") ?? "").trim().split(/\s+/)
      .filter(Boolean).map(id => `#${CSS.escape(id)}`).join(",")).catch(() => "");
    const scope = page.locator(ctl || "body");
    const opts = await scope.locator(optionSel).filter({ visible: true }).all();
    if (opts.length || Date.now() > end) return opts;
    await page.waitForTimeout(150);
  }
}

async function optionTexts(opts: Locator[]): Promise<string[]> {
  return Promise.all(opts.map(async o => (await o.innerText()).replace(/\s+/g, " ").trim()));
}

/** Click choices only when their native semantics cannot submit a form or follow a link. */
async function assertChoiceControl(control: Locator): Promise<void> {
  const safe = await control.evaluate(el => {
    if (el.matches('[formaction], [formmethod], [formtarget]')) return false;
    if (el instanceof HTMLButtonElement) return el.type === "button" || !el.form;
    return !el.matches('a[href], input[type="submit"], input[type="image"]');
  }).catch(() => false);
  const labels = await control.evaluate(controlLabels).catch(() => []);
  if (!safe || labels.some(label => isFinalSubmitLabel(label) || isQuickSubmitControl(label))) throw new Error("choice control may submit or leave the form");
}

/** Open a static dropdown and read its options (react-select style). Empty for async autocompletes. */
export async function readComboOptions(page: Page, input: Locator, optionSel = '[role="option"]'): Promise<string[]> {
  try {
    await assertChoiceControl(input);
    await input.click({ timeout: 3000 });
  } catch { return []; }
  const texts = await optionTexts(await visibleOptions(page, input, optionSel, 600));
  await input.press("Escape").catch(() => {});
  return texts.filter(Boolean);
}

/**
 * React-select / autocomplete: type, then click the closest option. Static lists must match;
 * async autocompletes (location) need a real place match (see bestPlace). Some widgets only react to
 * real keystrokes (Lever), so typing falls back from fill() to key presses, then to the first segment.
 * `exact` takes only the result that reads like the value (a school: a neighbour is a different school).
 */
export async function fillCombobox(page: Page, input: Locator, value: string, hasStaticOptions: boolean, optionSel = '[role="option"]', exact = false): Promise<void> {
  await assertChoiceControl(input);
  const editable = await input.evaluate(el => el instanceof HTMLInputElement && !el.readOnly || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);
  const wait = hasStaticOptions ? 1500 : 4000;
  const attempts: Array<() => Promise<void>> = editable ? [
    () => input.fill(value),
    async () => { await input.fill(""); await input.pressSequentially(value, { delay: 40 }); },
  ] : [async () => {}];
  if (editable && !hasStaticOptions && value.includes(",")) {
    attempts.push(async () => { await input.fill(""); await input.pressSequentially(value.split(",")[0], { delay: 40 }); });
  }
  if (editable && hasStaticOptions) attempts.push(() => input.fill(""));
  await input.click();
  let opts: Locator[] = [];
  for (const attempt of attempts) {
    await attempt();
    opts = await visibleOptions(page, input, optionSel, wait);
    if (opts.length) break;
  }
  const texts = await optionTexts(opts);
  const pick = exact ? exactOption : hasStaticOptions || !editable ? bestOption : bestPlace;
  const i = texts.indexOf(pick(texts, value) ?? "\u0000");
  if (i < 0) {
    if (editable) await input.fill("").catch(() => {});
    await input.press("Escape").catch(() => {});
    throw new Error(texts.length ? `no option matching "${value}"` : `no suggestions for "${value}"`);
  }
  await assertChoiceControl(opts[i]);
  await opts[i].click();
}

const TRUTHY = /^(yes|y|true|1|checked|agree|i agree)$/i;
const FALSY = /^(no|n|false|0|unchecked|disagree|i disagree|i do not agree)$/i;

async function setChecked(input: Locator, checked: boolean): Promise<void> {
  if (await input.isChecked() === checked) return;
  await input.setChecked(checked, { force: true }).catch(async () => {
    const id = await input.evaluate(el => CSS.escape(el.id));
    const label = id ? input.page().locator(`label[for="${id}"]`) : input.locator("xpath=ancestor::label[1]");
    await assertChoiceControl(label);
    if (await label.locator('button, a[href], input[type="submit"], input[type="image"]').count()) {
      throw new Error("the choice label contains an unrelated interactive control");
    }
    await label.click();
  });
  if (await input.isChecked() !== checked) throw new Error("the option did not retain the requested selection");
}

/** Radio / checkbox group (or Ashby yes/no buttons): click the option(s) matching value. */
async function fillChoice(loc: Locator, field: FormField, value: string): Promise<void> {
  const opts = field.options ?? [];
  const first = loc.first();
  const isButtons = (await loc.count()) === 1 && (await first.evaluate(e => e.tagName !== "INPUT"));
  if (isButtons) {
    const i = opts.indexOf(bestOption(opts, value) ?? "\u0000");
    if (i < 0) throw new Error(`no option matching "${value}"`);
    const button = first.locator("button").nth(i);
    await assertChoiceControl(button);
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click(); // clicking it again clears the answer
    return;
  }
  if (field.type === "checkbox" && opts.length === 1 && FALSY.test(value.trim())) {
    return setChecked(first, false);
  }
  const picks = field.type === "checkbox" && opts.length <= 1
    ? (TRUTHY.test(value.trim()) ? [0] : [])
    : (field.type === "checkbox" ? pickOptions(opts, value) : [bestOption(opts, value) ?? "\u0000"]).map(o => opts.indexOf(o));
  if (!picks.length || picks.some(i => i < 0)) throw new Error(`no option matching "${value}"`);
  if (field.type === "radio") return setChecked(loc.nth(picks[0]), true);
  for (const [i, input] of (await loc.all()).entries()) await setChecked(input, picks.includes(i));
}

/**
 * A date field gets the YYYY-MM-DD date fieldmap made. A native date input takes it as is. A text date picker
 * (react-datepicker) is typed in its display format, MM/DD/YYYY (ISO typed there lands a day early), and read back
 * after blur, because the picker redraws the text from what it parsed and clears what it could not.
 */
async function fillDate(el: Locator, iso: string, precision?: FormField["datePrecision"]): Promise<void> {
  const type = await el.getAttribute("type");
  if (precision === "month") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(iso)) throw new Error("a month and year are required");
    if (type === "month") return el.fill(iso);
  } else if (type === "date") return el.fill(iso);
  const typed = precision === "month" ? iso.replace(/^(\d{4})-(\d{2})$/, "$2/$1")
    : iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$2/$3/$1");
  await el.fill(typed);
  await el.press("Escape"); // closes the calendar so it does not cover the next field
  await el.blur();
  const shown = await el.inputValue();
  if (shown !== typed) throw new Error(`the date picker shows "${shown}" after typing ${typed}`);
}

/** Default fill for any scanned field. */
export async function fillField(page: Page, field: FormField, value: string): Promise<void> {
  const loc = page.locator(`[data-oa-key="${field.key}"]`);
  const el = loc.first();
  if (!(await loc.count()) || !(await el.isEnabled())) throw new Error("field is missing or disabled");
  switch (field.type) {
    case "file": return el.setInputFiles(value);
    case "select": {
      const label = bestOption(field.options ?? [], value, true) ?? value;
      const indices = await el.evaluate((select, label) => Array.from((select as HTMLSelectElement).options)
        .filter(o => !o.disabled && o.value !== "" && o.label.replace(/[*✱]/g, "").replace(/\s+/g, " ").trim() === label)
        .map(o => o.index), label);
      if (indices.length !== 1) throw new Error(`no unique option matching "${value}"`);
      await el.selectOption({ index: indices[0] });
      return;
    }
    case "combobox": return fillCombobox(page, el, value, !!field.options?.length);
    case "date": return fillDate(el, value, field.datePrecision);
    case "radio":
    case "checkbox": return fillChoice(loc, field, value);
    default:
      await el.fill(value);
  }
}

const THANKS = /thank you for (applying|your application|your interest|submitting)|application (has been |was )?(submitted|received)|we('ve| have) received your application|successfully submitted/i;

/** Success text visible on the page (body text only, not scripts). */
export async function thankYouVisible(page: Page): Promise<boolean> {
  const text = await page.locator("body").innerText({ timeout: 2000 }).catch(() => "");
  return THANKS.test(text);
}

export interface AdapterSpec {
  name: string;
  matches(url: string): boolean;
  applyUrl?(job: Job): string;
  scan: ScanConfig;
  submitSel: string;
  /** Explicit ATS navigation region. Only exact Next-style names on non-submit buttons may advance it. */
  wizard?: Adapter["wizard"];
  rescanConditions?: boolean;
  requireExplicitFinal?: boolean;
  /** Selector that only exists on the success state. */
  successSel?: string;
  /** URL pattern of the success page. */
  successUrl?: RegExp;
  /** Text visible only on the success state. */
  successText?: RegExp;
  /** See Adapter.strictSuccess. */
  strictSuccess?: boolean;
  /** See Adapter.submitRejected. */
  submitRejected?(page: Page): Promise<string | null>;
  /** Comboboxes whose label matches are search-backed (Greenhouse School): the open menu shows only the first page of a huge list, so no options are recorded and the fill types the value to search. */
  searchLabel?: RegExp;
  /** Runs before scanning (e.g. hop into an embedded iframe URL). */
  prepare?(page: Page): Promise<void>;
  /** Adapter-specific fill; return false to fall back to fillField. */
  fill?(page: Page, field: FormField, value: string): Promise<boolean>;
}

export function makeAdapter(spec: AdapterSpec): Adapter {
  const requiresFinal = !!spec.wizard || !!spec.requireExplicitFinal;
  const finalControl = async (page: Page) => {
    const candidates = await page.locator(spec.submitSel).filter({ visible: true }).all();
    // Multi-step ATSs may reuse the same element ID for Next and Submit Application.
    const finals = [];
    for (const candidate of candidates) {
      const labels = await candidate.evaluate(controlLabels).catch(() => []);
      const final = labels.some(isFinalSubmitLabel);
      if (!final || labels.some(label => isQuickSubmitControl(label) && !/^(submit application|kirim lamaran)$/i.test(label))) continue;
      if (labels.some(label => /^(next|continue|save (and|&) continue|review|lanjut|lanjutkan)$/i.test(label))) continue;
      if (await candidate.isEnabled()) finals.push(candidate);
    }
    return finals.length === 1 ? await finals[0].elementHandle({ timeout: 2000 }).catch(() => undefined) : undefined;
  };
  return {
    name: spec.name,
    matches: spec.matches,
    applyUrl: job => spec.applyUrl?.(job) ?? job.applyUrl ?? job.url,
    async discover(page) {
      await spec.prepare?.(page);
      await page.locator(spec.scan.root).first().waitFor({ timeout: 15_000 }).catch(() => {});
      const fields = await page.evaluate(scan, spec.scan);
      for (const f of fields) {
        if (f.type !== "combobox" || spec.searchLabel?.test(f.label)) continue;
        const opts = await readComboOptions(page, page.locator(`[data-oa-key="${f.key}"]`));
        if (opts.length) f.options = opts;
      }
      return fields;
    },
    async fill(page, field, value) {
      if (spec.fill && (await spec.fill(page, field, value))) return;
      if (field.type === "combobox" && spec.searchLabel?.test(field.label)) {
        return fillCombobox(page, page.locator(`[data-oa-key="${field.key}"]`).first(), value, false, undefined, true);
      }
      await fillField(page, field, value);
    },
    async confirmSubmitted(page) {
      if (spec.successUrl?.test(page.url())) return true;
      if (spec.successSel && (await page.locator(spec.successSel).filter({ visible: true }).count())) return true;
      if (spec.successText) return spec.successText.test(await page.locator("body").innerText({ timeout: 2000 }).catch(() => ""));
      return false;
    },
    strictSuccess: spec.strictSuccess,
    submitRejected: spec.submitRejected,
    wizard: spec.wizard,
    conditionalRoot: spec.rescanConditions ? spec.scan.root : undefined,
    finalControl: requiresFinal ? finalControl : undefined,
  };
}
