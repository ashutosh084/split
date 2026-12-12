# Technical Specification: Financial Tile Drill-Down & Constituent Expense Ledger

> **Status**: **Implemented**  
> **Date**: 2026-10-15  
> **Scope**: Backend (`backend/src/routes/users.ts`, `backend/src/routes/groups.ts`) + Frontend (`frontend/src/components/BalanceDrilldownModal.tsx`, `Dashboard.tsx`, `GroupDetailView.tsx`)  
> **Target Operation**: Interactive drill-down navigation from high-level financial stat tiles to counterparty user summaries and itemized constituent expenses.

---

## 1. Executive Summary & Flow

Currently, the **Overview Dashboard** (`Dashboard.tsx`) and **Group Details** (`GroupDetailView.tsx`) show high-level aggregated monetary metrics (e.g., *"You Owe: ₹1,000"*, *"You Are Owed: ₹1,200"*), but offer no way for the user to inspect **who** they owe, **who** owes them, or **which specific expenses** comprise those figures.

This specification details a **2-Tier Tactical Drill-Down Interface** powered by **new, dedicated backend APIs**:

```mermaid
flowchart TD
    A["Tier 0: Stat Tile Click<br/>- Dashboard: [ You Owe ], [ You Are Owed ], [ Net Balance ]<br/>- Group: [ You Borrowed ], [ You Lent ]"] -->|Opens Modal| B["Tier 1: Counterparts Breakdown<br/>Lists all counterpart users and their aggregated amounts"]
    B -->|Click on specific User (e.g. Rahul: ₹500)| C["Tier 2: Itemized Constituent Expenses<br/>Displays exact expenses shared with that user"]
    C -->|Click [ ← BACK TO USERS ]| B
    B -->|Click [ CLOSE ] or Backdrop / Esc| D["Return to Overview or Group View"]
```

1. **Tile Click**: Clicking any financial stat card opens a tactical modal initialized to that balance type.
2. **Tier 1 (User-Level Breakdown)**: Shows a clean list of counterpart users, their profile info, their aggregated share of the balance, and expense counts.
3. **Tier 2 (Expense-Level Breakdown)**: Clicking any counterpart displays the exact constituent expenses contributing to that bilateral balance, with itemized share amounts, group tags, and settlement triggers.

---

## 2. Tactical Design System & UI Rules

### 2.1 The Bracket Notation Rule `[ ACTION ]`
Per the Split design system:
- **Square Brackets `[ ... ]` are strictly reserved for clickable / interactive controls** (buttons, triggers, tab toggles, modal dismissals).
- **Non-clickable metadata and badges must NEVER use square brackets.**

### 2.2 Group Badges on Expenses
- If an expense belongs to a group (`groupId != null`):
  - Render the group name as a clean, non-bracketed tactical pill (e.g., `<span className="badge-tactical-green">Goa Trip 2026</span>`).
  - Do **NOT** prefix with `"G:"`.
  - Do **NOT** wrap in square brackets `[ ... ]`.
- If an expense is standalone (`groupId == null`):
  - Do **NOT** render any group badge or `"DIRECT"` tag. Keep it clean and unencumbered.

---

## 3. Dedicated Backend API Design

Rather than overloading existing list endpoints, we introduce **4 dedicated, lightweight REST endpoints** optimized for fast drill-down resolution.

### 3.1 Overview Drill-Down Endpoints

#### 1. Counterparty Breakdown: `GET /api/users/me/balances`
Returns the aggregated balances grouped by counterpart user.

- **Query Parameters**:
  - `type` *(required)*: `"i_owe"` | `"others_owe"` | `"all"`
- **Authentication**: JWT HTTP-only cookie (`authRequired`)
- **SQL Implementation**:
  ```sql
  -- When type = 'i_owe' (unpaid splits where current user owes others)
  SELECT 
    e.payer_id AS user_id,
    p.name AS user_name,
    p.username AS user_username,
    p.email AS user_email,
    ROUND(SUM(s.amount_owed), 2) AS total_amount,
    COUNT(DISTINCT e.id) AS expense_count
  FROM ExpenseSplits s
  JOIN Expenses e ON s.expense_id = e.id
  JOIN Users p ON e.payer_id = p.id
  WHERE s.user_id = ? 
    AND s.is_paid = 0 
    AND e.payer_id != ?
  GROUP BY e.payer_id
  ORDER BY total_amount DESC;

  -- When type = 'others_owe' (unpaid splits where others owe current user)
  SELECT 
    s.user_id AS user_id,
    u.name AS user_name,
    u.username AS user_username,
    u.email AS user_email,
    ROUND(SUM(s.amount_owed), 2) AS total_amount,
    COUNT(DISTINCT e.id) AS expense_count
  FROM ExpenseSplits s
  JOIN Expenses e ON s.expense_id = e.id
  JOIN Users u ON s.user_id = u.id
  WHERE e.payer_id = ? 
    AND s.is_paid = 0 
    AND s.user_id != ?
  GROUP BY s.user_id
  ORDER BY total_amount DESC;
  ```
- **Response Format**:
  ```json
  {
    "type": "i_owe",
    "total": 1000.00,
    "counterparts": [
      {
        "userId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "name": "Nitesh",
        "username": "nitesh",
        "email": "anaardana97@gmail.com",
        "totalAmount": 500.00,
        "expenseCount": 2
      },
      {
        "userId": "48ba6c30-e41b-4007-ac2e-a5894c69e82b",
        "name": "Ankita Singh",
        "username": "ankita",
        "email": "ankitas2899@gmail.com",
        "totalAmount": 500.00,
        "expenseCount": 1
      }
    ]
  }
  ```

---

#### 2. Constituent Expenses: `GET /api/users/me/balances/:counterpartId/expenses`
Returns the exact expenses between current user and counterpart that constitute the debt or credit.

- **Query Parameters**:
  - `type` *(required)*: `"i_owe"` | `"others_owe"`
- **SQL Implementation**:
  ```sql
  -- When type = 'i_owe'
  SELECT 
    e.id,
    e.name,
    e.description,
    e.amount AS total_expense_amount,
    e.created_at,
    e.payer_id,
    p.name AS payer_name,
    e.group_id,
    g.name AS group_name,
    s.id AS split_id,
    s.amount_owed AS my_split_amount,
    s.is_paid,
    s.settlement_requested
  FROM Expenses e
  JOIN ExpenseSplits s ON s.expense_id = e.id
  JOIN Users p ON e.payer_id = p.id
  LEFT JOIN Groups g ON e.group_id = g.id
  WHERE e.payer_id = :counterpartId
    AND s.user_id = :currentUserId
    AND s.is_paid = 0
  ORDER BY e.created_at DESC;
  ```
- **Response Format**:
  ```json
  {
    "counterpart": {
      "userId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
      "name": "Nitesh",
      "username": "nitesh"
    },
    "type": "i_owe",
    "total": 500.00,
    "expenses": [
      {
        "id": "exp-1",
        "name": "Dinner at Social",
        "description": "Food and drinks",
        "totalExpenseAmount": 1450.00,
        "mySplitAmount": 350.00,
        "createdAt": 1728984000,
        "payerId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "payerName": "Nitesh",
        "groupId": "g-main",
        "groupName": "Hyderabad001",
        "splitId": "split-1",
        "isPaid": 0,
        "settlementRequested": 0,
        "tags": ["food"]
      },
      {
        "id": "exp-2",
        "name": "Uber to Airport",
        "description": null,
        "totalExpenseAmount": 300.00,
        "mySplitAmount": 150.00,
        "createdAt": 1728980000,
        "payerId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "payerName": "Nitesh",
        "groupId": null,
        "groupName": null,
        "splitId": "split-2",
        "isPaid": 0,
        "settlementRequested": 1,
        "tags": ["travel"]
      }
    ]
  }
  ```

---

### 3.2 Group Drill-Down Endpoints

#### 3. Group Members Breakdown: `GET /api/groups/:id/balances`
Returns financial balances scoped exclusively to members of that specific group.

- **Query Parameters**:
  - `type` *(required)*: `"borrowed"` (I owe to others in this group) | `"lent"` (others owe me in this group) | `"all"`
- **SQL Implementation**:
  ```sql
  -- When type = 'borrowed'
  SELECT 
    e.payer_id AS user_id,
    p.name AS user_name,
    p.username AS user_username,
    ROUND(SUM(s.amount_owed), 2) AS total_amount,
    COUNT(DISTINCT e.id) AS expense_count
  FROM ExpenseSplits s
  JOIN Expenses e ON s.expense_id = e.id
  JOIN Users p ON e.payer_id = p.id
  WHERE e.group_id = :groupId
    AND s.user_id = :currentUserId
    AND s.is_paid = 0
    AND e.payer_id != :currentUserId
  GROUP BY e.payer_id
  ORDER BY total_amount DESC;

  -- When type = 'lent'
  SELECT 
    s.user_id AS user_id,
    u.name AS user_name,
    u.username AS user_username,
    ROUND(SUM(s.amount_owed), 2) AS total_amount,
    COUNT(DISTINCT e.id) AS expense_count
  FROM ExpenseSplits s
  JOIN Expenses e ON s.expense_id = e.id
  JOIN Users u ON s.user_id = u.id
  WHERE e.group_id = :groupId
    AND e.payer_id = :currentUserId
    AND s.is_paid = 0
    AND s.user_id != :currentUserId
  GROUP BY s.user_id
  ORDER BY total_amount DESC;
  ```

#### 4. Group Constituent Expenses: `GET /api/groups/:id/balances/:memberId/expenses`
Returns constituent expenses within the specified group between current user and target member.

---

## 4. Frontend Component Design

### 4.1 Component: `BalanceDrilldownModal.tsx`

Located at `frontend/src/components/BalanceDrilldownModal.tsx`:
- Accepts:
  ```typescript
  interface Props {
    open: boolean;
    onClose: () => void;
    title: string;
    type: "i_owe" | "others_owe" | "borrowed" | "lent" | "net" | "total_spent";
    groupId?: string;
    groupName?: string;
    onSettled?: () => void;
  }
  ```
- Internal State:
  - `selectedUser`: `null` (Tier 1 view) vs `CounterpartUser` (Tier 2 view).
  - `counterparts`: Array of counterpart summaries.
  - `expenses`: Array of constituent expenses for the selected user.
  - `loading`: Boolean state for spinners.

### 4.2 Interactive Stat Card Trigger (`Dashboard.tsx` & `GroupDetailView.tsx`)
Update `stat-card` markup to be clickable:
```tsx
<div 
  onClick={() => openDrilldown("i_owe", "YOU OWE")}
  className="stat-card cursor-pointer hover:border-tac-primary/60 transition-colors group"
  role="button"
  tabIndex={0}
  title="Click to view itemized breakdown"
>
  <div className="flex items-center justify-between">
    <p className="stat-label">You Owe</p>
    <span className="text-[10px] text-tac-muted font-mono group-hover:text-tac-primary">
      [ DETAILS ▾ ]
    </span>
  </div>
  <p className="stat-value text-red-400">₹1,000.00</p>
</div>
```

---

## 5. Visual Wireframes (Tactical Retro-Monochrome HUD)

### Tier 1: User-Level Breakdown View
```
┌─────────────────────────────────────────────────────────────┐
│ 📊 [ DRILL DOWN // YOU OWE: ₹1,000.00 ]                 [X] │
├─────────────────────────────────────────────────────────────┤
│ 2 CREDITORS IDENTIFIED • CLICK TO VIEW EXPENSES             │
│                                                             │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ @nitesh (Nitesh)                                        │ │
│ │ UNPAID SHARE: ₹500.00  •  2 EXPENSES                    │ │
│ │                                    [ VIEW EXPENSES → ]  │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ @ankita (Ankita Singh)                                  │ │
│ │ UNPAID SHARE: ₹500.00  •  1 EXPENSE                     │ │
│ │                                    [ VIEW EXPENSES → ]  │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                             │
├─────────────────────────────────────────────────────────────┤
│ [ CLOSE ]                                                   │
└─────────────────────────────────────────────────────────────┘
```

### Tier 2: Itemized Constituent Expenses View
```
┌─────────────────────────────────────────────────────────────┐
│ 📊 [ DRILL DOWN // OWED TO @nitesh ]                    [X] │
├─────────────────────────────────────────────────────────────┤
│ [ ← BACK TO USERS ]                       TOTAL OWED: ₹500  │
│                                                             │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ DINNER AT SOCIAL                             ₹350.00    │ │
│ │ Total Bill: ₹1,450.00 • Paid by Nitesh        UNPAID    │ │
│ │ Hyderabad001  #food                                     │ │
│ │                                                         │ │
│ │                                     [ REQUEST SETTLE ]  │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ UBER TO AIRPORT                              ₹150.00    │ │
│ │ Total Bill: ₹300.00 • Paid by Nitesh          AWAITING  │ │
│ │ #travel                                                 │ │
│ │                                                         │ │
│ │                                  [ SETTLE REQUESTED ]   │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                             │
├─────────────────────────────────────────────────────────────┤
│ [ CLOSE ]                                                   │
└─────────────────────────────────────────────────────────────┘
```

> **Notice**:
> - Non-clickable metadata (`Hyderabad001`, `#food`, `#travel`) renders without brackets.
> - Clickable buttons (`[ ← BACK TO USERS ]`, `[ REQUEST SETTLE ]`, `[ CLOSE ]`) strictly use `[ ACTION ]` brackets.

---

## 6. Edge Cases & Safeguards

1. **Exclusion of Self-Splits**:
   - When calculating debt (`i_owe` / `borrowed`), the payer's own split is explicitly filtered out (`e.payer_id != currentUserId`).
   - You can never owe yourself money.
2. **Settlement State Synchronization**:
   - When a user clicks `[ REQUEST SETTLE ]` inside Tier 2, the settlement status flips to `AWAITING` in real time, and triggers `onSettled()` so the underlying dashboard/group stats refresh automatically.
3. **No Dual-Netting Confusion**:
   - Clicking `[ You Owe ]` strictly inspects your gross payables.
   - Clicking `[ You Are Owed ]` strictly inspects your gross receivables.
   - `[ Net Balance ]` provides the synthesized net offset for users who both lend and borrow with the same counterpart.
4. **Deleted Expenses**:
   - Foreign key integrity (`ON DELETE CASCADE`) ensures that if an expense is deleted, it immediately vanishes from both Tier 1 and Tier 2 drill-downs without orphan rows.

---

## 7. Implementation Checklist

- [x] **Backend**:
  - [x] Implement `GET /api/users/me/balances` in `backend/src/routes/users.ts`.
  - [x] Implement `GET /api/users/me/balances/:counterpartId/expenses` in `backend/src/routes/users.ts`.
  - [x] Implement `GET /api/groups/:id/balances` in `backend/src/routes/groups.ts`.
  - [x] Implement `GET /api/groups/:id/balances/:memberId/expenses` in `backend/src/routes/groups.ts`.
- [x] **Frontend**:
  - [x] Add client methods `getOverviewBalances()`, `getOverviewBalanceExpenses()`, `getGroupBalances()`, and `getGroupBalanceExpenses()` in `frontend/src/lib/api.ts`.
  - [x] Create `BalanceDrilldownModal.tsx`.
  - [x] Wire up click handlers and hover styles to stat tiles in `Dashboard.tsx`.
  - [x] Wire up click handlers and hover styles to stat tiles in `GroupDetailView.tsx`.
- [x] **Mobile-First UX & Contrast Refinements**:
  - [x] Boosted `tac.muted` (`#7ea97e`) and `tac.dim` (`#4e7e4e`) color tokens for WCAG AA contrast compliance.
  - [x] Upgraded `[ DETAILS ]` triggers across the entire application to high-contrast `text-tac-primary font-bold group-hover:text-tac-accent`.
  - [x] Removed triangle glyph (`▾`) from tile details buttons to maintain visual consistency with activity cards.
  - [x] Positioned `[ DETAILS ]` button at the bottom-right across all stat cards to match the activity feed layout.
  - [x] Rebuilt `BalanceDrilldownModal.tsx` cards with vertical stacking on mobile (`max-w-2xl`, `h-[88vh] sm:h-[82vh]`) to eliminate rightward horizontal clipping and overflow.
  - [x] Added clean header truncation and wider tracking in `Modal.tsx` to prevent header titles wrapping into 2 lines on small screens.
