import { isRecruitee } from "../detect.js";
import { makeAdapter } from "./common.js";

const root = 'form[data-cy="application-form"], form[data-testid="application-form"], form#application-form';
const form = `:is(${root})`;

/** Candidate fields on a hosted Recruitee careers page. */
export const recruitee = makeAdapter({
  name: "recruitee",
  matches: isRecruitee,
  scan: {
    root, strictRoot: true,
    container: '.application-form__question, [data-cy="application-question"], .form-field, fieldset',
    labelSel: 'legend, .application-form__question-label, label',
    uploadSel: '.application-form__upload, [data-cy="resume-upload"], [data-dropzone]',
    requiredSel: '[data-required="true"], .required',
  },
  wizard: {
    root,
    next: `${form} button:is([data-cy="application-next"], [data-testid="application-next"])`,
  },
  submitSel: `${form} :is(button[type="submit"], input[type="submit"], button[data-cy="application-submit"])`,
  successSel: '[data-cy="application-confirmation"], [data-testid="application-confirmation"]',
  strictSuccess: true,
});
