# Group Overview Net Status, Friends-by-Amount Grouping & Pull-to-Refresh Specification

> **Status**: **Implemented (Deployed to Production)**  
> **Date**: 2026-12-13  
> **Scope**: Backend (`backend/src/routes/users.ts`, `backend/src/routes/groups.ts`) + Frontend (`frontend/src/lib/api.ts`, `globals.css`, `PullToRefresh.tsx`, `GroupDetailView.tsx`, `GroupsList.tsx`, `BalanceDrilldownModal.tsx`, `FriendsOverview.tsx`, `TagOverview.tsx`, `AdminPanel.tsx`, `page.tsx`)  
> **Database Changes**: **None** (zero schema migrations required)

---

## Table of Contents

1. [Overview & Objectives](#1-overview--objectives)
2. [Current Implementation Audit](#2-current-implementation-audit)
3. [Requirement 1: Group Overview Green / Red Net Status & Drill-Down](#3-requirement-1-group-overview-green--red-net-status--drill-down)
4. [Requirement 2: Friends by Amount Grouping on Main Overview](#4-requirement-2-friends-by-amount-grouping-on-main-overview)
5. [Requirement 3: Custom Pull-to-Refresh Across All Tabs & Pages](#5-requirement-3-custom-pull-to-refresh-across-all-tabs--pages)
6. [Backend API Specification & Bug Fixes](#6-backend-api-specification--bug-fixes)
7. [Frontend API & UI Component Specification](#7-frontend-api--ui-component-specification)
8. [Theme Parity & Color Standardization](#8-theme-parity--color-standardization)
9. [Files Changed Summary](#9-files-changed-summary)
10. [Test & Verification Plan](#10-test--verification-plan)

---

## 1. Overview & Objectives

This specification defines the complete end-to-end changes for three features and integrated quality/UX improvements:

1. **Group Overview Overall Green / Red Status**:
   * Add a **`[ Summary ]`** card to [`GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx) matching [`Dashboard.tsx`](file:///D:/projects/split_ws/frontend/src/components/Dashboard.tsx) (*"Overall, you're in the green by ₹X"* / *"in the red by ₹X"* / *"all settled up"*).
   * Add a clickable **`Net Balance`** stat card to [`GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx) wired to [`BalanceDrilldownModal.tsx`](file:///D:/projects/split_ws/frontend/src/components/BalanceDrilldownModal.tsx) with full backend `type=net` support in [`groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts).
2. **Friends by Amount Grouping on Main Overview**:
   * Add a new [`FriendsOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/FriendsOverview.tsx) component directly above [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx) on [`page.tsx`](file:///D:/projects/split_ws/frontend/src/app/page.tsx).
   * Include sort pills (`[ BY AMOUNT ]` | `[ OWES YOU ]` | `[ YOU OWE ]`), status filter pills (`[ UNSETTLED ]` | `[ ALL ]`), search/autocomplete filter, `LENT ₹A · BORROWED ₹B` mutual-offset sub-labels, collapsible inline constituent expenses with direct `[ REQUEST SETTLE ]` / `[ APPROVE SETTLE ]` actions, and accurate `type=net` backend data in [`users.ts`](file:///D:/projects/split_ws/backend/src/routes/users.ts).
3. **Custom Pull-to-Refresh Across All Tabs & Pages (Bypassing Chrome Native Reload)**:
   * Support dragging down from the top of any tab/page (`Overview`, `Activity`, `Friends`, `Groups`, `GroupDetailView`, `AdminPanel`) to soft-refresh **only the active view's data** without triggering Chrome's full-page reload.
4. **Cross-App Color & Theme Standardization**:
   * Standardize debt / negative balance colors to `text-red-400` and credit / positive balance colors to `text-tac-accent` across `Dashboard`, `GroupDetailView`, `GroupsList`, `FriendsOverview`, and `BalanceDrilldownModal`.
   * Apply `useTheme()` + `formatLabel()` across `FriendsOverview.tsx`, `GroupDetailView.tsx`, `TagOverview.tsx`, and `PullToRefresh.tsx` so `Material You` mode has no leftover `[ ... ]` brackets on section headings/buttons.

---

## 2. Current Implementation Audit

| Component / Route | Current State | Gap / Issue Addressed |
| :--- | :--- | :--- |
| [`GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx) | 4 tiles (`Total Group Spend`, `Your Share`, `You Lent`, `You Borrowed` in `text-amber-400`). No `[ Summary ]` card, no `Net Balance` tile, hardcoded `[ ... ]` labels. | Add `Net Balance` clickable tile + `[ Summary ]` green/red card, switch debt color to `text-red-400`, apply `formatLabel` via `useTheme()`. |
| [`GroupsList.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupsList.tsx) | Negative `netBalance` uses `text-amber-400` (`[ YOU OWE ₹X ]`). | Align negative `netBalance` color to `text-red-400`; ensure theme-clean labels. |
| [`groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts) | `GET /:id/balances` and `GET /:id/balances/:memberId/expenses` only branch on `borrowed` vs `lent`; passing `type=net` falls through to `lent`. | Implement explicit `type=net` bilateral aggregation & constituent expense queries scoped to `group_id`. |
| [`users.ts`](file:///D:/projects/split_ws/backend/src/routes/users.ts) | `GET /me/balances?type=net` hardcodes `expenseCount: 0` and omits settled friends. `GET /me/balances/:id/expenses?type=net` includes `is_paid = 1` splits and sums unsigned `mySplitAmount`. | Fix `expenseCount` (distinct expenses), add `lentAmount` & `borrowedAmount`, support `?includeSettled=true`, and fix `type=net` constituent expenses (`s.is_paid = 0` + signed net `total`). |
| [`BalanceDrilldownModal.tsx`](file:///D:/projects/split_ws/frontend/src/components/BalanceDrilldownModal.tsx) | `fmt()` strips `-` sign (`Math.abs`), and Tier 1/2 headers don't render `+`/`-` sign or green/red coloring for `type="net"` totals. | Format `type="net"` totals with explicit `+`/`-` sign and `text-tac-accent` / `text-red-400` coloring. |
| [`page.tsx`](file:///D:/projects/split_ws/frontend/src/app/page.tsx) | Renders `<Dashboard />` then `<TagOverview />` on `activeTab === "overview"`. | Insert `<FriendsOverview />` between `<Dashboard />` and `<TagOverview />`. |
| [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx) | Hardcodes `[ Expenses by Tag ]`. | Apply `useTheme()` + `formatLabel()` on header for Material You parity. |

---

## 3. Requirement 1: Group Overview Green / Red Net Status & Drill-Down

### 3.1 Group Insights Stat Cards (`GroupDetailView.tsx`)

Expand the Group Insights grid from 4 tiles to **5 tiles** (responsive: `grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3`, with the 5th `Net Balance` card spanning `col-span-2 lg:col-span-1` on mobile so there is no orphan half-row):

1. **Total Group Spend** (`insights.totalGroupExpenditure`, `text-tac-primary` or `text-tac-accent`)
2. **Your Share** (`insights.individualExpenditure`, `text-tac-primary`)
3. **You Lent** (`insights.lent`, `text-tac-accent`, clickable $\rightarrow$ `type="lent"`)
4. **You Borrowed** (`insights.borrowed`, **`text-red-400`**, clickable $\rightarrow$ `type="borrowed"`)
5. **Net Balance** *(NEW)*:
   * Value: `${insights.netBalance >= 0 ? "+" : "-"}₹${Math.abs(insights.netBalance).toFixed(2)}` (formatted safely via `fmt`, showing `₹0.00` when `Math.abs(netBalance) < 0.005`)
   * Color: `insights.netBalance > 0` $\rightarrow$ `text-tac-accent`; `insights.netBalance < 0` $\rightarrow$ `text-red-400`; `0` $\rightarrow$ `text-tac-primary`
   * Clickable (`role="button"`, `tabIndex={0}`, `[ DETAILS ]` footer) $\rightarrow$ opens `BalanceDrilldownModal` with `type="net"`, `title="NET BALANCE"`, `groupId={groupId}`, `groupName={group.name}`.

### 3.2 Group `[ Summary ]` Card (`GroupDetailView.tsx`)

Directly below the stat cards (above `[ Members ]`), render a `card-tactical p-3.5 sm:p-5` Summary card mirroring [`Dashboard.tsx`](file:///D:/projects/split_ws/frontend/src/components/Dashboard.tsx#L100-L140):

* **Header**: `formatLabel("[ Summary ]", theme)`
* **Body Logic** (using `insights.lent`, `insights.borrowed`, `insights.netBalance`):
  * **Settled** (`borrowed === 0 && lent === 0`):
    * `"You're all settled up in this group! 🎉"` (`text-tac-dim`)
  * **Both directions active** (`borrowed > 0 && lent > 0`):
    * `"You borrowed "` + `<span className="font-bold text-red-400">{fmt(insights.borrowed)}</span>` + `" and lent "` + `<span className="font-bold text-tac-accent">{fmt(insights.lent)}</span>` + `"."`
    * Followed by:
      * If `insights.netBalance > 0.005`: ` Overall, you're in the green by ` + `<span className="font-bold text-tac-accent">{fmt(insights.netBalance)}</span>.`
      * Else if `insights.netBalance < -0.005`: ` Overall, you're in the red by ` + `<span className="font-bold text-red-400">{fmt(Math.abs(insights.netBalance))}</span>.`
      * Else: ` Overall, you're even (₹0.00).`
  * **Only borrowed** (`borrowed > 0`):
    * `"You owe "` + `<span className="font-bold text-red-400">{fmt(insights.borrowed)}</span>` + `" in this group. Time to settle up!"`
  * **Only lent** (`lent > 0`):
    * `"You're owed "` + `<span className="font-bold text-tac-accent">{fmt(insights.lent)}</span>` + `" in this group."`

---

## 4. Requirement 2: Friends by Amount Grouping on Main Overview

### 4.1 Placement on Overview Screen (`page.tsx`)

On `activeTab === "overview"`, render `<FriendsOverview />` directly below `<Dashboard />` and directly above `<TagOverview />`:

```tsx
{activeTab === "overview" && dashboard && (
  <div className="space-y-6">
    <Dashboard
      data={dashboard}
      currentUserId={user.id}
      onSettled={loadDashboardData}
    />
    <FriendsOverview
      currentUserId={user.id}
      friends={friends}
      refreshKey={overviewRefreshKey}
      onSettled={loadDashboardData}
    />
    <TagOverview expenses={expenses} currentUserId={user.id} />
  </div>
)}
```

> **Sync Guarantee**: Whenever `loadDashboardData()` refreshes `dashboard` and `expenses` (e.g., after creating/deleting an expense or settling from `Dashboard` or `FriendsOverview`), `FriendsOverview` re-fetches `/api/users/me/balances?type=net&includeSettled=true` (triggered by `dashboard` change or `refreshKey`) so all three Overview sections remain strictly consistent.

### 4.2 Controls & Filtering (`FriendsOverview.tsx`)

1. **Card Header**:
   * Title: `formatLabel("[ Friends by Amount ]", theme)`
   * Status Filter Pills (right-aligned):
     * `[ UNSETTLED ]` *(default)*: displays counterparts with `Math.abs(totalAmount) > 0.005` or active unsettled splits (`lentAmount > 0 || borrowedAmount > 0`, including even-offset friends where `lent === borrowed > 0`!).
     * `[ ALL ]`: also includes settled friends from `Friends` with `₹0.00` balance.
   * Sort Selector Pills (compact row beneath header or inline with controls):
     * `[ BY AMOUNT ]` *(default)*: sorts by `Math.abs(totalAmount)` descending, then `(lentAmount + borrowedAmount)` descending, then name ascending.
     * `[ OWES YOU ]`: prioritizes `totalAmount > 0` descending, then remaining items by `totalAmount` descending.
     * `[ YOU OWE ]`: prioritizes `totalAmount < 0` (most negative first, i.e., `totalAmount` ascending).
2. **Search / Autocomplete Filter** (exact UX parity with [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx#L130-L178)):
   * Input `placeholder="Filter by friend..."` matching against `name`, `username`, and `email`.
   * Live suggestions dropdown with keyboard navigation (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`), outside-click dismissal, and `✕` clear button.

### 4.3 Friend Group Row Layout & Inline Expandable Expenses

Each friend/counterpart renders as a collapsible group block inside the card:

1. **Collapsed / Header Row (Always Visible)**:
   * **Left**:
     * Friend `name` (`text-tac-primary font-bold`) + `@username` (`text-tac-muted`)
     * Metadata line:
       * `{expenseCount} expense{expenseCount === 1 ? "" : "s"}` (unpaid count when in `UNSETTLED`, or `SETTLED` badge when `0`)
       * If `!counterpart.isFriend`: subtle non-bracketed badge `GROUP MEMBER` (`text-tac-dim`)
       * **Mutual-offset sub-label** (shown whenever both `lentAmount > 0` and `borrowedAmount > 0`, or when either is non-zero):
         `LENT ₹{lentAmount.toFixed(2)} · BORROWED ₹{borrowedAmount.toFixed(2)}` (with lent in `text-tac-accent/80` and borrowed in `text-red-400/80`)
   * **Right**:
     * Status label: `OWES YOU` (green) / `YOU OWE` (red) / `SETTLED` (dim)
     * Signed net amount: `+₹X.XX` (`text-tac-accent`), `-₹X.XX` (`text-red-400`), or `₹0.00` (`text-tac-dim`)
     * Expand/collapse chevron or `[ EXPAND ]` / `[ COLLAPSE ]` indicator.
2. **Expanded Body (Lazy-Loaded on Click)**:
   * Clicking a friend group header toggles expansion (`expandedIds` state; multiple or single expand supported).
   * On first expand, fetches `getOverviewBalanceExpenses(counterpart.userId, "net")` and caches in local component state (cleared on `onSettled` / refresh).
   * Renders constituent unpaid expenses in the compact tactical row style matching [`TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx#L198-L224):
     * Expense `name` + `createdAt` date + optional non-bracketed `groupName` badge + category `#tag` pills
     * Share amount & direction:
       * If `payerId === currentUserId`: `OWES YOU +₹{mySplitAmount.toFixed(2)}` (`text-tac-accent`)
       * Else: `YOU OWE -₹{mySplitAmount.toFixed(2)}` (`text-red-400`)
     * **Direct Settlement Trigger**:
       * If `!amPayer && !isPaid && !settlementRequested` $\rightarrow$ `[ REQUEST SETTLE ]` button (`requestSettleExpense(expense.id)`)
       * If `settlementRequested && amPayer` $\rightarrow$ `[ APPROVE SETTLE ]` button (`approveSettlement(expense.id, expense.splitId)`)
       * If `settlementRequested && !amPayer` $\rightarrow$ `SETTLE REQUESTED` (`text-amber-400`)
   * Footer action inside expanded drawer: `[ OPEN FULL LEDGER → ]` button opening `BalanceDrilldownModal` (or `type="total_spent"` / full history for that friend).

---

## 5. Requirement 3: Custom Pull-to-Refresh Across All Tabs & Pages

### 5.1 Bypassing Chrome's Native Pull-to-Refresh

Chrome on Android (and Chromium mobile browsers / installed PWAs) triggers a **full browser reload** (`window.location.reload()`) when the user drags down while the document scroll position is at `0`. This destroys SPA state, drops the user back to the default tab (`overview`), and forces re-fetching HTML/JS bundles and `/api/auth/me`.

**Can we bypass it?** **Yes** — via two cooperating layers:

1. **CSS Overscroll Suppression ([`globals.css`](file:///D:/projects/split_ws/frontend/src/app/globals.css))**:
   * Add `overscroll-behavior-y: contain;` on **both `html` and `body`** inside `@layer base`:
     ```css
     html,
     body {
       overscroll-behavior-y: contain;
     }
     ```
   * Setting it on `html` as well as `body` is required for Chromium to suppress its native overscroll glow and full-page pull-to-refresh gesture while keeping normal vertical scrolling smooth.
2. **Conditional Touch Guard in `touchmove` (`{ passive: false }`)**:
   * When the user starts a touch at the top of the viewport (`window.scrollY <= 0`) and drags downward past a small deadzone (`deltaY > 8px`), call `e.preventDefault()` in `touchmove` to suppress iOS Safari/WebKit rubber-band conflicts and residual browser overscroll.
   * **Browser Boundary Note**: This reliably bypasses native pull-to-refresh for all gestures starting inside the web viewport (Chrome Android, Edge Android, Safari iOS 16+, and standalone PWA). Browsers do not allow web apps to intercept drags initiated outside the viewport (e.g., starting on the Chrome address bar itself).

### 5.2 Safety Guards (Preventing False Triggers)

A touch gesture **must only** arm pull-to-refresh when **all** of the following are true at `touchstart`:
* `e.touches.length === 1` (single-finger gesture; ignore pinch/zoom).
* `window.scrollY <= 0 && document.documentElement.scrollTop <= 0`.
* **No open modal/overlay** or scrolled inner container: walk `e.target` up to `document.body`:
  * If any ancestor matches `[role="dialog"]`, `[aria-modal="true"]`, or `.fixed.inset-0`, **abort** (scrolling inside `BalanceDrilldownModal`, `CreateExpenseForm` modal, `VoiceExpenseModal`, `ThemeSelectorModal`, etc. must never trigger background page refresh).
  * If any scrollable ancestor (`overflowY === "auto" || overflowY === "scroll"`) has `scrollTop > 0`, **abort** (e.g., dropdown lists, code/table horizontal/vertical scrolls like `AdminPanel`'s `overflow-x-auto`).
* Ignore gestures that move predominantly horizontally (`Math.abs(deltaX) > Math.abs(deltaY)` during initial deadzone), so horizontal tab/table swiping works naturally.
* Ignore if a refresh is already in flight (`isRefreshing === true`).

### 5.3 Pull Physics & Chrome-Style Top-Border Overlay (`PullToRefresh.tsx`)

Create a reusable wrapper/component `frontend/src/components/PullToRefresh.tsx` wrapping `<main>` inside [`page.tsx`](file:///D:/projects/split_ws/frontend/src/app/page.tsx):

* **Zero Idle Visibility (No Persistent UI)**:
  * When the user is **not** actively pulling down (`pullPx === 0` and `!isRefreshing`), **nothing** is visible on screen — no static text, no pull hint, and **no** sync/reload button.
  * The indicator is rendered as a `fixed top-0 left-1/2 -translate-x-1/2 z-40 pointer-events-none` floating pill/puck anchored above the top viewport edge (`translateY(-100%)`, `opacity: 0`), so it **never** pushes page content down or takes up layout space.
* **Thresholds & Chrome-Like Slide-Down Motion**:
  * Deadzone: `10px` vertical drag before emerging from the top border (prevents flicker on normal taps/clicks).
  * Damped pull distance: `pullPx = Math.min(84, (deltaY - 10) * 0.45)`.
  * Trigger threshold: `pullPx >= 56` (approx. `135px` raw finger drag).
  * As `pullPx` increases from `0` $\rightarrow$ `84`, the floating pill slides smoothly downward from behind the top border (`translateY(calc(-100% + ${pullPx}px))`) and fades in (`opacity: Math.min(1, pullPx / 32)`), mimicking Chrome mobile's floating refresh puck emerging from the top edge.
* **States & Labels (Visible Only During Pull / Sync)**:
  * **Pulling (`0 < pullPx < 56`)**: Refresh icon rotates proportionally (`0deg` $\rightarrow$ `270deg`) alongside `formatLabel("[ PULL TO RELOAD ]", theme)` (`Pull to reload` in Material You).
  * **Ready (`pullPx >= 56`)**: Icon + border highlight in `text-tac-accent border-tac-accent` with `formatLabel("[ RELEASE TO RELOAD ]", theme)` (`Release to reload` in Material You).
  * **Refreshing (`isRefreshing`)**: Holds floating pill at `translateY(16px)` below the top border with `.spinner-tactical-sm` + `formatLabel("[ SYNCING DATA... ]", theme)` until the active view's async reload promise resolves (with a minimum `300ms` display floor so quick responses don't flash jarringly), then slides smoothly back above the top border (`translateY(-100%)`, `opacity: 0`).

### 5.4 Tab & Page-Aware Soft Reload Routing

Instead of reloading the whole app, `PullToRefresh`'s `onRefresh: () => Promise<void>` dispatches only the data reload for the active view in [`page.tsx`](file:///D:/projects/split_ws/frontend/src/app/page.tsx):

| Active View / Tab | Reload Action Executed |
| :--- | :--- |
| **`overview`** | `await loadDashboardData()` + increment `overviewRefreshKey` (also refreshes `FriendsOverview`) |
| **`activity`** | `await loadDashboardData()` (refreshes `expenses`, `friends`, `groups`, `dashboard`) |
| **`friends`** | `await loadDashboardData()` (refreshes `friends` & pending requests in `FriendList` via refresh signal if needed) |
| **`groups`** (List view) | `await loadGroups()` |
| **`groups`** (`selectedGroup` open in `GroupDetailView`) | Trigger `GroupDetailView` `loadGroup()` via `refreshSignal` prop (and `loadDashboardData()` in parallel) |
| **`admin`** (`AdminPanel`) | Trigger `AdminPanel` `loadUsers()` via `refreshSignal` prop |
| **Auth screen** (`login` / `register`) | Re-check `getMe()` silently (or skip pull-to-refresh on unauthenticated forms) |

* **Note on `FriendList.tsx` / `GroupDetailView.tsx` / `AdminPanel.tsx`**:
  * `GroupDetailView` currently manages its own `loadGroup()` internally (`useEffect(..., [groupId])`), and `AdminPanel` manages its own `loadUsers()` internally (`useEffect(..., [])`).
  * Add an optional `refreshSignal?: number` prop to `GroupDetailView`, `AdminPanel`, and `FriendList` (for incoming/outgoing friend requests if fetched inside `FriendList`), or have `onRefresh` await a callback/ref registered by the active child view so the spinner stays active until the actual network fetch finishes!

---

## 6. Backend API Specification & Bug Fixes

### 6.1 `GET /api/users/me/balances` (`backend/src/routes/users.ts`)

Enhance `type === "net"` (lines 147–219):

1. **Query Params**:
   * `type`: `"i_owe"` | `"others_owe"` | `"net"` | `"total_spent"`
   * `includeSettled` *(optional boolean string `"true"` | `"false"`, default `"false"`)* — only used when `type === "net"`.
2. **SQL Queries for `type === "net"`**:
   * Fetch unpaid splits in both directions **with `expense_id`s** (using `GROUP_CONCAT(DISTINCT e.id) AS expense_ids` or fetching `(counterpart_id, e.id, s.amount_owed)` rows) so exact distinct `expenseCount` across both directions is computed without double-counting or returning `0`:
     ```sql
     -- Direction 1: Others owe me
     SELECT s.user_id AS counterpart_id, u.name, u.username, u.email,
            e.id AS expense_id, s.amount_owed
     FROM ExpenseSplits s
     JOIN Expenses e ON s.expense_id = e.id
     JOIN Users u ON s.user_id = u.id
     WHERE e.payer_id = ? AND s.is_paid = 0 AND s.user_id != ?;

     -- Direction 2: I owe others
     SELECT e.payer_id AS counterpart_id, p.name, p.username, p.email,
            e.id AS expense_id, s.amount_owed
     FROM ExpenseSplits s
     JOIN Expenses e ON s.expense_id = e.id
     JOIN Users p ON e.payer_id = p.id
     WHERE s.user_id = ? AND s.is_paid = 0 AND e.payer_id != ?;
     ```
   * Also fetch the user's `Friends` list (`SELECT u.id, u.name, u.username, u.email FROM Friends f JOIN Users u ON ... WHERE f.user_id_1 = ? OR f.user_id_2 = ?`) so:
     * Every counterpart gets `isFriend: boolean`.
     * When `includeSettled=true`, any friend with no unpaid rows is included with `lentAmount: 0`, `borrowedAmount: 0`, `totalAmount: 0`, `expenseCount: 0`.
3. **Response Shape per Counterpart** (backward-compatible extension of `BalanceCounterpart`):
   ```json
   {
     "userId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
     "name": "Nitesh",
     "username": "nitesh",
     "email": "anaardana97@gmail.com",
     "totalAmount": 270.00,
     "lentAmount": 500.00,
     "borrowedAmount": 230.00,
     "expenseCount": 4,
     "isFriend": true
   }
   ```
   * `totalAmount = Math.round((lentAmount - borrowedAmount) * 100) / 100`.
   * When `includeSettled !== "true"`, filter to counterparts with `expenseCount > 0` (which preserves even-offset friends where `lent === borrowed > 0`, while keeping `Math.abs(totalAmount) > 0.001` or `expenseCount > 0` consistent).
   * Sort `type === "net"` default by `Math.abs(totalAmount)` DESC, then `totalAmount` DESC.

### 6.2 `GET /api/users/me/balances/:counterpartId/expenses` (`backend/src/routes/users.ts`)

Fix `type === "net"` handling (lines 334–403):
* Split `else` into explicit `else if (type === "net")` vs `else` (`total_spent` / `all`):
  * For `type === "net"`:
    * Filter **`AND s.is_paid = 0`** in both directions:
      ```sql
      WHERE ((e.payer_id = ? AND s.user_id = ?) OR (e.payer_id = ? AND s.user_id = ?))
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
      ```
    * Compute **signed** `total`:
      ```ts
      const total = Math.round(
        expenses.reduce(
          (sum, e) => sum + (e.payerId === userId ? e.mySplitAmount : -e.mySplitAmount),
          0,
        ) * 100,
      ) / 100;
      ```
  * Keep `type === "total_spent"` / `"all"` returning all historical expenses (paid + unpaid) as before.

### 6.3 `GET /api/groups/:id/balances` & `/:memberId/expenses` (`backend/src/routes/groups.ts`)

Add explicit `if (type === "net")` support scoped to `e.group_id = ?`:

1. **`GET /api/groups/:id/balances?type=net`**:
   * Run the same two unpaid queries filtered by `AND e.group_id = ?`.
   * Aggregate per member: `lentAmount`, `borrowedAmount`, `totalAmount = round2(lent - borrowed)`, `expenseCount` (distinct `expense_id`s across both directions).
   * Return `{ type: "net", total: round2(sum(totalAmount)), counterparts }` sorted by `Math.abs(totalAmount)` DESC.
2. **`GET /api/groups/:id/balances/:memberId/expenses?type=net`**:
   * Query unpaid splits (`s.is_paid = 0`) where `e.group_id = ?` and `((e.payer_id = ? AND s.user_id = ?) OR (e.payer_id = ? AND s.user_id = ?))`.
   * Return `{ counterpart, type: "net", total, expenses }` with signed net `total`.

---

## 7. Frontend API & UI Component Specification

### 7.1 `frontend/src/lib/api.ts`

* Extend `BalanceCounterpart`:
  ```ts
  export interface BalanceCounterpart {
    userId: string;
    name: string;
    username: string | null;
    email: string;
    totalAmount: number;
    lentAmount?: number;
    borrowedAmount?: number;
    expenseCount: number;
    isFriend?: boolean;
  }
  ```
* Update `getOverviewBalances`:
  ```ts
  export async function getOverviewBalances(
    type: string = "i_owe",
    options?: { includeSettled?: boolean },
  ) {
    const params = new URLSearchParams({ type });
    if (options?.includeSettled) params.set("includeSettled", "true");
    return apiFetch<BalanceBreakdownResponse>(
      `/api/users/me/balances?${params.toString()}`,
    );
  }
  ```

### 7.2 `BalanceDrilldownModal.tsx` `net` Formatting Fix

* Add `const isNet = type === "net";` alongside `isDebt` and `isCredit`.
* Add a helper `fmtSigned(n: number): string` for `isNet`:
  * `n > 0.005` $\rightarrow$ `+₹${n.toFixed(2)}`
  * `n < -0.005` $\rightarrow$ `-₹${Math.abs(n).toFixed(2)}`
  * Otherwise $\rightarrow$ `₹0.00`
* Update Tier 1 summary `TOTAL:` and counterpart row amounts + Tier 2 subtotal header so when `isNet` is true:
  * Positive value renders `+₹...` in `text-tac-accent`
  * Negative value renders `-₹...` in `text-red-400`
  * Zero renders `₹0.00` in `text-tac-primary`
* Note: In Tier 2 header (`line 210`), use `selectedCounterpart.totalAmount` when `expensesTotal` is `0` only if `expenses.length === 0`, NOT `expensesTotal || selectedCounterpart.totalAmount` (which previously masked a genuine `₹0.00` balanced offset!). Use `!loadingExpenses ? expensesTotal : selectedCounterpart.totalAmount`.

---

## 8. Theme Parity & Color Standardization

1. **Color Semantics**:
   * **Money owed / negative net**: `text-red-400` everywhere (`Dashboard`, `GroupDetailView` `You Borrowed`, `GroupsList` `[ YOU OWE ₹X ]`, `FriendsOverview`, `BalanceDrilldownModal`).
   * **Money owed to you / positive net**: `text-tac-accent` everywhere.
   * **Neutral / settled (`₹0.00`)**: `text-tac-dim` (or `text-tac-primary` in main stat tile).
2. **Theme Label Formatting (`useTheme()` + `formatLabel`)**:
   * Use `useTheme()` and `formatLabel(label, theme)` in:
     * `FriendsOverview.tsx` (section title `[ Friends by Amount ]`, controls, empty states)
     * `GroupDetailView.tsx` (`[ ← BACK TO GROUPS ]`, `[ + ADD MEMBERS ]`, `[ DETAILS ]`, `[ Summary ]`, `[ Members ]`, `[ Add Expense ]`, `[ + NEW EXPENSE ]`, etc.)
     * `TagOverview.tsx` (`[ Expenses by Tag ]`)
   * **Bracket Rule Reminder**: Non-clickable metadata and pills (e.g., group name badges, `OWES YOU`, `SETTLED`, `GROUP MEMBER`) must **never** be wrapped in square brackets `[ ... ]` in any theme.

---

## 9. Files Changed Summary

*(Specification only — no code changes applied yet)*

| File | Action | Summary of Changes |
| :--- | :--- | :--- |
| [`backend/src/routes/users.ts`](file:///D:/projects/split_ws/backend/src/routes/users.ts) | **Modify** | Fix `type=net` `expenseCount`, add `lentAmount`/`borrowedAmount`/`isFriend`, add `includeSettled`, fix `type=net` constituent expenses (`s.is_paid = 0` + signed net `total`). |
| [`backend/src/routes/groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts) | **Modify** | Add `type=net` support to `GET /:id/balances` and `GET /:id/balances/:memberId/expenses`. |
| [`frontend/src/lib/api.ts`](file:///D:/projects/split_ws/frontend/src/lib/api.ts) | **Modify** | Add `lentAmount`, `borrowedAmount`, `isFriend` to `BalanceCounterpart`; add `includeSettled` param to `getOverviewBalances`. |
| [`frontend/src/app/globals.css`](file:///D:/projects/split_ws/frontend/src/app/globals.css) | **Modify** | Add `overscroll-behavior-y: contain;` on `html, body` to suppress Chrome's native full-page pull-to-refresh. |
| `frontend/src/components/PullToRefresh.tsx` | **New** | Touch-based pull-to-refresh wrapper with modal/inner-scroll guards, damped pull physics, and theme-aware HUD spinner indicator. |
| [`frontend/src/components/BalanceDrilldownModal.tsx`](file:///D:/projects/split_ws/frontend/src/components/BalanceDrilldownModal.tsx) | **Modify** | Signed `+`/`-` formatting & green/red styling for `type="net"` in Tier 1 & Tier 2; fix `0` net subtotal fallback bug. |
| [`frontend/src/components/GroupDetailView.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupDetailView.tsx) | **Modify** | Add 5th clickable `Net Balance` tile, add `[ Summary ]` green/red card, change `You Borrowed` to `text-red-400`, apply `useTheme()` + `formatLabel`, accept refresh callback/signal for pull-to-refresh. |
| [`frontend/src/components/GroupsList.tsx`](file:///D:/projects/split_ws/frontend/src/components/GroupsList.tsx) | **Modify** | Change negative `netBalance` badge from `text-amber-400` to `text-red-400`. |
| `frontend/src/components/FriendsOverview.tsx` | **New** | `[ Friends by Amount ]` card with sort/filter pills, autocomplete search, mutual-offset breakdown, inline expandable constituent expenses, and settle triggers. |
| [`frontend/src/components/TagOverview.tsx`](file:///D:/projects/split_ws/frontend/src/components/TagOverview.tsx) | **Modify** | Apply `useTheme()` + `formatLabel` to `[ Expenses by Tag ]` header. |
| [`frontend/src/components/AdminPanel.tsx`](file:///D:/projects/split_ws/frontend/src/components/AdminPanel.tsx) | **Modify** | Support external refresh trigger/signal so pull-to-refresh reloads admin users list without leaving the tab. |
| [`frontend/src/app/page.tsx`](file:///D:/projects/split_ws/frontend/src/app/page.tsx) | **Modify** | Render `<FriendsOverview />` on Overview tab above `<TagOverview />`; wrap `<main>` in `<PullToRefresh />` with tab/page-aware soft reload dispatcher. |

---

## 10. Test & Verification Plan

| # | Test Case | Expected Result |
| :- | :--- | :--- |
| 1 | **Group Overview — In the Green** | Group where `lent > borrowed`: `Net Balance` tile shows `+₹...` in `text-tac-accent`; `[ Summary ]` reads *"Overall, you're in the green by ₹..."*. |
| 2 | **Group Overview — In the Red** | Group where `borrowed > lent`: `You Borrowed` tile and `Net Balance` (`-₹...`) show in `text-red-400`; `[ Summary ]` reads *"Overall, you're in the red by ₹..."*. `GroupsList` card also shows red. |
| 3 | **Group Overview — Settled & Offset (`lent === borrowed > 0`)** | Settled group shows *"You're all settled up in this group! 🎉"*; equal non-zero offset shows `₹0.00` net and *"Overall, you're even (₹0.00)."*. |
| 4 | **Group `Net Balance` Drill-Down** | Clicking `Net Balance` in `GroupDetailView` opens `BalanceDrilldownModal` (`type="net"`, `groupId`), shows signed member net amounts + accurate expense counts, and clicking a member shows unpaid group expenses in both directions with signed net subtotal. |
| 5 | **Main Overview Placement** | `<FriendsOverview />` renders between `<Dashboard />` and `<TagOverview />` on the Overview tab. |
| 6 | **Friends by Amount Sorting & Filtering** | Default sort orders by `\|netAmount\|` descending; `[ OWES YOU ]` / `[ YOU OWE ]` sort pills reorder accurately; `[ ALL ]` reveals ₹0.00 settled friends; search dropdown filters by name/`@username` with keyboard nav. |
| 7 | **Inline Expand & Settle Sync** | Expanding a friend row lazy-loads unpaid expenses in both directions, shows `LENT · BORROWED` offset when applicable, and clicking `[ REQUEST SETTLE ]` or `[ APPROVE SETTLE ]` updates `Dashboard`, `FriendsOverview`, and `TagOverview` totals cleanly. |
| 8 | **Pull-to-Refresh — Zero Idle UI & Chrome Native Bypass** | At rest, zero pull/sync text or button appears anywhere on screen. On Chrome Android / standalone PWA at top of page (`scrollY === 0`), dragging down slides the floating pill out from the top border (`[ PULL TO RELOAD ]` $\rightarrow$ `[ RELEASE TO RELOAD ]` $\rightarrow$ `[ SYNCING DATA... ]`) without shifting page layout and without triggering Chrome's full-page browser reload. |
| 9 | **Pull-to-Refresh — Tab/Page Scoping & Modal Guard** | Pulling down inside `Activity`, `Friends`, `Groups`, `GroupDetailView`, or `AdminPanel` reloads that view's data while keeping the user on the same tab/group. Scrolling down inside `BalanceDrilldownModal` or other modals never triggers pull-to-refresh. |
| 10 | **Theme & Responsive Check** | Verify both `Tactical HUD` and `Material You` themes (all palettes) across `375px` mobile and `1280px` desktop widths with no raw `[ ... ]` brackets in Material You mode. |
