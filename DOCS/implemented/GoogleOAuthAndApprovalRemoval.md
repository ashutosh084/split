# Google OAuth Support, Approval Flow Removal & User Blocking

> **Status**: Spec — Not Yet Implemented  
> **Date**: 2026-10-14  
> **Scope**: Backend (Hono/CF Worker) + Frontend (Next.js SPA) + D1 Migration (`007_oauth_and_user_management.sql`)

---

## Table of Contents

1. [Overview](#1-overview)
2. [Design Decisions & Rationale](#2-design-decisions--rationale)
3. [Database Migration — `007_oauth_and_user_management.sql`](#3-database-migration)
4. [Backend Changes](#4-backend-changes)
5. [Frontend Changes](#5-frontend-changes)
6. [Infrastructure & Secrets](#6-infrastructure--secrets)
7. [Account Linking Logic](#7-account-linking-logic)
8. [Approval Flow Removal](#8-approval-flow-removal)
9. [Admin User Blocking / Banning](#9-admin-user-blocking--banning)
10. [Search Bars — Admin Panel & Friend List](#10-search-bars--admin-panel--friend-list)
11. [Security Considerations](#11-security-considerations)
12. [Test Plan](#12-test-plan)
13. [Files Changed Summary](#13-files-changed-summary)

---

## 1. Overview

This document specifies a coordinated set of user authentication and management upgrades for the Split expense manager:

| Change | Summary |
|:-------|:--------|
| **Add Google OAuth** | Allow users to sign in / register with their Google account via OAuth 2.0 Authorization Code flow. Existing email/username + password login remains supported. Existing accounts are linked by verified email. |
| **Remove Approval Flow** | All new user registrations (email+password and Google OAuth) are immediately active. The admin approval gate (`is_approved`) is retired. |
| **Admin User Block / Ban** | Replace the previous user removal action with a block/ban action in the Admin panel. Blocked users cannot log in or authenticate, but all their expenses, owed balances, and historical records remain intact and visible to everyone else. |
| **Search in Admin Panel** | Add a search bar to filter users in the Admin panel by email or username (and display name). |
| **Search in Friend List** | Add a search bar in the Friends tab (`FriendList` section, not the Add Friend form) to quickly filter existing friends by name, email, or username. |

All changes ship together under migration `backend/migrations/007_oauth_and_user_management.sql`.

---

## 2. Design Decisions & Rationale

### 2.1 Google Only (No GitHub / Apple)
Google accounts are near-universal across the user base. GitHub is developer-niche, and Apple adds significant complexity (paid developer account, secret signing key rotation, and restricted scopes). The `OAuthAccounts` table schema is generic (`provider` string) so other providers can be added in the future without schema changes.

### 2.2 Retain Email / Username + Password Login
Users retain full access to their existing credentials. An existing user can log in with email/username and password, or click "Sign in with Google" with their matching Google account.

### 2.3 Sentinel Password Hash for OAuth-Only Users
When a user signs up exclusively via Google OAuth, a row in `Users` is created with:
```text
password_hash = 'OAUTH_ONLY_NO_PASSWORD'
```

**Why a sentinel instead of nullable column?**
- `Users.password_hash` has a `NOT NULL` constraint from `001_initial.sql`.
- SQLite does not support `ALTER COLUMN ... DROP NOT NULL`.
- Recreating the entire table risks data loss on production D1 instances.
- The sentinel is a plain text string that **can never match a valid SHA-256 digest** (SHA-256 output is always 64 hexadecimal characters).
- **Explicit error message**: If an OAuth-only user attempts password login, the backend detects `user.password_hash === 'OAUTH_ONLY_NO_PASSWORD'` before hashing and returns:
  ```json
  { "error": "This account uses Google Sign-In. Please sign in with Google." }
  ```

### 2.4 Removal of the Approval Gate
- The old registration gate (`is_approved = 0`) caused friction and required manual admin intervention before new users could split expenses.
- With approval removed, all newly registered accounts default to active.
- Migration `007` backfills `is_approved = 1` for any existing pending accounts.
- The `is_approved` column remains in the table to avoid risky schema rewrites, but is no longer used for login gating.

### 2.5 Admin User Block / Ban (Explicit `is_blocked` Column)
- **Why not delete users?** Deleting users (`DELETE FROM Users WHERE id = ?`) breaks referential integrity for past expenses, splits, tags, and groups, or causes cascade deletion of financial ledgers.
- **Why an explicit `is_blocked` column?** Instead of confusingly repurposing `is_approved = 0`, an explicit `is_blocked INTEGER NOT NULL DEFAULT 0` column clearly expresses intent.
- **Blocked user behavior**:
  - The user **cannot log in** via password or Google OAuth (returns `403 Forbidden`).
  - Active sessions checking `/api/auth/me` are rejected with `403 Forbidden`, evicting their token immediately.
  - All debts, credits, group memberships, and friend connections remain 100% visible to everyone.
  - The block is completely **reversible**: admins can click `[ UNBLOCK ]` to restore access.
  - Admins cannot block other admins or themselves.

### 2.6 Search Bars (Client-Side Filtering)
1. **Admin Panel**: Users are already loaded via `getAllUsers()`. A real-time client-side filter input filters the displayed rows by matching email, username, or display name.
2. **Friend List**: Existing friends are already loaded into React state in `FriendList.tsx`. A search input placed right above the friends grid filters existing friends by name, email, or username.

---

## 3. Database Migration

### File: `backend/migrations/007_oauth_and_user_management.sql`

```sql
-- Split App: Google OAuth support, approval retirement, and user blocking
-- Run with: npx wrangler d1 execute split-db --local --file=./migrations/007_oauth_and_user_management.sql

-- ============================================================
-- 1. OAuth Accounts table (links external OAuth identities)
-- ============================================================
CREATE TABLE IF NOT EXISTS OAuthAccounts (
    id                  TEXT PRIMARY KEY,
    user_id             TEXT NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    provider            TEXT NOT NULL,            -- 'google'
    provider_account_id TEXT NOT NULL,            -- Google 'sub' claim
    email               TEXT,                     -- Profile email
    created_at          TEXT DEFAULT (datetime('now')),
    UNIQUE(provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_user     ON OAuthAccounts(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_provider ON OAuthAccounts(provider, provider_account_id);

-- ============================================================
-- 2. Retire approval flow — approve all historical users
-- ============================================================
UPDATE Users SET is_approved = 1 WHERE is_approved = 0;

-- ============================================================
-- 3. Add explicit is_blocked column for Admin block / ban
-- ============================================================
ALTER TABLE Users ADD COLUMN is_blocked INTEGER NOT NULL DEFAULT 0;
```

---

## 4. Backend Changes

### 4.1 New File: `backend/src/routes/oauth.ts`

Implements Google OAuth 2.0 Authorization Code flow with CSRF protection:

#### Route: `GET /api/oauth/google/login`
- Generates a cryptographically random 32-byte hex `state`.
- Sets an HTTP-only cookie: `oauth_state=<state>; HttpOnly; SameSite=Lax; Path=/api/oauth; Max-Age=300`.
- Redirects to Google's authorization endpoint:
  ```
  https://accounts.google.com/o/oauth2/v2/auth
    ?client_id=<GOOGLE_CLIENT_ID>
    &redirect_uri=<GOOGLE_REDIRECT_URI>
    &response_type=code
    &scope=openid email profile
    &access_type=online
    &prompt=select_account
    &state=<state>
  ```

#### Route: `GET /api/oauth/google/callback`
1. Validates query parameter `state` against incoming `oauth_state` cookie. If missing or mismatched, returns `403 CSRF state mismatch`. Clears cookie.
2. Checks for Google error parameter (`?error=access_denied`). If present, redirects to `${c.env.CORS_ORIGIN}/?auth_error=access_denied`.
3. Exchanges authorization code for tokens via `POST https://oauth2.googleapis.com/token`.
4. Parses `id_token` JWT payload containing `{ sub, email, name }`.
5. Executes account linking / creation logic (see [Section 7](#7-account-linking-logic)).
6. **Block check**: If the resolved user has `is_blocked === 1`, aborts login and redirects to `${c.env.CORS_ORIGIN}/?auth_error=account_blocked`.
7. Issues standard 24h JWT token and sets `auth_token` cookie via `Set-Cookie`.
8. Redirects to `${c.env.CORS_ORIGIN}/`.

### 4.2 Modified File: `backend/src/types.ts`

Update `Bindings` and `Variables`:

```typescript
export type Bindings = {
  DB: D1Database;
  JWT_SECRET: string;
  CORS_ORIGIN: string;
  GEMINI_API_KEY?: string;
  // --- OAuth ---
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
};
```

### 4.3 Modified File: `backend/src/index.ts`

Mount `/api/oauth` publicly before `authMiddleware`:

```typescript
import { oauthRoutes } from "./routes/oauth";

// ... CORS and health check ...

app.route("/api/auth", authRoutes);
app.route("/api/oauth", oauthRoutes); // Public OAuth routes
app.route("/api/admin", adminRoutes);
// ...
```

### 4.4 Modified File: `backend/src/routes/auth.ts`

1. **`POST /register`**:
   - Creates users with `is_approved = 1, is_blocked = 0`.
   - First user bootstrap remains (`is_admin = 1`).
   - Changes response message to `"Registration successful. You may now log in."`.

2. **`POST /login`**:
   - Checks `is_blocked`:
     ```typescript
     if (user.is_blocked) {
       return c.json({ error: "Your account has been blocked by an administrator." }, 403);
     }
     ```
   - Checks OAuth sentinel password:
     ```typescript
     if (user.password_hash === "OAUTH_ONLY_NO_PASSWORD") {
       return c.json({ error: "This account uses Google Sign-In. Please sign in with Google." }, 400);
     }
     ```
   - Removes old `!user.is_approved` check.

3. **`GET /me`**:
   - Query selects `is_blocked`:
     ```sql
     SELECT id, email, name, username, is_admin, is_blocked FROM Users WHERE id = ?
     ```
   - If `user.is_blocked === 1`, returns `401 / 403 Unauthorized` so that blocked sessions are revoked on refresh.

### 4.5 Modified File: `backend/src/routes/admin.ts`

- **Remove** `GET /api/admin/users/pending` and `PATCH /api/admin/users/:id/approve`.
- **Remove** `DELETE /api/admin/users/:id` (destruction replaced by non-destructive blocking).
- **Add** `PATCH /api/admin/users/:id/block`:
  ```typescript
  adminRoutes.patch("/users/:id/block", async (c) => {
    const targetId = c.req.param("id");
    const db = c.env.DB;
    const currentUser = c.get("user");

    if (currentUser.userId === targetId) {
      return c.json({ error: "Cannot block your own account" }, 400);
    }

    const target = await db
      .prepare("SELECT is_admin FROM Users WHERE id = ?")
      .bind(targetId)
      .first<{ is_admin: number }>();

    if (!target) return c.json({ error: "User not found" }, 404);
    if (target.is_admin) return c.json({ error: "Cannot block an administrator" }, 403);

    await db.prepare("UPDATE Users SET is_blocked = 1 WHERE id = ?").bind(targetId).run();
    return c.json({ message: "User blocked successfully" });
  });
  ```
- **Add** `PATCH /api/admin/users/:id/unblock`:
  ```typescript
  adminRoutes.patch("/users/:id/unblock", async (c) => {
    const targetId = c.req.param("id");
    const db = c.env.DB;

    await db.prepare("UPDATE Users SET is_blocked = 0 WHERE id = ?").bind(targetId).run();
    return c.json({ message: "User unblocked successfully" });
  });
  ```
- `GET /api/admin/users` returns `id, name, email, username, is_admin, is_blocked, created_at`.

### 4.6 Configuration Files (`wrangler.toml` and `.dev.vars`)

**`backend/wrangler.toml`**:
```toml
[vars]
GOOGLE_CLIENT_ID = "<production-client-id>"
GOOGLE_REDIRECT_URI = "https://split-api.<account>.workers.dev/api/oauth/google/callback"
```

**`backend/.dev.vars`**:
```env
GOOGLE_CLIENT_ID="<dev-client-id>"
GOOGLE_CLIENT_SECRET="<dev-client-secret>"
GOOGLE_REDIRECT_URI="http://localhost:8787/api/oauth/google/callback"
```

---

## 5. Frontend Changes

### 5.1 Modified File: `frontend/src/lib/api.ts`

1. Update `AdminUser` interface:
   ```typescript
   export interface AdminUser {
     id: string;
     email: string;
     name: string;
     username?: string;
     is_admin: number;
     is_blocked: number;
   }
   ```
2. Remove deprecated functions: `getPendingUsers()`, `approveUser()`, `deleteUser()`.
3. Add new block/unblock API functions:
   ```typescript
   export async function blockUser(userId: string) {
     return apiFetch<{ message: string }>(`/api/admin/users/${userId}/block`, {
       method: "PATCH",
     });
   }

   export async function unblockUser(userId: string) {
     return apiFetch<{ message: string }>(`/api/admin/users/${userId}/unblock`, {
       method: "PATCH",
     });
   }
   ```

### 5.2 Modified File: `frontend/src/app/page.tsx`

1. **Google Sign-In Button**:
   Add tactical `[ SIGN IN WITH GOOGLE ]` button to both Login and Register views with divider:
   ```tsx
   <div className="flex items-center gap-3 my-4">
     <div className="flex-1 border-t border-tac-border" />
     <span className="text-[10px] text-tac-dim font-mono uppercase tracking-wider">or</span>
     <div className="flex-1 border-t border-tac-border" />
   </div>
   <a
     href={`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8787"}/api/oauth/google/login`}
     className="btn-tactical-ghost w-full text-center block"
   >
     [ SIGN IN WITH GOOGLE ]
   </a>
   ```

2. **Handle OAuth Callback Errors**:
   On mount, inspect `window.location.search` for `?auth_error=...`:
   - `account_blocked` → "This account has been blocked by an administrator."
   - `access_denied` → "Google sign-in was cancelled."
   - Clear query string from URL via `window.history.replaceState`.

### 5.3 Modified File: `frontend/src/components/RegisterForm.tsx`

Update success message:
```diff
- setSuccess("Registration successful! You may now sign in after admin approval.");
+ setSuccess("Registration successful! You may now sign in.");
```

### 5.4 Modified File: `frontend/src/components/AdminPanel.tsx`

1. **Header & Stats**:
   - Header renamed from `[ Admin Panel ]` to `[ User Administration ]`.
   - Remove pending approvals badge.
   - Show stats summary: `{totalCount} total users • {blockedCount} blocked`.

2. **Search Input Bar**:
   - Add a tactical search bar above the user table:
   ```tsx
   <div className="mb-4">
     <input
       type="text"
       value={searchQuery}
       onChange={(e) => setSearchQuery(e.target.value)}
       placeholder="FILTER BY EMAIL, USERNAME, OR NAME..."
       className="input-tactical w-full text-xs"
     />
   </div>
   ```
   - Filters `users` state in real-time.

3. **Status Column**:
   - If `user.is_blocked`: `<span className="badge-tactical-danger">BLOCKED</span>`
   - Else: `<span className="badge-tactical-green">ACTIVE</span>`

4. **Action Column**:
   - For non-admin users:
     - If active: Show `[ BLOCK ]` button. Clicking prompts inline `CONFIRM? YES / NO`. Confirming calls `blockUser(user.id)`.
     - If blocked: Show `[ UNBLOCK ]` button. Clicking calls `unblockUser(user.id)`.
   - For admin users: Show `—` (no self-block or admin-block allowed).

### 5.5 Modified File: `frontend/src/components/FriendList.tsx`

1. **Search Bar in Friend List Section**:
   - Above the friends grid (inside the `[ Friends ({friends.length}) ]` block), add a dedicated filter input:
   ```tsx
   <div className="mb-3">
     <input
       type="text"
       value={friendSearch}
       onChange={(e) => setFriendSearch(e.target.value)}
       placeholder="SEARCH FRIENDS BY NAME, EMAIL, OR USERNAME..."
       className="input-tactical w-full text-xs"
     />
   </div>
   ```
2. **Filtered Friends Rendering**:
   - Filters `friends` list by `friend.name`, `friend.email`, or `friend.username`.
   - If search query has no matches, displays:
     ```tsx
     <div className="card-tactical text-center text-tac-dim py-6 font-mono text-xs">
       NO FRIENDS MATCHING "{friendSearch.toUpperCase()}"
     </div>
     ```

---

## 6. Infrastructure & Secrets

### 6.1 Google Cloud Console Setup
1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create an **OAuth 2.0 Client ID** (Type: Web application).
3. Authorized redirect URIs:
   - Local: `http://localhost:8787/api/oauth/google/callback`
   - Production: `https://split-api.<account>.workers.dev/api/oauth/google/callback`
4. Copy Client ID and Client Secret.

### 6.2 Cloudflare Secrets Setup
```bash
cd backend
npx wrangler secret put GOOGLE_CLIENT_SECRET
```
Paste the client secret into the prompt.

---

## 7. Account Linking Logic

When Google returns a validated profile `{ sub, email, name }`:

```mermaid
flowchart TD
    Start["Google Callback (sub, email, name)"] --> Q1{"OAuthAccounts row exists<br/>for (provider='google', sub)?"}
    Q1 -- Yes --> Q1A{"Is user blocked?"}
    Q1A -- Yes --> BlockErr["Redirect with ?auth_error=account_blocked"]
    Q1A -- No --> IssueJWT["Issue JWT & Set Cookie"]
    
    Q1 -- No --> Q2{"User exists in Users<br/>with this email?"}
    Q2 -- Yes --> LinkAccount["INSERT OAuthAccounts (user_id=existing.id)<br/>Keep existing password & profile"]
    LinkAccount --> Q1A
    
    Q2 -- No --> CreateUser["Create new User<br/>password_hash = 'OAUTH_ONLY_NO_PASSWORD'<br/>is_blocked = 0, is_approved = 1"]
    CreateUser --> InsertOAuth["INSERT OAuthAccounts (user_id=new.id)"]
    InsertOAuth --> IssueJWT
```

### Auto-Generating Usernames for OAuth Users:
1. Extract email handle (e.g., `alex.smith@gmail.com` → `alex.smith`).
2. Sanitize to regex `/^[a-zA-Z0-9_.-]+$/`.
3. Check database for collision. If taken, append random 4-digit numeric string (e.g., `alex.smith.8124`).

---

## 8. Approval Flow Removal

### Summary of Changes:
| Area | Before | After |
|:-----|:-------|:------|
| **Registration** | `is_approved = 0` (pending admin) | `is_approved = 1` (immediately active) |
| **Login Check** | Checked `is_approved == 0` | Check removed |
| **Admin Route** | `GET /pending`, `PATCH /approve` | Removed |
| **Admin UI** | Pending list + Approve buttons | Replaced with User Management & Block/Unblock |
| **Historical Data** | Unapproved users locked out | Migration backfills `is_approved = 1` for all |

---

## 9. Admin User Blocking / Banning

### Operational Rules:
1. **Financial Preservation**: Blocked users' existing expense entries, debts, credits, group memberships, and friend lists remain completely untouched. Other users can still settle or view expenses associated with them.
2. **Access Revocation**: Blocked users cannot log in via password or OAuth. Requests to `/api/auth/me` return 401/403, evicting the token from browser storage on next call.
3. **Admin Immunity**: An admin user cannot block another admin user, nor can an admin block their own account.
4. **Reversible**: Unblocking a user immediately restores their ability to log in.

---

## 10. Search Bars — Admin Panel & Friend List

### Admin Panel Search
- Target: Entire list of system users.
- Match targets: `user.email`, `user.username`, `user.name`.
- Performance: Pure client-side filtering over in-memory list (standard array `.filter()`).
- Responsive: Sticky tactical input field above the user table.

### Friend List Search
- Target: Current user's friend connections in `FriendList.tsx`.
- Note: specifically isolated to the friend display roster (does **not** interfere with the `AddFriendForm` component).
- Match targets: `friend.name`, `friend.email`, and optional username.
- Feedback: Clear counter (`[ Friends (X of Y) ]`) when filtered.

---

## 11. Security Considerations

| Risk | Mitigation |
|:-----|:-----------|
| **OAuth CSRF** | Cryptographic random `state` generated and stored in a short-lived `HttpOnly` cookie (`Max-Age=300`), strictly verified upon callback. |
| **Open Redirect** | Callback redirect destination strictly uses configured `c.env.CORS_ORIGIN`, never client-supplied parameters. |
| **Account Takeover via OAuth** | Account linking by email is only executed because Google has already validated email ownership (`email_verified = true`). |
| **Admin Lockout** | Server-side validation forbids blocking users with `is_admin = 1` or self-blocking. |
| **Token Eviction on Block** | `GET /api/auth/me` validates `is_blocked = 0`. Once blocked, the user's active session is terminated upon next API request or page refresh. |

---

## 12. Test Plan

### Manual Verification Matrix

| # | Feature | Test Action | Expected Result |
|:--|:--------|:------------|:----------------|
| 1 | **OAuth Signup** | Click "Sign in with Google" with a new Google account | Account created, username derived, logged in immediately to dashboard |
| 2 | **OAuth Linking** | Register `user@example.com` with password. Logout. Sign in with Google with same email | Links to existing user ID. Existing expenses and password remain intact |
| 3 | **OAuth Sentinel** | Attempt email/password login with an OAuth-only user account | Error: "This account uses Google Sign-In. Please sign in with Google." |
| 4 | **No Approval Wait** | Register new user via registration form | Instantly registered, can log in immediately without waiting for admin |
| 5 | **Admin Block User** | Admin clicks `[ BLOCK ]` on user and confirms | User status updates to `BLOCKED`. User cannot log in (receives 403) |
| 6 | **Admin Unblock User** | Admin clicks `[ UNBLOCK ]` on blocked user | User status updates to `ACTIVE`. User can now log in normally |
| 7 | **Admin Block Immunity** | Admin inspects admin user rows in table | No block button is rendered. Server API rejects self-block or admin-block |
| 8 | **Admin User Search** | Type query into Admin search input | Table filters in real-time to matching emails or usernames |
| 9 | **Friend List Search** | Type friend name/email into Friend List search input | Friends grid filters in real-time. Add Friend form remains unaffected |
| 10 | **Data Integrity** | View group balances involving a blocked user | Balances and split history remain visible and accurate |

---

## 13. Files Changed Summary

| File | Change Type | Summary |
|:-----|:-----------|:--------|
| `backend/migrations/007_oauth_and_user_management.sql` | **New** | Creates `OAuthAccounts`, updates `is_approved = 1`, adds `is_blocked` column |
| `backend/src/routes/oauth.ts` | **New** | Google OAuth redirect and callback routes (~160 lines) |
| `backend/src/routes/admin.ts` | **Modified** | Replaces approval/delete routes with `/users/:id/block` and `/unblock` |
| `backend/src/routes/auth.ts` | **Modified** | Removes approval gate, checks `is_blocked`, checks sentinel password |
| `backend/src/index.ts` | **Modified** | Mounts `/api/oauth` routes |
| `backend/src/types.ts` | **Modified** | Adds Google OAuth bindings |
| `backend/wrangler.toml` & `.dev.vars` | **Modified** | Adds OAuth configuration variables |
| `frontend/src/lib/api.ts` | **Modified** | Adds `blockUser`, `unblockUser`, updates `AdminUser` type |
| `frontend/src/app/page.tsx` | **Modified** | Adds Google Sign-In button and OAuth error banner |
| `frontend/src/components/AdminPanel.tsx` | **Modified** | Adds user search bar, `ACTIVE`/`BLOCKED` badge, and Block/Unblock actions |
| `frontend/src/components/FriendList.tsx` | **Modified** | Adds search bar for existing friends |
| `frontend/src/components/RegisterForm.tsx` | **Modified** | Removes approval notice from registration feedback |
