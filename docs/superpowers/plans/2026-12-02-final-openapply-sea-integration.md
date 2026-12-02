# Final OpenApply SEA Integration & Verification Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cleanly integrate Run 2 (`openapply-sea-overnight-v2.zip`) onto the repository, pass all 613+ Windows tests (TypeScript, Playwright Chromium, cold Tectonic cache), reconcile Fauzi's live `~/.openapply` Master CV and 4 compiled 1-page track PDFs, run a live 456-board sync + UI check + non-submitting real-form dry-run, and merge cleanly onto `main`.

**Architecture:** We start from a clean reset to pinned commit `b6cc98041e7fdbb31e1f07776555144f5d863467` on `feat/sea-openapply` and apply the cumulative v2 patch (`patches/openapply-sea-v2.patch`, verified against `overlay/`). Personal data (`resume.json`, `profile.json`, 4 compiled track PDFs, and private reference docs) is backed up and merged strictly inside `~/.openapply` (never committed to git), skipping `portfolio-site` completely per user instruction while keeping `excludeOverseasOnsite: true` intact across matching, search, CLI, MCP, and apply flows.

**Tech Stack:** Node.js 24, TypeScript (`tsc`), `tsx`, built-in `node:test`, SQLite (`node:sqlite`), Playwright Chromium, Tectonic `0.17.0` (`tectonic.exe`), Python 3.x (backup/merge scripting).

**Spec / Decisions Locked via `/grill-me` (2026-12-02):**
- Extracted v2 source bundle: `C:\Users\fauzi\.gemini\antigravity\brain\5bc489fd-8695-43dd-a9eb-025e02028775\scratch\v2-inspect\` (`REPORT.md`, `MANIFEST.json`, `patches/openapply-sea-v2.patch`, `overlay/`, `deliverables/`).
- Master CV (`~/.openapply/resume.json`): **Best-of-both merge** — append all 11 newly recovered v2 competition projects (`AQUA ReLoop+`, `Livin'Momentum`, `Algorithmic Justice`, `Gotong Pangan`, `Jejaka`, `ReGenCity Grid Indonesia`, `SIA 2.0`, `MAMAM-MANIA`, `Climify`, `IIBC`, `Adidaya`), retain verified & real live CV awards + `Beasiswa Pertamina Sobat Bumi`, update Renmin (`Algorithmic Justice`) wording to `Meritorious Proposal`, and apply `avoidClaims` (`projected ROI/NPV/IRR/payback/revenue`).
- Track PDFs: Recompile all 4 `.tex` CVs (`consulting`, `marketing`, `sustainability`, `general`) in `~/.openapply/resumes/` with Best-of-both honors via Windows `tectonic.exe`, verify **exact 1 page A4** + visual inspection, wire into `profile.json` `resumes` with `defaultResume: "general"`.
- Exclude `deliverables/portfolio-site/` completely; remove temporary `.zip` files (`openapply-sea-upload.zip`, `openapply-sea-wave2-upload.zip`); store private reference docs in `~/.openapply/reference/`.
- Merge `feat/sea-openapply` -> `main` cleanly after full verification.

## Global Constraints
- `targets.excludeOverseasOnsite === true` MUST hold in live `profile.json`, test fixtures, CLI/HTTP/MCP search, and apply flows (only Indonesia roles or remote roles open to Indonesia/APAC/Worldwide qualify).
- Zero accidental form submissions: every browser dry-run MUST stop strictly before final submission / approval consumption.
- Never commit personal PII, `seed/`, `~/.openapply` backups, `*.zip`, or `deliverables/reference/` files into the git repository.
- Zero ungrounded metrics or projected ROI figures in CV/profile (`avoidClaims` enforced by `truthCheck`).
- `npm run typecheck`, `npm run build`, and `node --import tsx --test 'test/**/*.test.ts'` must pass with `0` failures and `0` skipped tests before merging to `main`.

## Review Focus
1. **Windows Tectonic cold-cache concurrency lock:** Multiple test files spawning `tectonic.exe` concurrently on a fresh cache (`TECTONIC_CACHE_DIR`) must cleanly coordinate without `cannot write format file texput.fmt` or 60s timeout failures — verified by Task 2 (`pdf-tectonic-cache.test.ts` + cold `TECTONIC_CACHE_DIR` run of `cover-tex`, `mcp`, and `pdf-tectonic-cache` tests).
2. **Existing `~/.openapply/openapply.db` SQLite migration safety:** Upgrading a populated pre-v2 live database (`5.2 MB`) must retain all prior jobs, applications, events, and settings without schema errors — verified by Task 6 on a verified backup/live DB run + `db.test.ts` & `migrate.test.ts`.
3. **Geography lock leak prevention (`excludeOverseasOnsite: true`):** Live synced jobs (456 boards) including `"Remote - US"`, `"APAC (Singapore Citizen Only)"`, and `"Hybrid - Kuala Lumpur"` must be excluded from `listMatches()` and `searchEligibleJobs()` — verified by `geography-lock.test.ts`, `search-geography-surfaces.test.ts`, and live `matches` inspection in Task 6.
4. **Placeholder PDF path regression in `profile.json`:** `profile.patch.json` ships with `C:\OpenApply\REPLACE_WITH_LOCAL_FOLDER\`; merging without rewriting must never slip through — verified by Task 5 programmatic existence check on all 4 resolved `profile.resumes[track].pdf` paths on disk.
5. **Best-of-both CV TeX 1-page overflow:** Adding back Fauzi's existing awards + `Beasiswa Pertamina Sobat Bumi` into `fauzi-*.tex` must NOT push any track CV onto page 2 or clip text — verified by Task 4 `countPages()` == `1` + PNG screenshot inspection of all 4 PDFs.

---

### Task 1: Reset Branch Cleanly, Apply v2 Patch & Remove Temporary Archives

**Files:**
- Modify: working tree on `feat/sea-openapply` via `patches/openapply-sea-v2.patch` (`118` files tracked in `MANIFEST.json`)
- Delete: temporary untracked `openapply-sea-upload.zip`, `openapply-sea-wave2-upload.zip`

**Interfaces:**
- Consumes: `C:\Users\fauzi\.gemini\antigravity\brain\5bc489fd-8695-43dd-a9eb-025e02028775\scratch\v2-inspect\patches\openapply-sea-v2.patch` and `overlay/`
- Produces: Clean repo tree matching `MANIFEST.json` `overlay` SHA-256 hashes, built `dist/`

- [ ] **Step 1: Discard Run 1's uncommitted patch edits and confirm clean base commit**

Run: `git checkout -- . && git clean -fd src/apply/adapters/smartrecruiters.ts src/apply/adapters/successfactors.ts src/apply/wizard.ts src/sources/posting-page.ts src/sources/salary.ts test/apply-sea-adapters.test.ts test/bilingual.test.ts test/details-and-sources.test.ts test/fixtures/ats && git rev-parse HEAD`
Expected: `HEAD` is `b6cc98041e7fdbb31e1f07776555144f5d863467` and `git diff` is empty.

- [ ] **Step 2: Verify and apply `patches/openapply-sea-v2.patch`**

Run:
```powershell
$patch = 'C:\Users\fauzi\.gemini\antigravity\brain\5bc489fd-8695-43dd-a9eb-025e02028775\scratch\v2-inspect\patches\openapply-sea-v2.patch'
git apply --check --ignore-space-change $patch
git apply --ignore-space-change $patch
```
Expected: Exits `0` with no reject files; remove temporary `openapply-sea-upload.zip` and `openapply-sea-wave2-upload.zip`.

- [ ] **Step 3: Verify SHA-256 parity against `v2-inspect/overlay` and clean build**

Run Python SHA-256 check across all 118 paths in `MANIFEST.json` `files_changed` against the repo tree, then run `npm ci && npm run typecheck && npm run build`.
Expected: `0` SHA mismatches, `typecheck` and `build` exit `0`.

---

### Task 2: Windows Full Test Suite (`613+` Tests), Playwright Chromium & Cold Tectonic Verification

**Files:**
- Read/Verify: all `test/**/*.test.ts`, `src/pdf.ts` (`texEngine`, `texToPdf`)
- Modify (only if a Windows failure appears): failing module + regression test

**Interfaces:**
- Consumes: `texEngine()`, `texToPdf(tex, outPath, timeoutMs?)`, `OPENAPPLY_TEST_BROWSER_PATH`, `TECTONIC_CACHE_DIR`
- Produces: Zero-failure, zero-skip Windows test pass (`613+` pass)

- [ ] **Step 1: Install/locate Playwright Chromium**

Run: `npx playwright install chromium` and verify `$browser = node -p "require('playwright').chromium.executablePath()"` exists on disk.

- [ ] **Step 2: Run Windows cold-cache Tectonic lock test (Review Focus #1)**

Run with isolated fresh `$env:TECTONIC_CACHE_DIR` and explicit `$env:OPENAPPLY_TEX = (Get-Command tectonic.exe).Source`:
`node --import tsx --test test/cover-tex.test.ts test/mcp.test.ts test/pdf-tectonic-cache.test.ts`
Expected: All cases pass with zero `texput.fmt` lock errors and zero timeouts. Clean up temp `TECTONIC_CACHE_DIR` afterward.

- [ ] **Step 3: Run full Windows test suite with `OPENAPPLY_TEST_BROWSER_PATH` set**

Run: `node --import tsx --test 'test/**/*.test.ts'` (with `$env:OPENAPPLY_TEST_BROWSER_PATH` set to Chromium executable).
Expected: `fail 0`, `skipped 0`, `cancelled 0` (`613`+ pass including `fullPageShot` and all 10 ATS Playwright fixtures). If any test fails or flakes on Windows, diagnose and add a regression fix before continuing.

---

### Task 3: Back Up `~/.openapply` & Reconcile Best-of-Both Live Master CV

**Files:**
- Backup dir: `~/.openapply/backups/2026-12-02-pre-v2/`
- Modify: `~/.openapply/resume.json` (via `saveResume(r: Resume)` from `dist/profile.js`)
- Read: `v2-inspect/deliverables/resume.proposed.json`, existing `~/.openapply/resume.json`

**Interfaces:**
- Consumes: `loadResume()`, `saveResume(r: Resume)`, `loadResumeForLang("en" | "id")`, `truthCheck()`
- Produces: Validated bilingual `~/.openapply/resume.json`

- [ ] **Step 1: Snapshot live `~/.openapply` state**

Copy `openapply.db`, `profile.json`, and `resume.json` (plus any WAL/SHM after clean SQLite checkpoint or closed DB) to `~/.openapply/backups/2026-12-02-pre-v2/`.
Expected: Verified non-zero backup files exist.

- [ ] **Step 2: Build Best-of-both merged bilingual Master CV**

Using Python:
- Start from `v2-inspect/deliverables/resume.proposed.json` (`14` experiences, `12` projects including the `11` newly verified competition cases, bilingual `translations.id`).
- Merge back Fauzi's existing `Competition achievements` items and `Beasiswa Pertamina Sobat Bumi` from `~/.openapply/resume.json` `extras` (`en` and `translations.id`), while updating Renmin `Algorithmic Justice` cleanly to reflect the verified `Meritorious Proposal` certificate + team finality and removing/flagging only any ungrounded projected deck ROI metrics.
- Persist via `saveResume()` (or validated JSON matching `normalizeResume()`).

- [ ] **Step 3: Verify bilingual schema and `truthCheck`**

Run a Node verification script loading `loadResumeForLang("en")` and `loadResumeForLang("id")` plus `truthCheck` against `resume.json`.
Expected: Both languages load with `14` experiences and `12` projects; zero schema/truth errors.

---

### Task 4: Recompile & Visually Inspect 4 Tailored 1-Page Track PDFs

**Files:**
- Create/Update: `~/.openapply/resumes/fauzi-{consulting,marketing,sustainability,general}.{tex,pdf}`
- Copy: `v2-inspect/deliverables/track-cvs/EVIDENCE.md` -> `~/.openapply/reference/EVIDENCE.md` (do NOT copy `portfolio-site/`)

**Interfaces:**
- Consumes: `v2-inspect/deliverables/track-cvs/fauzi-*.tex`, `tectonic.exe`, `countPages` / PDF renderer
- Produces: Four verified 1-page A4 PDFs in `~/.openapply/resumes/`

- [ ] **Step 1: Update `fauzi-{consulting,marketing,sustainability,general}.tex` with Best-of-both recognition**

Copy the 4 `.tex` templates into `~/.openapply/resumes/` and concisely include verified top existing recognition + `Beasiswa Pertamina Sobat Bumi` alongside the v2 projects without adding projected deck ROI figures or overflowing 1 page.

- [ ] **Step 2: Compile all 4 PDFs with Windows `tectonic.exe` and verify page count = 1 (Review Focus #5)**

Run: `tectonic.exe -X compile ...` on each `.tex` file and verify `countPages` equals `1` on every `.pdf`.
Expected: 4 PDFs compiled cleanly, each strictly `1` page.

- [ ] **Step 3: Render to PNG and visually inspect all 4 track CVs**

Render each PDF first page to scratch PNGs (via Playwright/PDF viewer or `pdf-poppler`/browser print) and inspect via `read_file` to confirm crisp layout, readable accents, zero overlapping headers, and zero right-edge/bottom clipping.

---

### Task 5: Upgrade Live `~/.openapply/profile.json` & Organize Private Reference Vault

**Files:**
- Create: `~/.openapply/reference/{comps-audit.md,star-interview-bank.md,cover-hooks-and-linkedin.md,boards-verification-report.md,EVIDENCE.md,RUN1_MANIFEST.json,RUN1_REPORT.md}`
- Modify: `~/.openapply/profile.json` (via `saveProfile(patch: Partial<Profile>)`)

**Interfaces:**
- Consumes: `loadProfile()`, `saveProfile()`, `profileStatus()` from `dist/profile.js`, `v2-inspect/deliverables/profile.patch.json`
- Produces: Complete `~/.openapply/profile.json` with 4 real track PDF paths, `88` EN/ID `savedAnswers`, `18` `proofPoints`, `8` `avoidClaims`, `excludeOverseasOnsite: true`

- [ ] **Step 1: Store private working deliverables**

Copy `comps-audit.md`, `star-interview-bank.md`, `cover-hooks-and-linkedin.md`, `boards-verification-report.md`, `track-cvs/EVIDENCE.md`, `RUN1_MANIFEST.json`, `RUN1_REPORT.md` to `~/.openapply/reference/`. Explicitly leave out `portfolio-site/`.

- [ ] **Step 2: Merge `profile.patch.json` safely into live `profile.json` (Review Focus #4)**

Write a merge script using `loadProfile()` + `saveProfile()`:
- Preserve all existing personal contact, `education`, `academicAvailability`, `workAuthByCountry`, `sponsorshipByCountry`, `targets` (explicitly asserting `targets.excludeOverseasOnsite === true`).
- Merge `savedAnswers` (`88` EN/ID keys from v2 over any stale keys, keeping custom entries).
- Replace/merge `proofPoints` (`18`) and `avoidClaims` (`8`).
- Populate `resumes` for `consulting`, `marketing`, `sustainability`, `general` with verified absolute Windows paths `C:\Users\fauzi\.openapply\resumes\fauzi-<track>.pdf` and set `defaultResume: "general"` (with `website` left empty/unset unless already present).

- [ ] **Step 3: Assert all 4 PDF files exist and `profileStatus()` is complete**

Run Node verification confirming `fs.existsSync(track.pdf) === true` for all 4 tracks, `excludeOverseasOnsite === true`, and `profileStatus().missing.length === 0`.

---

### Task 6: Live DB Migration, 456-Board Sync, Live UI Check & Non-Submitting Form Dry-Run

**Files:**
- Modify/Verify (live runtime state): `~/.openapply/openapply.db`
- Read/Verify: `dist/cli.js`, `dist/sync.js`, `dist/match.js`, `dist/server/http.js`

**Interfaces:**
- Consumes: `openapply doctor`, `openapply sync`, `openapply matches`, `openapply ui`, `inspect_application` / `fill_application`
- Produces: Populated migrated DB with live 456-board listings, verified dashboard UI, verified non-submitting live ATS inspect/fill check

- [ ] **Step 1: Verify SQLite migration + run `openapply doctor` (Review Focus #2)**

Run `node dist/cli.js doctor` and verify `getDb()` cleanly migrates the pre-v2 `~/.openapply/openapply.db` (`5.2 MB`) preserving prior rows/applications/events with zero errors.

- [ ] **Step 2: Run full live 456-board `sync` and verify Geography Lock (Review Focus #3)**

Run `node dist/cli.js sync` (or `sync()` across all `456` bundled boards), inspect `jobStats()`, and inspect top `listMatches()` results (`node dist/cli.js matches`) checking that zero US-locked remote or overseas non-remote postings leak into matches.

- [ ] **Step 3: Live Dashboard UI verification**

Start `node dist/cli.js ui` on a local port, open it via Playwright headless script (or browser screenshot), check `/api/overview`, `/api/matches`, `/api/outreach/targets` (`277` orgs), Today/Brief track CV preview selector, and verify zero uncaught console errors or HTTP 500s; stop server cleanly.

- [ ] **Step 4: Real employer non-submitting inspect/fill dry-run (1–2 synced Indonesian postings)**

Pick 1 Greenhouse/Lever/Ashby and 1 Workday/SmartRecruiters Indonesia match from live synced DB, run read-only `inspectForm` (or `fillForm` stopping strictly BEFORE approval/submit, NEVER calling `submit` and cleaning any scratch test draft if desired), verify `fieldmap` auto-populates Indonesian/education answers + selects matching track PDF (`consulting`/`marketing`/`sustainability`/`general`), and close cleanly.

---

### Task 7: Final Git Commit, Merge `feat/sea-openapply` -> `main` & Push

**Files:**
- Clean commit on `feat/sea-openapply` -> merged into `main`

- [ ] **Step 1: Audit `git status` & run final verification gate**

Verify `git status` shows ONLY intended repository code/data/test/doc files (`0` `.zip`s, `0` `seed/`, `0` `portfolio-site/`, `0` `~/.openapply` personal data). Re-run `npm run typecheck && npm run build && node --import tsx --test 'test/**/*.test.ts'` confirming `0` failures and `0` skipped tests.

- [ ] **Step 2: Commit cleanly on `feat/sea-openapply`, merge to `main`, and push**

Run:
```bash
git add -A
git commit -m "feat: integrate v2 SEA/ID boards, 10 ATS adapters, bilingual tailoring, and Windows TeX fixes"
git checkout main
git merge --no-ff feat/sea-openapply -m "Merge branch 'feat/sea-openapply' into main"
git push origin feat/sea-openapply main
```
Expected: Both `feat/sea-openapply` and `main` cleanly pushed with passing final checks.
