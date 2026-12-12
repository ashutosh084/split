---
name: split-app
description: >-
  Comprehensive development, operations, and architectural runbook for the Split expense manager application.
  Use this skill when developing, testing, running migrations, debugging, building features, or deploying the Split serverless stack (Cloudflare Workers, D1 SQLite, Next.js static export on Cloudflare Pages).
---

# Split — Workspace Skill & Runbook

This skill provides step-by-step procedures, architectural guidelines, and operational runbooks for developing, testing, and deploying the **Split** expense manager application.

---

## ⚠️ Mandatory Operational Rules & Constraints

Whenever working on this codebase, the agent **must adhere to the following mandatory constraints**:

1. **No Production Deployments Without Explicit Confirmation**:
   - **NEVER** run commands that deploy to production (`npx wrangler deploy`, `npx wrangler pages deploy`, `npm run build:backend`, or remote secrets updates) without first asking and receiving explicit confirmation from the user.
   - Local dev (`npm run dev`, `npm run dev:backend`, `npm run dev:frontend`) is safe to run without confirmation.

2. **Database DDL & Migration Protocol**:
   - Whenever any database schema change or DDL is required, **ALWAYS create a new sequentially numbered file** in `backend/migrations/` (e.g., `007_new_feature.sql`).
   - Do **NOT** modify existing applied migration files (e.g. `001_initial.sql` through `006_username.sql`).
   - Explicitly **inform the user** about the new migration file and the exact command needed to apply it.

3. **No Major Architectural Changes Without Asking**:
   - Do **NOT** make major architectural changes (such as changing the edge runtime, swapping frameworks, switching from D1 SQLite to another DB, altering the JWT auth model, or restructuring project layout) without discussing and receiving explicit user approval.

4. **Scope Confirmation**:
   - If any required change has a **greater scope** or broader implications than what the user specifically described in their input prompt, **halt and confirm with the user before proceeding** with the changes.

5. **Strict Design Language Adherence**:
   - The application follows a distinct **tactical retro-monochrome / sci-fi terminal design language** (`tac-*` green palette, `"Share Tech Mono"` font, uppercase tracking, bracketed labels `[ ACTION ]`, `card-tactical`, `btn-tactical-*`, `input-tactical`).
   - **For all subsequent UI changes and new features, this design language MUST be strictly followed.**
   - A sample screen image/reference is always added to the [`references/`](./references/) directory for visual alignment and design fidelity.

---

## 1. System Architecture Overview

Split is built on a serverless edge architecture designed for zero/low maintenance cost:

- **Frontend**: Next.js 14+ with Static Site Generation (`output: 'export'`), Tailwind CSS, and Lucide icons. Hosted on **Cloudflare Pages**.
- **Backend API**: **Cloudflare Workers** using **Hono.js** and `@hono/zod-validator`.
- **Database**: **Cloudflare D1** (Serverless SQLite) with SQL-based migrations.
- **Authentication**: JWT-based sessions stored in secure HTTP-only cookies (`auth_token`), gated by an admin approval system.

For deep dives, consult:
- [Design System & UI Guidelines](./references/design-system.md)
- [Architecture & Data Models](./references/architecture.md)
- [API Route Reference](./references/api-reference.md)
- [Database Migrations Guide](./references/database-migrations.md)
- [Deployment & Secrets Guide](./references/deployment.md)

---

## 2. Local Development Workflow

### Prerequisites
- Node.js v18+ and npm
- Wrangler CLI (`npx wrangler`)
- Logged in to Cloudflare (one-time for remote operations): `npx wrangler login`

### Initial Setup
```bash
# 1. Install root, backend, and frontend dependencies
npm run install:all

# 2. Setup local D1 database schema
npm run db:setup
```

### Running the App
| Command | Action | URL |
| :--- | :--- | :--- |
| `npm run dev` | Run backend and frontend concurrently | Frontend: `http://localhost:3000`<br>Backend: `http://localhost:8787` |
| `npm run dev:backend` | Run Cloudflare Worker backend alone via Wrangler | `http://localhost:8787` |
| `npm run dev:frontend` | Run Next.js frontend alone | `http://localhost:3000` |

### Initial Admin Setup
1. Open `http://localhost:3000` and register a new user.
2. The **first registered user** is automatically designated as admin (`is_admin = 1`) and auto-approved (`is_approved = 1`).
3. Subsequent users register with `is_approved = 0` and require approval via the Admin dashboard before they can log in.

---

## 3. Database Operations (Cloudflare D1)

All database schema changes are managed through numbered SQL files in `backend/migrations/` (`001_initial.sql`, `002_friend_requests.sql`, etc.).

### Common Database Commands (run from `backend/` or via root npm scripts)
```bash
# Apply baseline schema to local D1
npm run db:local

# Apply a specific migration locally
npx wrangler d1 execute split-db --local --file=./migrations/00X_migration_name.sql

# Inspect local database tables/data
npx wrangler d1 execute split-db --local --command="SELECT * FROM Users;"
npx wrangler d1 execute split-db --local --command="SELECT * FROM Expenses;"

# Reset local database (wipe tables and re-apply schema)
npx wrangler d1 execute split-db --local --command="DELETE FROM GroupMembers; DELETE FROM Groups; DELETE FROM UserTags; DELETE FROM ExpenseTags; DELETE FROM ExpenseSplits; DELETE FROM Expenses; DELETE FROM FriendRequests; DELETE FROM Friends; DELETE FROM Tags; DELETE FROM Users;"
npm run db:local
```

Refer to [Database Migrations Guide](./references/database-migrations.md) for remote production migrations, sequential 00X migration creation rules, and backup instructions.

---

## 4. Backend Development (Hono.js & Cloudflare Workers)

Backend code lives in `backend/src/`:
```text
backend/src/
├── index.ts           # Hono router entrypoint, CORS configuration, route mounting
├── types.ts           # Env bindings (DB, JWT_SECRET, CORS_ORIGIN, GEMINI_API_KEY) and Context variables
├── middleware/
│   └── auth.ts        # authMiddleware (verifies JWT cookie, attaches user context)
├── routes/
│   ├── admin.ts       # Admin management (approve users, pending users)
│   ├── auth.ts        # Register, login, logout, me
│   ├── expenses.ts    # Expense creation (batch D1 transaction), settlement, listing, bill scan
│   ├── friends.ts     # Friend list, friend requests (send, accept, reject)
│   ├── groups.ts      # Group CRUD, member management, group expenses
│   └── users.ts       # User search, dashboard aggregations, tag analytics
└── utils/
    ├── helpers.ts     # ID generation, password hashing (PBKDF2/WebCrypto), validation
    └── jwt.ts         # Jose JWT sign and verify helpers
```

### Key Guidelines for Backend Code:
1. **Edge Runtime Compatibility**: Cloudflare Workers run on V8 isolates, not Node.js. Use Web Standards (`crypto.subtle`, `fetch`, `Response`, `Request`).
2. **D1 Transactions & Batches**: Always use `DB.batch([...])` when inserting expenses and splits atomically to maintain data consistency.
3. **Zod Validation**: Use `zValidator("json", schema)` from `@hono/zod-validator` for request payload validation.
4. **Error Responses**: Return standardized JSON error envelopes: `c.json({ error: "Message" }, statusCode)`.

---

## 5. Frontend Development & Design System

Frontend code lives in `frontend/src/`:
- **Design Tokens**: Defined in `tailwind.config.js` and `globals.css` with the tactical theme (`tac-bg`, `tac-surface`, `tac-primary`, `tac-accent`, `tac-border`).
- **UI Components**: Must adhere to classes:
  - `.btn-tactical-primary`, `.btn-tactical-ghost`, `.btn-tactical-danger`
  - `.card-tactical`, `.stat-card`, `.input-tactical`, `.badge-tactical-*`
  - Uppercase tracked typography with bracketed HUD elements (`[ ACTION ]`).
- **Static Export**: Configured with `output: 'export'`. No server actions or SSR routes.

---

## 6. Deployment Procedure

> ⚠️ **REMINDER**: Never execute production deployments without explicit user confirmation.

### Backend Deployment (Cloudflare Workers + D1)
```bash
cd backend

# 1. Set production secrets (one-time)
npx wrangler secret put JWT_SECRET
npx wrangler secret put GEMINI_API_KEY

# 2. Run remote database migrations
npm run db:remote

# 3. Deploy Worker (Ask confirmation first!)
npm run deploy
```

### Frontend Deployment (Cloudflare Pages)
```bash
cd frontend

# 1. Ensure .env.local has NEXT_PUBLIC_API_URL set to worker URL
# NEXT_PUBLIC_API_URL=https://split-api.<username>.workers.dev

# 2. Build static bundle
npm run build

# 3. Deploy to Pages (Ask confirmation first!)
npx wrangler pages deploy out --project-name=split
```

See [Deployment Guide](./references/deployment.md) for custom domain configuration, CORS setups, and post-deployment validation.
