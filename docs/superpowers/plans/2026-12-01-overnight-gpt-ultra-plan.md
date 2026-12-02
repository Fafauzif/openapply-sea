# Overnight GPT 6.2 Sol Ultra Upgrade & Competitions Extraction Plan

> **For agentic workers:** Executed by GPT 6.2 Sol Ultra overnight using up to **6 parallel subagents** (no Codex / no local MCP), packaging results into `openapply-sea-overnight.zip` for morning integration on Windows (`feat/sea-openapply` at `b6cc98041e7fdbb31e1f07776555144f5d863467`).

**Goal:** Simultaneously extract every verified competition metric, STAR story, and Master CV upgrade from `https://github.com/Fafauzif/comps.git`, expand `data/boards.json` from 37 to 150+ HTTP-verified Indonesia & eligible-Remote boards, harden form-filling/scraping/bilingual rendering/dashboard UX across `openapply-sea`, and fix all 4 failing Windows tests.

**Architecture:** Read `openapply-sea` from the uploaded clean archive (`base_commit: b6cc98041e7fdbb31e1f07776555144f5d863467`) alongside `seed/current-profile.json` and `seed/current-resume.json`, clone `https://github.com/Fafauzif/comps.git`, fan out across 6 strict non-overlapping subagent workstreams (1: `comps.git` OCR/extraction, 2: live HTTP board expansion, 3: sources/pagination/salary/Windows timer fixes, 4: `src/apply/` multi-step/adapters/Indonesian fieldmap/Windows `browser.ts`, 5: `src/match.ts`/`render/`/`truth.ts`/LaTeX Windows fixes, 6: `src/server/` + `ui/app.js` + `test/http.test.ts` + final validation & zip packager), and deliver an overlay + git diff patch + separated `deliverables/` inside `openapply-sea-overnight.zip`.

**Tech Stack:** TypeScript (`tsc`, Node >= 22.5, `node:test` + `tsx`, `node:sqlite`), Playwright (local HTML fixture testing), Vanilla JS UI (`ui/app.js`), Python (`pymupdf`/`pypdf`, `python-docx`, `python-pptx`, `openpyxl`, `tesseract`/vision OCR, `requests`), Git.

**Audit Grounding:** Built from the 5-worker Gemini 4 Hydrogen (Medium) codebase audit of `b6cc980` (`apply-auditor`, `sources-auditor`, `tailor-auditor`, `ui-auditor`, `packager-auditor`).

## Global Constraints
- **Base Commit:** `b6cc98041e7fdbb31e1f07776555144f5d863467` on `feat/sea-openapply`.
- **No Fabrication (Strict Truth Guard):** Every competition metric, placement, date, or URL in `deliverables/*` and `data/boards.json` MUST be directly observed in `comps.git` files or live HTTP responses; unverified items must be marked `[UNVERIFIED — check manually]` and never written into `profile.patch.json` or `resume.proposed.json`.
- **Overseas Graduation Rule:** Respect `targets.excludeOverseasOnsite: true` — `data/boards.json` additions and matching changes must prioritize Indonesia (Jakarta/Jabodetabek/remote-ID) and APAC/Global Remote-eligible boards, never re-enabling overseas on-site stretch scoring when `excludeOverseasOnsite` is true.
- **Safety Boundaries:** Never modify `~/.openapply` directly; keep personal/CV updates inside `deliverables/`; never auto-click quick-submit controls or auto-submit forms; keep `node_modules/`, `dist/`, `.git/`, `STATE.md`, and `strategy/*.json` out of `overlay/` and the output `.zip`.
- **Cross-Platform & Type Safety:** Maintain `npm run typecheck` (`tsc --noEmit`) and `npm run build` zero-error compilation; ensure Windows (`win32`) compatibility (`process.platform === "win32"`, CRLF normalization, legal NTFS filenames).

## Review Focus (Top Failure Modes to Guard Against)
1. **Brittle / unverified ATS selectors in offline code:** New adapters (`successfactors`, `smartrecruiters`) and multi-step `Next` loops in `src/apply/` must be backed by realistic local HTML fixture tests (`test/fixtures/ats/*.html`) and preserve `isQuickSubmitControl` and approval-ticket invalidation on URL/step transitions.
2. **`remoteRegion` falsely admitting US-only remote jobs:** In `src/match.ts`, `US.test(loc)` returning `"fits"` unconditionally scores `"Remote - US"` at `+15` even when `profile.targets.locations` is Indonesia-only (`remote: false` overseas is excluded, so `"Remote - US"` must also be excluded/penalized when targets have no US preference).
3. **Cross-language false positives & silent data drops:** Switching `coverLetterHtml`/`coverLetterTex`/`evidenceBank` to bilingual EN/ID must pass `truthCheck` for IDR/SGD/juta figures and Indonesian company prefixes (`PT`/`CV`), without breaking `test/match-sea.test.ts` or English-only profiles.
4. **Silent `win32` child-process & filesystem crashes:** `ps -axo` in `src/apply/browser.ts`, missing `.exe` in `src/pdf.ts`, missing `shell: true` in `src/runs.ts`, NTFS-illegal `"` in `test/http.test.ts:289`, and CRLF in `src/render/cover-tex.ts` / `test/cover-tex.test.ts`.
5. **Diff/Overlay corruption:** Generating `openapply-sea.patch` against anything other than `b6cc98041e7fdbb31e1f07776555144f5d863467` or mixing `deliverables/` into `overlay/` blocks clean morning `git apply`.

---

### Task 1: Competitions Archive Full Audit & CV Deliverables (Subagent 1)
**Files:**
- External Clone: `https://github.com/Fafauzif/comps.git`
- Compare Against: `seed/current-resume.json`, `seed/current-profile.json`
- Create Output: `deliverables/comps-audit.md`, `deliverables/star-interview-bank.md`, `deliverables/cover-hooks-and-linkedin.md`, `deliverables/profile.patch.json`, `deliverables/resume.proposed.json`

- [ ] **Step 1:** Clone `https://github.com/Fafauzif/comps.git` (`--depth 1`), read `_summary.json` and `_manifest.jsonl`, enumerate all folders under `certain/`, `likely/`, `possible/`, `unfiled/`.
- [ ] **Step 2:** Extract full text from `.md`, `.txt`, `.csv`, `.json`, `.py`, `.html`, `.docx`, `.pptx`, `.xlsx`, and `.pdf`; render image-heavy PDFs/slides/certificates and run OCR/vision so zero numbers or placements are missed. Verify Fauzi's attribution on `likely/`, `possible/`, `unfiled/`.
- [ ] **Step 3:** Diff verified findings against `seed/current-resume.json` (both EN and `translations.id`) and `seed/current-profile.json` (`proofPoints`, `savedAnswers`).
- [ ] **Step 4:** Write all 5 deliverable files with exact `comps.git` file citations (`certain/...`) on every metric/placement and `[UNVERIFIED]` tags on ambiguous claims.

### Task 2: HTTP-Verified Board Expansion (`data/boards.json` & `data/outreach-targets.json`) (Subagent 2)
**Files:**
- Modify: `data/boards.json`, `data/outreach-targets.json`
- Create Output: `deliverables/boards-verification-report.md`

- [ ] **Step 1:** Audit existing 37 boards in `data/boards.json` and 649 lines in `data/outreach-targets.json`.
- [ ] **Step 2:** Discover and verify 115+ additional live career boards (targeting 150+ total) across Indonesia MNCs/SOEs/banks/consulting/FMCGs/unicorns + APAC/Global Remote-eligible companies across `workday`, `smartrecruiters`, `successfactors`, `greenhouse`, `lever`, `ashby`, `workable`, `recruitee`, `avature`, `eightfold`, `breezyhr`.
- [ ] **Step 3:** Verify every added board via Python HTTP requests (confirming HTTP 200, non-empty postings/schema match, valid explicit `company` name, and Indonesia or Remote-eligible presence); drop dead/403/wrong-company slugs.
- [ ] **Step 4:** Update `data/boards.json` matching `BoardsFile` schema (`src/sources/index.ts:44-49`) and add verified outreach company targets cleanly into `data/outreach-targets.json`.

### Task 3: Sources, Details, Pagination, Salary Normalization & Timer Fix (Subagent 3)
**Files:**
- Modify: `src/types.ts`, `src/details.ts`, `src/sources/successfactors.ts`, `src/sources/glints.ts`, `src/sources/kalibrr.ts`, `src/sources/avature.ts`, `src/sources/breezyhr.ts`, `src/sources/lever.ts`, `src/sources/ashby.ts`, `src/sources/recruitee.ts`, `src/sources/himalayas.ts`, `src/sources/jsearch.ts`, `src/sources/workday.ts`, `src/autosync.ts`
- Test: `test/workday.test.ts`, `test/details-and-sources.test.ts` (new offline fetch-mock tests)

- [ ] **Step 1:** Write failing offline tests for: `fetchFullDescription()` handling `avature` and `breezyhr`, `successfactors` `startrow=` pagination + `markTruncated()`, monthly stipend preservation/normalization (`Rp`/`SGD` monthly vs annual), and relaxed Windows timer jitter in `workday.ts`/`test/workday.test.ts`.
- [ ] **Step 2:** Run `node --import tsx --test test/details-and-sources.test.ts test/workday.test.ts` and confirm failing expectations before edit.
- [ ] **Step 3:** Implement optional `language` / `validThrough` on `NormalizedJob` (`src/types.ts`), add `avature`/`breezyhr` fetchers in `src/details.ts`, implement pagination + `markTruncated()` in `successfactors.ts`, `glints.ts`, `kalibrr.ts`, normalize monthly vs annual salaries cleanly without dropping non-annual internship stipends, add `windowsHide: true` in `src/autosync.ts`, and stabilize `politely()` interval math in `src/sources/workday.ts`.
- [ ] **Step 4:** Re-run unit tests and confirm PASS.

### Task 4: Form-Filling Engine, Adapters, Indonesian Fieldmap & Windows Browser Fixes (Subagent 4)
**Files:**
- Modify: `src/apply/engine.ts`, `src/apply/detect.ts`, `src/apply/fieldmap.ts`, `src/apply/browser.ts`, `src/apply/captcha.ts`, `src/apply/adapters/common.ts`, `src/apply/adapters/workday.ts`
- Create: `src/apply/adapters/successfactors.ts`, `src/apply/adapters/smartrecruiters.ts`, `test/fixtures/ats/successfactors.html`, `test/fixtures/ats/smartrecruiters.html`, `test/apply-sea-adapters.test.ts`
- Test: `test/apply-workday.test.ts`, `test/fieldmap.test.ts`, `test/apply-sea-adapters.test.ts`

- [ ] **Step 1:** Write failing tests covering:
  - `common.ts`: `CSS.escape` on IDs with `:` / `.` / `[` in `fillChoice`/`visibleOptions`, and `<select>` option selection when label contains `*` or extra spaces.
  - `fieldmap.ts`: Indonesian field labels (`Nama Lengkap`, `Nomor HP`, `Domisili`, `Pendidikan Terakhir`, `Ekspektasi Gaji`) and `> 6`-word `prose` guard on `noticePeriod`/`availability`/`name`/`email`/`phone`/`salaryExpectation`/`gpa`.
  - `detect.ts`: hidden `input[type="file"]` behind login modal still triggers `detectLoginWall`, `clickApplyIfLanding` skips quick-submit first match and clicks real Apply CTA, Indonesian auth headings (`Masuk`, `Buat Akun`), and URL routing for `successfactors`/`smartrecruiters`.
  - `engine.ts`: multi-step wizard `Next` / `Save & Continue` progression across steps without voiding until final page or login wall.
- [ ] **Step 2:** Verify new tests fail prior to implementation.
- [ ] **Step 3:** Implement fixes in `common.ts`, `fieldmap.ts`, `detect.ts`, `captcha.ts` (iframe frame check), `browser.ts` (`win32` `Get-CimInstance Win32_Process` / `taskkill` branch in `profileHolders()`), `engine.ts` (multi-step wizard loop + mock/adapter-safe tests), plus `successfactors.ts` and `smartrecruiters.ts` adapters + fixture specs.
- [ ] **Step 4:** Run unit tests (`fieldmap.test.ts`, mock wizard tests, TypeScript check) and document Playwright browser checks for morning Windows run if Chromium is unavailable in container.

### Task 5: Bilingual Matching/Rendering/Truth Guard & Windows LaTeX Test Fixes (Subagent 5)
**Files:**
- Modify: `src/match.ts`, `src/render/resume.ts`, `src/render/cover.ts`, `src/render/cover-tex.ts`, `templates/cover-letter.tex`, `src/whyus.ts`, `src/whyus-check.ts`, `src/truth.ts`, `src/tailor.ts`, `src/pdf.ts`
- Test: `test/match-sea.test.ts`, `test/cover-tex.test.ts`, `test/tailor.test.ts`, `test/bilingual.test.ts` (updated/new unit assertions)

- [ ] **Step 1:** Write failing tests for: `"Remote - US"` not scoring as `"fits"` when `locations` has no US target (`remoteRegion`), Indonesian FTS query expansion in `candidates()`, Indonesian resume/cover-letter section headers + `"Hormat saya"` closing, `Rp`/`IDR`/`jt`/`rb` + `"PT ..."` company detection in `truth.ts`, CRLF-normalized `coverLetterTex()`, and `texEngine()` checking `.exe` on `win32`.
- [ ] **Step 2:** Run tests to verify failures.
- [ ] **Step 3:** Implement changes cleanly while keeping all existing `test/match.test.ts` and `test/match-sea.test.ts` assertions passing; add `{ skip: !texEngine() && "no TeX engine on this machine" }` to `test/tailor.test.ts:141`.
- [ ] **Step 4:** Run unit tests and confirm PASS.

### Task 6: Dashboard UX, Outreach UI, Server API & Packaging Bundle (Subagent 6)
**Files:**
- Modify: `src/runs.ts`, `src/server/http.ts`, `ui/app.js`, `ui/app.css`, `ui/index.html`, `test/http.test.ts`
- Create Deliverables/Bundle: `MANIFEST.json`, `REPORT.md`, `patches/openapply-sea.patch`, `overlay/*`, `deliverables/*`, `openapply-sea-overnight.zip`

- [ ] **Step 1:** Write failing HTTP/UI tests for: exported `contentDisposition('Jane "JD" O\'Doe.pdf')` without requiring Windows-illegal `"` filenames on disk (`test/http.test.ts:289`), `GET /api/matches?location=...&remote=...`, `GET /api/outreach/targets`, and `POST /api/outreach`.
- [ ] **Step 2:** Implement `src/runs.ts` distinct `login_required` status + `shell: process.platform === "win32"` in `spawnClaude`, `src/server/http.ts` endpoints & exported `contentDisposition`, and `ui/app.js` upgrades (amber `login_required` state + card live-poll, inline fact warning text + dismiss/verify, batch `"Approve selected"`, region quick chips `All`/`Indonesia`/`Jakarta`/`Remote`, Outreach target drawer & 300-char counter, Windows `Ctrl ↵` shortcut label).
- [ ] **Step 3:** Run full verification inside GPT Work: `npm run typecheck`, `npm run build`, and every Node non-browser unit test (recording exact pass/fail/skip counts).
- [ ] **Step 4:** Generate `patches/openapply-sea.patch` against `b6cc98041e7fdbb31e1f07776555144f5d863467`, copy changed/added files into `overlay/`, copy `comps.git` & CV deliverables into `deliverables/`, generate `MANIFEST.json` + `REPORT.md`, and zip everything into `openapply-sea-overnight.zip`.

---

## Self-Review Against Global Constraints
- **Spec coverage:** Covers `comps.git` OCR + STAR/CV/LinkedIn deliverables, diffed against `seed/current-resume.json` & `seed/current-profile.json`, 150+ verified boards, `src/apply/` multi-step + adapters + fieldmap, `src/sources/` pagination + salary + `details.ts`, `src/match.ts`/`render/`/`truth.ts`, UI/Outreach UX, all 4 Windows test fixes, and clean overlay zip.
- **No placeholders:** Exact file paths, base commit SHA (`b6cc98041e7fdbb31e1f07776555144f5d863467`), and test files specified per task.
- **No `~/.openapply` clobbering:** All personal data outputs live strictly in `deliverables/`.
