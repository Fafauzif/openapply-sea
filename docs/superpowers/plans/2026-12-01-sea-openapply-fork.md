# SEA-First OpenApply Fork Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fork `nturl/openapply` locally in `c:\Users\fauzi\OneDrive\Desktop\Internship-applying` into a SEA/Indonesia-native internship discovery, bilingual 1-page CV tailoring, and resumable form-filling toolkit wired to Antigravity via MCP.

**Architecture:** Preserve OpenApply's local SQLite/FTS5 core, MCP server (`dist/mcp.js`), immutable approval gate, and review dashboard (`127.0.0.1:4646`), while replacing its US startup feeds with curated SEA/consulting/MNC boards, direct enterprise/SEA adapters (Workday intern-scoped, SuccessFactors, Eightfold, BreezyHR, Kalibrr, Glints, plus optional budget-guarded Exa/JSearch), Consulting-first + Tier-1 matching, bilingual EN/ID truth-guarded 1-page consulting PDF rendering, jurisdiction-aware form mapping, and resumable Chromium login-wall handling.

**Tech Stack:** TypeScript, Node.js >= 22.5 (`node:sqlite`, `node --test`), Playwright Chromium, `@modelcontextprotocol/sdk`, `unpdf`, `zod`.

**Spec:** `docs/superpowers/specs/2026-12-01-sea-openapply-fork-design.md` (with verified endpoints and bilingual master JSON in `c:\Users\fauzi\Downloads\sea-internship-openapply-report.md` and `c:\Users\fauzi\Downloads\sea-internship-companies (1).json`).

## Global Constraints

- Windows runtime on Node.js >= 22.5 with Playwright Chromium and built-in `node:sqlite`.
- No blind auto-submission: `fill_application` must stop before Submit and require an explicit approval ticket / dashboard approval.
- No CAPTCHA, Turnstile, or login-wall bypassing; pause cleanly and keep the visible browser open for the user.
- Tailoring runs through Antigravity via MCP (`dist/mcp.js`) with zero mandatory external LLM or search API keys.
- Preserve existing `docs/` in `c:\Users\fauzi\OneDrive\Desktop\Internship-applying` when cloning `nturl/openapply`.

## Review Focus

1. **Workday global tenant truncation (>1,000 postings):** Large MNC Workday boards (Accenture, PwC, Unilever, Citi) exceed `MAX_PAGES` globally, which drops Indonesia/Singapore internships; `workday.ts` must support optional `searchQueries` (`"intern"`, `"magang"`) per board slug (pinned in Task 3).
2. **Cross-jurisdiction work-authorization leakage (`ID` vs `SG`):** Upstream `fieldmap.ts` reuses `workAuthorizedUS` for generic work-authorization labels, which would answer Singapore/Indonesia forms wrongly; `fieldmap.ts` must resolve jurisdiction (`ID`, `SG`, `US`) from the label or `job.location` and treat unconfirmed jurisdictions as `missing` (pinned in Task 8).
3. **Bilingual EN/ID truth-guard false positives:** Checking an Indonesian tailored CV (`IPK 3,51`, `471.738 tayangan`, `Direktur Pemasaran`) against an English-only master triggers false warnings; `truthCheck` must select the matching language master block and normalize Indonesian number punctuation (`3,51` == `3.51`, `471.738` == `471738`) (pinned in Task 7).
4. **Quick-apply / one-click submit & auth-wall safety:** Controls like Glints *Lamar Cepat* submit immediately on click, and Workday/SuccessFactors/Avature present login walls; `engine.ts` must refuse auto-clicking quick-submit controls without approval and return `"login_required"` while keeping the persistent page open (pinned in Task 9).
5. **1-page PDF overflow:** Including all 19 competition awards overflows Letter page 1; `saveApplicationPack` + `resumeHtml` must measure rendered page count and fail/warn when `pages > 1` (pinned in Task 7).

---

### Task 1: Workspace Clone, Upstream Remote & Baseline Test Verification

**Files:**
- Preserve: `docs/superpowers/specs/2026-12-01-sea-openapply-fork-design.md`, `docs/superpowers/plans/2026-12-01-sea-openapply-fork.md`
- Initialize: root repository files from `https://github.com/nturl/openapply.git`

**Interfaces:**
- Produces: runnable baseline OpenApply build (`dist/cli.js`, `dist/mcp.js`) and passing upstream test suite (`npm test`).

- [ ] **Step 1: Clone `nturl/openapply` into a temp directory and move into workspace root preserving `docs/`**

Run in PowerShell at `c:\Users\fauzi\OneDrive\Desktop\Internship-applying`:
```powershell
git clone https://github.com/nturl/openapply.git _upstream_tmp
Move-Item _upstream_tmp\.git .
Get-ChildItem _upstream_tmp -Force | Where-Object { $_.Name -ne '.git' } | Move-Item -Destination .
Remove-Item _upstream_tmp
git remote rename origin upstream
```
Expected: `.git`, `package.json`, `src/`, `test/`, `data/`, `ui/`, and existing `docs/` coexist in workspace root; `git remote -v` shows `upstream`.

- [ ] **Step 2: Create working feature branch and verify Node >= 22.5 + dependencies**

```powershell
git checkout -b feat/sea-openapply
node -v
npm install
npx playwright install chromium
```
Expected: `node -v` outputs `v22.5+` (or newer); `npm install` and Chromium install succeed.

- [ ] **Step 3: Build and run upstream tests to establish clean Windows baseline**

```powershell
npm run typecheck
npm run build
npm test
```
Expected: zero TypeScript errors, `dist/cli.js` and `dist/mcp.js` created, all upstream tests pass.

- [ ] **Step 4: Commit specs/plans preservation if untracked**

```powershell
git add docs/
git commit -m "docs: add SEA-first OpenApply design spec and implementation plan"
```

---

### Task 2: Extended Contracts for SEA Sources, Jurisdictions & Bilingual Master (`src/types.ts`, `src/profile.ts`)

**Files:**
- Modify: `src/types.ts`
- Modify: `src/profile.ts`
- Test: `test/profile-sea.test.ts`

**Interfaces:**
- Consumes: existing `Ats`, `Board`, `Profile`, `Resume`, `saveProfile()`, `saveResume()`, `normalizeResume()`.
- Produces:
  - Extended `Ats` union adding `"successfactors" | "eightfold" | "breezyhr" | "kalibrr" | "glints" | "icims" | "yello" | "avature" | "exa" | "jsearch"`.
  - Extended `Board`: `searchQueries?: string[]`, `tier?: "tier_1_consulting" | "tier_1_mnc" | "tier_2_sea_tech"`.
  - Extended `Profile`: `workAuthByCountry?: Record<string, boolean>`, `sponsorshipByCountry?: Record<string, boolean>`, `academicAvailability?: { semesterEnd?: string; earliestStartNote?: string; gpa?: string; gpaScale?: string; toeflItp?: string; yearOfStudy?: string }`, `targets.tierCompanies?: { tier1Consulting?: string[]; tier1Mnc?: string[]; tier2SeaTech?: string[] }`, `targets.excludeTracks?: string[]`.
  - Extended `Resume`: `translations?: { id?: Omit<Resume, "translations"> }` and `loadResumeForLang(lang: "en" | "id"): Resume | undefined`.

- [ ] **Step 1: Write failing test `test/profile-sea.test.ts`**

Test that:
- `saveProfile({ workAuthByCountry: { ID: true, SG: false }, sponsorshipByCountry: { ID: false, SG: true }, targets: { tierCompanies: { tier1Consulting: ["McKinsey", "Accenture"] } } })` merges cleanly per country without clobbering sibling keys.
- `saveResume` preserves `translations.id` normalized with the same `normalizeResume` rules, and `loadResumeForLang("id")` returns the Indonesian resume with English `contact` fallback when omitted.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/profile-sea.test.ts`
Expected: FAIL (`loadResumeForLang` not exported / fields stripped).

- [ ] **Step 3: Update `src/types.ts` and `src/profile.ts`**

Add the new types/fields additively (preserving 100% backwards compatibility with existing `profile.json` and `resume.json`). Update `saveProfile` to deep-merge `workAuthByCountry`, `sponsorshipByCountry`, `academicAvailability`, and `targets.tierCompanies`. Implement `loadResumeForLang(lang: "en" | "id"): Resume | undefined` in `src/profile.ts`.

- [ ] **Step 4: Run test and typecheck**

Run: `node --import tsx --test test/profile-sea.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/types.ts src/profile.ts test/profile-sea.test.ts
git commit -m "feat: extend contracts for SEA ATSes, country work auth, and bilingual resume"
```

---

### Task 3: SEA Board Registry & Workday Intern-Scoped Fetching (`data/boards.json`, `src/sources/workday.ts`, `src/sources/index.ts`, `src/sync.ts`)

**Files:**
- Modify: `data/boards.json`
- Modify: `src/sources/workday.ts`
- Modify: `src/sources/index.ts`
- Modify: `src/sync.ts`
- Test: `test/workday-sea.test.ts`

**Interfaces:**
- Consumes: `Board` (`ats`, `slug`, `company`, `searchQueries`, `tier`) from Task 2; verified company list from `c:\Users\fauzi\Downloads\sea-internship-companies (1).json` and Part 2 of `c:\Users\fauzi\Downloads\sea-internship-openapply-report.md`.
- Produces: `workday.fetchBoard(slug: string, opts?: { searchQueries?: string[] }): Promise<NormalizedJob[]>`, `DEFAULT_FEED_SOURCES` (disabled US feeds by default; opt-in via `--all-feeds` or `OPENAPPLY_INCLUDE_US_FEEDS=1`).

- [ ] **Step 1: Write failing test `test/workday-sea.test.ts`**

Test that:
- `workday.fetchBoard("accenture.wd103/AccentureCareers", { searchQueries: ["intern", "magang"] })` sends `searchText` queries sequentially via mocked `getJson`, deduplicates returned `NormalizedJob` IDs by anchor, and marks jobs truncated when a query hits `MAX_PAGES`.
- `loadBoards()` loads the seeded SEA registry (containing Accenture, PwC, Oliver Wyman, Protiviti, Keppel, Unilever, P&G, Coca-Cola, Mondelēz, Shell, bp, Citi, DBS, OCBC, UOB on Workday; Grab, Roland Berger, Proforest, NCS, Hiip on SmartRecruiters; GoTo on Lever; Xendit, AnyMind/`adasiaholdings`, Motion Ventures, Real Chemistry on Greenhouse; Reapra, Sun Venture on Workable; PRecious on Recruitee).
- `sync({ feeds: undefined })` skips US remote feeds (`remoteok`, `remotive`, `arbeitnow`, `hn`, `himalayas`, `jobicy`) unless `OPENAPPLY_INCLUDE_US_FEEDS=1` or explicitly requested.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/workday-sea.test.ts`
Expected: FAIL (`searchQueries` ignored / US feeds still run by default).

- [ ] **Step 3: Implement `workday.ts` `searchQueries`, curate `data/boards.json`, and gate US feeds in `src/sync.ts`**

Replace the US-heavy `data/boards.json` with the verified SEA/consulting/MNC boards (storing `searchQueries: ["intern", "magang"]` on Workday entries so global tenants don't truncate past 1,000 roles). Update `src/sources/index.ts` `readBoardsFile` to preserve `searchQueries` and `tier`, and pass `b.searchQueries` into `BOARD_SOURCES[b.ats]` from `src/sync.ts`. Gate `FEED_SOURCES` in `sync.ts` behind `opts.includeGlobalFeeds` / `OPENAPPLY_INCLUDE_US_FEEDS=1`.

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/workday-sea.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add data/boards.json src/sources/workday.ts src/sources/index.ts src/sync.ts test/workday-sea.test.ts
git commit -m "feat: seed SEA/consulting boards and add intern-scoped Workday queries"
```

---

### Task 4: Direct Enterprise & SEA Portal Ingestion Adapters (`src/sources/*`, `src/details.ts`)

**Files:**
- Create: `src/sources/successfactors.ts`
- Create: `src/sources/avature.ts`
- Create: `src/sources/eightfold.ts`
- Create: `src/sources/breezyhr.ts`
- Create: `src/sources/kalibrr.ts`
- Create: `src/sources/glints.ts`
- Modify: `src/sources/index.ts`, `src/details.ts`, `data/boards.json`
- Test: `test/sources-sea.test.ts`

**Interfaces:**
- Consumes: `NormalizedJob`, `Ats` from `src/types.ts`; verified HTTP/GraphQL contracts from Part 1 of `c:\Users\fauzi\Downloads\sea-internship-openapply-report.md`.
- Produces:
  - `successfactors.fetchBoard(slug: string)` (supports `jobs.sea.deloitte.com`, `careers.ey.com`, `careers.kpmg.com.sg`, `jobdetails.nestle.com`, `careers.ioh.co.id`; parses `/search/?q=intern` HTML links + dedupes by requisition ID; hydrates JSON-LD `datePosted`/`validThrough`).
  - `avature.fetchBoard(slug: string)` (supports L'Oréal SSR ID/SG country boards via HTTP, and McKinsey rendered search via Playwright when opted-in, skipping Bain/403 gracefully without wiping existing DB rows).
  - `eightfold.fetchBoard(slug: string)` (queries `/api/pcsx/search?domain=...&query=intern&location=...` + `position_details` for Kraft Heinz).
  - `breezyhr.fetchBoard(slug: string)` (queries `https://<slug>.breezy.hr/json`, filters for internship/student keywords or exposes all roles for `match.ts`).
  - `kalibrr.fetchFeed()` (`GET https://www.kalibrr.com/kjs/job_board/search?limit=50&offset=0&text=internship` and `text=magang`, extracting `jobs[].name`, `company.name`, `google_location`, `is_work_from_home`, `activation_date`, `application_end_date`, `apply_redirect_url`).
  - `glints.fetchFeed()` (`POST https://glints.com/api/v2-alc/graphql` `searchJobsV3` for `ID` `"magang"`/`"internship"` and `SG` `"internship"`, handling Cloudflare/403 gracefully as non-fatal feed warning without wiping existing DB rows).

- [ ] **Step 1: Write failing fixture tests in `test/sources-sea.test.ts`**

Mock HTTP/fetch responses for all 6 adapters using exact payload shapes from Part 1 of the GPT report:
- SuccessFactors HTML `/search/` fixture -> deduplicates desktop/mobile anchors by requisition ID and resolves absolute apply URLs.
- Avature HTML fixture (L'Oréal ID/SG) + 403/empty-shell graceful handling (preserving prior DB rows).
- Eightfold `/api/pcsx/search` + `position_details` JSON fixture -> maps `data.positions` and `jobDescription`.
- BreezyHR `/json` fixture -> maps `published_date` and location arrays.
- Kalibrr JSON fixture -> maps `is_work_from_home`, `activation_date`, and falls back to canonical job URL when `apply_redirect_url` is null.
- Glints GraphQL fixture + 403 Cloudflare failure fixture -> maps `jobsInPage` on 200 and throws cleanly so `sync.ts` preserves prior DB rows on 403.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/sources-sea.test.ts`
Expected: FAIL (modules do not exist).

- [ ] **Step 3: Implement the 6 source adapters, wire `BOARD_SOURCES` / `SEA_FEED_SOURCES` / `details.ts`, and add SuccessFactors + Avature + Eightfold + BreezyHR entries to `data/boards.json`**

Add Deloitte, EY, KPMG SG, Nestlé, Indosat (`successfactors`), L'Oréal, McKinsey (`avature`), Kraft Heinz (`eightfold`), and Kredivo (`breezyhr`) to `data/boards.json`, and enable `kalibrr` + `glints` in `SEA_FEED_SOURCES` (with `sync.ts` running `SEA_FEED_SOURCES` by default). Note: explicitly exclude JobStreet, Dealls, Prosple, MagangHub, Kinobi, and LinkedIn from automated scraping per Part 1's blocked/TOS findings.

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/sources-sea.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/sources/ src/details.ts src/sync.ts data/boards.json test/sources-sea.test.ts
git commit -m "feat: add SuccessFactors, Avature, Eightfold, BreezyHR, Kalibrr, and Glints adapters"
```

---

### Task 5: Optional Budget-Guarded Exa + JSearch Fallback (`src/sources/exa.ts`, `src/sources/jsearch.ts`, `src/db.ts`)

**Files:**
- Create: `src/sources/exa.ts`
- Create: `src/sources/jsearch.ts`
- Modify: `src/db.ts`, `src/sync.ts`
- Test: `test/search-budget.test.ts`

**Interfaces:**
- Consumes: `NormalizedJob`, `db.kvGet` / `db.kvSet` (or new `api_usage` table in `src/db.ts`).
- Produces: `exa.fetchFeed(opts?)`, `jsearch.fetchFeed(opts?)`, `canSpend(provider: "exa" | "jsearch", units: number): boolean`, `recordSpend(provider, units)`.

- [ ] **Step 1: Write failing tests in `test/search-budget.test.ts`**

Test that:
- When `EXA_API_KEY` / `JSEARCH_API_KEY` are unset, both return `{ skipped: true, jobs: [] }` with zero network calls.
- Budget guard fails closed when monthly spend (`exa` >= `$4.00` or `jsearch` >= `190` requests in the current `YYYY-MM` key) is reached, refusing further API calls.
- Successful JSearch/Exa mock responses normalize into `NormalizedJob` with `ats: "jsearch" | "exa"`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/search-budget.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/sources/exa.ts`, `src/sources/jsearch.ts`, SQLite usage tracking in `src/db.ts`, and wire into `src/sync.ts`**

Port the Indonesia/Singapore internship queries from `Fafauzif/internship-radar/config/searches.json`, enforcing the monthly caps (`190` JSearch requests/mo, `$4.00` Exa/mo) in SQLite.

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/search-budget.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/sources/exa.ts src/sources/jsearch.ts src/db.ts src/sync.ts test/search-budget.test.ts
git commit -m "feat: add optional budget-guarded Exa and JSearch wide-net sources"
```

---

### Task 6: SEA, Consulting-First & Eligibility-Gated Matching (`src/match.ts`)

**Files:**
- Modify: `src/match.ts`
- Test: `test/match-sea.test.ts`

**Interfaces:**
- Consumes: `Profile` (`targets.tierCompanies`, `targets.excludeTracks`, `targets.seniority`) and `Job`.
- Produces: updated `scoreJob(job: Job, profile: Profile | undefined, resume: Resume | undefined): MatchResult`.

- [ ] **Step 1: Write failing tests in `test/match-sea.test.ts`**

Test exact ranking and hard-exclusion behaviors:
- Hard-excludes Management Trainee postings (`"Management Trainee"`, `"MT Program"`, `"ODP"`, `"MDP"`) with `score: 0` and clear reason.
- Hard-excludes technical/accounting-only tracks (`"Software Engineer Intern"`, `"Audit Intern"`, `"Tax Intern"`, `"Data Engineer"`) even at Tier-1 companies like Deloitte or Grab.
- Admits adjacent Tier-1 business roles (`"CEO Office Intern"`, `"Business Operations Intern"`, `"Corporate Affairs Intern"`, `"Research & Policy Intern"`) at Tier-1 firms with positive score.
- Ranks a Consulting/Strategy intern in Jakarta above a Marketing/Growth intern in Jakarta, and ranks Jakarta on-site/hybrid & Remote above Singapore on-site (which remains > 0 as a stretch tier).
- Keeps `"Fresh Graduate Analyst"` eligible (`score > 0`) while ranking an explicit `"Intern"` / `"Magang"` match higher.
- Recognizes Indonesian terms (`magang`, `pemasaran`, `strategi`, `pengembangan bisnis`, `komunikasi`, `keberlanjutan`, `Jabodetabek`, `Depok`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/match-sea.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement SEA/Consulting-first scoring in `src/match.ts`**

Add Indonesian/English track dictionaries (Consulting/Strategy #1 > Marketing/Growth #2 > BD #3 > PR/Comms #4 > Sustainability #5), `tierCompanies` prestige boosts, adjacent Tier-1 business whitelist + engineering/audit/tax hard filter, MT hard-exclude, Fresh-Grad soft penalty vs. `intern`/`magang`, and Indonesia/Jakarta/Remote > Singapore on-site geography scoring.

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/match-sea.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/match.ts test/match-sea.test.ts
git commit -m "feat: prioritize consulting/SEA tracks, prestige tiers, and MT/SWE filtering"
```

---

### Task 7: Bilingual Truth/Voice Guards & Strict 1-Page Consulting PDF (`src/truth.ts`, `src/whyus-check.ts`, `src/render/resume.ts`, `src/tailor.ts`)

**Files:**
- Modify: `src/truth.ts`
- Modify: `src/whyus-check.ts`
- Modify: `src/render/resume.ts`
- Modify: `src/tailor.ts`
- Test: `test/bilingual-pdf.test.ts`

**Interfaces:**
- Consumes: `loadResumeForLang()` from Task 2, `htmlToPdf()` from `src/pdf.ts`.
- Produces:
  - `detectJobLanguage(job: Pick<Job, "title" | "description">): "en" | "id"`.
  - Bilingual `truthCheck` + Indonesian number normalization (`3,51` == `3.51`, `471.738` == `471,738`).
  - Consulting ATS serif layout in `resumeHtml(r: Resume)` + `saveApplicationPack` returning `warnings` if rendered PDF exceeds 1 page (`pages > 1`).

- [ ] **Step 1: Write failing tests in `test/bilingual-pdf.test.ts`**

Test that:
- `detectJobLanguage` returns `"id"` for Indonesian `magang` postings (`"Lowongan Magang Strategi Komunikasi Jakarta"`) and `"en"` for English postings.
- `truthCheck` validating an Indonesian tailored resume (`"IPK 3,51"`, `"471.738 tayangan"`, `"Direktur Pemasaran"`) against the Indonesian master block emits zero false warnings, while still flagging an unbacked figure (`"999.000 tayangan"`).
- `voiceCheck` flags Indonesian AI clichés (`"sangat bersemangat"`, `"dinamis"`, `"berkontribusi secara signifikan"`) alongside English clichés.
- `htmlToPdf(resumeHtml(fauzi1PageSample), tmpPdf)` produces `{ pages: 1 }`, and when given an oversized 19-award resume, `saveApplicationPack` records a 1-page overflow warning unless trimmed to top experiences/awards.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/bilingual-pdf.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement language detection, bilingual truth/voice normalization, consulting serif CSS in `src/render/resume.ts`, and page-count guard in `src/tailor.ts`**

Update `tailoringBrief` to pass `language: "en" | "id"` and the corresponding `master` language copy (`loadResumeForLang(lang)`). Style `src/render/resume.ts` to match clean ATS consulting serif typography with horizontal rules and tight 1-page spacing.

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/bilingual-pdf.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/truth.ts src/whyus-check.ts src/render/resume.ts src/tailor.ts test/bilingual-pdf.test.ts
git commit -m "feat: add bilingual EN/ID truth guard and strict 1-page consulting PDF layout"
```

---

### Task 8: Jurisdiction-Aware & Section-Aware Field Mapping (`src/apply/fieldmap.ts`)

**Files:**
- Modify: `src/apply/fieldmap.ts`
- Test: `test/fieldmap-sea.test.ts`

**Interfaces:**
- Consumes: `Profile` (`workAuthByCountry`, `sponsorshipByCountry`, `academicAvailability`) from Task 2.
- Produces: jurisdiction-aware `suggest(field: FormField, ctx: MapContext): Suggestion | undefined` and `inferJurisdiction(label: string, job?: MapContext["job"]): "ID" | "SG" | "US" | undefined`.

- [ ] **Step 1: Write failing tests in `test/fieldmap-sea.test.ts`**

Test that:
- For a Singapore job (`job.location = "Singapore"`), `"Are you legally authorized to work in Singapore?"` reads `workAuthByCountry.SG` (`false` -> `"No"`), NOT `workAuthorizedUS` or `ID`, and returns `undefined` (missing) when `SG` is unset.
- For an Indonesia job (`job.location = "Jakarta, Indonesia"`), `"Do you require visa sponsorship?"` reads `sponsorshipByCountry.ID`.
- Start-date / earliest-availability questions use `academicAvailability.earliestStartNote` rather than reusing `noticePeriod`, and education `endYear` / `GPA` / `IPK` fields map `3.51` / `4.00` / `2028` cleanly without colliding with employment dates.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/fieldmap-sea.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement jurisdiction resolution and section-aware academic/availability mapping in `src/apply/fieldmap.ts`**

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/fieldmap-sea.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/apply/fieldmap.ts test/fieldmap-sea.test.ts
git commit -m "feat: make work authorization, sponsorship, and availability mapping jurisdiction-aware"
```

---

### Task 9: Resumable Workday / Enterprise Assisted Fill & Quick-Apply Guard (`src/apply/detect.ts`, `src/apply/adapters/workday.ts`, `src/apply/engine.ts`)

**Files:**
- Create: `src/apply/adapters/workday.ts`
- Modify: `src/apply/detect.ts`
- Modify: `src/apply/engine.ts`
- Modify: `src/types.ts` (`FillResult.status` adding `"login_required"`)
- Test: `test/apply-workday.test.ts`

**Interfaces:**
- Consumes: `Adapter` interface from `src/apply/adapters/common.ts`, `suggest()` from Task 8.
- Produces: `workday` adapter + `detectLoginWall(page: Page): Promise<boolean>` + `isQuickSubmitControl(label: string): boolean`.

- [ ] **Step 1: Write failing tests in `test/apply-workday.test.ts`**

Test against local HTML fixtures:
- Opening a Workday/SuccessFactors/Avature sign-in fixture via `fillApplication` returns `status: "login_required"` (instead of throwing `OpenApply does not fill Workday forms`), keeps the Playwright page open in `browser-profile/`, and creates no approval ticket.
- Re-invoking `fillApplication` after advancing past the login fixture fills profile fields, attaches the tailored PDF, takes a screenshot, and stops before Submit with `status: "filled"` and a one-time approval code.
- `isQuickSubmitControl("Lamar Cepat")` / `isQuickSubmitControl("Easy Apply")` / `isQuickSubmitControl("Submit Application")` prevents `fill` from auto-clicking immediate-submit portal buttons.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/apply-workday.test.ts`
Expected: FAIL (`assertFormSupported` throws on Workday).

- [ ] **Step 3: Implement `src/apply/adapters/workday.ts`, update `detect.ts` + `engine.ts` for resumable `login_required` handoff and quick-submit guard**

- [ ] **Step 4: Run tests**

Run: `node --import tsx --test test/apply-workday.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/apply/adapters/workday.ts src/apply/detect.ts src/apply/engine.ts src/types.ts test/apply-workday.test.ts
git commit -m "feat: add resumable Workday/enterprise login handoff and quick-submit guard"
```

---

### Task 10: Seed Fauzi's Bilingual Profile, Master Resumes, Part-2 Boutiques & Antigravity MCP Wiring

**Files:**
- Create: `data/outreach-targets.json` (the 50 Part-2 consulting boutiques, venture builders, ESG/policy orgs, and agencies with `target_outreach_titles` and `careers_url`)
- Create: `scripts/bootstrap-fauzi.ts`
- Test: `test/bootstrap-fauzi.test.ts`

**Interfaces:**
- Consumes: Part 2 (`50 organizations`) & Part 4 (`English master resume` + `Master resume in Bahasa Indonesia`) from `c:\Users\fauzi\Downloads\sea-internship-openapply-report.md`; `saveProfile()`, `saveResume()`, `loadBoards()`.
- Produces: populated `~/.openapply/profile.json`, `~/.openapply/resume.json`, runnable `dist/cli.js` + `dist/mcp.js`, and Antigravity MCP registration.

- [ ] **Step 1: Write failing test `test/bootstrap-fauzi.test.ts`**

Test in an isolated temp `OPENAPPLY_HOME` that running the bootstrap helper creates valid `profile.json` (Universitas Indonesia, English Studies, IPK 3.51/4.00, TOEFL 633, post-Dec-18 availability, Consulting > Marketing > BD > PR > Sustainability targets, Tier-1 company boosts) and bilingual `resume.json` (`en` + `id` masters passing `loadResumeForLang("en")` and `loadResumeForLang("id")`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test test/bootstrap-fauzi.test.ts`
Expected: FAIL.

- [ ] **Step 3: Create `data/outreach-targets.json` and `scripts/bootstrap-fauzi.ts`, run bootstrap, build, and verify live CLI + MCP**

```powershell
npm run build
npm test
npx tsx scripts/bootstrap-fauzi.ts
node dist/cli.js doctor
node dist/cli.js connect
```
Register `node c:\Users\fauzi\OneDrive\Desktop\Internship-applying\dist\mcp.js` as the `openapply` MCP server in Antigravity, then run a live smoke `node dist/cli.js sync` and `node dist/cli.js matches 15` to verify real Indonesian/SEA internships surface cleanly.

- [ ] **Step 4: Commit**

```powershell
git add data/outreach-targets.json scripts/bootstrap-fauzi.ts test/bootstrap-fauzi.test.ts
git commit -m "feat: add SEA boutique outreach targets and Fauzi bilingual bootstrap script"
```
