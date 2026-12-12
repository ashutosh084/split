# Project Rules & Guidelines — Split Expense Manager

These guidelines are always active for all agents working on this workspace.

## 1. No Production Deployments Without Explicit Confirmation
- **NEVER** run commands that deploy to production (`npx wrangler deploy`, `npx wrangler pages deploy`, `npm run db:remote`, `npm run build:backend`, or updating remote Cloudflare secrets) without explicitly asking for and receiving user confirmation first.
- Always list what changes are about to be deployed when requesting confirmation.

## 2. Database Migrations & DDL Protocol
- If any change requires database schema modifications, new tables, or new columns:
  - **Always create a new sequentially numbered migration file** in `backend/migrations/` (e.g. `007_<feature_name>.sql`).
  - **Never edit or delete** existing applied migration files (`001_initial.sql` through `006_username.sql`).
  - **Inform the user** about the new migration file and the migration SQL statements before applying or upon completion.
  - All DDL statements must be idempotent (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN`).

## 3. No Major Architectural Changes Without Approval
- Do **NOT** make major architectural changes without discussing and receiving explicit approval (e.g. replacing Cloudflare Workers / Hono / D1 SQLite / Next.js static export, restructuring project topology, or changing core authentication and transaction handling).

## 4. Scope Confirmation
- If a task or proposed solution requires changes that have a **greater scope** or broader implications than what the user specifically described in their input prompt, **halt and confirm with the user** before making any modifications.

## 5. Design Language Adherence & Screen References
- The app strictly follows a specific tactical retro-monochrome / sci-fi terminal design language (`tac-*` green palette, `"Share Tech Mono"` font, uppercase tracking, bracketed labels `[ ACTION ]`, `card-tactical`, `btn-tactical-*`, `input-tactical`).
- For all subsequent changes, this design language **must be strictly followed**.
- A sample screen image/reference is always added to the `references/` directory for visual guidance.
