import { isAvature } from "../detect.js";
import { makeAdapter } from "./common.js";

const root = 'form#applicationForm, form#candidateApplication, form[data-testid="application-form"]';
const form = `:is(${root})`;

/** Avature layouts vary by tenant. Require an identified candidate application form. */
export const avature = makeAdapter({
  name: "avature",
  matches: isAvature,
  scan: {
    root, strictRoot: true,
    container: '.fieldSpec, .form-field, [data-field-id], fieldset',
    labelSel: 'legend, .fieldSpec__label, label',
    uploadSel: '.file-dropzone, [data-dropzone], [data-testid="resume-upload"]',
    requiredSel: '[data-required="true"], .required',
  },
  wizard: {
    root,
    next: `${form} button:is([data-action="next"], [data-testid="application-next"])`,
  },
  submitSel: `${form} :is(button[type="submit"], input[type="submit"], button[data-action="submit"])`,
  successSel: '#applicationConfirmation, [data-testid="application-confirmation"]',
  strictSuccess: true,
});
