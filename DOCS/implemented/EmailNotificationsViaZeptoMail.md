# Email Notifications via ZeptoMail

> **Status**: Spec — Not Yet Implemented  
> **Date**: 2026-10-14  
> **Scope**: Backend (Hono/CF Worker) + D1 Migration  
> **Email Provider**: [ZeptoMail by Zoho](https://www.zoho.com/zeptomail/) — transactional email via HTTP REST API

---

## Table of Contents

1. [Overview](#1-overview)
2. [Notification Events](#2-notification-events)
3. [Design Decisions](#3-design-decisions)
4. [ZeptoMail Integration](#4-zeptomail-integration)
5. [Backend Architecture](#5-backend-architecture)
6. [Email Templates (HTML)](#6-email-templates-html)
7. [Trigger Points — Exact Code Locations](#7-trigger-points--exact-code-locations)
8. [Infrastructure & Secrets](#8-infrastructure--secrets)
9. [Error Handling & Resilience](#9-error-handling--resilience)
10. [Test Plan](#10-test-plan)
11. [Files Changed Summary](#11-files-changed-summary)

---

## 1. Overview

Add transactional email notifications to Split for key user-facing events. Emails are sent via ZeptoMail's HTTP REST API from the Cloudflare Worker backend. No database schema changes are required — all notification data is available from existing tables at the point of each trigger.

### Events Covered

| # | Event | Recipient | When |
|:--|:------|:----------|:-----|
| 1 | **Welcome / First Login** | The user who just registered or signed in via OAuth for the first time | On account creation (register or OAuth first-time) |
| 2 | **Expense Added** | All users involved in the expense (split participants) **except** the payer/creator | On expense creation (individual or group) |
| 3 | **Friend Request Received** | The user who received the friend request | On friend request send |
| 4 | **Friend Request Accepted** | The user who originally sent the request | On friend request accept |
| 5 | **Friend Request Declined** | The user who originally sent the request | On friend request reject |
| 6 | **Account Blocked / Suspended** | The user whose account was blocked | On admin user block |
| 7 | **Added to Group** | Members included in the group **except** creator | On group creation or adding members |



---

## 2. Notification Events — Detailed

### 2.1 Welcome Email

**Trigger**: `POST /api/auth/register` (email+password) or OAuth callback creating a new user.

**Recipient**: The newly created user.

**Data available at trigger point**:
- `user.name`
- `user.email`
- `user.username`

**Email content**:
- Subject: `Welcome to Split, {name}!`
- Body: Welcome message, brief "what you can do" list, link to the app.

**Not sent for**: Returning logins (only on account creation).

---

### 2.2 Expense Added

**Trigger**: `POST /api/expenses` (individual expense) and `POST /api/groups/:id/expenses` (group expense).

**Recipients**: All users in the expense splits **except** the payer. For a group expense, this may include multiple people.

**Data available at trigger point**:

From the expense creation flow in [`expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts):
- `expenseName` — the expense name/description
- `amount` — total expense amount
- `payer` — the user who paid (name + email from context/DB)
- For each split participant: `userId`, `amountOwed` — user details fetched via the splits friend validation query

From [`groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts) (group expenses):
- Same as above, plus `groupName` from the group record

**Required DB lookup at notification time**: Fetch `name` and `email` for each split user ID. These are already queried during expense creation for validation — we reuse that data.

**Email content**:
- Subject: `{payerName} added an expense: {expenseName}`
- Body: Expense name, total amount, your share (`amountOwed`), payer name, group name (if group expense), link to the app.

**Batching note**: If an expense has 5 split participants, 4 emails are sent (excluding payer). Each email is personalized with the recipient's specific `amountOwed`. These are sent as individual API calls (not ZeptoMail batch), since each email has unique merge data.

---

### 2.3 Friend Request Received

**Trigger**: `POST /api/friends` when a new `FriendRequests` row is inserted with `status = 'pending'`.

**Recipient**: The user identified by `to_user_id`.

**Data available at trigger point**:

From [`friends.ts`](file:///D:/projects/split_ws/backend/src/routes/friends.ts):
- `fromUser` (the requester): `name`, `email` — available from the authenticated user context + DB lookup
- `toUser` (the recipient): `name`, `email` — fetched during the "find recipient by email" query

**Email content**:
- Subject: `{fromUserName} sent you a friend request on Split`
- Body: "{fromUserName} ({fromUserEmail}) wants to connect with you on Split.", link to the app.

**Not sent when**: The friend request auto-accepts (mutual/bidirectional case where both users already sent requests to each other). In that case, the accept notification is sent instead.

---

### 2.4 Friend Request Accepted

**Trigger**: `POST /api/friends/requests/:id/accept`.

**Recipient**: The user who originally sent the friend request (`from_user_id`).

**Data available at trigger point**:

From [`friends.ts`](file:///D:/projects/split_ws/backend/src/routes/friends.ts):
- `request.from_user_id` — the original sender
- Accepting user: `name`, `email` — from the authenticated user context
- Original sender: `name`, `email` — fetched from `Users` table using `from_user_id`

**Email content**:
- Subject: `{accepterName} accepted your friend request on Split`
- Body: "{accepterName} is now your friend on Split. You can now split expenses together.", link to the app.

---

### 2.5 Friend Request Declined

**Trigger**: `POST /api/friends/requests/:id/reject`.

**Recipient**: The user who originally sent the friend request (`from_user_id`).

**Data available at trigger point**:
- `request.from_user_id` — original sender (recipient of notification)
- Rejecting user: `name`, `email` — from authenticated user context
- Original sender: `name`, `email` — fetched from `Users` table using `from_user_id`

**Email content**:
- Subject: `Your friend request was declined on Split`
- Body: "{rejecterName} has declined your friend request on Split.", link to the app.

---

### 2.6 Account Blocked / Suspended

**Trigger**: `PATCH /api/admin/users/:id/block`.

**Recipient**: The user whose account was blocked (`id`).

**Data available at trigger point**:
- Target user: `name`, `email` — fetched from `Users` table
- Admin user: `currentUser` — performing the action

**Email content**:
- Subject: `Account Notice: Your Split account has been suspended`
- Body: Notification explaining account suspension, preservation of financial data, and instructions to contact the administrator.

---

## 3. Design Decisions

### 3.1 Fire-and-Forget (Non-Blocking)

Email sending **must not block** the API response. The user should get their `201 Created` (expense) or `200 OK` (friend accept) immediately, regardless of whether the email succeeds or fails.

**Implementation**: Use `c.executionCtx.waitUntil(sendEmailPromise)` — a Cloudflare Workers API that extends the worker's lifetime to complete the email send after the response is returned to the client. This is the idiomatic CF Workers pattern for background work.

```typescript
// Inside a route handler:
const response = c.json({ message: "Expense created", expenseId }, 201);

// Fire-and-forget: send emails after response
c.executionCtx.waitUntil(
  sendExpenseNotifications(db, expenseDetails, splits, payerUser, env)
);

return response;
```

### 3.2 No Email Preferences Table (V1)

For V1, all users receive all notifications. A future enhancement can add a `UserNotificationPreferences` table with per-event opt-out toggles, but that's out of scope for this change. This avoids a migration and keeps the implementation small.

### 3.3 Inline HTML Templates (No External Template System)

Email HTML is constructed inline in the backend using template literal strings. ZeptoMail supports server-side templates (`template_key`), but using inline HTML avoids the external dependency on ZeptoMail's template editor and keeps everything version-controlled in the codebase.

The templates follow the Split tactical design language (dark background, green monospace text, bracketed headers) to maintain brand consistency.

### 3.4 Single `sendEmail` Utility Function

All email sending goes through one utility function that wraps ZeptoMail's API. This centralizes auth, error handling, and logging.

---

## 4. ZeptoMail Integration

### 4.1 API Details

| Setting | Value |
|:--------|:------|
| **Endpoint** | `https://api.zeptomail.in/v1.1/email` (`.in` for India data center; adjust per your ZeptoMail account region) |
| **Method** | `POST` |
| **Auth Header** | `Authorization: Zoho-enczapikey <ZEPTOMAIL_API_KEY>` |
| **Content-Type** | `application/json` |

### 4.2 Request Payload Structure

```json
{
  "from": {
    "address": "noreply@split.asphome.in",
    "name": "Split"
  },
  "to": [
    {
      "email_address": {
        "address": "recipient@example.com",
        "name": "Recipient Name"
      }
    }
  ],
  "subject": "Email Subject",
  "htmlbody": "<html>...</html>"
}
```

### 4.3 Response Handling

| Status | Meaning | Action |
|:-------|:--------|:-------|
| `200` / `201` | Email accepted for delivery | Log success |
| `400` | Bad request (invalid payload) | Log error, do not retry |
| `401` | Invalid API key | Log error, do not retry |
| `429` | Rate limited | Log warning (could retry, but V1 just logs) |
| `5xx` | ZeptoMail server error | Log error (could retry, but V1 just logs) |

---

## 5. Backend Architecture

### 5.1 New File: `backend/src/utils/email.ts`

Core email utility module (~100-130 lines):

```typescript
// --- Types ---

interface EmailRecipient {
  address: string;
  name: string;
}

interface SendEmailParams {
  to: EmailRecipient;
  subject: string;
  htmlBody: string;
}

// --- Core send function ---

export async function sendEmail(
  params: SendEmailParams,
  env: { ZEPTOMAIL_API_KEY: string; ZEPTOMAIL_FROM_ADDRESS: string }
): Promise<void> {
  const { to, subject, htmlBody } = params;

  const payload = {
    from: {
      address: env.ZEPTOMAIL_FROM_ADDRESS,
      name: "Split",
    },
    to: [{ email_address: { address: to.address, name: to.name } }],
    subject,
    htmlbody: htmlBody,
  };

  try {
    const res = await fetch("https://api.zeptomail.in/v1.1/email", {
      method: "POST",
      headers: {
        "Authorization": `Zoho-enczapikey ${env.ZEPTOMAIL_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`[EMAIL] Failed to send to ${to.address}: ${res.status} ${body}`);
    } else {
      console.log(`[EMAIL] Sent "${subject}" to ${to.address}`);
    }
  } catch (err) {
    console.error(`[EMAIL] Error sending to ${to.address}:`, err);
  }
}
```

### 5.2 New File: `backend/src/utils/email-templates.ts`

HTML template builder functions (~150-200 lines):

```typescript
export function welcomeEmail(userName: string): { subject: string; html: string } {
  return {
    subject: `Welcome to Split, ${userName}!`,
    html: buildTemplate({
      heading: "[ WELCOME TO SPLIT ]",
      body: `<p>Hello <strong>${userName}</strong>,</p>
             <p>Your account is ready. Start splitting expenses with friends.</p>`,
      cta: { label: "[ OPEN SPLIT ]", url: APP_URL },
    }),
  };
}

export function expenseAddedEmail(params: {
  recipientName: string;
  payerName: string;
  expenseName: string;
  totalAmount: number;
  yourShare: number;
  groupName?: string;
}): { subject: string; html: string } { ... }

export function friendRequestReceivedEmail(params: {
  recipientName: string;
  fromUserName: string;
  fromUserEmail: string;
}): { subject: string; html: string } { ... }

export function friendRequestAcceptedEmail(params: {
  recipientName: string;
  accepterName: string;
}): { subject: string; html: string } { ... }

// --- Shared template wrapper ---

function buildTemplate(opts: {
  heading: string;
  body: string;
  cta?: { label: string; url: string };
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin:0; padding:0; background-color:#0a0f0a; font-family:'Courier New',monospace;">
      <div style="max-width:560px; margin:0 auto; padding:32px 24px;">
        <!-- Header -->
        <div style="border-bottom:1px solid #1a3a1a; padding-bottom:16px; margin-bottom:24px;">
          <h1 style="color:#00ff88; font-size:20px; letter-spacing:0.15em; text-transform:uppercase; margin:0;">
            [ SPLIT ]
          </h1>
        </div>

        <!-- Heading -->
        <h2 style="color:#88ffbb; font-size:14px; letter-spacing:0.2em; text-transform:uppercase; margin:0 0 16px;">
          ${opts.heading}
        </h2>

        <!-- Body -->
        <div style="color:#a0c4a0; font-size:14px; line-height:1.6;">
          ${opts.body}
        </div>

        <!-- CTA Button -->
        ${opts.cta ? `
        <div style="margin-top:24px;">
          <a href="${opts.cta.url}"
             style="display:inline-block; padding:10px 24px; background-color:#0d2d0d; border:1px solid #00ff88;
                    color:#00ff88; text-decoration:none; font-family:'Courier New',monospace; font-size:12px;
                    letter-spacing:0.15em; text-transform:uppercase;">
            ${opts.cta.label}
          </a>
        </div>` : ""}

        <!-- Footer -->
        <div style="margin-top:32px; padding-top:16px; border-top:1px solid #1a3a1a;">
          <p style="color:#4a6a4a; font-size:11px; letter-spacing:0.1em; text-transform:uppercase; margin:0;">
            Split — Expense Manager
          </p>
        </div>
      </div>
    </body>
    </html>
  `;
}
```

The template uses inline CSS (required for email clients) and matches the Split tactical design language: dark background (`#0a0f0a`), green monospace text (`#00ff88`), bracketed headers, uppercase tracking.

### 5.3 Notification Dispatcher Functions

Higher-level functions that collect data and call `sendEmail`. These live in `email.ts` or a separate `email-notifications.ts`:

```typescript
/**
 * Send expense notifications to all split participants except payer.
 * Called via waitUntil() — runs after response is sent.
 */
export async function notifyExpenseAdded(
  db: D1Database,
  env: EmailEnv,
  expense: { name: string; amount: number; payerId: string; payerName: string; groupName?: string },
  splits: Array<{ userId: string; amountOwed: number }>
): Promise<void> {
  // Fetch user details for all split participants
  const userIds = splits.map(s => s.userId).filter(id => id !== expense.payerId);
  if (userIds.length === 0) return;

  // Batch query for user names/emails
  const placeholders = userIds.map(() => "?").join(",");
  const users = await db
    .prepare(`SELECT id, name, email FROM Users WHERE id IN (${placeholders})`)
    .bind(...userIds)
    .all<{ id: string; name: string; email: string }>();

  // Send individual emails (each has unique amountOwed)
  const promises = users.results.map(user => {
    const split = splits.find(s => s.userId === user.id);
    if (!split) return Promise.resolve();

    const { subject, html } = expenseAddedEmail({
      recipientName: user.name,
      payerName: expense.payerName,
      expenseName: expense.name,
      totalAmount: expense.amount,
      yourShare: split.amountOwed,
      groupName: expense.groupName,
    });

    return sendEmail({ to: { address: user.email, name: user.name }, subject, htmlBody: html }, env);
  });

  await Promise.allSettled(promises);
}
```

---

## 6. Email Templates (Content)

### 6.1 Welcome Email

```
Subject: Welcome to Split, John!

[ SPLIT ]
──────────────────────

[ WELCOME TO SPLIT ]

Hello John,

Your account is ready. Start splitting expenses
with friends and groups.

• Add friends and create groups
• Log expenses and split them
• Track who owes what

[ OPEN SPLIT ]

──────────────────────
Split — Expense Manager
```

### 6.2 Expense Added Email

```
Subject: John paid for Dinner — you owe ₹250.00

[ SPLIT ]
──────────────────────

[ NEW EXPENSE ]

John added an expense:

  Expense:  Dinner
  Total:    ₹1,000.00
  Your share: ₹250.00
  Group:    Weekend Trip  (if group expense)

[ VIEW IN SPLIT ]

──────────────────────
Split — Expense Manager
```

### 6.3 Friend Request Received Email

```
Subject: John sent you a friend request on Split

[ SPLIT ]
──────────────────────

[ FRIEND REQUEST ]

John (john@example.com) wants to connect
with you on Split.

Accept the request to start splitting
expenses together.

[ OPEN SPLIT ]

──────────────────────
Split — Expense Manager
```

### 6.4 Friend Request Accepted Email

```
Subject: Jane accepted your friend request on Split

[ SPLIT ]
──────────────────────

[ REQUEST ACCEPTED ]

Jane is now your friend on Split.

You can now split expenses together.

[ OPEN SPLIT ]

──────────────────────
Split — Expense Manager
```

---

## 7. Trigger Points — Exact Code Locations

### 7.1 Welcome Email

| File | Route/Location | Insertion Point |
|:-----|:---------------|:----------------|
| [`backend/src/routes/auth.ts`](file:///D:/projects/split_ws/backend/src/routes/auth.ts) | `POST /register` — after successful `INSERT INTO Users` | After the `db.prepare(...).run()` call, before `return c.json(...)` |
| `backend/src/routes/oauth.ts` (new) | OAuth callback — Scenario A (new user created) | After inserting the new user + OAuthAccounts row |

```typescript
// auth.ts — register route, after DB insert:
c.executionCtx.waitUntil(
  sendWelcomeEmail(env, { name, email })
);
return c.json({ message: "Registration successful..." }, 201);
```

### 7.2 Expense Added

| File | Route/Location | Insertion Point |
|:-----|:---------------|:----------------|
| [`backend/src/routes/expenses.ts`](file:///D:/projects/split_ws/backend/src/routes/expenses.ts) | `POST /` — after `db.batch([...])` succeeds | After the batch insert, before `return c.json(...)` |
| [`backend/src/routes/groups.ts`](file:///D:/projects/split_ws/backend/src/routes/groups.ts) | `POST /:id/expenses` — after `db.batch([...])` succeeds | Same pattern |

```typescript
// expenses.ts — after successful batch insert:
c.executionCtx.waitUntil(
  notifyExpenseAdded(db, env, {
    name: expenseName,
    amount,
    payerId: userId,
    payerName: user.name, // from context or DB
  }, splits)
);
return c.json({ message: "Expense created", expenseId }, 201);
```

**Data availability note**: The payer's name must be fetched. Currently the `user` context from JWT only contains `userId` and `email`. The payer's `name` needs one extra query: `SELECT name FROM Users WHERE id = ?` (bound to `userId`). Alternatively, we can add `name` to the JWT payload — but that's a broader change. For V1, the extra query is acceptable since it runs inside `waitUntil` (non-blocking).

### 7.3 Friend Request Received

| File | Route/Location | Insertion Point |
|:-----|:---------------|:----------------|
| [`backend/src/routes/friends.ts`](file:///D:/projects/split_ws/backend/src/routes/friends.ts) | `POST /` — after `INSERT INTO FriendRequests` with `status = 'pending'` | After the insert, before `return c.json(...)` |

```typescript
// friends.ts — after inserting pending friend request:
c.executionCtx.waitUntil(
  sendFriendRequestEmail(env, {
    toName: recipient.name,
    toEmail: recipient.email,
    fromName: senderName,
    fromEmail: senderEmail,
  })
);
return c.json({ message: "Friend request sent", requestId }, 201);
```

**Data availability**: Both `recipient` (looked up by email) and `sender` (from auth context + Users query) data are already available at this point in the existing code.

### 7.4 Friend Request Accepted

| File | Route/Location | Insertion Point |
|:-----|:---------------|:----------------|
| [`backend/src/routes/friends.ts`](file:///D:/projects/split_ws/backend/src/routes/friends.ts) | `POST /requests/:id/accept` — after updating status and inserting `Friends` rows | After the DB writes, before `return c.json(...)` |

```typescript
// friends.ts — after accepting friend request:
c.executionCtx.waitUntil(
  sendFriendAcceptedEmail(env, db, {
    originalSenderUserId: request.from_user_id,
    accepterName: currentUser.name,
  })
);
return c.json({ message: "Friend request accepted" });
```

**Data availability**: The `request.from_user_id` is available from the fetched request row. The original sender's `name` and `email` need a `SELECT name, email FROM Users WHERE id = ?` query — this runs inside `waitUntil`.

---

## 8. Infrastructure & Secrets

### 8.1 ZeptoMail Account Setup

1. Sign up at [ZeptoMail](https://www.zoho.com/zeptomail/).
2. Add and verify your sending domain (`split.asphome.in`).
3. Create a **Mail Agent** for transactional emails.
4. Generate a **Send Mail API Key** (found under the Mail Agent settings).
5. Note the API endpoint region — use `api.zeptomail.in` for India DC.

### 8.2 Environment Variables

**`backend/src/types.ts`** — add to `Bindings`:

```typescript
export type Bindings = {
  // ... existing ...
  ZEPTOMAIL_API_KEY: string;
  ZEPTOMAIL_FROM_ADDRESS: string;   // e.g. "noreply@split.asphome.in"
  ZEPTOMAIL_API_URL?: string;       // optional override, defaults to "https://api.zeptomail.in/v1.1/email"
};
```

**`backend/.dev.vars`**:

```env
ZEPTOMAIL_API_KEY="Zoho-enczapikey <your-dev-key>"
ZEPTOMAIL_FROM_ADDRESS="noreply@split.asphome.in"
```

**Production secrets** (via `wrangler secret put`):

```bash
cd backend
npx wrangler secret put ZEPTOMAIL_API_KEY
# Paste the production Send Mail API key when prompted
```

**`backend/wrangler.toml`** — add non-secret vars:

```toml
[vars]
# ... existing ...
ZEPTOMAIL_FROM_ADDRESS = "noreply@split.asphome.in"
```

### 8.3 Domain Verification

ZeptoMail requires domain verification (DNS TXT/CNAME records) before sending. Add the required records to your `split.asphome.in` DNS zone. ZeptoMail's dashboard provides the exact records after you add the domain.

---

## 9. Error Handling & Resilience

### 9.1 Failure Isolation

Email failures **never** cause API errors for the user. The `sendEmail` function catches all exceptions and logs them. The `waitUntil` pattern ensures the response is already sent before email dispatch begins.

### 9.2 No Retry Queue (V1)

For V1, failed emails are **logged and dropped**. No retry queue, no dead-letter table. Reasons:
- Cloudflare Workers don't have built-in durable queues (Queues is a separate product).
- Adding a retry mechanism (D1 outbox table + scheduled worker) significantly increases scope.
- Transactional email delivery rates via ZeptoMail are high (~99%+).
- The events aren't critical — users can always open the app.

A future V2 could add Cloudflare Queues or a D1-based outbox for guaranteed delivery.

### 9.3 Rate Limiting Awareness

ZeptoMail enforces per-agent daily limits. For a small user base, this is unlikely to be hit. The `sendEmail` function logs `429` responses for monitoring.

### 9.4 Local Dev Behavior

In local dev, email sending can be:
- **Disabled** by not setting `ZEPTOMAIL_API_KEY` in `.dev.vars` — the `sendEmail` function checks for the key and skips if absent.
- **Logged only** — print the email subject/recipient to console without calling ZeptoMail.

```typescript
export async function sendEmail(params: SendEmailParams, env: EmailEnv): Promise<void> {
  if (!env.ZEPTOMAIL_API_KEY) {
    console.log(`[EMAIL-DRY] Would send "${params.subject}" to ${params.to.address}`);
    return;
  }
  // ... actual send ...
}
```

---

## 10. Test Plan

### Manual Test Cases

| # | Scenario | Trigger | Expected |
|:--|:---------|:--------|:---------|
| 1 | **Welcome email on register** | Register a new user via email+password | Welcome email received at registered email |
| 2 | **Welcome email on OAuth** | Sign in with Google (new user) | Welcome email received at Google email |
| 3 | **No welcome on returning login** | Log in with existing user | No email sent |
| 4 | **Expense notification — individual** | Create expense split between 2 friends | Non-payer friend receives email with their share amount |
| 5 | **Expense notification — group** | Create group expense with 4 members | 3 non-payer members each receive personalized email |
| 6 | **Payer excluded** | Create expense | Payer does NOT receive an email |
| 7 | **Friend request email** | Send friend request | Recipient receives "friend request" email |
| 8 | **Friend accept email** | Accept friend request | Original sender receives "accepted" email |
| 9 | **API response not delayed** | Create expense with slow ZeptoMail response | API returns 201 immediately; email sends in background |
| 10 | **Graceful failure** | ZeptoMail key invalid / service down | API still returns success; error logged to console |
| 11 | **Local dev dry run** | No `ZEPTOMAIL_API_KEY` set | Console logs `[EMAIL-DRY]` messages, no HTTP calls |

---

## 11. Files Changed Summary

| File | Change Type | Summary |
|:-----|:-----------|:--------|
| `backend/src/utils/email.ts` | **New** | Core `sendEmail()` function wrapping ZeptoMail API (~60-80 lines) |
| `backend/src/utils/email-templates.ts` | **New** | HTML template builders for all 4 events + shared `buildTemplate()` (~150-200 lines) |
| `backend/src/utils/email-notifications.ts` | **New** | Higher-level dispatchers: `notifyExpenseAdded()`, `sendWelcomeEmail()`, `sendFriendRequestEmail()`, `sendFriendAcceptedEmail()` (~100-130 lines) |
| `backend/src/types.ts` | **Modified** | Add `ZEPTOMAIL_API_KEY`, `ZEPTOMAIL_FROM_ADDRESS`, `ZEPTOMAIL_API_URL?` to `Bindings` (+3 lines) |
| `backend/src/routes/auth.ts` | **Modified** | Add `waitUntil(sendWelcomeEmail(...))` in register handler (+5 lines) |
| `backend/src/routes/oauth.ts` | **Modified** | Add `waitUntil(sendWelcomeEmail(...))` in OAuth new-user flow (+5 lines) |
| `backend/src/routes/expenses.ts` | **Modified** | Add `waitUntil(notifyExpenseAdded(...))` in expense creation (+8 lines) |
| `backend/src/routes/groups.ts` | **Modified** | Add `waitUntil(notifyExpenseAdded(...))` in group expense creation (+8 lines) |
| `backend/src/routes/friends.ts` | **Modified** | Add `waitUntil(...)` for friend request sent + accepted (+10 lines) |
| `backend/wrangler.toml` | **Modified** | Add `ZEPTOMAIL_FROM_ADDRESS` var (+1 line) |
| `backend/.dev.vars` | **Modified** | Add `ZEPTOMAIL_API_KEY`, `ZEPTOMAIL_FROM_ADDRESS` (+2 lines) |
| **Total new code** | | **~310-420 lines** across 3 new files |
| **Total modified code** | | **~40 lines** across 7 existing files |
| **Database migration** | | **None required** |

### Dependency on OAuth Spec

The welcome email trigger in `oauth.ts` depends on the [Google OAuth spec](./GoogleOAuthAndApprovalRemoval.md) being implemented first. If OAuth ships separately, the `oauth.ts` welcome email trigger is added when that file is created.

All other notification triggers (expense, friend request, friend accept) are independent and can be implemented immediately.
