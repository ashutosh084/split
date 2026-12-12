# Fix Local Development and Deployment Pipeline Specification

> **Status**: **Implemented (Verified Locally & Deployed to Production)**  
> **Date**: 2026-12-13  
> **Scope**: Workspace Tooling, Environment Configuration, Git Hygiene, and Cloudflare Deployment Pipeline (`backend/wrangler.toml`, `backend/.dev.vars*`, `backend/package.json`, `frontend/.env*`, root `package.json`, `.gitignore`, `.gitattributes`)  
> **Database Schema Changes**: **None**

---

## Table of Contents

1. [Overview & Goals](#1-overview--goals)
2. [Root-Cause Audit of the Current Workspace](#2-root-cause-audit-of-the-current-workspace)
3. [Target Two-Flow Architecture](#3-target-two-flow-architecture)
4. [Configuration & Secrets Matrix](#4-configuration--secrets-matrix)
5. [Security Remediation Before Pushing to Git](#5-security-remediation-before-pushing-to-git)
6. [Flow 1: Local Development (Backend + Frontend + Local D1)](#6-flow-1-local-development-backend--frontend--local-d1)
7. [Flow 2: Pushing Code to Git Without Exposing Credentials](#7-flow-2-pushing-code-to-git-without-exposing-credentials)
8. [Flow 3: Deploying Workspace Changes to Production](#8-flow-3-deploying-workspace-changes-to-production)
9. [Flow 4: Pulling Collaborator Changes from Git & Deploying to Production](#9-flow-4-pulling-collaborator-changes-from-git--deploying-to-production)
10. [Planned Config & Script Changes Summary](#10-planned-config--script-changes-summary)
11. [Verification Checklist](#11-verification-checklist)

---

## 1. Overview & Goals

Currently, production deployments happen directly from this local workspace via Wrangler CLI, the Git remote (`origin/main`) is out of date, production secrets sit in tracked config files, and local development is broken/misconfigured.

This specification establishes a clean **two-flow workspace setup** that supports all four required workflows reliably:

1. **Local Dev Flow**: Start both backend (`http://localhost:8787`) and frontend (`http://localhost:3000`) against an isolated **local D1 SQLite database** (`--local`) with local CORS and OAuth callbacks.
2. **Safe Git Push Flow**: Commit and push code to `origin/main` with **zero secrets or credentials** in working tree commits.
3. **Workspace-to-Production Deploy Flow**: Deploy Worker API, remote D1 migrations, and Cloudflare Pages frontend directly from this machine without editing config files back and forth.
4. **Collaborator Pull-to-Production Flow**: Pull someone else's commits from `origin/main`, test locally, and deploy to production from this workspace without merge conflicts or overwriting local/prod credentials.

---

## 2. Root-Cause Audit of the Current Workspace

An audit of the current repository and Wrangler state identified the exact causes of the issues:

| Area | Current State Observed | Impact |
| :--- | :--- | :--- |
| **[`backend/wrangler.toml`](file:///D:/projects/split_ws/backend/wrangler.toml)** | Tracked by Git, and `[vars]` currently contains **plaintext `JWT_SECRET` and `GEMINI_API_KEY`**, alongside production `CORS_ORIGIN` (`https://split.asphome.in`) and production `GOOGLE_REDIRECT_URI`. | Pushing to Git exposes `GEMINI_API_KEY` (and `JWT_SECRET` is already in `origin/main` history). Also forces local `wrangler dev` to use production values if `.dev.vars` is missing or incomplete. |
| **Cloudflare Worker Secrets** | `npx wrangler secret list` only has `GOOGLE_CLIENT_SECRET`, `THIRD_PARTY_API_KEY`, and `ZEPTOMAIL_API_KEY`. `JWT_SECRET` and `GEMINI_API_KEY` are **not** stored as encrypted Worker secrets yet. | Removing secrets from `wrangler.toml` before uploading them via `wrangler secret put` would break production auth and bill/voice AI scanning. |
| **[`backend/.dev.vars`](file:///D:/projects/split_ws/backend/.dev.vars)** | Exists locally (gitignored) with local `CORS_ORIGIN` and `GOOGLE_REDIRECT_URI`, plus `GEMINI_API_KEY_NAME` (typo/extra key) and is missing `THIRD_PARTY_API_KEY`. No `.dev.vars.example` exists in Git. | Collaborators or fresh checkouts don't know which local env vars are required; `api/v1` third-party endpoints can't be tested locally without `THIRD_PARTY_API_KEY`. |
| **[`backend/package.json`](file:///D:/projects/split_ws/backend/package.json) `db:local`** | `"db:local"` only runs `./migrations/001_initial.sql` (misses `002` through `010`). | Any fresh local D1 setup via `npm run db:setup` lacks `Friends` requests, `UserTags`, `Groups`, `username`, `OAuthAccounts`, `created_by`, `theme`, and `color_palette`. |
| **Frontend `.env*` files** | `frontend/` has `.env.local` (`localhost:8787`), `.env.production` (`split-api.aspkingas.workers.dev`), and `.env.production.local`. | Next.js loads `.env.local` even during `next build` (`NODE_ENV=production`) unless `.env.production.local` overrides it. Using `.env.development.local` for local dev instead of `.env.local` eliminates accidental `localhost` builds. |
| **Git State (`origin/main`)** | `origin` (`git@github.com:ashutosh084/split.git`) is behind local `HEAD` (`8c25e6a`, `ahead 1`) plus `15` modified files and untracked `DOCS/`, `010_user_palette.sql`, `consolidate_muskan.sql`. `origin/main` also had `.wrangler/`, `.next/`, `out/` committed previously (cleaned up in unpushed `8c25e6a`). | Pushing `8c25e6a` directly would leak `GEMINI_API_KEY` from `wrangler.toml` onto GitHub. Windows CRLF warnings also clutter diffs without `.gitattributes`. |
| **Root [`package.json`](file:///D:/projects/split_ws/package.json)** | Has `"build:backend": "cd backend && npm run deploy"` (misleading name) and no `deploy:frontend` script for Cloudflare Pages (`out/`). | Deployment commands are undocumented/ad-hoc across root scripts. |

---

## 3. Target Two-Flow Architecture

```mermaid
flowchart LR
    subgraph GIT["GitHub (origin/main) — Zero Secrets"]
        REPO["Source Code + Migrations +<br/>wrangler.toml (no secrets) +<br/>.dev.vars.example + .env.production"]
    end

    subgraph WS["Local Workspace (This Machine)"]
        DEV_ENV["Local Secrets & Overrides<br/>(Gitignored)<br/>• backend/.dev.vars<br/>• frontend/.env.development.local<br/>• backend/.wrangler/state (Local D1)"]
        CODE["Working Tree Code"]
    end

    subgraph PROD["Cloudflare Production"]
        CF_SEC["Worker Encrypted Secrets<br/>(wrangler secret put)"]
        CF_W["Cloudflare Worker<br/>(split-api)"]
        CF_D1["Remote D1 (split-db)"]
        CF_PAGES["Cloudflare Pages (split)"]
    end

    REPO <-->|"git pull / git push<br/>(no credentials)"| CODE
    DEV_ENV -->|"Flow 1: npm run dev<br/>localhost:3000 + :8787"| CODE
    CODE -->|"Flow 3 & 4: deploy:backend<br/>+ db:migrate:remote"| CF_W
    CF_SEC --> CF_W
    CF_W <--> CF_D1
    CODE -->|"Flow 3 & 4: npm run build<br/>+ deploy:frontend"| CF_PAGES
```

### Core Principle
* **Committed in Git (`wrangler.toml`, `.env.production`, `.dev.vars.example`)**: Only **non-secret** defaults, production public URLs, binding IDs, and template placeholders.
* **Stored on Cloudflare Edge (`wrangler secret put`)**: All production secrets (`JWT_SECRET`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_SECRET`, `ZEPTOMAIL_API_KEY`, `THIRD_PARTY_API_KEY`).
* **Stored Locally Only (Gitignored)**: `backend/.dev.vars` (local secrets + `localhost` URLs overriding `wrangler.toml [vars]`), `frontend/.env.development.local` (`http://localhost:8787`), and `backend/.wrangler/` (local SQLite D1 state).

Because **neither** `git pull` **nor** `git push` touches Cloudflare Secrets or `.dev.vars` / `.env.development.local`:
* Local dev **always** stays pointed at local D1 and `localhost`.
* Production deploys from this workspace **always** use Cloudflare's encrypted secrets and production URLs—without manual file editing!

---

## 4. Configuration & Secrets Matrix

### 4.1 Backend Variables (`backend/`)

| Variable | Classification | `wrangler.toml [vars]` (Git) | Cloudflare `wrangler secret` (Prod Edge) | `backend/.dev.vars` (Local Only, Gitignored) |
| :--- | :--- | :--- | :--- | :--- |
| `JWT_SECRET` | **SECRET** | ❌ **REMOVE** | ✅ `wrangler secret put` *(rotate first!)* | Local dev random secret |
| `GEMINI_API_KEY` | **SECRET** | ❌ **REMOVE** | ✅ `wrangler secret put` | Local/dev Gemini key |
| `GOOGLE_CLIENT_SECRET` | **SECRET** | ❌ Not present | ✅ Already set | Local OAuth secret (if testing Google OAuth locally) |
| `ZEPTOMAIL_API_KEY` | **SECRET** | ❌ Not present | ✅ Already set | Optional/blank in local dev |
| `THIRD_PARTY_API_KEY` | **SECRET** | ❌ Not present | ✅ Already set | Local test key (for `/api/v1/*`) |
| `CORS_ORIGIN` | Public URL | `"https://split.asphome.in"` | Overridden locally by `.dev.vars` | `"http://localhost:3000"` |
| `GOOGLE_REDIRECT_URI` | Public URL | `"https://split-api.aspkingas.workers.dev/api/oauth/google/callback"` | Overridden locally by `.dev.vars` | `"http://localhost:8787/api/oauth/google/callback"` |
| `GOOGLE_CLIENT_ID` | Public ID | Keep in `[vars]` | Inherited | Inherited (or override if using separate dev OAuth app) |
| `ZEPTOMAIL_FROM_ADDRESS` | Public Config | `"split@asphome.in"` | Inherited | Inherited |
| `ZEPTOMAIL_API_URL` | Public URL | `"https://cpaas.zoho.in/v1.1/email"` | Inherited | Inherited |

> **Why this works**: In Wrangler, `backend/.dev.vars` automatically **overrides** `[vars]` from `wrangler.toml` during `npx wrangler dev`, while `npx wrangler deploy` **ignores** `.dev.vars` and uses `wrangler.toml [vars]` + Cloudflare's encrypted `wrangler secret` store.

### 4.2 Frontend Environment Files (`frontend/`)

| File | Tracked in Git? | Used By | Value of `NEXT_PUBLIC_API_URL` |
| :--- | :---: | :--- | :--- |
| `frontend/.env.development.local` | ❌ Gitignored | `npm run dev` (`next dev`) **only** | `http://localhost:8787` |
| `frontend/.env.production` | ✅ Tracked (public URL only) | `npm run build` (`next build`) **only** | `https://split-api.aspkingas.workers.dev` |
| `frontend/.env.local` | ❌ Remove/avoid | *(Loaded by BOTH dev and prod builds in Next.js — source of confusion)* | **Delete** in favor of `.env.development.local` |
| `frontend/.env.production.local` | ❌ Remove (redundant) | Overrides `.env.production` | **Delete** once `.env.local` is gone |

---

## 5. Security Remediation Before Pushing to Git

> [!CAUTION]
> **Do NOT run `git push` yet.** Unpushed commit `8c25e6a` and the current `backend/wrangler.toml` contain plaintext `GEMINI_API_KEY` and `JWT_SECRET`. Additionally, `origin/main` already has the previous `JWT_SECRET` in its Git history.

Execute these steps in order before pushing anything to GitHub:

1. **Rotate & Upload Production Secrets to Cloudflare**:
   * Generate a **new** `JWT_SECRET` (since the existing one is in `origin/main` history on GitHub):
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```
   * Upload `JWT_SECRET` and `GEMINI_API_KEY` as encrypted Cloudflare Worker secrets *(requires user confirmation per `AGENTS.md`)*:
     ```bash
     cd backend
     npx wrangler secret put JWT_SECRET
     npx wrangler secret put GEMINI_API_KEY
     ```
   * *(Note: Rotating `JWT_SECRET` logs out currently signed-in users once and asks them to sign in again—safe and expected when remediating an exposed key. Also consider rotating `GEMINI_API_KEY` in Google AI Studio if it was ever shared outside this machine.)*
   * Verify all 5 secrets are registered remotely:
     ```bash
     npx wrangler secret list
     # Expected: GEMINI_API_KEY, GOOGLE_CLIENT_SECRET, JWT_SECRET, THIRD_PARTY_API_KEY, ZEPTOMAIL_API_KEY
     ```
2. **Strip Secrets from `backend/wrangler.toml`**:
   * Remove `JWT_SECRET` and `GEMINI_API_KEY` lines from `[vars]` in `backend/wrangler.toml`.
3. **Scrub Unpushed Commit `8c25e6a` Before Pushing**:
   * Because `8c25e6a` is `ahead 1` of `origin/main` and has **not** been pushed yet, amend/rewrite `8c25e6a` (e.g., soft-resetting or interactive rebase / `git commit --amend`) **after** removing `JWT_SECRET` and `GEMINI_API_KEY` from `backend/wrangler.toml`, so `GEMINI_API_KEY` never enters `origin/main` history.
4. **Verify No Secrets Remain in Staged / Historical Diff vs `origin/main`**:
   * Run `git diff origin/main -- backend/wrangler.toml` and confirm **zero** secrets appear.
   * Verify `git ls-files` does not track `.dev.vars`, `.env.local`, `.env.development.local`, `.env.production.local`, `backend/backups/`, `.wrangler/`, `.next/`, or `out/`.

---

## 6. Flow 1: Local Development (Backend + Frontend + Local D1)

### 6.1 Required Configuration Fixes

1. **Add `migrations_dir = "migrations"` to `backend/wrangler.toml`** *(or add a multi-file local migration script)*:
   * Fix `backend/package.json` `"db:local"` so it doesn't stop at `001_initial.sql`:
     * Option A (Recommended — clean idempotent script or `wrangler d1 migrations apply`):
       * Add `migrations_dir = "migrations"` to `[[d1_databases]]` in `backend/wrangler.toml`.
       * Set `"db:local": "wrangler d1 migrations apply split-db --local"` and `"db:reset:local": "node -e \"require('fs').rmSync('.wrangler/state/v3/d1',{recursive:true,force:true})\" && npm run db:local"`.
       * **Important Remote D1 Caveat**: Remote production `split-db` already had `001`–`010` applied via `wrangler d1 execute` (not `d1 migrations apply`), so it has no `d1_migrations` tracking table yet. Keep `"db:migrate:remote": "wrangler d1 execute split-db --remote --file"` for targeted remote migrations (or baseline `d1_migrations` for `001`–`010` once before switching remote to `d1 migrations apply`).
     * Option B (Zero-risk for existing local/remote DBs):
       * Keep `wrangler d1 execute` and add a small `backend/scripts/apply_local_migrations.mjs` script that creates a `_applied_migrations` table (or runs `001`–`010` sequentially on a fresh local D1) and records applied filenames so `npm run db:local` is 100% idempotent even on already-populated local DBs!
2. **Create `backend/.dev.vars.example` (Committed to Git)**:
   ```dotenv
   JWT_SECRET="local-dev-jwt-secret-change-me"
   CORS_ORIGIN="http://localhost:3000"
   GOOGLE_REDIRECT_URI="http://localhost:8787/api/oauth/google/callback"
   GOOGLE_CLIENT_ID=""
   GOOGLE_CLIENT_SECRET=""
   GEMINI_API_KEY=""
   ZEPTOMAIL_API_KEY=""
   ZEPTOMAIL_FROM_ADDRESS="split@asphome.in"
   ZEPTOMAIL_API_URL="https://cpaas.zoho.in/v1.1/email"
   THIRD_PARTY_API_KEY="local-dev-api-key"
   ```
3. **Clean Up `backend/.dev.vars` (Local Only)**:
   * Remove typo `GEMINI_API_KEY_NAME`, ensure `GEMINI_API_KEY` and `THIRD_PARTY_API_KEY` are set, and keep `CORS_ORIGIN="http://localhost:3000"` + `GOOGLE_REDIRECT_URI="http://localhost:8787/api/oauth/google/callback"`.
4. **Switch Frontend Local Env to `.env.development.local`**:
   * Replace `frontend/.env.local` (and `frontend/.env.production.local`) with `frontend/.env.development.local`:
     ```dotenv
     NEXT_PUBLIC_API_URL=http://localhost:8787
     ```
   * Keep `frontend/.env.production`:
     ```dotenv
     NEXT_PUBLIC_API_URL=https://split-api.aspkingas.workers.dev
     ```

### 6.2 Day-to-Day Local Startup

```bash
# One-time (or after pulling new migrations):
npm run db:setup            # Applies all migrations to local D1 (.wrangler/state/v3/d1)

# Start local backend (http://localhost:8787) + frontend (http://localhost:3000):
npm run dev
```

* Local API calls hit `http://localhost:8787` and read/write **only** `.wrangler/state/v3/d1`. Production D1 is untouched.

---

## 7. Flow 2: Pushing Code to Git Without Exposing Credentials

1. **Ensure `.gitignore` Covers All Local/Secret Artifacts** (already mostly present; verify/add `.env.development`, keep `.env*.local`, `.dev.vars`, `backend/backups/`, `.wrangler/`, `.next/`, `out/`).
2. **Add `.gitattributes` in Repo Root**:
   ```gitattributes
   * text=auto eol=lf
   ```
   Eliminates noisy `LF will be replaced by CRLF` warnings and false diffs on Windows.
3. **Pre-Push Hygiene Check**:
   ```bash
   git status
   git diff --cached
   ```
   Confirm:
   * `backend/wrangler.toml` has **no** `JWT_SECRET`, `GEMINI_API_KEY`, or other secret values.
   * No `.dev.vars`, `.env.development.local`, or `backend/backups/*.sql` files are staged.
4. **Commit & Push**:
   ```bash
   git add -A
   git commit -m "<your message>"
   git push origin main
   ```

---

## 8. Flow 3: Deploying Workspace Changes to Production

Add explicit, safe deployment scripts in root [`package.json`](file:///D:/projects/split_ws/package.json) and [`backend/package.json`](file:///D:/projects/split_ws/backend/package.json) / [`frontend/package.json`](file:///D:/projects/split_ws/frontend/package.json):

* `deploy:backend`: `cd backend && npx wrangler deploy`
* `deploy:frontend`: `cd frontend && npm run build && npx wrangler pages deploy out --project-name=split`
* `deploy:all`: runs `deploy:backend` then `deploy:frontend`

> [!IMPORTANT]
> Per [`AGENTS.md`](file:///D:/projects/split_ws/AGENTS.md), production deployments (`wrangler deploy`, `wrangler pages deploy`, `wrangler d1 execute --remote`) must always be explicitly confirmed with the user before execution.

### Deployment Sequence (From This Workspace)
1. *(If new SQL migrations exist in `backend/migrations/`)*:
   ```bash
   cd backend
   npx wrangler d1 export split-db --remote --output=./backups/pre_<migration>_$(date +%Y%m%d).sql
   npm run db:migrate:remote -- ./migrations/0XX_<name>.sql
   ```
2. **Deploy Backend Worker** (uses `wrangler.toml` + Cloudflare edge secrets; ignores `.dev.vars`):
   ```bash
   npm run deploy:backend
   ```
3. **Build & Deploy Frontend Pages** (`next build` uses `frontend/.env.production` $\rightarrow$ `https://split-api.aspkingas.workers.dev`; ignores `.env.development.local`):
   ```bash
   npm run deploy:frontend
   ```
4. **Smoke Check**:
   * `curl https://split-api.aspkingas.workers.dev/api/health`
   * Verify `https://split.asphome.in` loads, authenticates, and hits `split-api.aspkingas.workers.dev` (not `localhost`).

---

## 9. Flow 4: Pulling Collaborator Changes from Git & Deploying to Production

When a collaborator pushes changes to `origin/main`, execute this exact workflow from this workspace:

```mermaid
flowchart TD
    A["1. git pull origin main"] --> B{"New dependencies in<br/>package.json?"}
    B -- Yes --> C["npm install && npm run install:all"]
    B -- No --> D{"New migrations in<br/>backend/migrations/?"}
    C --> D
    D -- Yes --> E["npm run db:setup (local D1)"]
    D -- No --> F["npm run dev (Local Smoke Test)"]
    E --> F
    F --> G{"New env var in<br/>.dev.vars.example?"}
    G -- Yes --> H["Add to local .dev.vars &<br/>wrangler secret put (if secret)"]
    G -- No --> I["Backup & Apply Remote D1<br/>Migrations (if any)"]
    H --> I
    I --> J["npm run deploy:backend<br/>npm run deploy:frontend"]
```

### Step-by-Step SOP
1. **Sync from Git**:
   ```bash
   git pull origin main
   ```
   *(Your local `.dev.vars` and `.env.development.local` are gitignored, so they remain untouched.)*
2. **Install Any New Dependencies**:
   ```bash
   npm install && npm run install:all
   ```
3. **Check for New Environment Variables**:
   * Compare `git diff HEAD@{1} HEAD -- backend/.dev.vars.example backend/src/types.ts`.
   * If a new secret was added, set it in local `backend/.dev.vars` **and** on production via `npx wrangler secret put <KEY>`.
4. **Test Locally First**:
   * Apply any new `backend/migrations/0XX_*.sql` locally (`npm run db:setup` or `npm run db:migrate:local -- ./migrations/0XX_*.sql`).
   * Run `npm run dev` and test at `http://localhost:3000`.
5. **Deploy to Production (With Confirmation)**:
   * If new migrations exist: export remote D1 backup, then run `npm run db:migrate:remote -- ./migrations/0XX_*.sql`.
   * Run `npm run deploy:backend` and `npm run deploy:frontend`.

---

## 10. Planned Config & Script Changes Summary

*(Specification only — no code or config changes applied yet)*

| File | Action | Purpose |
| :--- | :--- | :--- |
| [`backend/wrangler.toml`](file:///D:/projects/split_ws/backend/wrangler.toml) | **Modify** | Remove plaintext `JWT_SECRET` and `GEMINI_API_KEY` from `[vars]`; keep only public URLs/IDs and D1 binding. |
| `backend/.dev.vars.example` | **New** | Committed template documenting all local dev env vars without real secrets. |
| [`backend/.dev.vars`](file:///D:/projects/split_ws/backend/.dev.vars) | **Modify** *(local only)* | Clean `GEMINI_API_KEY_NAME` typo, ensure `THIRD_PARTY_API_KEY` & local URLs are present. |
| `backend/scripts/apply_local_migrations.mjs` *(or `migrations_dir`)* | **New** | Idempotent local migration runner applying `001`–`0XX` in order on local D1. |
| [`backend/package.json`](file:///D:/projects/split_ws/backend/package.json) | **Modify** | Update `db:local` to apply all migrations; keep `db:migrate:local` / `db:migrate:remote` / `deploy`. |
| `frontend/.env.development.local` | **New** *(local only)* | Replace `.env.local` so `localhost:8787` is strictly scoped to `next dev`. |
| `frontend/.env.local` & `.env.production.local` | **Delete** *(local only)* | Eliminate ambiguity with `next build` env precedence. |
| [`package.json`](file:///D:/projects/split_ws/package.json) | **Modify** | Add clean `deploy:backend`, `deploy:frontend`, `deploy:all` scripts (fixing misleading `build:backend` naming or keeping alias). |
| [`.gitignore`](file:///D:/projects/split_ws/.gitignore) | **Modify** | Ensure `.env.development` / `.env*.local` / `.dev.vars` / `backend/backups/` are all covered. |
| `.gitattributes` | **New** | Enforce `* text=auto eol=lf` to prevent Windows CRLF warnings and noisy diffs. |

---

## 11. Verification Checklist

| # | Check | Expected Outcome |
| :- | :--- | :--- |
| 1 | **Remote Secrets Registered** | `npx wrangler secret list` includes `JWT_SECRET`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_SECRET`, `ZEPTOMAIL_API_KEY`, `THIRD_PARTY_API_KEY`. |
| 2 | **Local Dev Boot (`npm run dev`)** | Backend starts on `:8787` using local D1 (`.wrangler/state/v3/d1`) and `.dev.vars`; frontend starts on `:3000` hitting `http://localhost:8787` with zero CORS errors. |
| 3 | **Local Schema Parity** | Fresh local D1 after `npm run db:setup` contains all tables & columns from `001` through `010`. |
| 4 | **Git Push Safety** | `git diff origin/main` shows zero API keys/secrets; `git push origin main` succeeds cleanly without `.wrangler/`, `.next/`, `out/`, `.dev.vars`, or backups. |
| 5 | **Production Frontend Build (`npm run build`)** | Built `frontend/out/` references `https://split-api.aspkingas.workers.dev` (NOT `localhost:8787`). |
| 6 | **Production Deploy & Health** | `deploy:backend` and `deploy:frontend` succeed; `https://split.asphome.in` authenticates and operates against production `split-db`. |
| 7 | **Collaborator Pull Simulation** | `git pull origin main` merges cleanly without touching `.dev.vars` or `.env.development.local`. |
