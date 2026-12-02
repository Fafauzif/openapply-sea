import { isWorkday } from "../detect.js";
import { makeAdapter, type Adapter } from "./common.js";

/**
 * Workday & enterprise ATS adapter: Workday-aware form/field/label selectors with generic fallbacks
 * for profile, education, and resume upload. Login-wall detection and resumable handoff live in engine.ts.
 */
export const workday: Adapter = makeAdapter({
  name: "workday",
  matches: isWorkday,
  scan: {
    root: '[data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"], main, form',
    container: '[data-automation-id^="formField"], fieldset, .form-group, .field, .form-field, li',
    labelSel: 'label, [data-automation-id="formLabel"]',
    requiredSel: '[aria-required="true"], .required',
  },
  wizard: {
    root: '[data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"]',
    next: '[data-automation-id="bottom-navigation-next-button"]',
  },
  // Workday can reuse the Next ID on Review. The shared wizard requires an explicit submit label.
  submitSel: '[data-automation-id="submitButton"], [data-automation-id="applyFlowPage"] button, [data-automation-id="applyFlowContainer"] button, form input[type="submit"]',
  successSel: '[data-automation-id="thankYouMessage"], [data-automation-id="applicationSubmitted"]',
  successText: /thank you for applying|application (has been |was )?(submitted|received)/i,
});
