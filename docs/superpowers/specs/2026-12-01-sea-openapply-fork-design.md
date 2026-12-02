# SEA-First OpenApply Fork — Design Document

**Date:** 2026-12-01  
**Target Workspace:** `c:\Users\fauzi\OneDrive\Desktop\Internship-applying`  
**Upstream Base:** `https://github.com/nturl/openapply` (MIT)  
**Prior Context:** `https://github.com/Fafauzif/internship-radar`  
**Initial Company Sweep Input:** `c:\Users\fauzi\Downloads\sea-internship-companies (1).json` (45 verified SEA/ID/SG consulting, MNC, and tech companies)

---

## 1. Intent and Why

Build a local, zero-subscription internship-hunting machine tailored for an undergraduate student at **Universitas Indonesia (English Studies, finishing Semester 5 around Dec 18, 2026, unlocking full-time/hybrid/on-site availability from Semester 6 / post-Dec 18 onward)** targeting **Indonesia (Jakarta / Greater Jakarta), Singapore, wider SEA, and Remote Global**.

The user wants to move beyond `internship-radar`'s discovery-only Google Sheet into a single local repo that:
1. Discovers real internships across **big consulting firms, MNCs, SEA unicorns, consulting boutiques, and local Indonesian/SEA portals** (not US startup feeds).
2. Ranks opportunities with **Consulting/Strategy (#1)** and **big-company prestige** prioritized alongside Marketing/Growth (#2), Business Development (#3), Communication/PR (#4), and Sustainability/Impact (#5).
3. Tailors a **strict 1-page ATS consulting-style CV**, cover letter, and role-specific answers in **English or Bahasa Indonesia** (matching the posting language) **through Antigravity via OpenApply's MCP server** using existing Antigravity credits—**zero extra LLM API keys**—while keeping every claim grounded in a bilingual master vault.
4. Auto-fills real employer application forms in a visible Playwright browser (with resumable login handling for Workday/SuccessFactors/Avature) and **stops before Submit** for explicit approval in the local review dashboard (`http://127.0.0.1:4646`).

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Single Local Workspace Repo:** Clone `nturl/openapply` directly into `c:\Users\fauzi\OneDrive\Desktop\Internship-applying` (preserving `docs/` inside it, ready to push to a personal GitHub fork later) so all discovery, matching, tailoring, form-filling, and tracking run locally on Windows.
- **SEA & Big-Corp Discovery:**
  - Strip/disable OpenApply's US-skewed startup boards and US/EU remote tech feeds by default.
  - Seed the verified boards from `sea-internship-companies (1).json` that OpenApply already supports (`workday` x14, `smartrecruiters` x2, `lever` x1, `greenhouse` x1), and add adapters for **SAP SuccessFactors** (unlocking Deloitte, EY, KPMG, Nestlé, HSBC, Standard Chartered, Indosat) and **Avature** (unlocking McKinsey, Bain, L'Oréal, Siemens), plus lightweight watchers/portal adapters informed by the upcoming GPT 6.2 Sol Ultra sweep (Indonesian/SEA portals like Kalibrr, Glints, JobStreet, Dealls, Tech in Asia + Dec/Jan consulting boutiques).
  - Port `internship-radar`'s Exa + JSearch wide-net discovery as an **optional plug-in source** (runs only if API keys are present in `.env`; skips cleanly if absent; enforces fail-closed monthly caps in SQLite).
- **Track, Prestige & Role-Scope Matching (`src/match.ts`):**
  - Core track priority: Consulting/Strategy (#1) > Marketing/Growth (#2) > Business Development (#3) > Communication/PR (#4) > Sustainability/Impact (#5).
  - **Adjacent Business Roles at Tier-1 Firms:** Include BizOps, Chief of Staff, Commercial, and Research/Policy at Tier-1 consulting/MNCs while **hard-filtering** technical/accounting-only tracks (SWE, Data Engineering, Audit, Tax).
  - **Eligibility Gates:** **Hard-exclude Management Trainee (MT)** programs; **keep Fresh-Grad** roles eligible (scored below explicit student internships when competing head-to-head).
  - **Geography & Mode:** Prioritize **Jakarta on-site/hybrid and Remote** first; keep **Singapore on-site** (e.g., Jan–Jun 2027 placements) visible as a lower-priority stretch tier.
- **Bilingual Master Vault & Strict 1-Page Tailoring:**
  - Store the user's full experience pool (current 2-page CV + 6 previously cut experiences) in bilingual **EN + ID** master entries in `resume.json`.
  - Match the posting language automatically (`EN` posting → `EN` CV; `ID`/`magang` posting → `ID` CV) and verify against the corresponding language block in `resume.json` so OpenApply's truth guard does not false-alarm on translations.
  - Render a **strict 1-page ATS consulting layout** that dynamically selects the top 3–4 experiences and top 4–6 relevant competition awards per role.
- **Resumable Workday / Enterprise Assisted Fill (`src/apply/`):**
  - Keep Greenhouse, Lever, Ashby, and generic adapters.
  - Add a resumable assisted-fill flow in persistent `browser-profile/` Chromium: when Workday, SuccessFactors, or Avature hits a login/account-creation wall, pause cleanly for the user to sign in inside the visible browser, then resume auto-filling profile, education, and tailored CV upload and stop before Submit for dashboard approval.

### Non-Goals
- **No blind auto-submission:** Every application must pass OpenApply's approval gate (`fill_application` screenshot + one-time code / dashboard Approve) before `submit_application`.
- **No CAPTCHA or auth-wall bypassing:** Never bypass CAPTCHAs, Turnstile, or login walls.
- **No mandatory paid LLM or search APIs:** Tailoring runs through Antigravity via MCP (`dist/mcp.js`), and Exa/JSearch remain strictly optional.
- **No GitHub Actions or Google Sheets sync:** Superseded by the local workspace.

### Anti-Goals
- Flooding SQLite with 200k US/EU remote software engineering jobs that bury Indonesian consulting/marketing internships.
- Letting tailored CVs overflow onto 2 pages or hallucinate metrics/employers/skills.
- Breaking OpenApply's Windows compatibility (Node 22.5+, Playwright Chromium, `node:sqlite`).

---

## 3. Constraints

- **OS & Runtime:** Windows, Node.js >= 22.5 (`node:sqlite`), TypeScript, Playwright Chromium.
- **State Location:** `~/.openapply/` (or `OPENAPPLY_HOME`) holds `openapply.db`, `profile.json`, `resume.json`, `packs/`, `screenshots/`, `browser-profile/`, and user `boards.json`.
- **LLM Budget:** Tailoring runs through Antigravity via MCP (`dist/mcp.js`). No `claude` CLI or paid LLM key required.
- **Upstream Compatibility:** Preserve OpenApply's MCP tool names/semantics, immutable application state machine, truth/voice guards, and local dashboard (`127.0.0.1:4646`).
- **Staged External Inputs:**
  - *Already available:* `sea-internship-companies (1).json` (45 Tier-1/Tier-2 consulting, MNC, SEA tech boards) + current 2-page CV PDF + `Fafauzif/internship-radar` (`config/profile.json`, `config/searches.json`).
  - *Pending from user / GPT 6.2 Sol Ultra:* SEA job portal technical endpoints (Kalibrr, Glints, JobStreet, Dealls, etc.), SuccessFactors/Avature endpoint patterns, Dec/Jan consulting boutiques & ESG orgs list, ID/SG form-field playbook, and the 6 deleted CV experiences. Core fork work (cloning, Workday/SmartRecruiters/Lever/Greenhouse seeding, `match.ts`, bilingual vault + 1-page PDF template, resumable Workday assist) can proceed immediately without blocking on the second GPT sweep; portal/boutique adapters plug in as soon as that sweep lands.

---

## 4. Approaches Considered

1. **Radar-Fed OpenApply (Bridge Mode):** Keep `internship-radar` on GitHub Actions + Google Sheets and ingest its feed into OpenApply.
   - *Tradeoff:* Avoids porting Exa/JSearch, but forces two repos, GitHub Actions, and Apps Script maintenance.
2. **Pure OpenApply Fork (Company-Curated Only):** Drop `internship-radar` and only query a small static company list.
   - *Tradeoff:* Simplest codebase, but misses Indonesian local portals and rolling boutiques.
3. **SEA-First Standalone OpenApply Fork *(Selected)*:** Clone `nturl/openapply` directly into this workspace; strip US noise; seed the 45 verified consulting/MNC/SEA boards; add SuccessFactors/Avature + SEA portal adapters (from the GPT sweep) + optional budget-guarded Exa/JSearch; customize `match.ts` for Consulting-first + Tier-1 prestige + adjacent business roles + ID/SG geography; add bilingual master resume + strict 1-page consulting CV template + resumable Workday assisted fill; and wire `dist/mcp.js` to Antigravity.
   - *Why picked:* Single local Windows machine, $0 extra LLM keys, native SEA/consulting/MNC coverage, and clean phased buildability.

---

## 5. Decided Architecture & Changes to `nturl/openapply`

### 5.1 Workspace & Git Setup
- Clone `https://github.com/nturl/openapply.git` into `c:\Users\fauzi\OneDrive\Desktop\Internship-applying` while preserving `docs/superpowers/specs/`.
- Rename `origin` -> `upstream` (`nturl/openapply`) so upstream updates remain pullable, ready to attach the user's GitHub fork as `origin` later.

### 5.2 Discovery & Sources (`src/sources/`, `data/boards.json`)
- **Default Feed Hygiene:** Disable US/EU startup/remote feeds (`remoteok`, `remotive`, `arbeitnow`, `hn`, `himalayas`, `jobicy`) and replace the US-heavy default `data/boards.json` with a curated SEA/ID/SG registry seeded from `sea-internship-companies (1).json` (starting with the 18 immediately compatible Workday/SmartRecruiters/Lever/Greenhouse boards, including Accenture, PwC/Strategy&, Oliver Wyman, Protiviti, Unilever, P&G, Coca-Cola, Mondelēz, Shell, bp, Citi, DBS, OCBC, UOB, Grab, GoTo, Xendit, Roland Berger).
- **New Enterprise & SEA Portal Adapters:**
  - Add **SAP SuccessFactors** board fetcher (unlocks Deloitte, EY, KPMG SG, Nestlé, HSBC, Standard Chartered, Indosat) and **Avature** fetcher/watcher (unlocks McKinsey, Bain, L'Oréal, Siemens) + custom career-page watchers where static/API endpoints are viable.
  - Add Indonesian/SEA portal adapters (Kalibrr, Glints, JobStreet, Dealls, Tech in Asia, etc.) and consulting-boutique boards once finalized by the GPT 6.2 Sol Ultra sweep.
- **Optional Exa + JSearch Source:** Port `internship-radar`'s Exa + JSearch fetchers and monthly SQLite budget guard; skip cleanly if `EXA_API_KEY` / `JSEARCH_API_KEY` are unset.

### 5.3 Matching & Ranking (`src/match.ts`, `src/types.ts`)
- **Track Weights:** Consulting/Strategy (#1) > Marketing/Growth (#2) > Business Development (#3) > Communication/PR (#4) > Sustainability/Impact (#5).
- **Prestige & Adjacent Roles:** Add `targets.tierCompanies` (`tier_1_consulting`, `tier_1_mnc`, `tier_2_sea_tech`) in `profile.json`. At Tier-1 firms, boost core tracks AND admit adjacent business titles (`Business Operations`, `BizOps`, `Chief of Staff`, `Commercial`, `Research`, `Policy`, `Corporate Affairs`, `Transformation`) while hard-filtering technical/accounting-only titles (`Software Engineer`, `Developer`, `Data Engineer`, `DevOps`, `Audit`, `Tax`, `Assurance`, `Accounting`).
- **Eligibility Gates:** Hard-exclude Management Trainee (`management trainee`, `MT`, `ODP`, `MDP`, `graduate trainee` when explicitly structured as multi-year rotational MT) while keeping Fresh-Grad postings eligible (with a slight score preference for explicit internships/magang).
- **Geography & Language:** Recognize both English and Bahasa Indonesia role/location signals (`magang`, `intern`, `Jakarta`, `Jabodetabek`, `Depok`, `Indonesia`, `Singapore`, `SEA`, `APAC`, `Remote`). Rank Jakarta on-site/hybrid and Remote above Singapore on-site (kept visible as a stretch tier).

### 5.4 Bilingual Master Vault & Strict 1-Page PDF (`src/resume-import.ts`, `src/truth.ts`, `src/tailor.ts`, `src/pdf.ts`)
- Extend `resume.json` schema (additively, backwards-compatible) to support bilingual EN + ID experience bullets/summaries alongside track tags (`consulting`, `marketing`, `bd`, `pr`, `sustainability`) and categorized awards.
- Populate the initial master vault from the user's current 2-page CV PDF + `internship-radar` `profile.json`, leaving clean slots for the 6 deleted experiences.
- Update `get_tailoring_brief`, `truth.ts`, and `voice` guards to select the matching language (`en` vs `id`) based on the target posting so Indonesian CVs are checked against Indonesian master entries without false positives (and add Indonesian AI-cliché checks to `voice`).
- Build a strict **1-page ATS consulting HTML/CSS PDF template** (serif typography, clean horizontal rules, dynamic selection of top 3–4 experiences + top 4–6 role-relevant competition wins, overflowing gracefully never onto page 2).

### 5.5 Resumable Assisted Apply (`src/apply/`)
- Keep Greenhouse, Lever, Ashby, and generic form fillers.
- Add login/auth-wall detection and resumable state in `fill_application` for Workday, SuccessFactors, and Avature inside OpenApply's persistent `browser-profile/`:
  - Phase 1: Open target application URL; if a login/account-creation gate is detected, pause and return `"login_required"` while keeping the visible Chromium window open on that page.
  - Phase 2: Once the user signs in manually and re-invokes `fill_application` (or clicks Resume), auto-fill profile fields, Universitas Indonesia / English Studies / IPK 3.51 / Aug 2028 education, screening answers, and upload the tailored 1-page PDF—then stop before Submit for the approval gate.

### 5.6 Antigravity MCP Integration
- Run `npm run build` and register `node <workspace>/dist/mcp.js` in Antigravity's MCP configuration.
- Keep `openapply ui` (`http://127.0.0.1:4646`) as the local visual review & approval dashboard.

---

## 6. Left to the Builder (Implementation Plan Phase)

- Exact TypeScript module layout and unit tests for SuccessFactors, Avature, and SEA portal adapters (using verified endpoints from the GPT 6.2 Sol Ultra sweep).
- Exact scoring weights and regex/token rules in `src/match.ts` (calibrated and unit-tested against sample postings from `sea-internship-companies (1).json`).
- Bilingual `truth.ts` / `whyus-check.ts` rules and 1-page PDF page-height verification tests in Playwright.
- Windows-specific `node:sqlite`, Playwright Chromium install, and Antigravity MCP connection verification.
