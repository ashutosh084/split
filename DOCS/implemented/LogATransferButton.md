# Log A Transfer button

> **Status**: **Implemented (Deployed to Production)**  
> **Date**: 2026-12-13  
> **Scope**: Backend (`backend/src/routes/expenses.ts`, `backend/src/routes/groups.ts`) + Frontend (`frontend/src/lib/api.ts`, `LogTransferModal.tsx`, `CreateExpenseForm.tsx`, `GroupDetailView.tsx`, `ExpenseList.tsx`, `TagOverview.tsx`)  
> **Database Changes**: **None** (zero schema migrations or special DB columns/flags)

---

## Table of Contents

1. [Overview & Requirements](#1-overview--requirements)
2. [Why Backend Changes Are Required (Zero DB Migration)](#2-why-backend-changes-are-required-zero-db-migration)
3. [Data Model & Zero-Marker Identification Rule](#3-data-model--zero-marker-identification-rule)
4. [Backend Specification](#4-backend-specification)
5. [Frontend UI & Component Specification](#5-frontend-ui--component-specification)
6. [Files Changed Summary](#6-files-changed-summary)
7. [Test & Verification Plan](#7-test--verification-plan)

---

## 1. Overview & Requirements

Add a **"Log A Transfer"** quick-action entry to both the **Activity** and **Group** expense dropdown menus, allowing a user (`userA`) to record a direct 1-to-1 transfer/payment to another user (`userB`) without filling out a full multi-person split form.

### Functional Requirements
1. **Menu Entry**: Add `[ ⇄ LOG A TRANSFER ]` (`Log a Transfer` in Material You mode) inside the `[ + NEW EXPENSE ]` dropdown in:
   * **Activity Tab** ([`CreateExpenseForm.tsx`](file:///D:/projects/split_ws/frontend/src/components/CreateExpenseForm.tsx))
   * **Group Detail View** ([`GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx))
2. **Focused Popup Modal**:
   * Opens a modal similar in style to the single-expense modal, scoped to **selecting 1 friend** (in Activity) or **1 group member** (in Group Detail), plus entering the **amount** (and an optional title/note defaulting to `"Transfer to <Recipient>"`).
3. **Expense & Split Semantics**:
   * Logged as a standard `Expenses` row paid by `userA` (current logged-in user), shared between `userA` and `userB`:
     * `userA` split: `₹0.00` (`is_paid = 1`)
     * `userB` split: full `amount` (`is_paid = 0`)
   * If triggered inside a group, `groupId` is attached automatically (and `userB` is restricted to members of that group).
4. **No Special Database Marker**:
   * No new column, enum, tag, or `type` field in `Expenses` or `ExpenseSplits`.
   * The UI identifies transfers purely from the split structure: **2 users involved, one user's share is `0`, and the other user's share equals the full expense `amount`.**

---

## 2. Why Backend Changes Are Required (Zero DB Migration)

An audit of the current API revealed two blockers in the existing backend that prevent a purely frontend-only implementation:

1. **`POST /api/expenses` rejects `0`-amount splits** ([`expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts#L14-L17)):
   * `splitSchema` currently defines `amountOwed: z.number().positive().max(10_000_000)`.
   * `.positive()` strictly requires `> 0`, so sending `userA`'s `0` split row returns `400 Bad Request`.
2. **Collapsed expense lists do not receive `splits`** ([`expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts#L313-L363), [`groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts#L340-L398)):
   * Both `GET /api/expenses` and `GET /api/groups/:id` return expense headers and `tags`, **but omit `splits`**.
   * Without `splits` in list responses, [`ExpenseList.tsx`](file:///D:/projects/split_ws/frontend/src/components/ExpenseList.tsx) and [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx) cannot detect the 2-user (`0` + whole amount) signature until the user manually clicks `[ DETAILS ]` (`GET /api/expenses/:id`).

Both issues are solved cleanly with small backend updates and **zero database schema changes**.

---

## 3. Data Model & Zero-Marker Identification Rule

### 3.1 Saved Records (Standard Tables Only)

For a transfer of `₹500.00` from `userA` (payer) to `userB` (recipient):

* **`Expenses`**:
  * `payer_id = userA.id`, `created_by = userA.id`, `amount = 500`, `name = "Transfer to <userB.name>"` (or custom note), `group_id = groupId || null`
* **`ExpenseSplits`**:
  * Row 1: `user_id = userA.id`, `amount_owed = 0`, `is_paid = 1`
  * Row 2: `user_id = userB.id`, `amount_owed = 500`, `is_paid = 0`

### 3.2 Financial & Notification Impact
* **`userA` `Total Spent`**: Unchanged (`+₹0.00`, because `Total Spent` sums `ExpenseSplits.amount_owed` for `userA`).
* **`userA` `You Are Owed` / `Net Balance`**: Increases by `+₹500.00`.
* **`userB` `You Owe`**: Increases by `₹500.00`.
* **Email Notification**: `notifyExpenseAdded` ([`email-notifications.ts`](file:///D:/projects/split_ws/backend/src/utils/email-notifications.ts#L51-L53)) already filters `s.userId !== expense.payerId && s.amountOwed > 0`, so only `userB` is notified.
* **Note on `Total Group Spend`**: When logged inside a group, `Total Group Spend` (`SUM(Expenses.amount)`) includes the transfer amount because it is stored as a normal `Expenses` row.

### 3.3 UI Detection Helper (No DB Flag)

Define a pure frontend helper (e.g. in `frontend/src/lib/api.ts` or a shared expense utility):

```ts
export function isTransferExpense(expense: Expense): boolean {
  if (!expense.splits || expense.splits.length !== 2 || expense.amount <= 0) {
    return false;
  }
  const zeroSplits = expense.splits.filter(
    (s) => Math.abs(s.amount_owed) < 0.005,
  );
  const fullSplits = expense.splits.filter(
    (s) => Math.abs(s.amount_owed - expense.amount) < 0.01,
  );
  return zeroSplits.length === 1 && fullSplits.length === 1;
}
```

* Works identically whether inspecting a collapsed item in `ExpenseList`, an item in `TagOverview`, or an expanded `GET /api/expenses/:id` response.
* Also naturally recognizes any manually created custom split where 2 users are involved and one person's share is `0` while the other's is the full bill!

---

## 4. Backend Specification

### 4.1 `POST /api/expenses` (`backend/src/routes/expenses.ts`)

1. **Allow `0` in `splitSchema`**:
   ```ts
   const splitSchema = z.object({
     userId: z.string().min(1, "User ID is required"),
     amountOwed: z.number().nonnegative().max(10_000_000, "Amount too large"),
   });
   ```
2. **Guard Against Duplicate Users or All-Zero Splits**:
   * Validate `new Set(splits.map((s) => s.userId)).size === splits.length` (return `400` `"Duplicate user in splits"` if duplicated).
   * Keep `amount: z.number().positive()` and `Math.abs(splitSum - amount) <= 0.01`, which inherently guarantees at least one split has `amountOwed > 0`.
3. **Auto-Settle `0`-Amount Splits**:
   * Update `isPaid` assignment on insert:
     ```ts
     const isPaid =
       split.userId === effectivePayerId || split.amountOwed === 0 ? 1 : 0;
     ```
   * Ensures a `0` split is always `is_paid = 1` and never blocks deletion or triggers settlement prompts.

### 4.2 Include `splits` in `GET /api/expenses` (`backend/src/routes/expenses.ts`)

In `GET /api/expenses` (lines 309–363), batch-fetch `ExpenseSplits` alongside `tags` when `rows.length > 0`:

```sql
SELECT s.id, s.expense_id, s.user_id, s.amount_owed, s.is_paid, s.settlement_requested,
       u.name AS user_name
FROM ExpenseSplits s
JOIN Users u ON s.user_id = u.id
WHERE s.expense_id IN (${placeholders})
```

* Group into `splitsByExpense[sr.expense_id]` and attach `row.splits = splitsByExpense[row.id] || []`.
* Matches the `ExpenseSplit[]` shape already declared on [`Expense`](file:///D:/projects/split_ws/frontend/src/lib/api.ts#L177-L199).

### 4.3 Include `splits` in `GET /api/groups/:id` (`backend/src/routes/groups.ts`)

In `GET /api/groups/:id` (lines 354–386), perform the exact same batch query for `ExpenseSplits` across the returned group expense IDs and attach `row.splits = splitsByExpense[row.id] || []`.

---

## 5. Frontend UI & Component Specification

### 5.1 Dropdown Menu Updates

Add `[ ⇄ LOG A TRANSFER ]` (`formatLabel("[ ⇄ LOG A TRANSFER ]", theme)` with `ArrowLeftRight` icon from `lucide-react`) to the `[ + NEW EXPENSE ]` dropdown menu in both:

1. **Activity Tab** ([`CreateExpenseForm.tsx`](file:///D:/projects/split_ws/frontend/src/components/CreateExpenseForm.tsx#L542-L625)):
   * Menu order:
     1. `[ + SINGLE EXPENSE ]`
     2. `[ ⇄ LOG A TRANSFER ]`
     3. `[ SCAN BILL / RECEIPT ]`
     4. `[ VOICE EXPENSE ]`
     5. `[ BULK UPLOAD (CSV) ]` *(in Group UI)*
2. **Group Detail View** ([`GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx#L421-L483)):
   * Same menu placement right below `[ + SINGLE EXPENSE ]`.
   * Opens `<LogTransferModal />` scoped to `groupId` and `group.members.filter(m => m.id !== currentUser.id)`.

*(Optional refactor: extract the shared split-button dropdown menu if helpful, or keep both menus aligned.)*

### 5.2 `LogTransferModal.tsx`

Create `frontend/src/components/LogTransferModal.tsx` using [`Modal.tsx`](file:///D:/projects/split_ws/frontend/src/components/Modal.tsx):

* **Props**:
  ```ts
  interface Props {
    open: boolean;
    onClose: () => void;
    onCreated: () => void;
    currentUser: User;
    /** Friends (Activity mode) or non-self group members (Group mode) */
    recipients: Friend[];
    groupId?: string;
    groupName?: string;
  }
  ```
* **Form Fields**:
  1. **Recipient (`userB`) — Single-Select Picker**:
     * Search input (`Filter friend...` / `Filter member...`) + clickable single-select list (`recipients`).
     * Selecting one user highlights that row (`split-row-selected`) and replaces any prior selection (strictly 1 recipient).
     * If `recipients.length === 0`: show tactical notice (`No friends available to transfer to.` / `Add at least one member to this group first.`) and disable submit.
  2. **Amount (`₹`)**:
     * Required numeric input (`type="number"`, `step="0.01"`, `min="0.01"`, `placeholder="0.00"`).
  3. **Note / Title *(Optional)***:
     * Optional single-line text input (`placeholder="Optional note (defaults to Transfer to <Name>)"`).
     * If left blank on submit, frontend automatically sends `name: \`Transfer to ${selectedRecipient.name}\`` to satisfy `POST /api/expenses`'s required `name` field.
  4. **Transfer Preview Box**:
     * Compact tactical callout showing:
       * `PAYER: YOU (₹0.00 SHARE)`
       * `RECIPIENT: <selectedRecipient.name> (₹<amount> OWED)`
       * If `groupName`: non-bracketed `groupName` pill.
* **Submit Handler**:
  * Calls `createExpense({ amount: totalAmount, name: effectiveName, payerId: currentUser.id, groupId, splits: [{ userId: currentUser.id, amountOwed: 0 }, { userId: selectedRecipient.id, amountOwed: totalAmount }] })`.
  * Resets form, closes modal, and calls `onCreated()` (refreshing `Dashboard`, `FriendsOverview`, `ExpenseList` / `GroupDetailView`).

### 5.3 UI Identification Badges (`ExpenseList.tsx` & `TagOverview.tsx`)

* When `isTransferExpense(expense)` returns `true`:
  * Render a clean, **non-bracketed** badge (e.g. `TRANSFER` with `ArrowLeftRight` icon in `badge-tactical` / subtle accent style) next to the expense title on collapsed cards in [`ExpenseList.tsx`](file:///D:/projects/split_ws/frontend/src/components/ExpenseList.tsx#L164-L176) and [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx).
  * In `ExpenseList`'s expanded splits table, `userA` displays `₹0.00` (`✓ SETTLED`) and `userB` displays `₹<amount>` with standard settlement controls (`[ REQUEST SETTLE ]` / `[ APPROVE SETTLE ]`).

---

## 6. Files Changed Summary

*(Specification only — no code changes applied yet)*

| File | Action | Purpose |
| :--- | :--- | :--- |
| [`backend/src/routes/expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts) | **Modify** | Change `splitSchema.amountOwed` to `.nonnegative()`, reject duplicate split userIds, mark `amountOwed === 0` as `is_paid = 1`, and batch-fetch `splits` in `GET /api/expenses`. |
| [`backend/src/routes/groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts) | **Modify** | Batch-fetch `splits` for `expenses` returned by `GET /api/groups/:id`. |
| [`frontend/src/lib/api.ts`](file:///D:/projects/split_ws/frontend/src/lib/api.ts) | **Modify** | Add `isTransferExpense(expense)` helper derived strictly from the 2-user (`0` + whole amount) split signature. |
| `frontend/src/components/LogTransferModal.tsx` | **New** | Focused 1-recipient + amount transfer modal calling `createExpense` with `0` + `amount` splits. |
| [`frontend/src/components/CreateExpenseForm.tsx`](file:///D:/projects/split_ws/frontend/src/components/CreateExpenseForm.tsx) | **Modify** | Add `[ ⇄ LOG A TRANSFER ]` to Activity dropdown and mount `<LogTransferModal />`. |
| [`frontend/src/components/GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx) | **Modify** | Add `[ ⇄ LOG A TRANSFER ]` to Group dropdown and mount `<LogTransferModal />` scoped to group members. |
| [`frontend/src/components/ExpenseList.tsx`](file:///D:/projects/split_ws/frontend/src/components/ExpenseList.tsx) | **Modify** | Display non-bracketed `TRANSFER` indicator on collapsed & expanded cards when `isTransferExpense(expense)` is true. |
| [`frontend/src/components/TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx) | **Modify** | Display `TRANSFER` indicator if `isTransferExpense(expense)` is true. |

---

## 7. Test & Verification Plan

| # | Test Case | Expected Result |
| :- | :--- | :--- |
| 1 | **Create Transfer from Activity Tab** | Open `[ + NEW EXPENSE ]` $\rightarrow$ `[ ⇄ LOG A TRANSFER ]`, pick 1 friend (`userB`), enter `₹500`. `POST /api/expenses` returns `201` with 2 splits (`userA: 0`, `userB: 500`). |
| 2 | **Create Transfer from Group Detail** | Open Group `[ + NEW EXPENSE ]` $\rightarrow$ `[ ⇄ LOG A TRANSFER ]`, recipient list shows only non-self group members; created expense attaches `groupId` and updates group `You Lent` / `Net Balance`. |
| 3 | **Dashboard & Balance Math** | `userA`'s `Total Spent` does **not** increase (`+0`); `You Are Owed` and `Net Balance` increase by `+₹500`. `userB`'s `You Owe` increases by `₹500`. |
| 4 | **Collapsed & Expanded UI Identification** | Both `ExpenseList` (collapsed card) and `[ DETAILS ]` detect the transfer via `isTransferExpense` (`2` splits: `0` + full amount) with **no** special DB flag. |
| 5 | **Settlement & Deletion Lifecycle** | `userB` can `[ REQUEST SETTLE ]`, `userA` can `[ APPROVE SETTLE ]`, and deletion checks behave identically to normal expenses (`0`-split `is_paid = 1` on `userA` does not block deletion before `userB` settles). |
| 6 | **Validation Guards** | `0` total amount rejected (`400`); duplicate `userId` in splits rejected (`400`); non-member in group rejected (`400`); `CreateExpenseForm` regular split behavior unchanged. |
