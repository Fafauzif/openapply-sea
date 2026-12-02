import { createHash, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Page } from "playwright";
import * as db from "../db.js";
import { packPath, paths } from "../paths.js";
import { loadProfile, loadResume, saveProfile } from "../profile.js";
import { assertJobGeography } from "../match.js";
import { exclusive } from "../lock.js";
import { assertNotDuplicate } from "../prior.js";
import { assertOwnResume, pickResume } from "../resume-track.js";
import { alignPackInner, loadPack, packTodos, seedTodos } from "../tailor.js";
import { currentFill, saveFill, voidFill } from "../track.js";
import type { FillResult, FormField, FormInspection, Job, SubmitResult } from "../types.js";
import { ashby } from "./adapters/ashby.js";
import { avature } from "./adapters/avature.js";
import type { Adapter } from "./adapters/common.js";
import { thankYouVisible } from "./adapters/common.js";
import { generic } from "./adapters/generic.js";
import { greenhouse } from "./adapters/greenhouse.js";
import { lever } from "./adapters/lever.js";
import { recruitee } from "./adapters/recruitee.js";
import { smartrecruiters } from "./adapters/smartrecruiters.js";
import { successfactors } from "./adapters/successfactors.js";
import { teamtailor } from "./adapters/teamtailor.js";
import { workable } from "./adapters/workable.js";
import { workday } from "./adapters/workday.js";
import { closeBrowser as closeApplicationBrowser, closePage, fullPageShot, openPage, pageFor, trackPage } from "./browser.js";
import { detectCaptcha } from "./captcha.js";
import { adapterFor, clickApplyIfLanding, detectLoginWall, isQuickSubmitControl, refineForPage, type AdapterName } from "./detect.js";
import { isConsentPrompt, suggest, type MapContext } from "./fieldmap.js";
import { hasRequiredValue, wizardControls, wizardSnapshot, type UploadExpectation } from "./wizard.js";

const ADAPTERS: Record<AdapterName, Adapter> = { greenhouse, lever, ashby, workday, successfactors, smartrecruiters, workable, recruitee, avature, teamtailor, generic };
/** Which adapter drove each open job page (fill and submit must agree). */
const used = new Map<string, Adapter>();
/** Keep the same tab and completed step preview when a human must finish a prerequisite. */
const paused = new Map<string, { page: Page; completed: FillResult["filled"] }>();

/**
 * The fill a confirmation code belongs to. Submit only acts on the exact fill the user approved:
 * same process, same code, exact page URL, and current pack and selected attachments.
 */
type FinalControl = NonNullable<Awaited<ReturnType<NonNullable<Adapter["finalControl"]>>>>;
const tickets = new Map<string, {
  code: string; url: string; packHash: string; final?: FinalControl; step?: string; formState: string;
  fields: FormField[]; uploads: Map<string, UploadExpectation>;
}>();

const sameUrl = (a: string, b: string) => a.split("#")[0] === b.split("#")[0];
const MAX_STEP_ADVANCES = 8;
const MAX_CONDITIONAL_SCANS = 4;

export async function closeBrowser(): Promise<void> {
  tickets.clear();
  paused.clear();
  used.clear();
  await closeApplicationBrowser();
}

/** Drop any outstanding approval for this job before its page changes. */
function voidApproval(jobId: string, code?: string): void {
  void tickets.get(jobId)?.final?.dispose().catch(() => {});
  tickets.delete(jobId);
  if (!code || db.getApplication(jobId)?.confirmationCode === code) voidFill(jobId);
}

/** Whether this process holds an approvable fill for the job: its ticket, its open page and the adapter that filled it. */
export function canSubmit(jobId: string): boolean {
  const ticket = tickets.get(jobId);
  if (!ticket || openPage(jobId)?.url() !== ticket.url || !used.has(jobId)) return false;
  const receipt = currentFill(jobId);
  if (!receipt || receipt.code !== ticket.code || receipt.blanks.length || receipt.failed.length) return false;
  try { return packHash(jobId) === ticket.packHash; } catch { return false; }
}

function jobOrThrow(jobId: string): Job {
  const job = db.getJob(jobId);
  if (!job) throw new Error(`Unknown job ${jobId}. Search or sync first.`);
  assertJobGeography(job);
  return job;
}

async function open(job: Job): Promise<{ page: Page; adapter: Adapter }> {
  const continuation = paused.get(job.id);
  const existing = continuation?.page === openPage(job.id) ? continuation?.page : undefined;
  let page = existing ?? await pageFor(job.id, ADAPTERS[adapterFor(job.applyUrl || job.url)].applyUrl(job));
  let name = adapterFor(page.url());
  if (!existing && !(await detectLoginWall(page)) && !(await detectCaptcha(page)).interactive) {
    name = await refineForPage(page, name);
    const clicked = await clickApplyIfLanding(page);
    if (clicked.newPage) {
      page = clicked.newPage;
      trackPage(job.id, page);
    }
    if (clicked.clicked && !(await detectLoginWall(page)) && !(await detectCaptcha(page)).interactive) {
      name = await refineForPage(page, adapterFor(page.url()));
    } else if (clicked.clicked) name = adapterFor(page.url());
  }
  used.set(job.id, ADAPTERS[name]);
  return { page, adapter: ADAPTERS[name] };
}

/**
 * Profile, resume, pack and answers in one place. Without a usable pack PDF the resume is the user's own base PDF
 * for this role (pickResume: its resume track, else profile.resumePdf).
 */
function context(jobId: string, answers: Record<string, string> = {}): MapContext {
  const profile = loadProfile();
  const pack = loadPack(jobId);
  const job = db.getJob(jobId);
  const base = job && pickResume(profile, job)?.pdf;
  const resume = [pack?.resumePdf, base].find(p => p && existsSync(p));
  const cover = pack?.coverLetterPdf && existsSync(pack.coverLetterPdf) ? pack.coverLetterPdf : undefined;
  return {
    profile, resume: loadResume() ?? pack?.resume,
    answers: { ...(pack?.answers ?? {}), ...answers },
    files: { resume, cover }, coverLetter: pack?.coverLetter, job,
  };
}

function packHash(jobId: string, files = context(jobId).files): string {
  const pack = join(packPath(jobId), "pack.json");
  const digest = (path: string | undefined) => path ? createHash("sha256").update(readFileSync(path)).digest("hex") : null;
  return createHash("sha256").update(JSON.stringify([
    digest(existsSync(pack) ? pack : undefined), files.resume, digest(files.resume), files.cover, digest(files.cover),
  ])).digest("hex");
}

/** Bind the exact form owner, control destinations and current answer values without persisting candidate data. */
async function formFingerprint(target: FinalControl, root: string | undefined, fields: FormField[]): Promise<string | undefined> {
  const state = await target.evaluate(async (button, { root, keys }) => {
    if (!button.isConnected) return undefined;
    const native = button instanceof HTMLButtonElement || button instanceof HTMLInputElement ? button : undefined;
    const owner = native?.form ?? button.closest("form");
    const candidateRoot = root ? button.closest(root) : undefined;
    const scope = owner ?? candidateRoot;
    if (!scope || root && !candidateRoot || !scope.contains(button)) return undefined;
    if (keys.some(key => {
      const controls = Array.from(document.querySelectorAll(`[data-oa-key="${CSS.escape(key)}"]`));
      return !controls.length || controls.some(el => !scope.contains(el) || ("form" in el && owner && el.form !== owner));
    })) return undefined;
    const controls = [...new Set([
      ...Array.from(scope.querySelectorAll("input, select, textarea, [role=combobox], [aria-pressed], [aria-checked], [contenteditable=true]")),
      ...Array.from(owner?.elements ?? []),
    ])];
    const values = await Promise.all(controls.map(async el => {
      const id = [el.tagName, el.id, el.getAttribute("name"), el.getAttribute("type"), el.getAttribute("aria-valuetext"),
        el.getAttribute("aria-pressed"), el.getAttribute("aria-checked"), el.getAttribute("aria-selected"), el.getAttribute("aria-required")];
      if (el instanceof HTMLInputElement) {
        if (el.type !== "file") return [...id, el.value, el.checked, el.disabled, el.required];
        const files = await Promise.all(Array.from(el.files ?? [], async file => {
          const data = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
          return [file.name, file.size, Array.from(new Uint8Array(data))];
        }));
        return [...id, files, el.disabled, el.required];
      }
      if (el instanceof HTMLSelectElement) return [...id, Array.from(el.selectedOptions, option => [option.value, option.text]), el.disabled, el.required];
      if (el instanceof HTMLTextAreaElement) return [...id, el.value, el.disabled, el.required];
      return [...id, el.textContent?.trim()];
    }));
    return [scope.id, owner?.action, owner?.method, owner?.target, owner?.enctype,
      button.textContent?.trim(), button.getAttribute("aria-label"), native?.formAction, native?.formMethod,
      native?.formTarget, native?.formEnctype, native?.formNoValidate, values];
  }, { root, keys: fields.map(f => f.key) }).catch(() => undefined);
  return state ? createHash("sha256").update(JSON.stringify(state)).digest("hex") : undefined;
}

const fieldIdentity = (f: FormField) => JSON.stringify([f.type, f.label, f.options, f.datePrecision]);

function rekeyAnswers(answers: Record<string, string>, original: FormField[], current: FormField[]) {
  const reordered = Object.fromEntries(Object.entries(answers).filter(([key]) => !/^oa-\d+$/.test(key)));
  for (const f of original) {
    if (!Object.hasOwn(answers, f.key) || !/^oa-\d+$/.test(f.key)) continue;
    const identity = fieldIdentity(f);
    const found = current.filter(c => fieldIdentity(c) === identity);
    if (found.length === 1 && original.filter(c => fieldIdentity(c) === identity).length === 1) reordered[found[0].key] = answers[f.key];
  }
  return reordered;
}

function withSuggestions(fields: FormField[], ctx: MapContext): FormField[] {
  return fields.map(f => {
    const s = suggest(f, ctx);
    return s ? { ...f, suggested: s.value, source: s.source } : f;
  });
}

/** Saves a full-page screenshot; undefined (never an empty file) when the browser gives nothing back. */
async function screenshot(page: Page, jobId: string, tag = ""): Promise<string | undefined> {
  const png = await fullPageShot(page);
  if (!png) return undefined;
  mkdirSync(paths.screenshots, { recursive: true });
  const file = join(paths.screenshots, `${jobId.replace(/[^a-zA-Z0-9._-]/g, "_")}${tag}-${Date.now()}.png`);
  return writeFile(file, png).then(() => file, () => undefined);
}

async function consentChanged(page: Page, field: FormField): Promise<boolean> {
  if (!isConsentPrompt(field.label)) return false;
  if (field.type === "checkbox" && field.options?.length === 1) {
    return await hasRequiredValue(page, field) !== (field.suggested === "Yes");
  }
  return !field.suggested && await hasRequiredValue(page, field);
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");

/** Open the form, list fields with what OpenApply would put there, and the required questions it cannot answer. */
export function inspectForm(jobId: string): Promise<FormInspection> {
  return exclusive(jobId, () => inspectInner(jobId));
}

async function inspectInner(jobId: string): Promise<FormInspection> {
  const job = jobOrThrow(jobId);
  if (tickets.has(jobId)) voidApproval(jobId); // re-opening the form wipes what was filled
  const { page, adapter } = await open(job);
  const captcha = await detectCaptcha(page);
  const blocked = await detectLoginWall(page) || (adapter.wizard && captcha.interactive);
  const fields = blocked ? [] : withSuggestions(await adapter.discover(page), context(jobId));
  return {
    jobId, adapter: adapter.name, url: page.url(), fields,
    missing: fields.filter(f => f.required && !f.suggested).map(f => f.label),
    captchaDetected: captcha.interactive,
  };
}

/**
 * Fill every field it can (never submits). Answers are keyed by field label (or key) and override the pack.
 * `remember` saves the agent's answers into profile.savedAnswers for future forms.
 */
export function fillForm(jobId: string, answers: Record<string, string> = {}, remember = false, force = false): Promise<FillResult> {
  // Take the lock first so a racing submit queues behind this fill. Required form questions nobody answered
  // become TODOs, so the gate in fillInner refuses instead of leaving them blank.
  return exclusive(jobId, async () => {
    assertNotDuplicate(jobId, force); // the same role already went in under another job id: before the pack is touched
    assertOwnResume(jobId); // before the form or the pack is touched
    await alignPackInner(jobId, answers);
    return fillInner(jobId, answers, remember);
  });
}

export const fillApplication = fillForm;

async function fillInner(jobId: string, answers: Record<string, string>, remember: boolean): Promise<FillResult> {
  const job = jobOrThrow(jobId);
  if (db.getApplication(jobId)?.status === "submitted") throw new Error(`${jobId} is already submitted.`);
  const ctx = context(jobId, answers);
  // Every fill path (dashboard run, MCP tool) refuses here, before the form is touched.
  // A drafted answer the user has not reviewed is unfinished, unless this fill passes its own answer for it.
  const drafted = Object.fromEntries(Object.entries(loadPack(jobId)?.drafted ?? {}).filter(([q]) => !Object.hasOwn(answers, q)));
  const todos = packTodos({ answers: ctx.answers, coverLetter: ctx.coverLetter, drafted });
  if (todos.length) throw new Error(`Cannot fill ${jobId}: unfinished answers (TODO or blank): ${todos.join(", ")}. Finish them first.`);
  const startingPackHash = packHash(jobId, ctx.files);
  voidApproval(jobId);
  const { page, adapter } = await open(job);
  const previous = paused.get(jobId);
  const completed = previous?.page === page ? [...previous.completed] : [];
  const filled: FillResult["filled"] = [...completed];
  const skipped: FillResult["skipped"] = [];
  const blanks: string[] = [], failed: string[] = [], unanswered: string[] = [];
  const skip = (f: FormField, reason: string) => skipped.push({ key: f.key, label: f.label, reason });
  const pause = async (status: "login_required" | "needs_human", message: string, captchaDetected = false): Promise<FillResult> => {
    paused.set(jobId, { page, completed });
    await page.bringToFront().catch(() => {});
    seedTodos(jobId, unanswered);
    const shot = await screenshot(page, jobId);
    db.setApplication(jobId, { status: "needs_human", confirmationCode: undefined });
    db.addEvent(jobId, status, JSON.stringify({ url: page.url(), summary: message, screenshot: shot ? basename(shot) : undefined }));
    return { jobId, status, url: page.url(), message, filled, skipped, blanks, failed, confirmationCode: "", captchaDetected, screenshot: shot };
  };
  const login = () => pause("login_required", `Login required at ${page.url()}. Sign in using the open browser window, then run fill_application again to resume.`);
  const challenge = () => pause("needs_human", "CAPTCHA on this step. Complete it in the open browser, then fill again.", true);
  const wizard = adapter.wizard;
  const root = wizard?.root ?? adapter.conditionalRoot;
  const origin = new URL(page.url()).origin;
  const seenSteps = new Set<string>();
  const byKey = new Map<string, string>();
  let final: FinalControl | undefined;
  let step: string | undefined;
  let reviewFields: FormField[] = [];
  let reviewUploads = new Map<string, UploadExpectation>();
  let captcha = await detectCaptcha(page);

  for (let advances = 0; ; advances++) {
    if (await detectLoginWall(page)) return login();
    if (wizard && captcha.interactive) return challenge();
    const stepUrl = page.url();
    const initial = root ? await wizardSnapshot(page, root) : undefined;
    if (root && !initial) {
      if (captcha.interactive) return challenge();
      return pause("needs_human", "The application step could not be identified. Continue in the open browser, then fill again.");
    }
    if (initial) {
      const identity = `${page.url().split("#")[0]}\n${initial.signature}`;
      if (seenSteps.has(identity)) return pause("needs_human", "The application returned to a previous step. Continue in the open browser, then fill again.");
      seenSteps.add(identity);
    }

    // Numeric keys belong to the inspected step. After advancing, only question labels carry across.
    const original = await adapter.discover(page);
    if (advances === 0) for (const f of original) byKey.set(f.key, f.label);
    const firstFill = filled.length;
    const firstSkip = skipped.length;
    let fields = original;
    let current = initial;
    let stable = false;
    for (let pass = 0; pass < MAX_CONDITIONAL_SCANS; pass++) {
      const scanned = fields;
      const adjusted = pass === 0 && advances === 0 ? ctx.answers : rekeyAnswers(ctx.answers, advances === 0 ? original : [], scanned);
      reviewFields = withSuggestions(scanned, { ...ctx, answers: adjusted });
      reviewUploads = new Map();
      filled.splice(firstFill);
      skipped.splice(firstSkip);
      blanks.splice(0);
      failed.splice(0);
      unanswered.splice(0);
      // Lever may extract values from the resume. Fill its attachment before other answers.
      const ordered = [...reviewFields.filter(f => f.type === "file"), ...reviewFields.filter(f => f.type !== "file")];
      for (const f of ordered) {
        if (page.url() !== stepUrl) break;
        if (isQuickSubmitControl(f.label)) {
          skip(f, "quick-submit control guarded");
          if (f.required) failed.push(f.label);
          continue;
        }
        if (!f.suggested) {
          const consent = isConsentPrompt(f.label);
          const held = root && (f.required || consent) && await hasRequiredValue(page, f);
          if (held && consent) {
            failed.push(f.label);
            skip(f, "current consent selection needs your explicit answer");
            continue;
          }
          if (!f.required) { skip(f, "optional, no answer"); continue; }
          if (held) continue;
          skip(f, f.type === "file" ? "no file for this upload (resume PDF missing?)" : "required, no answer: ask the user");
          blanks.push(f.label);
          if (f.type !== "file") unanswered.push(f.label);
          continue;
        }
        try {
          const bytes = f.type === "file" ? readFileSync(f.suggested) : undefined;
          const upload = bytes ? { name: basename(f.suggested), size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } : undefined;
          if (!upload || !pass || !(await hasRequiredValue(page, f, upload))) {
            await adapter.fill(page, f, f.suggested, ctx.files);
            if (upload) await page.waitForTimeout(800);
          }
          if (upload) reviewUploads.set(f.key, upload);
          if ((upload || root && f.required) && !(await hasRequiredValue(page, f, upload))) {
            if (upload || f.required) failed.push(f.label);
            skip(f, "fill failed: the required value or selected file was empty or invalid after filling");
          } else filled.push({ key: f.key, label: f.label, value: upload?.name ?? f.suggested });
        } catch (e) {
          skip(f, `fill failed: ${(e as Error).message.split("\n")[0]}`);
          if (f.required || f.type === "file" || isConsentPrompt(f.label)) failed.push(f.label);
        }
      }

      if (root && reviewFields.some(f => f.suggested && /^(checkbox|radio|select|combobox)$/.test(f.type))) await page.waitForTimeout(250);
      if (page.url() !== stepUrl || await detectLoginWall(page)) {
        return pause("needs_human", "The application moved while being filled. Review it in the open browser, then fill again.");
      }
      const after = root ? await wizardSnapshot(page, root) : undefined;
      if (root && (!after || !initial || after.stepKey !== initial.stepKey)) {
        return pause("needs_human", "The application step changed while being filled. Review it in the open browser, then fill again.");
      }
      if (!after || after.signature === current?.signature) {
        stable = true;
        current = after;
        break;
      }
      current = after;
      fields = await adapter.discover(page);
    }
    if (!stable) return pause("needs_human", "Conditional questions kept changing. Review the current form in the open browser, then fill again.");
    for (const f of reviewFields) {
      const upload = reviewUploads.get(f.key);
      if (failed.includes(f.label) || blanks.includes(f.label)) continue;
      if ((upload || root && f.required) && !(await hasRequiredValue(page, f, upload)) || await consentChanged(page, f)) failed.push(f.label);
    }

    captcha = await detectCaptcha(page);
    if (!wizard) {
      if (adapter.finalControl) {
        final = await adapter.finalControl(page);
        if (!final) return pause("needs_human", "No unambiguous final submit control is available. Continue in the open browser, then fill again.", captcha.interactive);
      }
      step = current?.signature;
      break;
    }
    if (await detectLoginWall(page)) return login();
    if (captcha.interactive) return challenge();
    if (!current) {
      return pause("needs_human", "The application step changed while being filled. Review it in the open browser, then fill again.");
    }
    if (current.invalid && !blanks.length && !failed.length) {
      return pause("needs_human", "The current step has a validation error. Correct it in the open browser, then fill again.");
    }
    if (blanks.length || failed.length) {
      return pause("needs_human", "Required fields are blank, invalid or could not be filled. Complete them before continuing.");
    }
    if (current.unresolved) {
      return pause("needs_human", "A required control needs manual input. Complete it in the open browser, then fill again.");
    }
    const controls = await wizardControls(page, adapter);
    if (controls.ambiguity) return pause("needs_human", controls.ambiguity);
    if (controls.final) {
      final = controls.final;
      step = current.signature;
      break;
    }
    if (!controls.next || !current.ready || current.review || advances >= MAX_STEP_ADVANCES) {
      await controls.next?.dispose();
      return pause("needs_human", "No clear next step or final submit control is available. Continue in the open browser, then fill again.");
    }

    const before = page.url();
    const clicked = await controls.next.click({ timeout: 5000 }).then(() => true, () => false);
    await controls.next.dispose();
    if (!clicked) return pause("needs_human", "Could not activate the next step. Continue in the open browser, then fill again.");

    let advanced = false;
    for (const until = Date.now() + 2500; Date.now() < until && !page.isClosed();) {
      if (await detectLoginWall(page)) {
        completed.push(...filled.slice(firstFill));
        return login();
      }
      captcha = await detectCaptcha(page);
      if (captcha.interactive) {
        const after = await wizardSnapshot(page, wizard.root);
        if (after?.ready && after.signature !== current.signature) completed.push(...filled.slice(firstFill));
        return challenge();
      }
      if (new URL(page.url()).origin !== origin) {
        return pause("needs_human", "The application moved to another site. Confirm the destination in the open browser, then fill again.");
      }
      const after = await wizardSnapshot(page, wizard.root);
      if (after?.ready && (!sameUrl(page.url(), before) || after.signature !== current.signature)) {
        advanced = true;
        break;
      }
      if (after?.invalid) {
        return pause("needs_human", "The application reported a validation error. Correct it in the open browser, then fill again.");
      }
      await page.waitForTimeout(100).catch(() => {});
    }
    if (!advanced) return pause("needs_human", "The application did not advance. Continue in the open browser, then fill again.");
    completed.push(...filled.slice(firstFill));
  }

  if (captcha.interactive) await page.bringToFront().catch(() => {});
  if (captcha.invisible && !captcha.interactive) {
    skipped.push({ key: "captcha", label: "CAPTCHA", reason: `hasInvisibleCaptcha (${captcha.kinds.join(", ")}): background check only, usually passes in a real browser` });
  }
  const reviewUrl = page.url();
  const shot = await screenshot(page, jobId);
  const reviewStep = root ? await wizardSnapshot(page, root) : undefined;
  const formState = final ? await formFingerprint(final, root, reviewFields) : undefined;
  if (!formState || reviewUrl !== page.url() || root && (!reviewStep || reviewStep.signature !== step) || startingPackHash !== packHash(jobId)) {
    await final?.dispose();
    return pause("needs_human", "The application form or pack changed during fill. Review it and fill again.");
  }
  paused.delete(jobId);
  seedTodos(jobId, unanswered);
  const confirmationCode = newCode();
  saveFill(jobId, { at: new Date().toISOString(), code: confirmationCode, filled, blanks, failed }); // before the code goes live
  tickets.set(jobId, { code: confirmationCode, url: reviewUrl, packHash: packHash(jobId), final, step, formState, fields: reviewFields, uploads: reviewUploads });
  db.setApplication(jobId, { status: "filled", confirmationCode });
  db.addEvent(jobId, "filled", JSON.stringify({
    summary: `${filled.length} filled, ${blanks.length} required missing via ${adapter.name}`,
    screenshot: shot ? basename(shot) : undefined,
  }));

  if (remember && Object.keys(answers).length) {
    const saved = Object.fromEntries(Object.entries(answers).map(([k, v]) => [byKey.get(k) ?? k, v]));
    saveProfile({ savedAnswers: saved });
  }
  return { jobId, status: "filled", url: page.url(), filled, skipped, blanks, failed, screenshot: shot, confirmationCode, approvalCode: confirmationCode, captchaDetected: captcha.interactive };
}

type Outcome = { kind: "submitted" | "captcha" | "timeout" } | { kind: "rejected"; why: string };

async function waitForOutcome(page: Page, adapter: Adapter, formUrl: string, timeoutMs: number): Promise<Outcome> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !page.isClosed()) {
    await page.waitForTimeout(500);
    if (await adapter.confirmSubmitted(page).catch(() => false)) return { kind: "submitted" };
    const why = await adapter.submitRejected?.(page).catch(() => null);
    if (why) return { kind: "rejected", why };
    if (!adapter.strictSuccess) {
      const moved = page.url().split("#")[0] !== formUrl.split("#")[0];
      const thanks = await thankYouVisible(page);
      const formGone = !(await page.locator("form").filter({ visible: true }).count().catch(() => 1));
      if (thanks && (moved || formGone)) return { kind: "submitted" };
      if (moved && /thank|confirm|success|submitted/i.test(page.url())) return { kind: "submitted" };
    }
    if ((await detectCaptcha(page).catch(() => ({ interactive: false }))).interactive) return { kind: "captcha" };
  }
  return { kind: "timeout" };
}

async function visibleErrors(page: Page): Promise<string[]> {
  const texts = await page.locator('[role="alert"], .error-message, .error, [class*="error"]:not(:has(*))')
    .filter({ visible: true }).allInnerTexts().catch(() => [] as string[]);
  return [...new Set(texts.map(t => t.trim()).filter(Boolean))].slice(0, 5);
}

/**
 * Submit the open, filled form. Requires the code fill returned (shown to the user, who said yes)
 * or status 'approved'. Never solves CAPTCHAs: a challenge ends in needs_human with the browser left open.
 */
export function submitForm(jobId: string, confirmationCode?: string): Promise<SubmitResult> {
  return exclusive(jobId, () => submitInner(jobId, confirmationCode));
}

async function submitInner(jobId: string, confirmationCode?: string): Promise<SubmitResult> {
  jobOrThrow(jobId);
  const app = db.getApplication(jobId);
  if (app?.status === "submitted") throw new Error(`${jobId} is already submitted.`);
  const ticket = tickets.get(jobId);
  const page = openPage(jobId);
  const adapter = used.get(jobId);
  if (!app || !ticket || !page || !adapter || !["filled", "approved"].includes(app.status) || app.confirmationCode !== ticket.code) {
    throw new Error("Submit refused: there is no filled form awaiting approval for this job in this session (browser closed, process restarted, or the form was re-opened). Run fill again, show the user the new preview, and submit with the new code.");
  }
  const codeOk = !!confirmationCode && confirmationCode.trim().toUpperCase() === ticket.code;
  const receipt = currentFill(jobId, app);
  if (!(codeOk || confirmationCode === undefined && app.status === "approved" && receipt?.approvedAt)) {
    throw new Error("Submit refused: no user approval. Show the user the fill preview (screenshot and filled fields), get an explicit yes, then call submit with the confirmation code from fill (or the user approves in the dashboard).");
  }
  if (!receipt) throw new Error("Submit refused: the current fill receipt is missing. Run fill and review it again.");
  const { blanks, failed } = receipt;
  if (blanks.length) {
    throw new Error(`Submit refused: required fields are blank on the form (answer them, run fill again, get a fresh yes): ${blanks.join(", ")}`);
  }
  if (failed.length) throw new Error(`Submit refused: required fields could not be filled: ${failed.join(", ")}`);
  const refuse = (reason: string): never => {
    voidApproval(jobId, ticket.code);
    throw new Error(`Submit refused: ${reason}. Run fill again and get a fresh yes.`);
  };
  const checkBinding = () => {
    if (page.url() !== ticket.url) refuse(`the page moved since it was filled (${page.url()})`);
    let currentHash: string;
    try { currentHash = packHash(jobId); } catch { return refuse("the pack or selected attachment could not be read"); }
    if (currentHash !== ticket.packHash) refuse("the pack or selected attachment changed after fill");
  };
  checkBinding();
  const target = ticket.final;
  if (!target) return refuse("the reviewed final control is missing");
  const root = adapter.wizard?.root ?? adapter.conditionalRoot;
  const current = root ? await wizardSnapshot(page, root) : undefined;
  const controls = adapter.wizard ? await wizardControls(page, adapter) : { final: await adapter.finalControl?.(page) };
  const sameFinal = controls.final && await target.evaluate((el, other) => el === other, controls.final).catch(() => false);
  await controls.final?.dispose();
  await controls.next?.dispose();
  const stepChanged = root && (!current || current.signature !== ticket.step || current.invalid || current.unresolved);
  if (!sameFinal || stepChanged || await detectLoginWall(page)) refuse("the application step changed after fill");
  for (const field of ticket.fields) {
    const upload = ticket.uploads.get(field.key);
    if ((field.required || upload) && !(await hasRequiredValue(page, field, upload))) refuse(`the reviewed form is missing or has an invalid value for ${field.label}`);
    if (await consentChanged(page, field)) refuse(`the current selection for ${field.label} differs from your answer`);
  }

  const job = jobOrThrow(jobId);
  const elsewhere = { applyUrl: adapter.applyUrl(job), resume: context(jobId).files.resume };
  const finish = async (outcome: SubmitResult["outcome"], detail: string, extra: Partial<SubmitResult> = {}): Promise<SubmitResult> => {
    const shot = await screenshot(page, jobId, `-${outcome}`);
    db.setApplication(jobId, outcome === "submitted"
      ? { status: "submitted", submittedAt: new Date().toISOString(), confirmationCode: undefined }
      : { status: "needs_human", confirmationCode: undefined });
    db.addEvent(jobId, outcome, JSON.stringify({ summary: detail, screenshot: shot ? basename(shot) : undefined, ...extra }));
    // The confirmation is on the screenshot; the tab has nothing left to do. Anything else stays open for the user.
    if (outcome === "submitted") { used.delete(jobId); await closePage(jobId); }
    return { jobId, outcome, detail, screenshot: shot, ...extra };
  };
  /** Lever's invisible hCaptcha fails in the automated profile and passes in the user's own browser. */
  const inOwnBrowser = `Finish in your normal browser: open ${elsewhere.applyUrl}, attach ${elsewhere.resume ?? "your resume PDF"}, submit, and record it with update_application (status submitted) once the page reads "Application submitted!".`;

  const before = await detectCaptcha(page);
  if (await formFingerprint(target, root, ticket.fields) !== ticket.formState) refuse("the application answers or destination changed after review");
  checkBinding();
  if (!db.consumeFillCode(jobId, ticket.code, !codeOk)) refuse("approval is no longer current");
  tickets.delete(jobId); // single use, whatever happens next
  if (before.interactive) {
    await target.dispose().catch(() => {});
    return finish("needs_human", `CAPTCHA on the page (${before.kinds.join(", ")}). OpenApply does not solve CAPTCHAs: the browser is left open for the user to finish and submit.`);
  }
  const formUrl = page.url();
  try {
    await target.click({ timeout: 5000 });
  } catch (e) {
    return finish("failed", `Could not click submit: ${(e as Error).message.split("\n")[0]}. The browser is left open.`);
  } finally {
    await target.dispose().catch(() => {});
  }
  const outcome = await waitForOutcome(page, adapter, formUrl, 20_000);
  if (outcome.kind === "submitted") return finish("submitted", `Submitted via ${adapter.name}; confirmation seen at ${page.url()}`);
  if (outcome.kind === "rejected") {
    return finish("verification_failed", `NOT submitted: ${outcome.why}. Clearing a CAPTCHA in the OpenApply window does not help here. ${inOwnBrowser}`, elsewhere);
  }
  if (outcome.kind === "captcha") {
    return adapter.name === "lever"
      ? finish("needs_human", `A CAPTCHA challenge appeared after clicking submit; Lever usually rejects this window even after it is cleared. ${inOwnBrowser}`, elsewhere)
      : finish("needs_human", "A CAPTCHA challenge appeared after clicking submit. The browser is left open for the user to complete it.");
  }
  const errs = await visibleErrors(page);
  return finish("failed", errs.length
    ? `The form did not submit. Errors shown: ${errs.join(" | ")}. The browser is left open.`
    : "No confirmation seen within 20 s. Check the open browser before retrying (it may have submitted).");
}
