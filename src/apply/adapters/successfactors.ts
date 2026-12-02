import { isSuccessFactors } from "../detect.js";
import { makeAdapter } from "./common.js";

/** Recruiting Management candidate application on a SuccessFactors career site. */
export const successfactors = makeAdapter({
  name: "successfactors",
  matches: isSuccessFactors,
  scan: {
    root: '#candidateApplication, form[id*="candidate" i], form[id*="application" i], main, form',
    container: '.sf-field, .form-group, .form-field, [data-field-id], fieldset',
    labelSel: '.field-label, label, legend',
    requiredSel: '.required, [data-required="true"]',
    uploadSel: '.file-dropzone, [data-dropzone], [role="button"]',
  },
  wizard: {
    root: '#candidateApplication, form[id*="candidate" i], form[id*="application" i], main, form',
    next: '#candidateApplication button[data-action="next"], form[id*="application" i] button[data-action="next"]',
  },
  submitSel: 'form button[type="submit"], form input[type="submit"], #candidateApplication [data-action="submit"]',
  successSel: '#applicationConfirmation, [data-page="application-confirmation"]',
});
