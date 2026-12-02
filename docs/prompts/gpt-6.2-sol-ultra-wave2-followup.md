# Standalone Run 2 Overnight Prompt (New Chat + `openapply-sea-wave2-upload.zip`)

In a brand-new GPT Work chat:
1. Set the model selector to **GPT-6.2 Sol Ultra**.
2. Upload ONLY **`openapply-sea-wave2-upload.zip`** (it already contains the full `openapply-sea` repo at commit `b6cc98041e7fdbb31e1f07776555144f5d863467` with Run 1's 66-file patch applied, `seed/` baseline snapshots, and `run1_deliverables/`). Keep `Fafauzif/openapply-sea` private on GitHub.
3. Paste everything below the horizontal rule.

---

You are running an overnight, maximally thorough, **4-Wave multi-hour engineering & forensic-audit mission** in a brand-new workspace while I sleep. Do NOT stop after a single pass. You have NO local Codex/MCP access to my Windows machine, so verify everything cleanly inside your container and package a complete deliverable bundle (`openapply-sea-overnight-v2.zip`) that I can extract and merge onto Windows in the morning.

## Inputs Provided to You (Read & Unpack First)
1. **Uploaded archive (`openapply-sea-wave2-upload.zip`)** — contains two directories:
   - `openapply-sea/`: The full repository grounded on base Git commit `b6cc98041e7fdbb31e1f07776555144f5d863467`, **with Run 1's 66-file patch ALREADY applied** (192 boards, multi-step Workday wizard, SuccessFactors/SmartRecruiters adapters, bilingual EN/ID matching & Truth Guard, updated UI), plus `seed/current-profile.json` and `seed/current-resume.json` (read-only sanitized snapshots of my live OpenApply profile and Master CV — never overwrite `~/.openapply` or include `seed/` inside patches).
   - `run1_deliverables/`: Everything Run 1 already produced (`comps-audit.md`, `star-interview-bank.md`, `cover-hooks-and-linkedin.md`, `profile.patch.json`, `resume.proposed.json`, `boards-verification-report.md`, `RUN1_MANIFEST.json`, `RUN1_REPORT.md`). Seed your `deliverables/` folder from these so you build ON TOP OF them instead of repeating Run 1's work!
2. **Public GitHub repository (`https://github.com/Fafauzif/comps.git`)**:
   - In Run 1, cloning all 5.28 GB at once ran out of container disk space and left `353 / 1,038` files unread (`only 13 PDFs OCR'd`) and deep dossiers for only ~10 competitions. Tonight you MUST extract and OCR **100%** using the batched `git sparse-checkout` technique below.

**About Me:** Fauzi Fadhlurrohman — Universitas Indonesia, English Studies, Year 3 / Semester 5 (GPA `3.51/4.00`, TOEFL ITP `633`, expected graduation August 2028). Target tracks: (1) Consulting / Strategy, (2) Marketing / Growth / Brand, (3) Business Development / Commercial, (4) Communications / PR / Public Affairs, (5) Sustainability / ESG / Impact.

Run Waves **1 -> 2 -> 3 -> 4 sequentially**, spawning up to **6 parallel subagents inside each wave** with strict file ownership. Do NOT package the final ZIP until EVERY wave's exit gate is satisfied.

---

## HARD CONSTRAINTS (Unchanged, Non-Negotiable)
1. **Strict Truth Guard:** NEVER invent, round, or extrapolate awards, placements, sample sizes (`N=`), revenue/ROI claims, team sizes, dates, company names, URLs, or ATS endpoints. Every factual claim from `Fafauzif/comps` must cite exact file path + page/slide/sheet. Unverified items must stay tagged `[UNVERIFIED — check manually]` and excluded from CVs and `profile.patch.json`.
2. **Geography Lock Until Aug 2028:** NEVER weaken `excludeOverseasOnsite`. Eligible roles remain strictly Indonesia on-site/hybrid/remote OR explicit Indonesia/SEA/APAC/Worldwide remote. No US/EU-only remote or overseas on-site roles.
3. **Privacy / Redaction:** In any public-facing portfolio HTML or resume files, scrub other students' names, emails, phone numbers, NIMs, and individual team judge scores.
4. **No Accidental Submit:** Every auto-fill/wizard improvement must remain strictly inspect -> fill -> stop-at-review -> explicit approval ticket bound to exact URL & current pack hash.

---

## WAVE 1 — 100% `comps.git` Extraction, Dual-Language OCR, Certificate Hunting, Track PDFs & Portfolio Site

### How to Beat the Disk Limit (MANDATORY TECHNIQUE)
Do NOT do a full checkout of 5.28 GB at once.
Use a **blobless clone + batched sparse-checkout loop**:
1. Clone once into `/tmp/comps_sparse`:
   `git clone --filter=blob:none --no-checkout https://github.com/Fafauzif/comps.git /tmp/comps_sparse`
2. Group all `196` folders (`certain/`, `likely/`, `possible/`, `unfiled/`) into **8 sequential batches (~25 folders each)**.
3. For each batch `k`:
   - `git sparse-checkout set <batch_k folders> && git checkout`
   - Extract 100% of `.md`, `.txt`, `.csv`, `.json`, `.html`, `.py`, `.docx` (text + tables + headers/footers), `.pptx` (slides + speaker notes + embedded tables), `.xlsx` (every sheet + formula results + comments), **AND inspect contents of any `.zip` files**.
   - **Mandatory OCR + Image Inspection:** Render EVERY `.pdf` page with low/missing text, embedded tables/charts, certificates, Canva posters, OR scanned announcements, AND run Tesseract OCR (`eng` + `ind` if installed; download `ind.traineddata` if container allows, else `eng`) on ALL `.png`/`.jpg`/`.jpeg`/`.webp` images and rendered PDF slides — **never skip an image or PDF**.
   - Save complete structured per-folder findings to `/tmp/comps_parsed/batch_k.json`.
   - Clear checked-out batch files (`git sparse-checkout set _summary.json _manifest.jsonl && rm -rf ...`) and prune git objects (`git gc --prune=now`) before fetching batch `k+1` so disk usage never spikes!

### Wave 1 Subagent Split (6 Parallel Subagents)
- **Subagent 1A — Remaining `certain/` Batch Audit + OCR:** Complete extraction + OCR on all remaining 145 unparsed files + all un-OCR'd PDFs/slides/images inside all 42 `certain/` folders (`tecfest-2026`, `ibsc-2026`, `uisp-16-2026`, `mrt-smart-move-2026`, `breaksfest-2026`, `iibc-2026`, `e-fest-2026`, `econeering-2026`, `bic-2026-biconation-biconaction`, `adidaya-2026`, `dreamcareer-2026`, `finvation-2025`, `y-ventures-yep`, `sentry`, `cleanovation-2025`, etc.).
- **Subagent 1B — Complete `likely/` Extraction + Attribution Audit:** Extract + OCR 100% of all 62 `likely/` folders (306 files: `bpc-itb-insight-kai`, `xdemia-bcc-2026`, `ibcc-2026`, `vbd-2026`, `bosshire-xiamen-2026`, `consulting-case-challenge-2026`, `aksicintabumi-2026`, `gatsby-2026`, `imotion-2026`, `shopee-ultimate-case-challenge-thailand-2026`, `fintechathon-2026`, `acc-danaku-2026`, etc.), explicitly verifying which ones prove Fauzi's/UI's authorship.
- **Subagent 1C — Complete `possible/` & `unfiled/` Extraction + Attribution Audit:** Extract + OCR 100% of all 64 `possible/` + 28 `unfiled/` folders (132 files + certificates + `unidentified-*` transcripts/workbooks).
- **Subagent 1D — Primary Proof & Award Certificate Hunter:** Dedicated forensic check across ALL OCR'd images, scorecards, certificates, email PDFs, and announcement files for EVERY `[UNVERIFIED]` item from Run 1 (`GDPPIC 3rd`, `Idea Champion 3.0 1st`, `Insightnovation`, `ASTRAVATE`, `OIM FIB UI Debate & PKM-RSH`, `YEP Algéa`, `UNLIMITED 2026`, `Gunadarma`, `Bengkulu`, `Nutrition Expo 15`, `Finvation`, `@america`, `NICEDC`, `WriteYuk`, `PEC 2024`, `BILLIONS 1st`, `Yellow Incubator`, `Imbusion`, `Sobat Bumi`, `Econeering`, `Bizionary`, `BICONATION`). Promote any item with newly discovered primary proof; leave strict `[UNVERIFIED]` tags for the rest.
- **Subagent 1E — Master Dossier, Expanded STAR Bank & Track LaTeX CVs:**
  - Expand `deliverables/comps-audit.md` with **`content_review_pending = 0`** (all 1,038 files parsed + ZIP inventory) and full deep dossiers for ALL `30+` substantial authored competition cases.
  - Expand `deliverables/star-interview-bank.md` from **13 -> 25+ distinct STAR stories** covering Consulting, Strategy, Growth, Product, Marketing, ESG, Policy Research, Quantitative Modeling, Judging, Leadership, Conflict, Failure.
  - Expand `deliverables/cover-hooks-and-linkedin.md` with 6 track hooks (EN+ID) and Top 15 LinkedIn Honors/Featured projects.
  - Update `deliverables/resume.proposed.json` & `deliverables/profile.patch.json` (EN+ID `savedAnswers` covering 40+ real Indonesian/global ATS form prompts).
  - **NEW `deliverables/track-cvs/`:** Write and compile **4 tailored 1-page LaTeX CVs** (`fauzi-consulting.tex`/`.pdf`, `fauzi-marketing.tex`/`.pdf`, `fauzi-sustainability.tex`/`.pdf`, `fauzi-general.tex`/`.pdf`), verify each renders cleanly at **exact 1 page** in XeLaTeX/Tectonic with zero clipping/overflow, and add corresponding `resumes` track entries cleanly in `profile.patch.json` (marked clearly with placeholder Windows path pattern).
- **Subagent 1F — Static Competition Portfolio Site (`deliverables/portfolio-site/`):** Build a crisp, zero-dependency static HTML/CSS showcase site (`index.html`, responsive, editorial typography, filterable by Consulting / Marketing / Tech Growth / Sustainability, case-study modals showing Situation -> Research Method `N=` -> Solution -> Verified Result, strictly scrubbed of private student PII/unverified claims) ready to deploy directly to Vercel/GitHub Pages and paste as Fauzi's portfolio URL in applications!

**Wave 1 Exit Gate:** `MANIFEST.json` MUST report `artifacts: 1038, extracted: 1038, content_review_pending: 0` (excluding any unreadable corrupt binaries, explicitly itemized if >0). Proceed to Wave 2 ONLY after Wave 1 deliverables pass JSON/LaTeX/TruthGuard validation.

---

## WAVE 2 — Massive ATS Board Discovery (`192 -> 400+` Verified Boards) + New ATS Sources + Outreach `90 -> 200+`

Run systematic polite Python HTTP probing across **2,500–3,500 distinct company slugs and local Indonesian job boards**:
- **Subagent 2A — Indonesia MNCs, SOEs, Banking/Finance & Consulting (`Workday`, `SuccessFactors`, `SmartRecruiters`, `Avature`, `Eightfold`):** Probe major banks (Mandiri, BCA, BRI, BNI, BSI, BTN, Danamon, CIMB, Permata, Maybank, OCBC, UOB, DBS, HSBC, Citi, JPMorgan, Standard Chartered), consulting/advisory (MBB, Big 4, Accenture, Oliver Wyman, Kearney, A&M, FTI, Kantar, NielsenIQ, IPSOS, Euromonitor), telcos & conglomerates (Telkom, Telkomsel, Indosat, XL, Astra groups, Sinarmas, Djarum, Paragon, Kalbe, Indofood, Medco, Adaro, Pertamina, Vale, Freeport, Exxon, Shell, bp).
- **Subagent 2B — Global Consumer, FMCG, Retail, Logistics, Energy (`Workday`, `SmartRecruiters`, `Greenhouse`, `Lever`):** Unilever, L'Oréal, P&G, Nestlé, Danone, Mondelēz, Kraft Heinz, Mars, PepsiCo, Coke, Reckitt, Kenvue, Beiersdorf, Haleon, Heineken, IKEA, UNIQLO, H&M, DHL, Maersk, Schneider Electric, Siemens, Honeywell, Bosch.
- **Subagent 2C — High-Growth SEA/Global Tech, AI & Sustainability Remote (`Ashby`, `Greenhouse`, `Lever`, `Workable`, `Recruitee`, `BreezyHR`):** Probe 1,200+ YC/Sequoia/Lightspeed/East Ventures/Peak XV/climate startups & ESG/PR agencies (WRI, Systemiq, South Pole, Gold Standard, Verra, Purpose, Edelman, WPP, Ogilvy, Publicis, Dentsu, Brunswick, APCO, Xendit, Airwallex, Wise, Grab, GoTo, Traveloka, Shopee, Tiket, Blibli, Ruangguru, Kredivo, Mekari, Carousell, ShopBack, Ninja Van, Flash Express, etc.).
- **Subagent 2D — New Public ATS Adapters (`teamtailor`, `personio`, `gem`, `rippling`, `dealls`, `prosple` / `jobstreet` research):**
  - Probe real public JSON/RSS/XML endpoints for **Teamtailor**, **Personio**, **Gem**, **Rippling**, and Indonesian youth portals (**Dealls**, **Prosple Indonesia**, **Tech in Asia Jobs**).
  - For EVERY platform whose unauthenticated public job-list + job-detail schema you directly verify with live HTTP 200 calls in Python: implement a clean source adapter in `src/sources/`, wire into `src/sources/index.ts` & `src/details.ts`, add offline mocked-fetch tests, and add verified boards to `data/boards.json`! (Do NOT add fragile HTML scrapers if blocked by Cloudflare/403 — document blocked portals honestly in `boards-verification-report.md`.)
- **Subagent 2E — Live Dry-Sync Stress Verification on All `400+` Boards:** Run actual OpenApply board sync parsers against real responses from ALL boards in `data/boards.json` (bounded batches) to catch wrong `company` names, broken JSON shapes, missing `applyUrl`, pagination infinite loops, or unparsed Indonesia locations before freezing `data/boards.json`.
- **Subagent 2F — Outreach Targets (`90 -> 200+`):** Expand `data/outreach-targets.json` across boutique Jakarta strategy/marketing/ESG consultancies, SEA VC-backed startups, NGOs/think tanks, and multinational corporate communications teams with verified URLs, ATS types, and role-appropriate outreach titles (never inventing people's names/emails).

**Wave 2 Exit Gate:** `data/boards.json` hits **350–450+ HTTP-verified live boards** (100% returning HTTP 200 with qualifying ID or eligible Remote listings, 0 broken shapes in dry-sync) and `boards-verification-report.md` logs exact per-platform request/hit metrics.

---

## WAVE 3 — "10x Effortless" Form-Filling, Multi-ATS Adapters, Windows Runtime Hardening & Matching

Build directly on top of your Run 1 code:
- **Subagent 3A — Complete ATS Playwright Fixture Adapters:** Expand dedicated adapters + local HTML fixtures (`test/fixtures/ats/*.html`) beyond Workday/SuccessFactors/SmartRecruiters to test full multi-step or complex DOM widgets on **Ashby, Lever, Greenhouse, Workable, Recruitee, Avature, Teamtailor/new Wave 2 ATS**:
  - Conditional follow-up questions that appear dynamically after clicking Yes/No.
  - Custom date pickers (`Aug 2028` / `08/2028`), graduation month/year dropdowns, GPA scale fields (`3.51` + `4.00`), Indonesian phone country-code selectors (`+62`), multi-select checkboxes, GDPR checkboxes, `"How did you hear about us?"` comboboxes.
  - Ensure dropzone/file uploader re-verify doesn't falsely fail or silently drop the tailored PDF.
- **Subagent 3B — Question Classifier & Indonesian/SEA Profile Coverage (`src/fieldmap.ts`, `src/questions.ts`):**
  - Upgrade regex & classification coverage for **50+ real ID/EN internship & grad ATS prompts** (MBKM/MSIB academic credit status, active student status `Mahasiswa Aktif S1 Semester 5`, English proficiency `TOEFL ITP 633`, availability duration `3–6 months`, Jakarta/hybrid/remote eligibility, expected monthly intern stipend in IDR/USD without triggering annual-salary bugs).
  - Cross-check every rule against `deliverables/profile.patch.json`'s expanded `savedAnswers` so OpenApply auto-fills almost every form field cleanly on the first run.
- **Subagent 3C — Windows Test & TeX/MCP Hardening (Critical Real-Windows Bugs Caught After Run 1):**
  - When Run 1's patch was tested on real Windows 11 with freshly installed `tectonic.exe`: parallel test files spawning `tectonic` concurrently hit `tectonic.exe failed: error: cannot write format file texput.fmt` AND 60s timeout during cold format-cache init, causing `test/mcp.test.ts` (`setup -> search -> brief -> pack -> track`) and `test/cover-tex.test.ts` to flake until cached.
  - Fix `src/pdf.ts` cleanly: serialize or isolate Tectonic's cache/format directory (or lock/pre-warm cleanly and support configurable timeout/retry if format lock occurs), make `test/mcp.test.ts` resilient under concurrent runs (so it doesn't stall on external side effects or timeout at 60s), and keep `OPENAPPLY_TEX` override clean.
- **Subagent 3D — Dashboard & Track-CV UX:** Add Track-CV switcher / preview badge in `ui/app.js`, portfolio URL quick-copy/profile badge, and surface newly harvested deadlines (`validThrough`), monthly stipend formatting (`Rp 3.5jt/mo` vs `$40k/yr`), and competition STAR-story quick lookup inside the Today/Brief drawer so Fauzi has everything in 1 window when applying or interviewing.

---

## WAVE 4 — Adversarial Red-Team Review, Truth Audit & Exhaustive Packaging

Spawn **4 parallel Red-Team & QA subagents** (nothing ships until all 4 sign off with ZERO unresolved failures):
- **Red-Team 1 (Code Security, Safety & Windows Compatibility):** Try to break:
  - Submission safety (can ANY adapter click Submit without explicit approval code + matching URL + 0 blanks?).
  - SQLite migration safety against a pre-patch fixture DB from commit `b6cc980`.
  - Geography guard (`isOutsideOnsite` / `remoteRegion`) against 30+ tricky real job strings (`"Remote - APAC (Singapore Citizen Only)"`, `"Hybrid - Kuala Lumpur"`, `"Jakarta (Work from Office)"`, `"Remote - Worldwide"`, `"Remote (US/Canada)"`).
  - Fix every bug found and add regression tests!
- **Red-Team 2 (Code Quality & Duplication Refactor):** Audit all diffs since `b6cc980` for duplicated adapter/parser logic, brittle regexes, missing error handling, or messy UI state, and refactor cleanly without changing behavior.
- **Red-Team 3 (Truth & Evidence Cross-Auditor):** Audit EVERY line in `deliverables/comps-audit.md`, `resume.proposed.json`, `profile.patch.json`, `star-interview-bank.md`, `cover-hooks-and-linkedin.md`, `track-cvs/*`, `portfolio-site/*`, and `data/boards.json` against raw files & HTTP probe logs. Strip or fix any ungrounded figure, duplicated project claim, leaked classmate PII, or inaccurate URL.
- **Verifier & Packager:**
  - Run `npm run typecheck`, `npm run build`, and ALL `node --import tsx --test test/**/*.test.ts` cleanly **end-to-end with `0` failures and `0` skipped tests** (fixing Playwright flags in your container so even `fullPageShot` runs if Chromium works, else report exact reason honestly!).
  - Package **`openapply-sea-overnight-v2.zip`** containing:
    - `MANIFEST.json` (diffed cleanly against `b6cc98041e7fdbb31e1f07776555144f5d863467`, plus `run2_deltas` vs Run 1!)
    - `REPORT.md` (clear changelog, Windows verification steps, live selector checklist)
    - `patches/openapply-sea-v2.patch` (cumulative LF-normalized patch from `b6cc980`)
    - `overlay/` (100% SHA-256 verified match with patch)
    - `deliverables/` (upgraded `comps-audit.md`, `star-interview-bank.md`, `cover-hooks-and-linkedin.md`, `profile.patch.json`, `resume.proposed.json`, `boards-verification-report.md`, `track-cvs/` 4 PDFs+TeXs, `portfolio-site/`)
  - Verify ZIP extraction integrity, JSON validity, zero `node_modules/`/`dist/`, zero secrets, and output complete verification stats + file download link.
