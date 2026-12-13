# BriefReady

**Tagline:** *"Turn vague project requests into clear, verified project briefs."*

BriefReady turns raw WhatsApp, email, and chat client messages into structured, quote-verified project briefs for website and app projects. Every extracted claim passes through a backend Trust Layer that verifies exact source quotes and checks surrounding meaning before any requirement can be marked Confirmed (`AI interprets. Backend verifies. Humans decide.`). User accounts and per-user isolated projects are backed by SQLite with PBKDF2-HMAC-SHA256 password hashing and HS256 JWT authentication (`JWT_SECRET` in `backend/.env`; see `.env.example`).

> **Local Demo vs Vercel Security Notice:** In non-Vercel local development only, an optional demo user (`demo@briefready.app`) can be enabled for local walkthroughs. On Vercel deployments (`VERCEL=1`), demo credentials and `/api/auth/demo-login` are disabled automatically, a strong >=32-character `JWT_SECRET` is mandatory, strict `CORS_ORIGINS` is enforced (wildcard `*.vercel.app` origins are blocked), and `/api/demo/signoff-pack` requires authentication.
> **Vercel Ephemeral SQLite Warning:** When deploying on Vercel without an external PostgreSQL `DATABASE_URL`, SQLite falls back to `/tmp/briefready.db`, which is **ephemeral** — user accounts, projects, and versions will be lost on serverless cold starts or redeployments. Configure PostgreSQL `DATABASE_URL` for persistent storage in production.

---

## Features

- **Speaker-Aware Import & Roles**: Parses WhatsApp `.txt` (Android/iOS, 12h/24h, multi-line, system/media flags, DD/MM vs MM/DD inference), Email (`.eml` single/multi-file & pasted Outlook/email threads with quote/signature stripping), and Slack (`.zip` / channel-day `.json` + `users.json` / pasted Slack). Users explicitly assign `Client` / `Builder/team` / `Other` / `Ignore` roles (never guessed); only `Client` messages can produce confirmed evidence, builder proposals demote into Assumption Firewall, and short client affirmations (`"yeah exactly"`, `"ok sure"`) hold at `Pending Review` until human sign-off.
- **Cross-Model Verification & Automatic Failover**: Step B semantic verification runs Groq and Google Gemini independently in parallel (batched per analysis) with circuit breakers, timeouts, 429 backoff, and automatic primary/secondary failover for extraction, questions, and reply merge (`REQUIRE_DUAL_FOR_CONFIRMED` and dev-only `SIMULATE_PROVIDER_DOWN=groq|gemini`).
- **GREEN-Gated Client Sign-Off Pack & Acceptance Criteria**: Unlocks full Sign-Off Pack generation/PDF/Markdown export strictly on `GREEN` verdict; drafts 1–3 testable criteria per Confirmed item (plus manual `"You added"` offline support), runs a deterministic scope-creep guard on unquoted values, tracks `Outdated` packs after project edits, and stamps immutable SHA-256 content hashes.
- **Thread Cleaner**: Strips WhatsApp timestamps, sender prefixes, email headers, signatures, and quoted reply chains while keeping traceable message IDs (`MSG-001`, `MSG-002`, ...).
- **Trust Layer & Assumption Firewall**: Verifies verbatim evidence quotes (`Quote found ✓ / Quote not found ✗`) with exact character spans and checks surrounding clause meaning (`Meaning: Supported / Contradicted / Needs review`). AI guesses without client words are demoted to separate AI Suggestions.
- **Deterministic Revision Detection**: Compares budget, target deadline, and payment gateway/technical stack values across messages independently of any LLM; sets changed slots to `pending_review`, keeps both quotes with `Previous value`, blocks `GREEN` on unresolved critical revisions, and generates a Blocking question.
- **Debt Tracker**: Tracks missing, unclear, pending-review, and contradicted requirements by risk and priority alongside suggested clarifications.
- **Sample Presets & Interactive Demo**: Built-in stateless presets (including `Clothing Brand E-Commerce` with simulated replies and `Real Estate Portal — Budget Revision (BM-10)`) plus adversarial prompts.
- **Path to Green & Clarification Questions**: Shows exact `+X points` toward the `80` readiness score per open question, tracks the 3 critical items (`Core Deliverable`, `Deadline`, `Budget`), copies questions for WhatsApp, and creates shareable local `/respond/{token}` links.
- **Reply Merge, Version History & Exports**: Compares client replies with before/after diffs (`v1`, `v2`, ...), enforces the Safe-to-Start gate (`RED` / `AMBER` / `GREEN`), and exports full briefs (`PDF`, `Markdown`, `JSON`) plus a 1-page Scope Sign-Off PDF (blocked on `RED`).

---

## Tech Stack

- **Frontend:** React 18, Vite 6, Tailwind CSS, React Router, Lucide React (`Vitest` + `React Testing Library` for tests)
- **Backend:** Python 3.12+, FastAPI, Pydantic v2, SQLAlchemy + SQLite (`DATABASE_URL`), ReportLab (`Pytest` for tests)
- **AI (Optional):** Groq API + Google Gemini REST API (`GROQ_API_KEY`, `GEMINI_API_KEY`, `LLM_PRIMARY`, `LLM_SECONDARY`, backend-only) with circuit-breaker failover and deterministic offline fallback

---

## Setup (Windows Step by Step)

Prerequisites: Python `3.12+` and Node.js `18+` (`npm`).

### 1. Backend Setup (Port `:8000`)

From the project root (`briefready/`):

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Wait until you see `Application startup complete.` and `Uvicorn running on http://127.0.0.1:8000`.

### 2. Frontend Setup (Port `:5173`)

Open a second terminal in the project root (`briefready/`):

```powershell
npm --prefix frontend install
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173
```

Open `http://127.0.0.1:5173` in your browser. Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

---

## Demo Mode (No API Key and No Internet Required)

BriefReady runs offline out of the box without creating `.env` or configuring an API key:

1. Ensure there is no `GROQ_API_KEY` set (you do not need a `.env` file).
2. Start the backend (`:8000`) and frontend (`:5173`) using the Windows setup steps above.
3. On startup, the backend logs `GROQ_API_KEY not found (running in rule-based mode).`
4. Open `http://127.0.0.1:5173`, select a sample preset (such as **Clothing Brand E-Commerce** or **Real Estate Portal — Budget Revision (BM-10)**), or paste any client message and click **Analyze Request**. Presets show the **Sample data** badge and custom messages show **AI unavailable, rule-based results only**, powered entirely by local deterministic rules and the backend Trust Layer.

---

## AI Mode (Optional Groq Configuration)

To enable Groq LLM extraction and semantic checks alongside the backend Trust Layer:

1. Copy `.env.example` to `.env` in the repository root (`briefready/.env`):

```powershell
Copy-Item .env.example .env
```

2. Open `.env` and set your backend-only provider & orchestration variables:
   - `GROQ_API_KEY=<your-groq-api-key>` & `GROQ_MODEL=openai/gpt-oss-120b` (or another JSON-capable Groq model)
   - `GEMINI_API_KEY=<your-gemini-api-key>` & `GEMINI_MODEL=gemini-3.5-flash-lite` (optional secondary model for dual-model verification & failover)
   - `LLM_PRIMARY=groq`, `LLM_SECONDARY=gemini`
   - `REQUIRE_DUAL_FOR_CONFIRMED=false` (set `true` to prevent single-model failover checks from reaching Confirmed)
   - `SIMULATE_PROVIDER_DOWN=` (dev-only: set `groq` or `gemini` to demo automatic failover live; visibly flagged in the UI when active)
3. Restart the backend server on `:8000`. Confirm the startup log reads:
   `Startup check: GROQ_API_KEY found (model=..., AI mode enabled).`

Never expose `GROQ_API_KEY` in frontend code or commit `.env` to source control (`.env` is listed in `.gitignore`).

---

## Running Tests

From the project root (`briefready/`):

```powershell
# Backend tests (Pytest)
backend\.venv\Scripts\python.exe -m pytest backend\tests -v

# Frontend tests (Vitest + React Testing Library)
npm --prefix frontend run test

# Frontend production bundle check
npm --prefix frontend run build
```

---

## Evidence Page (`/evidence`)

Visit **`http://127.0.0.1:5173/evidence`** (or click **Evidence** in the top navigation) to view saved benchmark measurements comparing BriefReady against a plain single-call LLM baseline across Easy, Hard, and separate Post-Fix sample sets (`benchmark/results.json` and `benchmark/post_fix_results.json`).

**Caveat:** Small hand-labelled set (`n=25` original + `n=10` post-fix); results depend on the sample messages and configured model.

---

## Known Limitations

- **Small benchmark sample size:** Measured results reflect small hand-labelled test sets and depend on the chosen model (`qwen/qwen3.8-27b` in saved AI runs) and sample wording.
- **Initial benchmark scorer bug:** The first 25-sample run matched `forbidden_confirm_keywords` by plain substring, counting explicit exclusion statements (e.g. `"will not include customer login"`) as violations and lowering the first run's faithfulness figure; fixed symmetrically with a shared negation-aware clause check (`EXCLUSION_MARKERS`).
- **Cross-message revisions & amount parser bug:** Added deterministic cross-message revision checks (`BM-10`, `BM-19`, `BM-23`) and subsequently fixed the budget amount parser (`"Rs 45,000 max"` no longer reads `"m"` as a suffix; `BM-10`'s corrected display text was regenerated offline without re-calling the model API).
- **Negation scope & post-review status of `PF-04`, `PF-06`, `BM-25`:** The saved post-fix benchmark run (`n=10`) recorded 3 false flags (`PF-04`, `PF-06`, `BM-25`) from full-context/substring negation checks. Restricting negation lookahead to clause(s) overlapping the quote's span, using whole-word matching (`\b...\b`), and sharing `EXCLUSION_MARKERS` were applied after reviewing `PF-04`, `PF-06`, and `BM-25` (so those 3 cases are no longer unseen); an offline re-check (`rule layer only, offline re-score, not a new model run`) reduced false flags on those saved outputs from `3` to `0`.
- **Speaker-aware chat & email imports:** Date-order inference on WhatsApp (`DD/MM` vs `MM/DD`) prompts the user when all dates are ≤ 12; WhatsApp exports omit timezones so timestamps are labelled "as exported". Short client affirmation pairing (`client_affirmed`) uses a deterministic English agreement list and always holds at `Pending Review` until human approval.
- **Cross-model verification (`benchmark/indirect_negation_results.json`):** Measured separately across 8 new indirect-negation cases (16 live API calls total: 8 Groq + 8 Gemini); two models agreeing does not guarantee correctness, the sample is tiny (`n=8`), and results depend on the models accessible on each key.
- **Client Sign-Off Pack & scope-creep guard:** Acceptance criteria remain a structured checklist and Sign-Off Packs carry `"Scope summary for sign-off, not a legal contract. No electronic signature is implemented; print and sign or confirm by reply."` Deterministic scope-creep detection checks numeric amounts, dates, counts, and common named services/gateways against verified quotes rather than general semantic synonymy.

---

## Deploying to Vercel

- **Option A (Full-stack on Vercel — recommended):** Keep Vercel's **Root Directory** at the repository root (`./`). [vercel.json](vercel.json) builds the Vite app (`frontend/dist`), routes `/api/*` to the FastAPI serverless entrypoint ([api/index.py](api/index.py)), and rewrites SPA routes (`/login`, `/dashboard`, etc.) to `index.html`. Add `JWT_SECRET` (and optionally `GROQ_API_KEY` and a persistent PostgreSQL `DATABASE_URL`; otherwise SQLite uses `/tmp/briefready.db` per serverless instance) in Vercel Environment Variables.
- **Option B (Split Frontend on Vercel + External Backend):** If Vercel's Root Directory is set to `frontend/`, [frontend/vercel.json](frontend/vercel.json) handles SPA route rewrites, and set `VITE_API_URL=https://<your-backend-host>` in Vercel Environment Variables.
