import { isWorkable } from "../detect.js";
import { makeAdapter } from "./common.js";

const root = 'form[data-ui="application-form"], form[data-testid="application-form"], form#application-form';
const form = `:is(${root})`;

/** Workable uses the posting feed's apply URL. Keep wizard controls inside the candidate form. */
export const workable = makeAdapter({
  name: "workable",
  matches: isWorkable,
  scan: {
    root, strictRoot: true,
    container: '[data-ui="form-field"], [data-testid="form-field"], .form-field, fieldset',
    labelSel: 'legend, [data-ui="field-label"], label',
    uploadSel: '[data-ui="resume-dropzone"], [data-testid="resume-dropzone"], [data-dropzone]',
    requiredSel: '[data-required="true"], .required',
  },
  wizard: {
    root,
    next: `${form} button:is([data-ui="application-next"], [data-testid="application-next"])`,
  },
  submitSel: `${form} :is(button[type="submit"], input[type="submit"], button[data-ui="application-submit"])`,
  successSel: '[data-ui="application-confirmation"], [data-testid="application-confirmation"]',
  strictSuccess: true,
});
