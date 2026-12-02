import type { Job } from "../../types.js";
import { isGreenhouse, refineForPage } from "../detect.js";
import { makeAdapter } from "./common.js";

/**
 * Greenhouse. New boards (job-boards.greenhouse.io): .field-wrapper questions, react-select
 * comboboxes, visually hidden file inputs behind "Attach". Legacy boards: #application_form .field.
 */
export const greenhouse = makeAdapter({
  name: "greenhouse",
  matches: isGreenhouse,
  rescanConditions: true,
  requireExplicitFinal: true,
  applyUrl(job: Job) {
    const native = job.id.split(":").pop();
    if (job.ats === "greenhouse" && job.boardSlug && native && /^\d+$/.test(native)) {
      return `https://job-boards.greenhouse.io/${job.boardSlug}/jobs/${native}`;
    }
    return job.applyUrl || job.url;
  },
  async prepare(page) {
    if (!isGreenhouse(page.url()) || !(await page.locator("#application-form, #application_form").count())) {
      await refineForPage(page, "generic");
    }
  },
  scan: {
    root: "#application-form, #application_form, form", strictRoot: true,
    container: ".field-wrapper, .eeoc__question__wrapper, .phone-input__country, .phone-input__phone, .file-upload, #application_form .field, fieldset",
    labelSel: ".upload-label, label.label, label.select__label, legend:not(.visually-hidden)",
    skip: ".iti__dropdown-content, .iti__search-input",
  },
  async fill(page, field, value) {
    if (field.type !== "tel") return false;
    const input = page.locator(`[data-oa-key="${field.key}"]`).first();
    const prefix = await input.evaluate(el => {
      // A native or ARIA country selector can explicitly designate a separate country code.
      const country = el.closest(".phone-input")?.querySelector('.phone-input__country :is(select, button[role="combobox"])');
      const selected = country instanceof HTMLSelectElement ? country.selectedOptions[0]?.textContent : country?.getAttribute("aria-valuetext");
      return selected?.match(/\+\d{1,3}\b/)?.[0];
    });
    if (!prefix) return false;
    const number = value.trim().replace(/[ .()-]/g, "");
    if (!number.startsWith(prefix) || !/^\d{5,14}$/.test(number.slice(prefix.length))) {
      throw new Error("the phone number does not match the selected country code");
    }
    await input.fill(number.slice(prefix.length));
    return true;
  },
  searchLabel: /^school$/i,
  submitSel: '#application-form button[type="submit"], #application_form #submit_app, button[type="submit"]',
  successSel: ".application--confirmation, #application_confirmation, [data-testid='confirmation']",
  successUrl: /\/confirmation\b|\/thank[-_]?you/i,
});
