# Performance Improvements, Pagination & Deferred Group Balances

> **Status**: **Implemented (Deployed to Production — Phases 1–4 Complete)**  
> **Date**: 2027-01-01  
> **Production Deploy**: D1 `011_performance_indexes.sql` applied (`3.22ms`, all 4 indexes verified); Worker `split-api` (`88cdeef7-ad2a-4276-b380-8a86903d1d79` @ `https://split-api.aspkingas.workers.dev`); Pages `split` (`https://de70dd19.split-9s7.pages.dev` / `https://split.asphome.in`)  
> **Confirmed Decisions**: Batch deferred group balances (`GET /api/groups/balances?ids=...`); `20` expenses/page & `10` groups/page; defer `GET /api/users/me/tag-summary`; header refresh mirrors mobile pull-to-refresh; implement **one phase at a time** with local test/compile after each; include `[ LOAD MORE ]` button fallback + inline loader; support **all themes & palettes** (`tac-*`, `btn-tactical-*`, `formatLabel`).  
> **Scope**: Database Migration (`011_performance_indexes.sql`), Backend (`expenses.ts`, `groups.ts`, `users.ts`, `balances.ts`), Frontend (`page.tsx`, `GroupsList.tsx`, `GroupDetailView.tsx`, `ExpenseList.tsx`, `TagOverview.tsx`, `api.ts`, new `useInfiniteScroll.ts` hook)  
> **Design System**: Strictly follow tactical retro-monochrome (`tac-*`, `"Share Tech Mono"`, bracketed labels) + `formatLabel` for Material You mode

---

## Table of Contents

1. [Executive Summary & Root Causes Found](#1-executive-summary--root-causes-found)
2. [Feature 1 — Paginated Transactions & Infinite Scroll (Activity & Group Detail)](#2-feature-1--paginated-transactions--infinite-scroll)
3. [Feature 2 — Header Refresh Button Next to App Name](#3-feature-2--header-refresh-button-next-to-app-name)
4. [Feature 3 — Deferred Group Balances + Paginated Groups List](#4-feature-3--deferred-group-balances--paginated-groups-list)
   - [4.1 Architectural Analysis: Per-Group Call vs. Batch Summary Call](#41-architectural-analysis-per-group-call-vs-batch-summary-call)
5. [Critical Regression Traps Caught During Analysis](#5-critical-regression-traps-caught-during-analysis)
6. [Additional Performance Improvements Discovered](#6-additional-performance-improvements-discovered)
7. [Database Index Migration Proposal (`011_performance_indexes.sql`)](#7-database-index-migration-proposal)
8. [Implementation Phases & Rollout Plan](#8-implementation-phases--rollout-plan)
9. [Test & Verification Plan](#9-test--verification-plan)

---

## 1. Executive Summary & Root Causes Found

Inspecting the live codebase and production D1 indexes revealed **five concrete bottlenecks** behind slow initial loads and slow tab transitions:

| # | Bottleneck | Exact Location | Impact |
| :-: | :--- | :--- | :--- |
| **1** | **Unbounded queries + D1 100-param crash risk** | `expenses.ts` L320–351, `groups.ts` L348–377 | `GET /api/expenses` and `GET /api/groups/:id` load ALL expenses with no `LIMIT`, then pass all IDs into `WHERE IN (?, ...)` — D1 fails past **100 params** (prod already has **94** total expenses!). |
| **2** | **Correlated subqueries in `GET /api/groups`** | `groups.ts` L122–140 | Runs **3 subqueries per group** (`COUNT(*)` members + `SUM(lent)` + `SUM(borrowed)`), plus a sequential `memberIds` query. |
| **3** | **Double-fetch + spinner flash on Groups tab** | `page.tsx` L100–117 & L195–199 | `loadDashboardData()` already calls `getGroups()` on login, **then** clicking the Groups tab calls `loadGroups()` *again*, sets `groupsLoading = true`, and wipes existing cards with a spinner. |
| **4** | **Sequential DB query waterfalls & full-page loading gate** | `groups.ts` L265–358, `users.ts` L36–64, `page.tsx` L102 & L311 | `GET /api/groups/:id` runs **7+ sequential `await` queries**; `GET /api/users/me/dashboard` runs **3 sequential queries**; `page.tsx` blocks *every* tab behind one spinner until all 4 endpoints finish. |
| **5** | **Missing SQLite sorting/composite indexes** | Production D1 `sqlite_master` | No index on `Expenses.created_at`, `Expenses(group_id, created_at)`, or `ExpenseSplits(user_id, is_paid)` — every list query sorts unindexed rows. |

---

## 2. Feature 1 — Paginated Transactions & Infinite Scroll

### 2.1 Why Cursor Pagination (Keyset) Over `OFFSET`
- **No duplicates or skipped items** when a user adds/deletes an expense while scrolling.
- **Constant `O(log n)` cost** regardless of page depth (unlike `OFFSET 500`, which scans and discards 500 rows).
- Tie-broken on `(created_at, id)` so identical backdated timestamps (e.g. two 5:34 PM `Roti Shop` entries) never drop a row!

### 2.2 Backend API Changes

#### A. `GET /api/expenses?limit=20&cursor=<created_at>:<id>` (`backend/src/routes/expenses.ts`)
- **Params:**
  - `limit`: integer `1–50` (default `20`).
  - `cursor`: optional `<unix_seconds>:<expense_id>`.
- **Backward compatibility:** If no `limit` or `cursor` is provided by an older client, still apply a safe default (e.g. `limit = 20`) *or* gate behind `?paginate=1` during rollout.
- **Query (`LIMIT limit + 1` trick — avoids an extra `COUNT(*)` query!):**
  ```sql
  SELECT DISTINCT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
         p.name as payer_name, g.name as group_name
  FROM Expenses e
  JOIN Users p ON e.payer_id = p.id
  JOIN ExpenseSplits s ON s.expense_id = e.id
  LEFT JOIN Groups g ON e.group_id = g.id
  WHERE (s.user_id = ? OR e.payer_id = ?)
    AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?)) -- only when cursor present
  ORDER BY e.created_at DESC, e.id DESC
  LIMIT ? -- limit + 1
  ```
- **Response:**
  ```json
  {
    "expenses": [ ... ],
    "nextCursor": "1798283460:83109690-...",
    "hasMore": true
  }
  ```

#### B. `GET /api/groups/:id/expenses?limit=20&cursor=<created_at>:<id>` (new dedicated endpoint in `backend/src/routes/groups.ts`)
- Decouples **group metadata + insights** from **expense pagination**:
  - `GET /api/groups/:id` loads fast group header, members, insights, **and** page 1 of expenses (`limit=20` + `nextCursor` + `hasMore`) — or omits expenses once frontend calls `/expenses` directly.
  - Scrolling fetches `GET /api/groups/:id/expenses?limit=20&cursor=...` without recomputing `totalGroupExpenditure`, `individualExpenditure`, `lent`, `borrowed`, or `members`!

### 2.3 Frontend Infinite Scroll Hook (`frontend/src/hooks/useInfiniteScroll.ts`)
A tiny reusable hook used by **Activity**, **Group Detail**, and **Groups List**:
- Uses `IntersectionObserver` on a sentinel `<div>` below the list with `rootMargin: "200px"` (starts loading the next page smoothly *before* the user hits the bottom).
- Guarded against duplicate requests (`!hasMore || isLoadingMore`).
- Always renders a manual fallback button (`[ LOAD MORE ]` / `Load more`) below the sentinel in case a browser or mobile scroll container doesn't trigger intersection.
- Shows a compact inline spinner while fetching page `N`, and a subtle `[ END OF ACTIVITY ]` footer when `!hasMore`.
- **In-place mutations:** Deleting, settling, or assigning an expense updates/removes that single item in React state instead of throwing away already-scrolled pages (only resetting to page 1 when the user explicitly refreshes or creates a new expense).

---

## 3. Feature 2 — Header Refresh Button Next to App Name

### Placement & Behavior (`frontend/src/app/page.tsx` L254–256)
Place a compact icon button immediately to the right of `[ SPLIT ]` / `Split` in the sticky header:

```tsx
<div className="flex items-center gap-2">
  <h1 className="text-lg font-mono font-bold text-tac-accent tracking-[0.15em] uppercase">
    {theme === "material-you" ? "Split" : "[ SPLIT ]"}
  </h1>
  <button
    onClick={handleManualRefresh}
    disabled={isRefreshing}
    className="btn-tactical-ghost px-1.5 py-1 disabled:opacity-50"
    title="Refresh"
    aria-label="Refresh current view"
  >
    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
  </button>
</div>
```

- Reuses the exact existing `handlePullRefresh()` logic (refreshes **only the active tab / open group**).
- Works identically on **desktop** (where drag-to-refresh doesn't exist) and **mobile** (one-tap alternative to pull-to-refresh).
- Shows spinning `RefreshCw` icon while refreshing and ignores double-taps while `isRefreshing === true`.
- Matches both Tactical (`btn-tactical-ghost`) and Material You themes cleanly.

---

## 4. Feature 3 — Deferred Group Balances + Paginated Groups List

### 4.1 Architectural Analysis: Per-Group Call vs. Batch Summary Call

You asked: *"load owed/lent separately with a different API for each group — is this a better approach?"*

Let's compare both options directly against Cloudflare Workers + D1 behavior:

| Dimension | Option A: One Call per Group (`GET /api/groups/:id/balance-summary`) | Option B (Recommended): Deferred Batch Call (`GET /api/groups/balances?ids=g1,g2,...`) |
| :--- | :--- | :--- |
| **Perceived UX (Instant list + skeletons)** | ✅ Identical | ✅ Identical |
| **HTTP requests for a 10-group page** | ❌ **10 requests** (10 TLS/Worker invocations, 10 JWT verifications, 10 membership checks) | ✅ **1 request** (1 Worker invocation, 1 JWT check) |
| **D1 SQL queries for a 10-group page** | ❌ 10–20 queries | ✅ **1 single `GROUP BY e.group_id` query** with conditional `SUM(CASE WHEN ...)` |
| **Browser connection contention** | ❌ HTTP/1.1 caps ~6 parallel; extra queuing on slow mobile networks | ✅ Zero contention |
| **Failure isolation (1 huge group slow)** | ✅ Fast groups fill in even if 1 massive group is slow | ⚠️ Wait for slowest group in the page (unless `GROUP BY` is indexed) |
| **Recommendation** | Only better if one group ever grows to **10,000+ expenses** | **Best default** — same instant skeleton UX with **~10× fewer requests & lower Worker/D1 bill** |

#### Recommended Hybrid Implementation
1. **Step 1 (Instant List):** `GET /api/groups?limit=10&cursor=<created_at>:<id>` returns **only** fast metadata (`id`, `name`, `description`, `created_by`, `created_at`, `memberCount`, `memberIds`) — **NO `lent`/`borrowed` subqueries!**
2. **Step 2 (Immediate Render):** `GroupsList.tsx` renders all group cards instantly with a subtle pulsing skeleton bar in place of the balance line (e.g., `<div className="h-3.5 w-28 bg-tac-border/50 animate-pulse mt-2" />`).
3. **Step 3 (Deferred Balance Fill):** Right after each page of group cards arrives, the frontend fires **one** request:
   ```http
   GET /api/groups/balances?ids=<g1>,<g2>,...
   ```
   Backed by a single indexed `GROUP BY e.group_id` query (chunked if > 80 IDs):
   ```sql
   SELECT e.group_id,
          ROUND(SUM(CASE WHEN e.payer_id = ? AND s.user_id != ? THEN s.amount_owed ELSE 0 END), 2) AS lent,
          ROUND(SUM(CASE WHEN s.user_id = ? AND e.payer_id != ? THEN s.amount_owed ELSE 0 END), 2) AS borrowed
   FROM ExpenseSplits s
   JOIN Expenses e ON s.expense_id = e.id
   JOIN GroupMembers gm ON gm.group_id = e.group_id AND gm.user_id = ?
   WHERE e.group_id IN (?, ...) AND s.is_paid = 0
   GROUP BY e.group_id
   ```
   - Returns `{ balances: { [groupId]: { lent, borrowed, netBalance } } }`.
   - Each card transitions cleanly from skeleton → `YOU LENT ₹X` / `YOU OWE ₹X` / `SETTLED UP`!
   - *(Optional future fallback: if a user ever has a massive group, add `GET /api/groups/:id/summary` with per-group streaming only if needed.)*
4. **Infinite Scroll on Groups List:** Same `useInfiniteScroll` hook fetches page 2 (`limit=10&cursor=...`), appends cards with skeletons, then calls `GET /api/groups/balances?ids=<newPageIds>` **only for the newly loaded page**.

*(Note: verify Hono route ordering in `groups.ts` — register `GET /balances` **before** `GET /:id` so `"balances"` isn't matched as a group `:id`!)*

---

## 5. Critical Regression Traps Caught During Analysis

Paginating `expenses` and `groups` blindly **would break two existing features** — both must be handled explicitly:

### Trap 1: `TagOverview` (Overview Tab)
- **Current code (`TagOverview.tsx` L31–46, `page.tsx` L330):** Computes tag breakdowns client-side from the full `expenses` array.
- **What breaks if `GET /api/expenses` is paginated:** `TagOverview` would silently show totals for **only the last 20 expenses**!
- **Fix:** Add a dedicated server-side aggregation endpoint:
  ```http
  GET /api/users/me/tag-summary
  ```
  (Or keep returning lightweight tag cards with counts + user share + total amount, and lazily load a tag's constituent expenses via `GET /api/expenses?tag=<name>&limit=20` only when a user expands a tag!)

### Trap 2: `CreateExpenseForm` Group Eligibility Picker
- **Current code (`page.tsx` L337):** Passes the `groups` array to `CreateExpenseForm` so it can filter groups whose `memberIds` contain all selected participants (`Activity` → Group dropdown).
- **What breaks if `groups` is paginated:** Older groups on page 2+ won't appear in the dropdown until the user visits the Groups tab and scrolls down!
- **Fix:** Add a tiny ultra-fast picker endpoint (zero balance math):
  ```http
  GET /api/groups/picker
  ```
  Returns only `{ id, name, memberIds }` for all groups the user belongs to. Fetch lazily when opening the Create Expense / Assign Group modal (or cache in memory on login).

---

## 6. Additional Performance Improvements Discovered

Beyond your 3 requested items, here are **8 high-leverage improvements** spotted in the current codebase:

| # | Improvement | Where | Benefit | Effort |
| :-: | :--- | :--- | :--- | :---: |
| **A** | **Fix duplicate Groups fetch & tab-switch flash** | `page.tsx` L195–199 | Don't re-fetch & blank the screen if groups are already loaded; use stale-while-revalidate (update in background without replacing cards with a spinner). | Small |
| **B** | **Chunk `WHERE IN (...)` helpers (D1 100-param guard)** | `backend/src/utils/balances.ts` (`fetchSplitsByExpense`, `fetchTagNamesByExpense`) | Add `chunkArray(ids, 80)` so no read endpoint can ever crash past D1's 100-param limit, even outside paginated routes. | Small |
| **C** | **Parallelize sequential DB reads (`Promise.all`)** | `groups.ts` L265–358, `users.ts` L36–64 | `GET /api/groups/:id` currently awaits 7+ independent D1 round-trips sequentially; `GET /api/users/me/dashboard` awaits 3. Parallelizing cuts endpoint TTFB **3–5×**. | Small |
| **D** | **Combine dashboard into 1 single SQL query** | `users.ts` L36–64 | Replace 3 queries with 1 `SELECT SUM(CASE WHEN ...)` scan over `ExpenseSplits JOIN Expenses`. | Small |
| **E** | **Lazy per-tab loading (stop over-fetching on login & refresh)** | `page.tsx` L100–117 & L311 | Remove the single full-screen `loading` gate. Overview only needs `dashboard` + `friends` + `tag-summary`; Activity loads `expenses` page 1 on tab open; Groups loads `groups` page 1 on tab open. | Medium |
| **F** | **Fix `ExpenseList` mutation reloads** | `page.tsx` L346, `GroupDetailView.tsx` | Deleting/settling/assigning an expense currently reloads *everything* (`loadDashboardData()`). Patch local state optimistically / refresh only `dashboard` + affected row. | Small |
| **G** | **Memoize & debounce client-side filters** | `TagOverview.tsx`, `FriendsOverview.tsx` | Cache `GET /api/users/me/tags` in memory for the session; avoid recomputing heavy lists on unrelated parent re-renders (`React.memo`). | Small |
| **H** | **HTTP caching / SWR polish & `metadataBase` fix** | `frontend/src/app/layout.tsx`, `backend` | Set `metadataBase` to silence Next.js build warnings; consider `Cache-Control: private, max-age=15` (only if paired with explicit refresh invalidation) or lightweight client TTL cache. | Tiny |

---

## 7. Database Index Migration Proposal

Create a **new sequential migration** when implementing (`backend/migrations/011_performance_indexes.sql` — do **not** edit `001`–`010`, and inform the user before applying remotely):

```sql
-- Performance indexes for cursor pagination and deferred balance aggregation

-- Activity timeline cursor sort: ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_expenses_created_at
  ON Expenses(created_at DESC, id DESC);

-- Group expense timeline cursor sort: WHERE group_id = ? ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_expenses_group_created
  ON Expenses(group_id, created_at DESC, id DESC);

-- Unpaid balance aggregations for dashboard & deferred group summaries
CREATE INDEX IF NOT EXISTS idx_expense_splits_user_paid
  ON ExpenseSplits(user_id, is_paid, expense_id);

-- Expense-level payer/unpaid lookups
CREATE INDEX IF NOT EXISTS idx_expenses_group_payer
  ON Expenses(group_id, payer_id);
```

*(All statements are idempotent with `CREATE INDEX IF NOT EXISTS`.)*

---

## 8. Implementation Phases & Rollout Plan

### Phase 1 — Quick Wins (Zero Breaking Changes) — ✅ **Implemented Locally (2027-01-01)**
1. ✅ Created `backend/migrations/011_performance_indexes.sql` and applied locally (`npm run db:local`).
2. ✅ Added `chunkArray(ids, 80)` + `fetchTagObjectsByExpense` in `backend/src/utils/balances.ts`, wired into `expenses.ts` and `groups.ts`.
3. ✅ Optimized `GET /api/users/me/dashboard` (2 parallel index-backed queries — replaced cross-table `OR` after `EXPLAIN QUERY PLAN` caught a full table scan) and `GET /api/groups/:id` (`Promise.all` parallel reads + single conditional split-stats query).
4. ✅ Added header **Refresh button** (`RefreshCw`) next to `[ SPLIT ]` in `frontend/src/app/page.tsx` reusing `handlePullRefresh()` with spin state and double-tap protection.
5. ✅ Fixed duplicate Groups tab spinner flash using stale-while-revalidate (`groupsLoadedRef`).
6. ✅ Verified locally: `tsc --noEmit` (`0`), `wrangler deploy --dry-run` (`0`), `frontend npm run build` (`0`), `EXPLAIN QUERY PLAN` index-backed, and SQL equivalence verified.

### Phase 2 — Deferred Group Balances & Groups Pagination — ✅ **Implemented Locally (2027-01-01)**
1. ✅ Added `GET /api/groups/balances?ids=...` (single indexed `GROUP BY` query per chunk, membership-guarded) — mounted **before** `GET /:id`.
2. ✅ Added `GET /api/groups/picker` (lightweight `{ id, name, memberIds, memberCount }`).
3. ✅ Updated `GET /api/groups` to skip `lent`/`borrowed` subqueries and support keyset cursor pagination (`limit=10` default, `max=50`, `cursor=<created_at>:<id>`, `nextCursor`, `hasMore`).
4. ✅ Created reusable `frontend/src/hooks/useInfiniteScroll.ts` (`IntersectionObserver`, `rootMargin: "200px"`).
5. ✅ Updated `GroupsList.tsx` with theme-aware skeleton bars, `spinner-tactical-sm` inline loader, `[ LOAD MORE ]` button fallback, and `[ END OF GROUPS ]` footer (supporting Tactical + Material You + all 5 color palettes).
6. ✅ Updated `page.tsx`, `CreateExpenseForm.tsx`, `ExpenseList.tsx`, and `api.ts` to use `pickerGroups` and deferred batch balances (`getGroupBalancesBatch`).
7. ✅ Verified locally: `tsc --noEmit` (`0`), `wrangler deploy --dry-run` (`0`), `frontend npm run build` (`0`), `EXPLAIN QUERY PLAN` index-backed, and live local API tests passed (`picker`, `groups?limit=1`, `bad cursor -> 400`, `balances` exact `1500/1200/+300`, no unauthorized leak).

### Phase 3 — Paginated Transactions (Activity & Group Detail) + `TagOverview` Fix — ✅ **Implemented Locally (2027-01-01)**
1. ✅ Moved shared `parseCursor` helper into `backend/src/utils/balances.ts`.
2. ✅ Added `GET /api/users/me/tag-summary` (full historical tagged + untagged aggregates) and `?tag=<name|__untagged__>` filter on `GET /api/expenses`.
3. ✅ Added keyset cursor pagination (`limit=20` default, `max=50`, `cursor=<createdAt>:<id>`, `nextCursor`, `hasMore`) to `GET /api/expenses`, `GET /api/groups/:id` (`expensesNextCursor`, `expensesHasMore`), and new `GET /api/groups/:id/expenses`.
4. ✅ Updated `TagOverview.tsx` to load **deferred** summary with pulsing skeletons and lazily expand each tag (plus `UNTAGGED`) via `getExpenses({ tag, limit: 20, cursor })` with per-tag `[ LOAD MORE ]`.
5. ✅ Wired `useInfiniteScroll`, inline `spinner-tactical-sm` loader, `[ LOAD MORE ]` button fallback, and `[ END OF ACTIVITY ]` footer into `ExpenseList.tsx` (used by Activity and `GroupDetailView.tsx`).
6. ✅ Switched `page.tsx` to lazy per-tab loading (Overview loads `dashboard` + `friends` immediately; `TagOverview` loads deferred; Activity & Groups load lazily with stale-while-revalidate refs; Refresh button mirrors pull-to-refresh).
7. ✅ Verified locally: `tsc --noEmit` (`0`), `wrangler deploy --dry-run` (`0`), `frontend npm run build` (`0`), and 13/13 live local API tests passed (`limit=1` cursor parity, `bad cursor -> 400`, `tag-summary`, `__untagged__`, `tag=entertainment`, group pagination fields, `GET /groups/:id/expenses`, outsider `403`).

### Phase 4 — Deployment — ✅ **Completed (2027-01-01)**
1. ✅ Applied `011_performance_indexes.sql` to remote D1 (`split-db`, bookmark `000000cc-00000006-00005153-c60873140926f433266513b21957b7d8`); all 4 indexes confirmed in `sqlite_master`.
2. ✅ Deployed backend Worker `split-api` (`88cdeef7-ad2a-4276-b380-8a86903d1d79`).
3. ✅ Built & deployed frontend Pages `split` (`https://de70dd19.split-9s7.pages.dev` → `https://split.asphome.in`).
4. ✅ Smoke-tested live prod endpoints (`HEALTH=ok`, `401` on all protected routes, `FRONTEND_HTTP=200`).

---

## 9. Test & Verification Plan

1. **Cursor pagination boundary tests:**
   - Verify no duplicates and no skipped rows when two expenses share the exact same `created_at` (e.g. Sri Lanka CSV `#27` and `#28` `Roti Shop`, both `23 Dec 2026 5:34 PM`).
   - Verify creating a new expense mid-scroll does not shift page 2 items.
2. **D1 100-param guard:** Seed 120+ local expenses and verify `GET /api/expenses`, `GET /api/groups/:id`, and `GET /api/groups/balances` all return `200` with zero SQL errors.
3. **Deferred group balances:** Throttle network in Chrome DevTools (`Slow 3G`) and confirm group cards appear immediately with skeleton bars, then fill in accurate `YOU LENT` / `YOU OWE` / `SETTLED UP` values.
4. **`TagOverview` accuracy:** Confirm tag totals match full ledger total even when Activity has only loaded page 1 (20 rows).
5. **Group picker completeness:** Confirm `CreateExpenseForm` shows older groups on page 2+ even before scrolling Groups tab.
6. **Header refresh button:** Verify clicking it spins while in-flight, refreshes only the active tab/group, prevents double-click storms, and works in both Tactical and Material You themes.
7. **Query plan check:** Run `EXPLAIN QUERY PLAN` on the paginated Activity and Group queries in local D1 to verify new indexes are used instead of `USE TEMP B-TREE FOR ORDER BY`.
