import { isTeamtailor } from "../detect.js";
import { makeAdapter } from "./common.js";

const root = 'form[data-controller~="job-application-form"], form#job-application-form, form[data-testid="application-form"]';
const form = `:is(${root})`;

/** Job applications on hosted Teamtailor career sites. Exclude separate Connect forms. */
export const teamtailor = makeAdapter({
  name: "teamtailor",
  matches: isTeamtailor,
  scan: {
    root, strictRoot: true,
    container: '[data-job-application-form-target="question"], .form-field, fieldset',
    labelSel: 'legend, [data-question-label], label',
    uploadSel: '[data-dropzone], [data-testid="resume-upload"]',
    requiredSel: '[data-required="true"], .required',
  },
  wizard: {
    root,
    next: `${form} button:is([data-job-application-form-target="next"], [data-testid="application-next"])`,
  },
  submitSel: `${form} :is(button[type="submit"], input[type="submit"], button[data-job-application-form-target="submit"])`,
  successSel: '[data-testid="application-confirmation"], [data-job-application-form-target="confirmation"]',
  strictSuccess: true,
});
