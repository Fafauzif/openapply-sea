import { test } from "node:test";
import assert from "node:assert/strict";
import type { FormField, Profile } from "../src/types.js";

const fm = await import("../src/apply/fieldmap.js");
const { suggest, inferJurisdiction } = fm;

const yesNo = (label: string): FormField => ({
  key: label,
  label,
  type: "select",
  required: true,
  options: ["Yes", "No"],
});

const text = (label: string, type: FormField["type"] = "text"): FormField => ({
  key: label,
  label,
  type,
  required: true,
});

test("inferJurisdiction resolves SG, ID, US from label first then job location", () => {
  const inferJurisdiction = (fm as Record<string, unknown>).inferJurisdiction as
    | ((label: string, job?: { location: string; remote: boolean }) => "ID" | "SG" | "US" | undefined)
    | undefined;
  assert.equal(typeof inferJurisdiction, "function", "inferJurisdiction must be exported");
  assert.equal(inferJurisdiction!("Are you legally authorized to work in Singapore?"), "SG");
  assert.equal(inferJurisdiction!("Do you require visa sponsorship?", { location: "Singapore", remote: false }), "SG");
  assert.equal(inferJurisdiction!("Do you require visa sponsorship?", { location: "Jakarta, Indonesia", remote: false }), "ID");
  assert.equal(inferJurisdiction!("Are you authorized to work in Indonesia?"), "ID");
  assert.equal(inferJurisdiction!("Are you legally authorized to work in the United States?"), "US");
  assert.equal(inferJurisdiction!("Will you require visa sponsorship?", { location: "New York, NY", remote: false }), "US");
  assert.equal(inferJurisdiction!("Will you require visa sponsorship?", { location: "Remote", remote: true }), undefined);
});

test("SG work authorization reads workAuthByCountry.SG and never leaks workAuthorizedUS or ID", () => {
  const sgFalseProfile: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    location: "Jakarta, Indonesia",
    workAuthorizedUS: true,
    workAuthByCountry: { ID: true, SG: false },
    sponsorshipByCountry: { ID: false, SG: true },
  };
  const sgJob = { location: "Singapore", remote: false };
  assert.equal(
    suggest(yesNo("Are you legally authorized to work in Singapore?"), { answers: {}, files: {}, profile: sgFalseProfile, job: sgJob })?.value,
    "No",
  );
  assert.equal(
    suggest(yesNo("Do you require visa sponsorship?"), { answers: {}, files: {}, profile: sgFalseProfile, job: sgJob })?.value,
    "Yes",
  );

  const sgUnsetProfile: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    location: "Jakarta, Indonesia",
    workAuthorizedUS: true,
    needsSponsorship: false,
    workAuthByCountry: { ID: true },
    sponsorshipByCountry: { ID: false },
  };
  assert.equal(
    suggest(yesNo("Are you legally authorized to work in Singapore?"), { answers: {}, files: {}, profile: sgUnsetProfile, job: sgJob }),
    undefined,
  );
  assert.equal(
    suggest(yesNo("Do you require visa sponsorship?"), { answers: {}, files: {}, profile: sgUnsetProfile, job: sgJob }),
    undefined,
  );
});

test("ID work authorization and sponsorship read workAuthByCountry.ID / sponsorshipByCountry.ID", () => {
  const idProfile: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    location: "Jakarta, Indonesia",
    workAuthorizedUS: false,
    needsSponsorship: true,
    workAuthByCountry: { ID: true, SG: false },
    sponsorshipByCountry: { ID: false, SG: true },
  };
  const idJob = { location: "Jakarta, Indonesia", remote: false };
  assert.equal(
    suggest(yesNo("Do you require visa sponsorship?"), { answers: {}, files: {}, profile: idProfile, job: idJob })?.value,
    "No",
  );
  assert.equal(
    suggest(yesNo("Are you legally authorized to work?"), { answers: {}, files: {}, profile: idProfile, job: idJob })?.value,
    "Yes",
  );

  // Unset ID key returns undefined even if workAuthorizedUS is set
  const idUnset: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    location: "Jakarta, Indonesia",
    workAuthorizedUS: true,
    needsSponsorship: false,
  };
  assert.equal(
    suggest(yesNo("Are you legally authorized to work in Indonesia?"), { answers: {}, files: {}, profile: idUnset, job: idJob }),
    undefined,
  );
});

test("earliest start date and availability prefer academicAvailability.earliestStartNote over noticePeriod", () => {
  const profile: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    noticePeriod: "Immediately",
    academicAvailability: {
      semesterEnd: "2026-06-15",
      earliestStartNote: "June 2026 (after spring semester)",
    },
  };
  const ctx = { answers: {}, files: {}, profile };
  assert.equal(suggest(text("Earliest start date"), ctx)?.value, "June 2026 (after spring semester)");
  assert.equal(suggest(text("When can you start?"), ctx)?.value, "June 2026 (after spring semester)");
  assert.equal(suggest(text("Available to start"), ctx)?.value, "June 2026 (after spring semester)");
  assert.equal(suggest(text("Availability"), ctx)?.value, "June 2026 (after spring semester)");
  assert.equal(suggest(text("Tanggal mulai"), ctx)?.value, "June 2026 (after spring semester)");
  assert.equal(suggest(text("Kapan bisa mulai?"), ctx)?.value, "June 2026 (after spring semester)");
});

test("GPA, IPK, GPA Scale, TOEFL, and expected graduation year map from academicAvailability and education[0]", () => {
  const profile: Profile = {
    firstName: "Fauzi",
    lastName: "Test",
    email: "f@example.com",
    academicAvailability: {
      gpa: "3.51",
      gpaScale: "4.00",
      toeflItp: "560",
    },
    education: [
      {
        school: "Universitas Indonesia",
        degree: "Bachelor's Degree",
        discipline: "Economics",
        startYear: 2024,
        endYear: 2028,
      },
    ],
  };
  const ctx = { answers: {}, files: {}, profile };
  assert.equal(suggest(text("Cumulative GPA"), ctx)?.value, "3.51");
  assert.equal(suggest(text("IPK"), ctx)?.value, "3.51");
  assert.equal(suggest(text("GPA Scale"), ctx)?.value, "4.00");
  assert.equal(suggest(text("TOEFL ITP Score"), ctx)?.value, "560");
  assert.equal(suggest(text("Expected graduation year", "number"), ctx)?.value, "2028");
  assert.equal(suggest(text("Graduation year", "number"), ctx)?.value, "2028");
  assert.equal(suggest(text("Tahun lulus", "number"), ctx)?.value, "2028");
});

test("inferJurisdiction treats Boise, ID as US and Jakarta, ID as Indonesia", () => {
  assert.equal(inferJurisdiction("Are you authorized to work?", { location: "Boise, ID", remote: false }), "US");
  assert.equal(inferJurisdiction("Are you authorized to work?", { location: "Jakarta, ID", remote: false }), "ID");
});
