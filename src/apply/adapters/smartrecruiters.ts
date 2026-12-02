import { isSmartRecruiters } from "../detect.js";
import { makeAdapter } from "./common.js";

/** Candidate application on a hosted SmartRecruiters job page. */
export const smartrecruiters = makeAdapter({
  name: "smartrecruiters",
  matches: isSmartRecruiters,
  scan: {
    root: '[data-testid="application-form"], #application-form, main, form',
    container: '.form-group, .field-wrapper, [data-testid="form-field"], fieldset',
    labelSel: '.field-label, label, legend',
    requiredSel: '.required, [data-required="true"]',
    uploadSel: '[data-testid="resume-dropzone"], [data-dropzone], [role="button"]',
  },
  wizard: {
    root: '[data-testid="application-form"], #application-form, main, form',
    next: '[data-testid="application-next"], #application-form button[data-action="next"]',
  },
  submitSel: '[data-testid="application-submit"], form button[type="submit"], form input[type="submit"]',
  successSel: '[data-testid="application-confirmation"], #application-confirmation',
});
