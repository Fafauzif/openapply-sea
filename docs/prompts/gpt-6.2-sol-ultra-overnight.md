# Overnight GPT 6.2 Sol Ultra Master Prompt (OpenApply-SEA + Competitions Archive)

Copy everything below the horizontal rule into GPT Work (**GPT 6.2 Sol Ultra**, using **6 parallel subagents**).
Make sure you upload `openapply-sea-upload.zip` alongside this prompt. You can keep `Fafauzif/openapply-sea` private on GitHub!

---

You are running an overnight, maximally thorough, **6-subagent parallel engineering & research mission** while I sleep. You have NO local Codex/MCP access to my Windows machine, so you must verify everything inside your sandbox cleanly (Node, TypeScript, Python, OCR/vision, live HTTP calls to public ATS JSON endpoints, and local HTML fixture tests) and package a crystal-clean deliverable bundle (`openapply-sea-overnight.zip`) that I can extract and merge safely on Windows in the morning.

## Inputs Provided to You
1. **Uploaded archive (`openapply-sea-upload.zip`)**:
   - Full `openapply-sea` repository at base commit `b6cc98041e7fdbb31e1f07776555144f5d863467` (branch `feat/sea-openapply`).
   - `seed/current-profile.json` and `seed/current-resume.json` — **sanitized snapshots of my live OpenApply profile & Master CV** (for read-only comparison/diffing; never touch or overwrite `~/.openapply`).
   - `docs/superpowers/plans/2026-12-01-overnight-gpt-ultra-plan.md` — the approved implementation plan with exact file paths, signatures, and test targets.
2. **GitHub repository to clone (`https://github.com/Fafauzif/comps.git`)**:
   - Run `git clone --depth 1 https://github.com/Fafauzif/comps.git` outside the `openapply-sea` working tree.
   - Contains `_summary.json`, `_manifest.jsonl`, and 1,040 files (~4.92 GiB) of `.pdf`, `.pptx`, `.docx`, `.md`, `.xlsx`, `.csv`, `.txt`, `.json`, `.html`, `.py` across `certain/`, `likely/`, `possible/`, and `unfiled/`.

## About Me & Hard Constraints (Read Carefully!)
- **Owner:** Fauzi Fadhlurrohman — Universitas Indonesia, English Studies, Year 3 / Semester 5 (GPA 3.51/4.00, TOEFL ITP 633, expected graduation August 2028).
- **Target tracks (priority order):** (1) Consulting / Strategy, (2) Marketing / Growth / Brand, (3) Business Development / Commercial, (4) Communications / PR / Public Affairs, (5) Sustainability / ESG / Impact. Exclude Management Trainee (`mt`), pure SWE, and Audit/Tax unless consulting-adjacent.
- **HARD GEOGRAPHY CONSTRAINT UNTIL GRADUATION (Aug 2028):**
  - `excludeOverseasOnsite` is `true` in my profile! I CANNOT take overseas on-site internships right now.
  - **Eligible:** Indonesia (Jakarta / Jabodetabek / Depok / BSD / remote-ID) AND **Remote roles open to Indonesia / SEA / APAC / Worldwide**.
  - **Ineligible:** Any overseas on-site/hybrid role (`remote: false`), AND `"Remote - US"` / US/EU-locked remote roles. Never undo or weaken `excludeOverseasOnsite`.
- **STRICT TRUTH GUARD (ZERO HALLUCINATIONS):**
  - Never invent, round up, or extrapolate competition placements, metrics, percentages, team sizes, dates, company names, URLs, or ATS endpoints.
  - Every claim from `comps.git` MUST cite the exact file path (`certain/tmcrown-2026/...`). Unclear placement/attribution MUST be tagged `[UNVERIFIED — check manually]` and omitted from `profile.patch.json` and `resume.proposed.json`.
  - Every board added to `data/boards.json` MUST be proven live by an actual HTTP request returning valid postings and matching the right company.
- **No Unverified Blind Selectors:** Because you cannot run headed Chromium against real protected company portals inside GPT Work, any new ATS form-fill adapter or multi-step wizard logic you write MUST be grounded in fetched HTML or realistic local HTML fixtures (`test/fixtures/ats/*.html`) and explicitly marked in `REPORT.md` under **"Needs Morning Live Browser Smoke-Test on Windows"**.

---

## Subagent Fan-Out Plan (Spawn All 6 Subagents in Parallel Immediately)

After unpacking `openapply-sea-upload.zip`, cloning `comps.git`, and verifying `npm ci` (or `npm test` capabilities in your container), dispatch **6 dedicated subagents in parallel** with strict file ownership (NO two subagents edit the same file):

### Subagent 1 — `comps.git` Exhaustive Parallel OCR/Audit & Master CV Deliverables
- **Reads:** Cloned `comps.git` (`_summary.json`, `_manifest.jsonl`, `certain/`, `likely/`, `possible/`, `unfiled/`), `seed/current-resume.json`, `seed/current-profile.json`.
- **Method:**
  - Read all `.md`, `.txt`, `.csv`, `.json`, `.py`, `.html` files directly.
  - Extract text, speaker notes, tables, and formulas from `.docx`, `.pptx`, `.xlsx` (`python-docx`, `python-pptx`, `openpyxl`).
  - Extract text from `.pdf` (`pymupdf`/`pypdf`), AND render image-heavy PDFs, pitch-deck slides, certificates, and financial/survey charts to PNGs and run **OCR (`tesseract`) / vision inspection** so ZERO placements, awards, survey `N=`, ROI/revenue numbers, or rubric scores are missed.
  - Verify whether items in `likely/`, `possible/`, and `unfiled/` actually name Fauzi, Universitas Indonesia, or his known teams/projects before attributing them.
  - Diff everything against `seed/current-resume.json` and `seed/current-profile.json` so you know what my current Master CV **already includes** vs **what it missed**.
- **Produces (ONLY inside `deliverables/`):**
  1. `deliverables/comps-audit.md`:
     - Master Competition Inventory Table (`Competition | Year | Organizer | Placement | Domain | Fauzi's Role & Team Size | Already in Current CV? (Yes/Partial/Missing) | Confidence | Source File(s)`).
     - Exhaustive per-competition dossiers (case prompt, methodology/frameworks, primary research `N=`, quantitative/financial models, deliverables, verified metrics, source citations).
     - Gaps, duplicate drafts across folders, and `[UNVERIFIED]` items needing manual certificate lookup.
  2. `deliverables/star-interview-bank.md`: 10+ interview-ready STAR stories mapped to Leadership, Conflict/Pivot under deadline, Ambiguity/Data-driven decision, Stakeholder Persuasion, Quantitative Modeling, Failure/Lesson, plus quick deck review citations.
  3. `deliverables/cover-hooks-and-linkedin.md`: Crisp, non-cliché (zero AI clichés!) EN & Indonesian cover-letter pitch paragraphs by track (Consulting, FMCG Marketing, SEA Tech Strategy/Growth, Sustainability/Public Affairs) + top 7 LinkedIn Honors/Awards & Featured Project writeups.
  4. `deliverables/profile.patch.json`: Ready-to-merge patch adding *missing* high-impact atomic `proofPoints[]`, `savedAnswers{}` (reusable STAR/case/eligibility answers in EN & ID), `story`, `avoidClaims` (any unverified deck projections), and track-aligned `resumes` rules (`consulting`, `marketing`, `sustainability`, `general`).
  5. `deliverables/resume.proposed.json`: Complete updated Master CV JSON matching `Resume` schema (`src/types.ts`), adding missed verified competition projects/awards AND writing a complete, natural **Bahasa Indonesia `translations.id`** mirror so bilingual tailoring passes `truthCheck` cleanly!

### Subagent 2 — HTTP-Verified Board & Outreach Target Expansion (37 -> 150+ Boards)
- **Owns:** `data/boards.json`, `data/outreach-targets.json`, `deliverables/boards-verification-report.md`.
- **Audit Findings to Fix:** `data/boards.json` currently has only 37 boards (`ashby` has **0**, `lever`/`recruitee`/`eightfold`/`breezyhr` have **1** each, `greenhouse` has **3**). `data/outreach-targets.json` (649 lines) needs alignment with newly verified high-prestige firms.
- **Method:**
  - Research & probe public ATS endpoints with Python (`requests` + polite concurrency) across:
    - **Indonesia MNCs, Consulting, Banking, FMCG, Energy/ESG, Conglomerates & SOEs:** McKinsey, BCG, Bain, Accenture, Deloitte, PwC, EY, KPMG, L'Oréal, Unilever, P&G, Nestlé, Danone, Mondelēz, Kenvue, Kraft Heinz, Schneider Electric, Siemens, Shell, bp, HSBC, Standard Chartered, Citi, JPMorgan, DBS, OCBC, UOB, Visa, Mastercard, Astra, Telkomsel, Mandiri, BCA, BRI, Pertamina, etc.
    - **Indonesia & SEA Tech Unicorns:** Grab, GoTo, Traveloka, Shopee/Sea, Tiket, ByteDance/TikTok, Blibli, Xendit, Ruangguru, Kredivo, Mekari, Airwallex, Wise, Carousell, etc.
    - **Remote-Friendly APAC / Global Companies (Tech, Consulting, Sustainability/Climate, Policy/Research):** Workday, Greenhouse, Lever, Ashby (`jobs.ashbyhq.com` / `api.ashbyhq.com` — currently 0!), Workable, SmartRecruiters, Recruitee, SuccessFactors, Eightfold, Avature, BreezyHR.
  - Probe real HTTP endpoints (e.g., Workday CXS `POST`, Greenhouse `boards-api`, Lever `api.lever.co` & `api.eu.lever.co`, Ashby `api.ashbyhq.com/posting-api/job-board/...`, SmartRecruiters `api.smartrecruiters.com/v1/companies/.../postings`, SuccessFactors `/search/?q=intern`, Workable, Recruitee, BreezyHR).
  - Keep ONLY boards returning HTTP 200 with valid JSON/HTML postings, accurate explicit `company` names (never slug artifacts like `"Pg"` or `"Jobs"`), and relevant Indonesia OR Remote-eligible roles (or global boards that carry Indonesia/Remote roles).
- **Produces:** Updated `data/boards.json` (matching `BoardsFile` schema in `src/sources/index.ts`), refreshed `data/outreach-targets.json`, and `deliverables/boards-verification-report.md` summarizing every verified slug, posting count, and ID/Remote hit count.

### Subagent 3 — Job Sources, Full Descriptions, Pagination, Salary Normalization & Windows Timer Fix
- **Owns:** `src/types.ts` (only `NormalizedJob` optional fields), `src/details.ts`, `src/sources/*`, `src/autosync.ts`, `test/workday.test.ts`, `test/details-and-sources.test.ts`. (Coordinate any shared `src/types.ts` additions carefully or keep interface additions minimal and additive!)
- **Fix These Exact Audited Bugs:**
  1. `src/details.ts:58-113`: `avature.ts` and `breezyhr.ts` set `descriptionComplete: false` with empty descriptions, yet `fetchFullDescription()` has no handler for either; also support `glints`/`exa` detail fetching or document cleanly when `getJobFull()` checks non-`BOARD_SOURCES`.
  2. Pagination & silent truncation: `src/sources/successfactors.ts:74-85` only fetches page 1 (add `startrow=` pagination + `markTruncated()`), `src/sources/glints.ts:59-60` hardcodes `page: 1, pageSize: 50` (paginate via `hasMore`), `src/sources/kalibrr.ts:26` hardcodes `offset=0` (paginate `limit/offset`). Also support `icims` or `darwinbox` / `prosple` / `dealls` ONLY if verified against live HTML/JSON schemas in Python by Subagent 2/3, with offline mocked-fetch tests!
  3. Monthly vs annual salary bug: `lever.ts:36`, `ashby.ts:15`, `recruitee.ts:20`, `himalayas.ts:17` drop non-annual salaries (losing ID/SGD monthly internship stipends), while `jsearch.ts:74-83` and `glints.ts:72-90` mix monthly/annual raw numbers. Add `salaryPeriod?: "year" | "month" | "hour"` (or normalize cleanly without dropping monthly SEA stipends). Add optional `language?: "en" | "id"` and `validThrough?: string` on `NormalizedJob` (`src/sources/successfactors.ts:93,102,113` already parses `validThrough`).
  4. `src/sources/workday.ts:22-29` & `test/workday.test.ts:177`: Fix Windows ~15.6ms timer jitter causing 48ms observed gaps on 60ms threshold (`politely()` enforcing actual elapsed delay after wake or realistic Windows tolerance in test).
  5. `src/autosync.ts:82-84`: Add `windowsHide: true` to `spawn(..., { detached: true, windowsHide: true })`.
- **Produces:** Clean edits + `test/details-and-sources.test.ts` (mocked `fetch` tests — all passing).

### Subagent 4 — "10x Effortless" Form-Filling Engine, ATS Adapters, Indonesian Fieldmap & Windows Browser Fixes
- **Owns:** `src/apply/*`, `test/apply-workday.test.ts`, `test/fieldmap.test.ts`, `test/fixtures/ats/*`, `test/apply-sea-adapters.test.ts`.
- **Fix These Exact Audited Friction Points & Bugs:**
  1. **Multi-step wizard loop (`src/apply/engine.ts` + `src/apply/adapters/workday.ts`):**
     - Currently `fillInner` (`engine.ts:146-228`) runs only 1 `discover` -> `fill` pass, and `workday.ts:17` puts `[data-automation-id="bottom-navigation-next-button"]` in `submitSel`!
     - Implement safe multi-page wizard progression during `fillInner`: detect `"Next"` / `"Save and Continue"` / `"Continue"` buttons (distinct from final `"Submit"` / `"Submit Application"` and never `isQuickSubmitControl`), re-check `detectLoginWall` between steps (calling `bringToFront()` if login appears mid-wizard!), advance up to N safe steps when zero required blanks remain on the current step, and only stop and mint the approval ticket on the final review/submit page (or stop immediately if required fields are blank/failed so user answers them). Verify thoroughly with a multi-step local HTML fixture test!
  2. **Indonesian + robust `fieldmap.ts`:**
     - Add comprehensive Indonesian labels (`Nama Lengkap`, `Nama Depan`, `Nama Belakang`, `Nomor HP / Telepon / WhatsApp`, `Domisili / Kota`, `Pendidikan Terakhir`, `Universitas / Perguruan Tinggi`, `Jurusan`, `IPK`, `Tahun Lulus`, `Ekspektasi Gaji`, `Ketersediaan / Tanggal Mulai`, `Surat Lamaran`, `Unggah CV / Resume`).
     - Fix missing `> 6`-word `prose` guards on `name`, `email`, `phone`, `salaryExpectation`, `gpa`, and `noticePeriod`/`availability` (`fieldmap.ts:285-328`) so long essay prompts aren't overwritten with `"2 weeks"` or phone numbers!
  3. **`common.ts`, `detect.ts`, `captcha.ts` fixes:**
     - `src/apply/adapters/common.ts:235, 159`: Wrap IDs in `CSS.escape()` in `fillChoice` and `visibleOptions`; split space-separated `aria-controls`; preserve raw `<option>` `value`/index in `<select>` instead of breaking when option text has `*` or whitespace (`common.ts:121-123` vs `:262-263`). Improve dropzone/file-input label discovery when the label lives on a parent button/container.
     - `src/apply/detect.ts`: Add URL route matchers & iframe unwrapping beyond Greenhouse; add Indonesian auth headings (`Masuk`, `Daftar`, `Buat Akun`, `Lupa Kata Sandi`) to `detectLoginWall`; fix `detectLoginWall` line 58 so hidden `input[type="file"]` behind a login modal doesn't mask a login wall; fix `clickApplyIfLanding` so if the first match is a quick-submit control, it keeps scanning for a real `Apply` CTA.
     - `src/apply/captcha.ts`: Check child frames (`page.frames()`) as well as top-level `document`.
  4. **Dedicated `successfactors.ts` & `smartrecruiters.ts` adapters + HTML fixtures:**
     - Write clean adapters + realistic local HTML fixtures (`test/fixtures/ats/successfactors.html`, `test/fixtures/ats/smartrecruiters.html`) and Playwright/unit fixture tests (`test/apply-sea-adapters.test.ts`). Also draft a concrete live-DOM verification checklist in `REPORT.md`.
  5. **Windows session lock fix (`src/apply/browser.ts:6-26`):**
     - `profileHolders()` uses `ps -axo` which silently returns `[]` on Windows! Implement the `process.platform === "win32"` branch using PowerShell `Get-CimInstance Win32_Process` (checking `CommandLine` containing `browserProfile`, excluding renderer/utility sub-processes via `--type=`) and `process.kill` / `taskkill /PID ... /F` for dead/orphan cleanup.

### Subagent 5 — Bilingual EN/ID Matching, Tailoring, Rendering, Truth Guard & Windows LaTeX Test Fixes
- **Owns:** `src/match.ts`, `src/tailor.ts`, `src/truth.ts`, `src/questions.ts`, `src/whyus.ts`, `src/whyus-check.ts`, `src/draft-prompt.ts`, `src/resume-track.ts`, `src/pdf.ts`, `src/render/*`, `templates/*`, `test/match-sea.test.ts`, `test/cover-tex.test.ts`, `test/tailor.test.ts`, `test/bilingual.test.ts`.
- **Fix These Exact Audited Gaps & Bugs:**
  1. `src/match.ts`:
     - `remoteRegion()` (`src/match.ts:130`): Do NOT unconditionally return `"fits"` for `US.test(loc)` when the user has Indonesia targets and zero US targets! Separate `"Anywhere / Worldwide / Global"` from `"US / United States / North America"`.
     - Expand `candidates()` (`:305-318`) with Indonesian FTS queries (`konsultan`, `strategi`, `pemasaran`, `komunikasi`, `keberlanjutan`, `pengembangan bisnis`, `riset`).
     - Match `TRACK_PRIORITY` against `${job.title} ${job.department ?? ""}`, add Indonesian adjacent terms to `TIER1_ADJACENT_RE`, and recognize `msib`, `kampus merdeka`, `studi independen`, `co-op` in `levelOf()`.
     - Keep all existing `test/match.test.ts` and `test/match-sea.test.ts` assertions passing!
  2. **True Bilingual EN/ID Resume & Cover Letter Rendering:**
     - `src/render/resume.ts`: Translate section headings (`Pengalaman`, `Proyek`, `Pendidikan`, `Keahlian`, `Penghargaan & Sertifikasi`) when `lang === "id"`.
     - `src/render/cover.ts` & `src/render/cover-tex.ts` & `templates/cover-letter.tex`: Add `lang?: "en" | "id"` support (`"Hormat saya,"`, `id-ID` date format, `<html lang="id">`, Babel/Indonesian date & closing regex detection).
     - `src/whyus.ts` & `src/whyus-check.ts`: Load language-matched resume via `loadResumeForLang(detectJobLanguage(job))`, rank/filter `evidenceBank()` by job track/keywords, and support Indonesian Why-Us prompts (`Mengapa Anda tertarik...`) and Indonesian 3-item cliché checks in `whyUsCheck`.
  3. **Truth Guard Indonesian Fixes (`src/truth.ts`):**
     - Handle `Rp`/`IDR`/`SGD` prefixes and `jt`/`juta`/`rb`/`ribu`/`miliar` suffixes + ID duration units (`hari`, `jam`, `minggu`, `bulan`), fix `pebruari`, and fix `mentions()` (`:230-232`) when company name starts with `PT` / `CV` (use first significant token or full name without `PT`/`CV`).
  4. **Fix Pre-Existing Windows Test Failures:**
     - `src/render/cover-tex.ts:53`: Normalize `\r\n` -> `\n` when loading `templates/cover-letter.tex` (fixes `test/cover-tex.test.ts:30` CRLF failure on Windows!).
     - `src/pdf.ts:47` & `test/tailor.test.ts:141`: In `texEngine()`, check `${e}.exe` on `process.platform === "win32"`. In `test/tailor.test.ts:141`, add `{ skip: !texEngine() && "no TeX engine on this machine" }` matching `test/cover-tex.test.ts`.

### Subagent 6 — Dashboard UX, Outreach UI, Windows HTTP Fix & Final Verification/Packaging
- **Owns:** `src/runs.ts`, `src/server/http.ts`, `ui/*`, `test/http.test.ts`, plus final integration verification & `.zip` packager (`MANIFEST.json`, `REPORT.md`, `patches/openapply-sea.patch`, `overlay/`, `openapply-sea-overnight.zip`).
- **Fix These Exact Audited UX Friction Points & Bugs:**
  1. `test/http.test.ts:289` Windows failure: Export `contentDisposition` from `src/server/http.ts:78`, test `'Jane "JD" O\'Doe.pdf'` directly against `contentDisposition()` (no illegal `"` NTFS filename write on disk), keeping the HTTP `fetch` download test on a Windows-safe filename.
  2. `src/runs.ts:128, 210-217`: Add `shell: process.platform === "win32"` when spawning `CLAUDE_BIN`; emit distinct `login_required` status/result instead of `"done"` with `"0 fields filled"` so UI never claims `"Form filled"` when paused for login.
  3. `ui/app.js` + `src/server/http.ts` high-leverage UX upgrades:
     - **Amber `login_required` state & live card polling:** Show `"Sign in to continue (opened browser tab)"` instead of `"Form filled"`, and poll active runs on Today/Review cards (`S.drawer` not required).
     - **Inline Fact Warnings & Dismiss:** Display the actual warning text from `pack.warnings` directly on Today/Review cards instead of opaque `"1 fact to check"`, with a `"Mark checked"` button/endpoint so verified packs unblock Approve cleanly.
     - **Batch `"Approve selected"`** for clean held applications in `viewReview` (multi-select checkboxes + 1 confirm), and remove the 6-item cap (`filled.slice(0, 6)`) for Today screenshots/warnings.
     - **Indonesia / Remote Region Quick Filter Chips:** Add `location`/`region` filtering to `GET /api/matches` (`src/server/http.ts:326`), quick filter pills (`All`, `Indonesia`, `Jakarta`, `Remote`) in Matches & Search views, debounced location search, and OS-aware shortcut hints (`Ctrl ↵` on Windows instead of hardcoded `⌘ ↵`).
     - **Wire up `data/outreach-targets.json`:** Add `GET /api/outreach/targets` + `POST /api/outreach` in `src/server/http.ts` and a Target Firms picker, inline message editor, voice warnings, and 300-char LinkedIn counter in `ui/app.js`.
- **Integration Verification & Packaging (Run After Subagents 1–5 Complete):**
  1. Coordinate any shared `src/types.ts` edits cleanly so there are zero merge conflicts.
  2. Run `npm run typecheck`, `npm run build`, and every Node test file that runs in your container (record exact pass / fail / skip counts — never fake browser/LaTeX results if headless Chromium or `tectonic` isn't installed in your container).
  3. Build `openapply-sea-overnight.zip` with this exact clean structure:
     - `MANIFEST.json`: `{ base_commit: "b6cc98041e7fdbb31e1f07776555144f5d863467", comps_commit, checks: { typecheck, build, node_tests, board_http_probes }, files_changed: [{ path, action, sha256 }], files_deleted: [], manual_steps_required: [...] }`
     - `REPORT.md`: Executive summary of `comps.git` discoveries, `boards.json` growth (`37 -> N`), every code improvement & bug fix, honest test results (what passed vs skipped vs needs live Playwright smoke-test on Windows), and morning merge order.
     - `patches/openapply-sea.patch`: `git diff b6cc98041e7fdbb31e1f07776555144f5d863467 --binary` (LF-normalized, excluding `node_modules/`, `dist/`, `.git/`, `STATE.md`, `strategy/*.json`, `seed/`).
     - `overlay/`: repo-relative mirror of ONLY added/modified repo files (`overlay/src/...`, `overlay/ui/...`, `overlay/data/...`, `overlay/test/...`, `overlay/templates/...`).
     - `deliverables/`: ALL `comps.git`, CV, STAR bank, profile/resume JSONs, and board verification reports (`deliverables/comps-audit.md`, `deliverables/star-interview-bank.md`, `deliverables/cover-hooks-and-linkedin.md`, `deliverables/profile.patch.json`, `deliverables/resume.proposed.json`, `deliverables/boards-verification-report.md`).
  4. Verify the generated `.zip` unpacks cleanly, contains zero secrets, zero `node_modules/`, zero `dist/`, and valid JSON in all `.json` deliverables. Provide a download link / file summary as your final message.
