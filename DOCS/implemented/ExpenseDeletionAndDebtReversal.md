# Expense Deletion & Automatic Debt Reversal Specification

> **Status**: Ready for Implementation  
> **Date**: 2026-10-14  
> **Scope**: Backend (`backend/src/routes/expenses.ts`) + Frontend API (`frontend/src/lib/api.ts`) + UI (`frontend/src/components/ExpenseList.tsx`)  
> **Target Operation**: Safe deletion of expenses by their creator/payer with automatic ledger reversion and tactical confirmation.

---

## Table of Contents

1. [Overview & Objectives](#1-overview--objectives)
2. [Architectural Context: Dynamic Balance Computation](#2-architectural-context-dynamic-balance-computation)
3. [Authorization & Security Rules](#3-authorization--security-rules)
4. [Settled Splits & Edge Case Handling](#4-settled-splits--edge-case-handling)
5. [Backend Implementation Details](#5-backend-implementation-details)
6. [Frontend API & Tactical UI Design](#6-frontend-api--tactical-ui-design)
7. [Email Notifications (Optional / Defensible)](#7-email-notifications)
8. [Comprehensive Test Plan](#8-comprehensive-test-plan)
9. [Files Changed Summary](#9-files-changed-summary)

---

## 1. Overview & Objectives

In the current implementation of Split, expenses can be created, itemized, scanned via Gemini AI, and settled. However, there is no mechanism to delete an expense if:
- It was created by mistake (duplicate entry, incorrect amount, wrong group/friends selected).
- An outing/event was canceled or refunded outside the app.

This specification details the end-to-end design for allowing the **expense creator/payer (or an admin)** to permanently delete an expense. Deleting the expense must **immediately revert all associated debts, borrowings, and lendings** across all affected users without leaving orphaned records or inconsistent balances.

---

## 2. Architectural Context: Dynamic Balance Computation

### 2.1 Why Reversion Is Automatic in Split
A major architectural advantage of Split's design is that **balances are not stored as static numbers in a cached balance table**. Instead, every metric displayed across the app is computed dynamically on demand:

```mermaid
flowchart LR
    A["DELETE /api/expenses/:id"] --> B["D1 Batch Deletion"]
    B --> C["ExpenseTags Deleted"]
    B --> D["ExpenseSplits Deleted"]
    B --> E["Expenses Deleted"]
    D --> F["Dynamic Aggregations Live Reversion"]
    F --> G["Dashboard iOwe / othersOweMe"]
    F --> H["Group lent / borrowed"]
    F --> I["Tag Spending Breakdowns"]
```

1. **Dashboard (`/api/users/me/dashboard`)**:
   - `iOwe` is calculated as `SUM(s.amount_owed)` from `ExpenseSplits` where `is_paid = 0` and `e.payer_id != currentUserId`.
   - `othersOweMe` is calculated as `SUM(s.amount_owed)` where `is_paid = 0` and `e.payer_id = currentUserId` (excluding the payer's own split).
   - `netBalance` is dynamically derived as `othersOweMe - iOwe`.
2. **Group Insights (`/api/groups/:id`)**:
   - `lent`, `borrowed`, and member expenditures are computed directly from the group's active `ExpenseSplits`.
3. **Tag Analytics (`/api/users/me/tags`)**:
   - Aggregated directly from `ExpenseTags` joined with `ExpenseSplits`.

> [!NOTE]
> Because there are no static balance columns or balance cache tables to manually recalculate or decrement, **deleting the expense and its splits from SQLite naturally and mathematically reverts all owed amounts to zero with 100% consistency**.

---

## 3. Authorization & Security Rules

### 3.1 Permission Matrix

| Role / User | Condition | Allowed to Delete? | HTTP Response if Blocked |
| :--- | :--- | :---: | :---: |
| **Creator / Payer** | `expense.payer_id === currentUser.userId` | **YES** | N/A |
| **Administrator** | `currentUser.isAdmin === 1` | **YES** | N/A |
| **Debtor / Participant** | Split assigned, but not payer | **NO** | `403 Forbidden` |
| **Unrelated User** | Not involved in expense | **NO** | `403 Forbidden` |
| **Unauthenticated** | No valid session / JWT | **NO** | `401 Unauthorized` |
| **Non-Existent ID** | Expense ID not in database | **NO** | `404 Not Found` |

### 3.2 Authorization Logic
```typescript
const expense = await db
  .prepare("SELECT id, payer_id, name, amount FROM Expenses WHERE id = ?")
  .bind(expenseId)
  .first<{ id: string; payer_id: string; name: string; amount: number }>();

if (!expense) {
  return c.json({ error: "Expense not found" }, 404);
}

const isOwner = expense.payer_id === currentUser.userId;
const isAdmin = currentUser.isAdmin === 1;

if (!isOwner && !isAdmin) {
  return c.json(
    { error: "Only the user who created/paid for this expense (or an admin) can delete it" },
    403
  );
}
```

---

## 4. Settled Splits & Edge Case Handling

### 4.1 The Settled Splits Conundrum
When an expense is created, the payer's own split is marked `is_paid = 1`, and all other participants have `is_paid = 0`. Over time, participants may settle their share (marked `is_paid = 1`).

If a debtor has **already paid and settled** their split:
- **Scenario A (Strict / Safe — Recommended)**:
  - If any participant other than the payer has `is_paid = 1`, deletion is **blocked**.
  - **Rationale**: Real money or external settlements may have already changed hands. Deleting the expense would erase the ledger record that the debtor paid.
  - **Error Response**:
    ```json
    {
      "error": "Cannot delete expense: one or more participants have already settled their share. Settle reversals must be coordinated manually."
    }
    ```
- **Scenario B (Permissive with Confirmation Override)**:
  - Allow the payer to delete the expense regardless, but require explicit query parameter confirmation (e.g. `?force=true`).
  - **Admin Override**: System administrators can always pass `?force=true` to delete corrupted or test expenses.

> [!TIP]
> **Recommended Approach**: Implement Scenario A as the default check (protects users from accidental ledger corruption), and allow Administrators to supply `?force=true` when deleting for cleanup.

### 4.2 Pending Settlement Requests (`settlement_requested = 1`)
If a participant has clicked `[ SETTLE UP ]` and is awaiting payer approval:
- Deleting the expense safely removes the pending request with no orphan records, as the split row is deleted.

### 4.3 Group vs Individual Expenses
- If `expense.group_id` is populated: Deleting the expense updates the group's total spending and balances immediately on the next fetch.
- If `expense.group_id` is `null`: Only the direct bilateral participant balances are affected.

---

## 5. Backend Implementation Details

### 5.1 Route Definition
- **Method**: `DELETE`
- **Path**: `/api/expenses/:id`
- **Middleware**: `authRequired`

### 5.2 Complete Route Implementation (for `backend/src/routes/expenses.ts`)

```typescript
/**
 * DELETE /api/expenses/:id
 * Deletes an expense and its associated splits and tags.
 * Only the creator/payer or an admin can delete an expense.
 * By default, prevents deletion if any non-payer split is already settled (is_paid = 1),
 * unless ?force=true is supplied by an admin.
 */
expenseRoutes.delete("/:id", async (c) => {
  const expenseId = c.req.param("id");
  const force = c.req.query("force") === "true";
  const currentUser = c.get("user");
  const db = c.env.DB;

  // 1. Fetch the expense
  const expense = await db
    .prepare("SELECT id, payer_id, name, amount FROM Expenses WHERE id = ?")
    .bind(expenseId)
    .first<{ id: string; payer_id: string; name: string; amount: number }>();

  if (!expense) {
    return c.json({ error: "Expense not found" }, 404);
  }

  const isOwner = expense.payer_id === currentUser.userId;
  const isAdmin = currentUser.isAdmin === 1;

  // 2. Authorization check
  if (!isOwner && !isAdmin) {
    return c.json(
      { error: "Only the user who created/paid for this expense (or an admin) can delete it" },
      403,
    );
  }

  // 3. Check for already settled splits (excluding payer's own split)
  const settledSplits = await db
    .prepare(
      `SELECT COUNT(*) as count 
       FROM ExpenseSplits 
       WHERE expense_id = ? AND user_id != ? AND is_paid = 1`,
    )
    .bind(expenseId, expense.payer_id)
    .first<{ count: number }>();

  if ((settledSplits?.count ?? 0) > 0 && !(isAdmin && force)) {
    return c.json(
      {
        error:
          "Cannot delete expense: one or more participants have already settled their share. Contact an admin if this requires a manual reversal.",
      },
      400,
    );
  }

  // 4. Atomic batch deletion of child tables then parent table
  await db.batch([
    db.prepare("DELETE FROM ExpenseTags WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM ExpenseSplits WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM Expenses WHERE id = ?").bind(expenseId),
  ]);

  return c.json({
    message: "Expense deleted successfully",
    expenseId,
  });
});
```

---

## 6. Frontend API & Tactical UI Design

### 6.1 Frontend API Client (`frontend/src/lib/api.ts`)

```typescript
export async function deleteExpense(id: string, force?: boolean): Promise<{ message: string }> {
  const url = force ? `/api/expenses/${id}?force=true` : `/api/expenses/${id}`;
  return apiFetch<{ message: string }>(url, {
    method: "DELETE",
  });
}
```

### 6.2 UI Placement in `ExpenseList.tsx`
The delete action belongs in the **expanded detail view** of each expense card in [`frontend/src/components/ExpenseList.tsx`](file:///D:/projects/split_ws/frontend/src/components/ExpenseList.tsx).

#### Tactical Design Language Specifications:
- **Button Styling**: Strict compliance with the tactical palette:
  - Standard action: `.btn-tactical-danger` (`bg-red-950/40 text-red-400 border border-red-800/60 hover:bg-red-900/60 uppercase font-mono`)
  - Label: `[ DELETE EXPENSE ]`
- **Two-Step Confirmation Guard**:
  To eliminate accidental data loss, clicking `[ DELETE EXPENSE ]` toggles an inline tactical confirmation block:
  ```text
  ┌────────────────────────────────────────────────────────┐
  │ [ CONFIRM PERMANENT DELETION ]                         │
  │ This will revert all owed balances for all members.    │
  │ [ YES, DELETE ]                 [ CANCEL ]             │
  └────────────────────────────────────────────────────────┘
  ```
- **Feedback & Re-render**:
  - During deletion: Show `[ DELETING... ]` with button disabled.
  - On error: Display a red alert banner (`alert-tactical-error`) inside the card.
  - On success: Call `onSettled()`, which triggers `refreshData()` in `page.tsx` and reloads `Dashboard` + `ExpenseList` immediately without a page refresh.

```tsx
// Inside ExpenseList.tsx expanded detail footer:
{canDelete && (
  <div className="mt-4 pt-4 border-t border-tac-border flex flex-wrap items-center justify-between gap-2">
    {!confirmDeleteId ? (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setConfirmDeleteId(expense.id);
        }}
        className="btn-tactical-danger text-[10px] py-1 px-3"
      >
        [ DELETE EXPENSE ]
      </button>
    ) : (
      <div className="flex items-center gap-2 bg-red-950/30 border border-red-900/50 p-2">
        <span className="text-[11px] text-red-300 font-mono">
          PERMANENTLY DELETE & REVERT BALANCES?
        </span>
        <button
          type="button"
          disabled={deletingId === expense.id}
          onClick={(e) => {
            e.stopPropagation();
            handleDelete(expense.id);
          }}
          className="btn-tactical-danger text-[10px] py-0.5 px-2 font-bold"
        >
          {deletingId === expense.id ? "[ ... ]" : "[ YES, DELETE ]"}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDeleteId(null);
          }}
          className="btn-tactical-ghost text-[10px] py-0.5 px-2"
        >
          [ CANCEL ]
        </button>
      </div>
    )}
  </div>
)}
```

---

## 7. Email Notifications

Optionally, when an expense is deleted, participants who had an active debt on that expense can receive an email notification informing them that the expense was removed by the payer.

- Helper: `notifyExpenseDeleted(db, env, expenseDetails, participants)`
- In `backend/src/utils/email-notifications.ts`, format a clean tactical notification:
  - Subject: `[SPLIT] Expense Deleted: <Expense Name>`
  - Body: *"The expense '<Name>' (₹<Amount>) recorded by <Payer> has been deleted. Your owed balance of ₹<Amount> has been reverted to zero."*
- Execution is dispatched via `c.executionCtx.waitUntil(...)` to avoid delaying the HTTP response.

---

## 8. Comprehensive Test Plan

| Test ID | Scenario | Expected Result |
| :---: | :--- | :--- |
| **T-01** | Payer deletes unsettled expense with 3 splits. | Status `200 OK`. `Expenses`, `ExpenseSplits`, and `ExpenseTags` rows deleted. Dashboard `othersOweMe` and participants' `iOwe` decrease immediately. |
| **T-02** | Non-payer attempts `DELETE /api/expenses/:id`. | Status `403 Forbidden`. No rows modified. |
| **T-03** | Payer attempts to delete expense with 1 settled split (`is_paid = 1`). | Status `400 Bad Request` with error explaining settled share must be coordinated. Rows remain untouched. |
| **T-04** | Admin executes `DELETE /api/expenses/:id?force=true` on expense with settled split. | Status `200 OK`. Successfully deleted via admin override. |
| **T-05** | Request to delete non-existent ID `00000000-0000...`. | Status `404 Not Found`. |
| **T-06** | UI: Click `[ DELETE EXPENSE ]` then click `[ CANCEL ]`. | Card returns to normal expanded state; no network request fired. |
| **T-07** | UI: Click `[ DELETE EXPENSE ]`, confirm `[ YES, DELETE ]`. | Card displays loading state, card disappears upon completion, and header summary balances update instantly. |
| **T-08** | Group expense deletion. | Group net balance, lent, and borrowed numbers update accurately in `GroupDetailView`. |

---

## 9. Files Changed Summary

| File | Type | Changes |
| :--- | :--- | :--- |
| [`backend/src/routes/expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts) | Backend Route | Add `DELETE /:id` endpoint with payer/admin validation, settled splits check, and atomic D1 batch delete. |
| [`frontend/src/lib/api.ts`](file:///D:/projects/split_ws/frontend/src/lib/api.ts) | Frontend API | Add `deleteExpense(id: string, force?: boolean)` helper. |
| [`frontend/src/components/ExpenseList.tsx`](file:///D:/projects/split_ws/frontend/src/components/ExpenseList.tsx) | Frontend Component | Add inline tactical confirmation UI and call `deleteExpense` followed by `onSettled()`. |
| [`DOCS/ExpenseDeletionAndDebtReversal.md`](file:///D:/projects/split_ws/DOCS/ExpenseDeletionAndDebtReversal.md) | Documentation | Specification document (this file). |
