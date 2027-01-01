# Third-Party Integration API Parity (Transfers, Backdating & Recent Features)

> **Status**: **Implemented (Deployed to Production)**  
> **Date**: 2027-01-01  
> **Scope**: Backend (`backend/src/routes/external.ts`, `backend/src/middleware/apiKeyAuth.ts`) + OpenAPI specs (`DOCS/implemented/openapi-v1.{json,yaml}`, `frontend/public/openapi-v1.{json,yaml}`, `frontend/public/openapi.{json,yaml}`)  
> **Database Changes**: **None** (zero schema migrations required — all columns already exist)  
> **Production Deploy**: Worker `split-api` (`a6ee681e-3d10-4c7d-809d-85e45c3fbf50` @ `https://split-api.aspkingas.workers.dev`); Pages `split` (`https://ea5fdd3f.split-9s7.pages.dev` / `https://split.asphome.in/openapi-v1.json` v1.1.0)  
> **Verification**: `tsc --noEmit` (0 errors), `wrangler deploy --dry-run` (OK), 26/26 local integration test assertions passed, live smoke checks passed (`HEALTH=ok`, `401` on `/api/v1/tags` & `/api/v1/transfers`, live OpenAPI `1.1.0`)

---

## Table of Contents

1. [Background & Motivation](#1-background--motivation)
2. [Gap Audit: Internal App vs. `/api/v1/*`](#2-gap-audit-internal-app-vs-apiv1)
3. [Phase 1 — Required Changes (Before Sri Lanka Import)](#3-phase-1--required-changes-before-sri-lanka-import)
   - [3.1 Zero-Amount Splits & Native Transfers](#31-zero-amount-splits--native-transfers)
   - [3.2 Optional Backdated `createdAt`](#32-optional-backdated-createdat)
   - [3.3 Optional `notify` Flag (Silent Bulk Imports)](#33-optional-notify-flag-silent-bulk-imports)
   - [3.4 Group Membership & Duplicate-Split Validation Parity](#34-group-membership--duplicate-split-validation-parity)
   - [3.5 Optional `createdBy` & `autoCreateTags` Guard](#35-optional-createdby--autocreatetags-guard)
   - [3.6 Richer Expense Read Responses (`splits`, `tags`, `isTransfer`)](#36-richer-expense-read-responses-splits-tags-istransfer)
4. [Phase 2 — Optional Parity Endpoints (Nice-to-Have)](#4-phase-2--optional-parity-endpoints-nice-to-have)
5. [Security & Spec Hygiene](#5-security--spec-hygiene)
6. [Files to Update](#6-files-to-update)
7. [Test & Verification Plan](#7-test--verification-plan)
8. [Rollout Order](#8-rollout-order)

---

## 1. Background & Motivation

The third-party M2M API (`/api/v1/*`, implemented in `backend/src/routes/external.ts`) was built before several newer Split features—most notably **Log a Transfer** (`DOCS/implemented/LogATransferButton.md`) and **Activity Group Assignment & Creator Tracking** (`DOCS/implemented/ActivityGroupAssignmentAndCreatorTracking.md`).

Instead of working around `/api/v1` limitations during the Sri Lanka transaction import (`sri-lanka-transaction-plan.md`), this spec upgrades `/api/v1` to achieve full parity with the app's native data model and validation rules—**with zero database schema changes**.

---

## 2. Gap Audit: Internal App vs. `/api/v1/*`

| Capability | Internal App (`POST/PATCH/GET /api/*`) | Current `/api/v1/*` | Gap / Impact | Priority |
| :--- | :--- | :--- | :--- | :---: |
| **Zero-amount splits (`amountOwed >= 0`)** | ✅ Allowed (`expenses.ts` L17) | ❌ `z.number().positive()` rejects `0` (`external.ts` L105) | Blocks native 2-row transfer representation (`sender: 0`, `recipient: full`) | **P0** |
| **First-class transfer creation** | ✅ `LogTransferModal` sends `[sender: 0, recipient: amount]` | ❌ Missing | Forces clients to hand-craft exact splits; no `isTransfer` flag in responses | **P0** |
| **Backdated `createdAt` timestamp** | ❌ Hardcoded `Date.now()` (`expenses.ts` L108) | ❌ Hardcoded `Date.now()` (`external.ts` L339) | Historical imports (e.g. Dec 2026 trip) lose chronological order | **P0** |
| **Silent import (`notify: false`)** | ❌ Always calls `notifyExpenseAdded` | ❌ Always calls `notifyExpenseAdded` (`external.ts` L402) | Importing 49 expenses sends ~49 ZeptoMail emails to friends | **P0** |
| **Group membership validation** | ✅ Validates `payer` & all split users are in `groupId` | ❌ Only checks group exists (`external.ts` L255–264) | Could attach non-member expenses to a group | **P1** |
| **Duplicate participant check in `exact` mode** | ✅ Rejects duplicate `userId` (`expenses.ts` L57) | ❌ Only deduplicates in `equal` mode | Could insert duplicate split rows for the same user | **P1** |
| **Tag auto-creation guard** | Auto-creates unknown tags | Auto-creates unknown tags (`external.ts` L379–383) | Typos silently pollute global `Tags` table | **P1** |
| **`GET /api/v1/expenses` includes `splits`, `tags`, `isTransfer`** | ✅ Included in list responses | ❌ Only returns `splitsCount` (`external.ts` L469) | Clients cannot detect transfers or verify splits/tags during dedupe | **P1** |
| **`GET /api/v1/expenses/:id`** | ✅ Available | ❌ Missing | No single-expense detail endpoint for verification | **P1** |
| **`GET /api/v1/tags`** | ✅ `GET /api/users/me/tags` | ❌ Missing | Clients can't discover existing tag names before creating expenses | **P1** |
| **`PATCH /api/v1/expenses/:id/group`** | ✅ One-way group assignment (`expenses.ts` L433) | ❌ Missing | Can't assign standalone expenses to groups via M2M API | **P2** |
| **Settlement endpoints (`settle` / `approve`)** | ✅ `expenses.ts` L217, L263 | ❌ Missing | Can't mark splits paid/settled via M2M API | **P2** |
| **`GET /api/v1/groups/:id/balances`** | ✅ `groups.ts` L418 | ❌ Missing | Can't verify net balances via M2M API after bulk import | **P2** |
| **Timing-safe Bearer key compare** | Specified in `ThirdPartyIntegrationAPI.md` | ❌ Uses `token !== expectedKey` (`apiKeyAuth.ts` L24) | Minor hardening gap | **P2** |

---

## 3. Phase 1 — Required Changes (Before Sri Lanka Import)

### 3.1 Zero-Amount Splits & Native Transfers

Keep **zero DB marker** (same rule as `LogATransferButton.md`): transfers remain standard `Expenses` rows with exactly 2 `ExpenseSplits` rows:
- Sender (`payer_id`): `amount_owed = 0`, `is_paid = 1`
- Recipient: `amount_owed = amount`, `is_paid = 0`

#### Changes in `backend/src/routes/external.ts`

1. **Relax `exactSplitSchema` to allow `0`:**
   ```ts
   const exactSplitSchema = z.object({
     user: z.string().min(1, "User identifier is required"),
     amount: z.number().nonnegative("Split amount cannot be negative"),
   });
   ```
   - Update `isPaid` calculation so `0`-amount rows are always auto-marked paid (matching `expenses.ts` L133–134):
     ```ts
     isPaid: u.id === payerUser.id || split.amount === 0 ? 1 : 0,
     ```
   - Ensure at least one split has `amount > 0` (since `body.amount > 0` and `sum(splits) == body.amount`, this is guaranteed).

2. **Add first-class `splitType: "transfer"` to `POST /api/v1/expenses` (and/or alias `POST /api/v1/transfers`):**
   - Extend `splitType` enum: `z.enum(["equal", "exact", "transfer"])`
   - Add optional field `recipient: z.string().min(1)` (UUID, `@username`, or email).
   - Validation rules when `splitType === "transfer"`:
     - `recipient` is required.
     - Resolved `recipient.id` must NOT equal `payer.id` (return `400`: `"Transfer sender and recipient must be different users"`).
     - Auto-constructs the 2 native splits:
       - `{ userId: payer.id, amountOwed: 0, isPaid: 1 }`
       - `{ userId: recipient.id, amountOwed: body.amount, isPaid: 0 }`
   - **Optional convenience route `POST /api/v1/transfers`:** Thin wrapper around the same logic so automation callers can send:
     ```json
     {
       "from": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
       "to": "u-asp",
       "amount": 730.80,
       "name": "Transfer to asp (2,620 LKR cash at airport)",
       "description": "2,620 LKR cash Nitesh paid to Ashu at airport (28 Dec 2026, @ 0.278933)",
       "groupId": "04386a36-6fa4-4a43-aecd-e6a5af4c1fe5",
       "createdAt": 1798454160,
       "notify": false
     }
     ```
     - Default `name` if omitted: `"Transfer to ${recipient.name}"` (matches `LogTransferModal.tsx` L92).
     - Both `POST /api/v1/expenses` (`splitType: "transfer"`) and `POST /api/v1/transfers` produce the exact same DB rows so the UI immediately renders them with the transfer badge (`isTransferExpense`).

3. **Include computed `isTransfer: boolean` in `/api/v1` responses** using the exact same detection logic as the frontend:
   ```ts
   function isTransferSplits(amount: number, splits: Array<{ amountOwed: number }>): boolean {
     if (splits.length !== 2 || amount <= 0) return false;
     const zeroCount = splits.filter((s) => Math.abs(s.amountOwed) < 0.005).length;
     const fullCount = splits.filter((s) => Math.abs(s.amountOwed - amount) < 0.01).length;
     return zeroCount === 1 && fullCount === 1;
   }
   ```

---

### 3.2 Optional Backdated `createdAt`

Add an optional field to `POST /api/v1/expenses` and `POST /api/v1/transfers`:
```ts
createdAt: z
  .number()
  .int("createdAt must be an integer Unix timestamp in seconds")
  .min(946684800, "createdAt must be on or after 2000-01-01")
  .max(4102444800, "createdAt is too far in the future")
  .optional(),
```
- Handler: `const createdAt = body.createdAt ?? Math.floor(Date.now() / 1000);`
- Keeps backward compatibility 100% intact (omitting `createdAt` still uses current time).
- Lets the Sri Lanka import preserve exact Dec 2026 SLST/IST chronology without touching the DB directly!
- *(Note: Reject millisecond timestamps cleanly since `min/max` bounds catch 13-digit values like `1798454160000` with a clear `400` validation error.)*

---

### 3.3 Optional `notify` Flag (Silent Bulk Imports)

Add an optional boolean field to `POST /api/v1/expenses` and `POST /api/v1/transfers`:
```ts
notify: z.boolean().optional().default(true),
```
- Only call `notifyExpenseAdded(...)` when `body.notify !== false`.
- Default remains `true`, preserving existing behavior for Siri shortcuts / webhooks.
- Historical bulk imports pass `"notify": false` to avoid firing ~49 emails at once.

---

### 3.4 Group Membership & Duplicate-Split Validation Parity

Bring `POST /api/v1/expenses` (and `POST /api/v1/transfers`) in line with `POST /api/expenses`:

1. **Group membership check (when `groupId` is provided):**
   - Query `SELECT user_id FROM GroupMembers WHERE group_id = ?`.
   - Verify `payerUser.id` **and** every resolved split participant `userId` are in `memberSet`.
   - If any user is missing, return `400` with the list of non-member IDs/names:
     `"All expense participants and the payer must be members of the selected group"`.
2. **Duplicate user check in `exact` mode:**
   - Reject duplicate resolved `userId` values in `body.splits` with `400`: `"Duplicate user in splits"`.
   - *(Note: check after identifier resolution so passing both `"u-asp"` and `"@asp"` is still caught!)*
3. **Zero-share `equal` check:** Keep existing `equal` deduplication and rounding logic unchanged (and document clearly in OpenAPI that remainder paise go to the earliest items in `participants`).

---

### 3.5 Optional `createdBy` & `autoCreateTags` Guard

- **Optional `createdBy` (identifier):** Defaults to `payerUser.id` (current behavior). If supplied, resolve via `resolveUserMap` and store in `Expenses.created_by` (useful when `asp` logs a transfer/expense paid by `Nitesh`, so `asp` remains the creator).
- **Optional `createMissingTags` (boolean, default `true`):** If `false`, return `400` listing any tag names not already present in `Tags` instead of silently inserting typos. Keeps default backward-compatible.

---

### 3.6 Richer Expense Read Responses (`splits`, `tags`, `isTransfer`)

1. **`GET /api/v1/expenses`:**
   - Return `createdBy`, `tags: string[]`, `splits: Array<{ userId, userName, amount, isPaid }>`, and `isTransfer: boolean` (reuse `fetchSplitsByExpense` / batched tag query to avoid N+1 queries).
   - Keep `splitsCount` for backward compatibility.
2. **`GET /api/v1/expenses/:id` (new):**
   - Returns full `ExpenseDetail` matching `POST /api/v1/expenses` response shape (plus `tags`, `createdBy`, `isTransfer`, `settlementRequested`).
   - Returns `404` if not found.
3. **`GET /api/v1/tags` (new):**
   - Returns `{ tags: Array<{ id, name }> }` ordered alphabetically (`ORDER BY name ASC`).
   - Lets scripts validate tag names before importing.

---

## 4. Phase 2 — Optional Parity Endpoints (Nice-to-Have)

These are **not** required to unblock the Sri Lanka import, so they can be implemented in the same PR or deferred:

1. **`PATCH /api/v1/expenses/:id/group`**
   - Body: `{ groupId: string }`.
   - Same one-way rule & subset membership validation as `expenses.ts` L433–560.
   - Supports optional `notify: boolean` (default `true`).
2. **`PATCH /api/v1/expenses/:id/settle`** (mark split settlement requested) and **`PATCH /api/v1/expenses/:id/settle/:splitId/approve`** (mark split paid).
   - Useful for programmatic settlement workflows.
3. **`GET /api/v1/groups/:id/balances`**
   - Returns per-member `{ userId, name, paid, owed, net }` for a group so import scripts can assert final ledger balances automatically via API without running `wrangler d1 execute`.
4. **Update `POST /api/v1/expenses` response** to also return `tags`, `createdBy`, and `isTransfer`.

---

## 5. Security & Spec Hygiene

1. **Timing-safe Bearer key comparison (`backend/src/middleware/apiKeyAuth.ts`):**
   - Replace `token !== expectedKey` with a constant-time comparison using `crypto.subtle.timingSafeEqual` (available in Workers runtime, falling back to XOR length+byte loop if mismatched lengths) so authentication matches `ThirdPartyIntegrationAPI.md`.
2. **Keep ALL OpenAPI spec copies in sync:**
   - `DOCS/implemented/openapi-v1.json` & `.yaml`
   - `frontend/public/openapi-v1.json` & `.yaml`
   - `frontend/public/openapi.json` & `.yaml`
   - *(Consider consolidating duplicate copies later or documenting a single source of truth.)*
3. **Rule reminder (`AGENTS.md`):**
   - Ask for explicit user confirmation before deploying (`npx wrangler deploy` / `npx wrangler pages deploy`).

---

## 6. Files to Update

| File | Change Summary |
| :--- | :--- |
| `backend/src/routes/external.ts` | Allow `amount >= 0` in `exactSplitSchema`; add `splitType: "transfer"` + `POST /api/v1/transfers`; add `createdAt`, `notify`, optional `createdBy`, optional `createMissingTags`; add group membership + duplicate-split checks; enrich `GET /api/v1/expenses`; add `GET /api/v1/expenses/:id` and `GET /api/v1/tags`; return `isTransfer`, `tags`, `createdBy`. *(Phase 2 optional: `PATCH /:id/group`, settle endpoints, `GET /groups/:id/balances`.)* |
| `backend/src/middleware/apiKeyAuth.ts` | Constant-time Bearer token comparison. |
| `DOCS/implemented/openapi-v1.{json,yaml}` | Document new fields/endpoints & `isTransfer` semantics. |
| `frontend/public/openapi-v1.{json,yaml}` | Copy updated spec. |
| `frontend/public/openapi.{json,yaml}` | Copy updated spec. |

**No database migrations (`backend/migrations/*`) needed.**

---

## 7. Test & Verification Plan

Run against local dev (`npm run dev:backend`) with a test `THIRD_PARTY_API_KEY` in `.dev.vars` before deploying:

1. **Zero-amount exact split:** `POST /api/v1/expenses` with `splitType: "exact"`, `[sender: 0, recipient: 730.80]` → `201`, `isTransfer: true`, sender `isPaid: true`, recipient `isPaid: false`.
2. **`POST /api/v1/transfers`:**
   - Valid `from` ≠ `to`, `amount > 0` → `201`, 2 splits (`0` + full), `isTransfer: true`.
   - `from === to` → `400`.
   - Missing `recipient` / unknown user → `404`.
3. **Self expense (`C4` pattern):** `payer: "u-asp"`, `splitType: "exact"`, `splits: [{ user: "u-asp", amount: 2360.23 }]` → `201`, `isTransfer: false`, `isPaid: true`.
4. **Backdated `createdAt`:**
   - Valid Unix seconds (e.g. `1797615060`) → stored and returned exactly.
   - Milliseconds (`1797615060000`) → `400`.
   - Omitted → defaults to current Unix seconds.
5. **`notify: false`:** Verify zero ZeptoMail calls dispatched; omitted / `true` still sends email.
6. **Group membership check:** Participant outside `groupId` → `400`.
7. **Duplicate `exact` split check:** `[{ user: "u-asp", amount: 10 }, { user: "@asp", amount: 10 }]` → `400`.
8. **`createMissingTags: false`:** Unknown tag → `400`; existing tags → `201`.
9. **Read endpoints:** `GET /api/v1/expenses?groupId=...&limit=100` returns `splits`, `tags`, `isTransfer`, `createdBy`; `GET /api/v1/expenses/:id` matches; `GET /api/v1/tags` lists existing tags.
10. **Auth:** Missing/wrong Bearer token → `401`.
11. **Cleanup:** Delete test records via `DELETE /api/v1/expenses/:id`.
12. **Typecheck / dry-run:** `npx tsc --noEmit` and `npx wrangler deploy --dry-run` in `backend/`.

---

## 8. Rollout Order

1. Implement Phase 1 (and any chosen Phase 2 items) on local branch.
2. Verify all tests in Section 7 against local D1.
3. Update all OpenAPI JSON/YAML spec copies.
4. Request explicit user confirmation and deploy backend (`npx wrangler deploy`) + frontend (`npx wrangler pages deploy`, to publish updated `openapi-v1.json`).
5. Run a `wrangler d1 export split-db --remote --output=backups/pre_sl_import.sql` safety backup.
6. Execute the Sri Lanka import (`sri-lanka-transaction-plan.md`) cleanly through `/api/v1` using:
   - `splitType: "exact"` for the 46 CSV rows (with exact backdated `createdAt` and `notify: false`)
   - `POST /api/v1/transfers` for `C2` (`Nitesh → Ashu`, `₹730.80`) and `C3` (`Ashu → Nitesh`, `₹1,838.50`)
   - `POST /api/v1/expenses` self-split for `C4` (`Ashu`, `₹2,360.23`)
   - `createMissingTags: false` as a safeguard against accidental tag creation.
7. Verify final balances via `GET /api/v1/groups/:id/balances` (or read-only D1 check) against `sri-lanka-transaction-plan.md` Section 5D (**₹1,39,429.07** total).
