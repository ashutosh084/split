# Activity Expense Group Selection, Group Assignment & Creator Tracking

> **Status**: Implemented  
> **Date**: 2026-11-29  
> **Scope**: Database Migration (`backend/migrations/008_expense_created_by.sql`), Backend (`expenses.ts`, `groups.ts`, `external.ts`), Frontend (`api.ts`, `page.tsx`, `CreateExpenseForm.tsx`, `ExpenseList.tsx`)  
> **Target**: Allow selecting a group when creating an expense in Activity, assigning existing standalone expenses to eligible groups, and tracking `created_by` while preserving admin delete permissions.

---

## Table of Contents

1. [Overview & Objectives](#1-overview--objectives)
2. [Database Migration (`008_expense_created_by.sql`)](#2-database-migration)
3. [Backend Specification](#3-backend-specification)
4. [Frontend Specification (Tactical UI)](#4-frontend-specification-tactical-ui)
5. [Challenges & Open Questions](#5-challenges--open-questions)
6. [Files to Modify Summary](#6-files-to-modify-summary)

---

## 1. Overview & Objectives

Currently, expenses created from the **Activity** tab (`page.tsx` → `CreateExpenseForm`) have no group selector, and existing standalone expenses in `ExpenseList` can only be deleted—not assigned to a group after creation. Additionally, the `Expenses` table only stores `payer_id`, not `created_by`, even though a user can log an expense with another friend selected as the payer.

### Objectives
1. **Group Selection in Activity Expense Form**:
   - Add an optional Group dropdown to `CreateExpenseForm` when opened from the Activity section.
   - Dynamically filter the Group dropdown so it **only shows groups whose members are a superset of the participants currently in the expense** (`payerId` + all `splits[].userId`), avoiding any pruning of already-added participants.
   - When a group is selected, restrict selectable friends in `SplitsEditor` to members of that group so the superset invariant is preserved.
2. **Assign Existing Standalone Expense to a Group (One-Way)**:
   - Allow assigning an existing **standalone** (`group_id IS NULL`) expense to a group from `ExpenseList`. Once an expense belongs to a group, it **cannot** be reassigned or unassigned.
   - Enforce the **subset rule** on both frontend and backend: an expense can only be assigned to a group if **all participants in the expense** (the payer and every split user) are members of that group.
   - Allowed for the **creator** (`created_by`, with `payer_id` fallback for legacy rows) **and an admin** (`isAdmin === 1`).
   - Send email notifications to group/expense participants when assigned.
3. **Creator Tracking (`created_by`) with Admin Delete Preserved**:
   - Track the actual creator (`created_by`) on `Expenses` separately from `payer_id`.
   - Allow deletion by the **creator** (`created_by`, with `payer_id` fallback for legacy rows) **or an admin** (`isAdmin === 1`), preserving existing admin override capability.

---

## 2. Database Migration

Create a new sequential migration file: `backend/migrations/008_expense_created_by.sql` (do not edit `001`–`007`).

```sql
-- Track the user who created the expense (distinct from payer_id)
ALTER TABLE Expenses ADD COLUMN created_by TEXT REFERENCES Users(id);

-- Backfill historical expenses where creator was not recorded
UPDATE Expenses SET created_by = payer_id WHERE created_by IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_created_by ON Expenses(created_by);
```

---

## 3. Backend Specification

### 3.1 `POST /api/expenses` (`backend/src/routes/expenses.ts`)
- Set `created_by = currentUser.userId` when inserting into `Expenses`.
- If `groupId` is provided:
  1. Verify the group exists and `currentUser.userId` is in `GroupMembers`.
  2. Verify `effectivePayerId` and every `split.userId` are members of `groupId`. Return `400` if any participant is not a member.

### 3.2 `POST /api/external/expenses` (`backend/src/routes/external.ts`)
- Include `created_by` in the `INSERT INTO Expenses` statement so third-party created expenses also populate `created_by`.

### 3.3 `DELETE /api/expenses/:id` (`backend/src/routes/expenses.ts`)
- Select `id, payer_id, created_by, name, amount` from `Expenses`.
- Authorization check:
  - `const creatorId = expense.created_by || expense.payer_id;`
  - `const isCreator = creatorId === currentUser.userId;`
  - `const isAdmin = currentUser.isAdmin === 1;`
  - Allow if `isCreator || isAdmin` (preserving admin delete capability, including `?force=true` for settled splits).

### 3.4 `PATCH /api/expenses/:id/group` (`backend/src/routes/expenses.ts`)
- **Payload**: `{ groupId: string }` (validated with Zod).
- **Checks**:
  1. Expense exists (`404` if not).
  2. **One-way assignment only**: Expense must be standalone (`expense.group_id === null`). If it already belongs to a group, return `400` (`"Expense is already assigned to a group and cannot be reassigned"`).
  3. **Authorization**: Caller must be the creator or an admin: `(expense.created_by || expense.payer_id) === currentUser.userId || currentUser.isAdmin === 1` (`403` otherwise).
  4. Caller (or target group membership): verify `groupId` exists (`404` if not), and if caller is not admin, verify caller is a member of `groupId` (`403` if not).
  5. **Subset Rule**: Collect all unique participant IDs $P(e) = \{ \text{expense.payer\_id} \} \cup \{ s.\text{user\_id} \mid s \in \text{ExpenseSplits} \}$. Query `GroupMembers` for `groupId` and verify every ID in $P(e)$ is a member. If any participant is missing, return `400` (`"All expense participants must be members of the selected group"`).
- **Mutation**: `UPDATE Expenses SET group_id = ? WHERE id = ?`.
- **Notification**: Dispatch email notification (via `c.executionCtx.waitUntil` / `email-notifications.ts`) informing participants that the expense has been assigned to the group.
- Group insights and balances in `groups.ts` are computed dynamically via `Expenses.group_id`, so no balance table updates are needed.

### 3.5 Read Endpoints
- **`GET /api/expenses` & `GET /api/expenses/:id`** (`expenses.ts`):
  - `LEFT JOIN Groups g ON e.group_id = g.id`
  - Return `e.created_by`, `e.group_id`, `g.name as group_name`.
- **`GET /api/groups`** (`groups.ts`):
  - Batch-fetch `GroupMembers` for the returned groups and attach `memberIds: string[]` to each group object.
- **`GET /api/groups/:id`** (`groups.ts`):
  - Include `e.created_by, e.group_id` in the group's expense query.

---

## 4. Frontend Specification (Tactical UI)

All UI changes must strictly follow the tactical retro-monochrome design system (`tac-*` palette, `"Share Tech Mono"`, uppercase tracking, bracketed labels `[ ACTION ]`, `input-tactical`, `btn-tactical-*`, `badge-tactical-*`).

### 4.1 API Client & State (`frontend/src/lib/api.ts`, `frontend/src/app/page.tsx`)
- Extend `Expense` interface with `created_by?: string | null`, `group_id?: string | null`, `group_name?: string | null`.
- Extend `Group` interface with `memberIds?: string[]`.
- Add `assignExpenseToGroup(expenseId: string, groupId: string)` calling `PATCH /api/expenses/${expenseId}/group`.
- In `page.tsx`: load `groups` when `activeTab === "activity"` (or in `loadDashboardData` / `refreshData`) and pass `groups` to both `CreateExpenseForm` and `ExpenseList`.

### 4.2 `CreateExpenseForm` (`frontend/src/components/CreateExpenseForm.tsx`)
- Accept optional `groups?: Group[]`.
- When `groupId` prop is **not** locked by a parent (i.e., Activity tab):
  - Compute **eligible groups** dynamically: `groups.filter(g => currentParticipantIds.every(uid => g.memberIds?.includes(uid)))`, where `currentParticipantIds` is the set of `payerId` and all `splits[].userId` currently in the form.
  - Render a `Group (optional)` `<select className="input-tactical">` dropdown (styled consistently with the friends/payer selector) defaulting to `[ NO GROUP — STANDALONE ]` and listing only the eligible superset groups. Because only superset groups are shown, already-added friends never need to be pruned.
  - When a group is selected (`selectedGroupId !== ""`):
    - Fetch `getGroup(selectedGroupId)` to obtain full member details (name, email) for all group members.
    - Pass the group's members (excluding `currentUser.id`) as `friends` to `SplitsEditor`, limiting any further friend selection to members of that group.
  - When reset to standalone (`""`), restore the full `friends` list.
- Pass `selectedGroupId || undefined` in `createExpense({ ..., groupId })`.

### 4.3 `ExpenseList` (`frontend/src/components/ExpenseList.tsx`)
- Accept optional `groups?: Group[]`.
- Display a `[ GROUP: <group_name> ]` badge on expenses that have `group_id`.
- **Delete button**: Show `[ DELETE EXPENSE ]` when `(detail.created_by ?? detail.payer_id) === currentUserId || isAdmin`.
- **Assign to Group** (one-way, only for standalone expenses where `!detail.group_id` and `(detail.created_by ?? detail.payer_id) === currentUserId || isAdmin`):
  - Compute eligible groups: `groups.filter(g => participantIds.every(uid => g.memberIds?.includes(uid)))`, where `participantIds` includes `detail.payer_id` and all `detail.splits[].user_id`.
  - Render a tactical `<select className="input-tactical">` of eligible groups + `[ ASSIGN TO GROUP ]` button (or `[ NO ELIGIBLE GROUPS — ALL PARTICIPANTS MUST BE MEMBERS ]` if none match).
  - Once assigned, `group_id` is set and the assignment control is no longer shown (no reassignment).
  - On success, refresh the expanded expense detail and invoke `onSettled()`.

---

## 5. Challenges & Decisions

### Technical Challenges
1. **Group Members vs. Direct Friends**: A group can contain members who are not direct friends of the current user. Filtering `friends` by `memberIds` alone would hide non-friend group members; fetching `getGroup(selectedGroupId)` ensures all group members are selectable in `SplitsEditor` (consistent with `GroupDetailView`).
2. **Voice / Bill Scan Flow in Activity**: `VoiceExpenseModal` runs *before* the expense form modal opens and uses all `friends` as candidates. Because the Group dropdown only lists groups that are a superset of the pre-filled participants, incompatible groups are automatically excluded without losing voice-parsed participants.
3. **Legacy Data Backfill**: Historical rows in `Expenses` have no `created_by`. Backfilling `created_by = payer_id` means for past expenses logged on behalf of another payer, the payer is treated as the creator.

### Resolved Decisions
1. **Superset Group Dropdown (No Pruning)**: In Activity `CreateExpenseForm`, the Group dropdown only lists groups whose members are a superset of the participants already added to the expense, eliminating any need to prune participants. Selecting a group then limits further friend selection to that group's members.
2. **Assignment & Delete Authorization**: Both the **creator** (`created_by`, with `payer_id` fallback) and **admin** (`isAdmin`) can delete an expense or assign a standalone expense to an eligible group.
3. **One-Way Assignment**: Only standalone expenses (`group_id IS NULL`) can be assigned to a group; once assigned, reassignment/unassignment is not allowed.
4. **Email Notifications**: Assigning an existing standalone expense to a group sends email notifications to participants.

---

## 6. Files to Modify Summary

| File | Change |
| :--- | :--- |
| `backend/migrations/008_expense_created_by.sql` | New migration adding `created_by` + backfill |
| `backend/src/routes/expenses.ts` | Save `created_by`, validate `groupId` members, add `PATCH /:id/group`, return `created_by`/`group_id`/`group_name` |
| `backend/src/routes/external.ts` | Populate `created_by` on external expense creation |
| `backend/src/routes/groups.ts` | Include `memberIds` in `GET /api/groups` and `created_by`/`group_id` in `GET /api/groups/:id` |
| `frontend/src/lib/api.ts` | Update `Expense`/`Group` types, add `assignExpenseToGroup` |
| `frontend/src/app/page.tsx` | Load `groups` for Activity tab and pass to `CreateExpenseForm` & `ExpenseList` |
| `frontend/src/components/CreateExpenseForm.tsx` | Add optional Group selector and restrict `SplitsEditor` friends to group members |
| `frontend/src/components/ExpenseList.tsx` | Show group badge, `[ ASSIGN TO GROUP ]` with subset-filtered groups, and `(created_by \|\| payer_id)` / admin delete check |
