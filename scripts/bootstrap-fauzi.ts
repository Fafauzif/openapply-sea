import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadResume, normalizeResume, saveProfile, saveResume } from "../src/profile.js";
import type { Profile, Resume } from "../src/types.js";

const DEFAULT_REPORT_PATH = "C:\\Users\\fauzi\\Downloads\\sea-internship-openapply-report.md";

/** Extract the first fenced ```json block following a markdown heading. */
function extractJsonBlockAfter(markdown: string, heading: string): Record<string, unknown> {
  const headingIdx = markdown.indexOf(heading);
  if (headingIdx === -1) {
    throw new Error(`Heading not found in report: ${heading}`);
  }
  const fenceStart = markdown.indexOf("```json", headingIdx);
  if (fenceStart === -1) {
    throw new Error(`JSON code block not found after heading: ${heading}`);
  }
  const jsonStart = fenceStart + "```json".length;
  const fenceEnd = markdown.indexOf("```", jsonStart);
  if (fenceEnd === -1) {
    throw new Error(`Unterminated JSON code block after heading: ${heading}`);
  }
  return JSON.parse(markdown.slice(jsonStart, fenceEnd).trim()) as Record<string, unknown>;
}

/** Split a full name string into firstName and lastName. */
function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/**
 * Parse Part 4 English + Bahasa Indonesia master resumes from the report markdown
 * and seed `$OPENAPPLY_HOME/profile.json` and `$OPENAPPLY_HOME/resume.json`.
 */
export function bootstrapFromReport(reportPath: string = DEFAULT_REPORT_PATH): { profile: Profile; resume: Resume } {
  const markdown = readFileSync(reportPath, "utf8");
  const enRaw = extractJsonBlockAfter(markdown, "### English master resume");
  const idRaw = extractJsonBlockAfter(markdown, "### Master resume in Bahasa Indonesia");

  const combinedResume = normalizeResume({
    ...enRaw,
    translations: {
      id: idRaw,
    },
  });
  saveResume(combinedResume);

  const { firstName, lastName } = splitName(combinedResume.name);
  const linkedin = combinedResume.contact.links?.find((link) => link.includes("linkedin.com"));

  const profile = saveProfile({
    firstName,
    lastName,
    email: combinedResume.contact.email ?? "",
    phone: combinedResume.contact.phone,
    location: combinedResume.contact.location,
    linkedin,
    education: [
      {
        school: "Universitas Indonesia",
        degree: "Bachelor's (in progress)",
        discipline: "English Studies",
        startYear: 2024,
        endYear: 2028,
      },
    ],
    academicAvailability: {
      semesterEnd: "2026-12-18",
      earliestStartNote:
        "My semester ends on 18 December 2026. I can discuss a start date after that, subject to my academic schedule.",
      gpa: "3.51",
      gpaScale: "4.00",
      toeflItp: "633",
      yearOfStudy: "Year 3 / Semester 5",
    },
    workAuthorizedUS: false,
    needsSponsorship: true,
    workAuthByCountry: {
      ID: true,
      SG: false,
    },
    sponsorshipByCountry: {
      ID: false,
      SG: true,
    },
    willingToRelocate: true,
    targets: {
      titles: [
        "Consulting Intern",
        "Strategy Intern",
        "Marketing Intern",
        "Growth Intern",
        "Business Development Intern",
        "Communications Intern",
        "Public Relations Intern",
        "Sustainability Intern",
        "Impact Intern",
        "Research Intern",
      ],
      keywords: [
        "Consulting",
        "Strategy",
        "Marketing",
        "Growth",
        "Business Development",
        "Communication",
        "PR",
        "Sustainability",
        "Impact",
        "Research",
      ],
      locations: ["Jakarta", "Greater Jakarta", "Depok", "Indonesia", "Remote", "Singapore"],
      remoteOk: true,
      seniority: ["intern", "internship", "fresh graduate"],
      excludeTracks: ["mt"],
      tierCompanies: {
        tier1Consulting: [
          "McKinsey",
          "Boston Consulting Group",
          "BCG",
          "Bain",
          "Accenture",
          "Deloitte",
          "PwC",
          "EY",
          "KPMG",
          "Oliver Wyman",
          "Kearney",
          "Roland Berger",
          "L.E.K. Consulting",
          "Strategy&",
          "Arthur D. Little",
          "Protiviti",
          "Simon-Kucher",
          "Skha",
          "Kiroyan Partners",
          "MarkPlus",
          "YCP",
        ],
        tier1Mnc: [
          "Unilever",
          "Procter & Gamble",
          "L'Oréal",
          "L’Oréal",
          "Nestlé",
          "Danone",
          "Coca-Cola",
          "Mondelēz",
          "Kraft Heinz",
          "Schneider Electric",
          "Siemens",
          "Shell",
          "bp",
          "HSBC",
          "Standard Chartered",
          "Citi",
          "JPMorgan Chase",
          "DBS",
          "OCBC",
          "UOB",
        ],
        tier2SeaTech: [
          "Grab",
          "GoTo",
          "Traveloka",
          "Shopee",
          "Sea",
          "ByteDance",
          "TikTok",
          "Blibli",
          "Astra International",
          "Bank Mandiri",
          "BCA",
          "BRI",
          "Telkomsel",
          "Indosat Ooredoo Hutchison",
          "Ruangguru",
          "Xendit",
          "Kredivo",
          "Mekari",
        ],
      },
    },
    proofPoints: [
      "Directed first 17 posts at TEDxUniversitasIndonesia 2027, generating 471,738 views, 18,459 engagements, and 504 attributed follows (+49.7% median reach, ~154% median engagement rate vs historical benchmarks).",
      "Authored and secured approval for a 32-page annual marketing strategy across seven programs at TEDxUniversitasIndonesia 2027, leading ~27–30 members.",
      "Directed 14-post campaign at G-Consulting (Gandeng Foundation) generating 357,491 impressions and 11,116 engagements, contributing to 691 applicants, and built an automated Google Apps Script referral ledger.",
      "Led a five-person consulting team (MavenPRO x Puri Depok Mas) from discovery through delivery using a 40-respondent survey, 2 interviews, customer-journey mapping, and competitor analysis; presented a 20-slide communications strategy.",
      "Judged 5 written papers and 5 finalist presentations at EXERTION UI 2026 national Business Plan Competition.",
      "3rd Place at Global Development Public Policy Youth Innovation Contest Finals (University of Renmin, 2026) and 1st Place at Trisakti Marketing Crown Business Case Competition (2026).",
    ],
    savedAnswers: {
      allowance_en: "Negotiable, in line with the internship's published allowance.",
      allowance_id: "Dapat didiskusikan sesuai ketentuan uang saku program magang.",
      toefl_itp: "TOEFL ITP Level 1: 633, May 2026 (Listening 64, Structure and Written Expression 61, Reading 65).",
      university_degree:
        "Universitas Indonesia, English Studies, Undergraduate / Bachelor's in progress (Year 3 / Semester 5, expected graduation August 2028).",
      earliest_start_en:
        "My semester ends on 18 December 2026. I can discuss a start date after that, subject to my academic schedule.",
      earliest_start_id:
        "Semester saya berakhir pada 18 Desember 2026. Saya bisa mendiskusikan tanggal mulai setelah itu, menyesuaikan jadwal akademik.",
      sg_work_auth:
        "I do not currently hold Singapore work authorization. I would need an appropriate work pass and can provide academic placement documentation if my university confirms it.",
    },
  });

  return {
    profile,
    resume: loadResume() ?? combinedResume,
  };
}

function parseReportArg(argv: string[]): string {
  const idx = argv.indexOf("--report");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return DEFAULT_REPORT_PATH;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const reportPath = parseReportArg(process.argv.slice(2));
  const { profile, resume } = bootstrapFromReport(reportPath);
  console.log(
    JSON.stringify({
      ok: true,
      name: resume.name,
      hasIndonesianTranslation: Boolean(resume.translations?.id),
      workAuthByCountry: profile.workAuthByCountry,
      academicAvailability: profile.academicAvailability,
    }),
  );
}
