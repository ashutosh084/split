# Third-Party Integration API Specification (v1)

> **Status**: Ready for Implementation  
> **Date**: 2026-10-14  
> **Scope**: Backend API (`/api/v1/*`) + Cloudflare Workers Middleware + Cloudflare Secrets  
> **Target Audience**: Third-party automation (Apple Shortcuts, Zapier, Telegram Bots, Bank SMS parsers, CLI tools, IoT scripts)

---

## Table of Contents

1. [Executive Summary & Motivation](#1-executive-summary--motivation)
2. [Authentication & Security Architecture](#2-authentication--security-architecture)
3. [Identifier Resolution (Usernames, Emails, UUIDs)](#3-identifier-resolution)
4. [Endpoint Catalog (The 5 APIs)](#4-endpoint-catalog)
   - [4.1 GET /api/v1/users](#41-get-apiv1users-user-directory--search)
   - [4.2 GET /api/v1/groups](#42-get-apiv1groups-group-directory--members)
   - [4.3 POST /api/v1/expenses](#43-post-apiv1expenses-create-expense)
   - [4.4 GET /api/v1/expenses](#44-get-apiv1expenses-expense-history--duplicate-check)
   - [4.5 DELETE /api/v1/expenses/:id](#45-delete-apiv1expensesid-rollback--undo-expense)
5. [Error Handling & Standard Responses](#5-error-handling--standard-responses)
6. [Cloudflare Configuration & Secret Setup](#6-cloudflare-configuration--secret-setup)
7. [Step-by-Step Implementation Plan](#7-step-by-step-implementation-plan)
8. [Example Client Integration (curl & Apple Shortcuts)](#8-example-client-integration)
9. [Comprehensive Test Plan](#9-comprehensive-test-plan)

---

## 1. Executive Summary & Motivation

The Split Expense Manager currently operates with browser-based session cookies (`auth_token`) and Google OAuth designed for human interaction via the web UI. 

To enable programmatic integrations—such as:
- iOS Shortcuts for logging expenses with Siri ("Hey Siri, split ₹850 for lunch with Ankita")
- Banking SMS parser webhooks that automatically log card swipes
- Telegram / Discord bots
- Periodic or recurring automated expense logging scripts

Split requires a dedicated, headless **Machine-to-Machine (M2M) REST API**.

This specification defines the 5 APIs under the `/api/v1/*` namespace, secured via a **Bearer Token API Key** stored securely in Cloudflare Worker secrets.

---

## 2. Authentication & Security Architecture

### 2.1 Simple Bearer Key Authentication
Third-party clients authenticate by sending a Bearer token in the standard HTTP `Authorization` header:

```http
Authorization: Bearer <THIRD_PARTY_API_KEY>
```

### 2.2 Namespace Isolation
To prevent any interference with frontend browser sessions, CORS cookies, or JWT tokens, all external third-party endpoints are grouped under the isolated prefix:

```text
/api/v1/*
```

### 2.3 Middleware: `apiKeyAuth`
- **Location**: `backend/src/middleware/apiKeyAuth.ts`
- **Logic**:
  1. Extract `Authorization` header from incoming request.
  2. Parse the token string (`Bearer <token>`).
  3. Validate against `c.env.THIRD_PARTY_API_KEY`.
  4. Perform a timing-safe string comparison to protect against side-channel timing attacks.
  5. If valid, proceed to handler; otherwise, immediately terminate with `401 Unauthorized`.

```typescript
import { createMiddleware } from "hono/factory";
import type { Bindings, Variables } from "../types";

export const apiKeyAuth = createMiddleware<{
  Bindings: Bindings;
  Variables: Variables;
}>(async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const expectedKey = c.env.THIRD_PARTY_API_KEY;

  if (!expectedKey) {
    return c.json({ error: "API key authentication is not configured on the server." }, 500);
  }

  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token || token !== expectedKey) {
    return c.json(
      { error: "Unauthorized: Invalid or missing API key in Authorization header." },
      401,
    );
  }

  await next();
});
```

---

## 3. Identifier Resolution

### The "Flexible Identifier" Architecture
In standard internal APIs, users are referenced strictly by 36-character UUIDs (e.g. `2e29333d-5310-4fbf-ab89-a8d4a9a81abe`). However, third-party automation tools and voice assistants typically only know a friend's **username** (`@nitesh`) or **email** (`anaardana97@gmail.com`).

To provide superior developer experience (DX), the `/api/v1/*` endpoints accept **any of the following** as a user reference:
1. Internal User UUID (`id`)
2. Handle (`username`, case-insensitive, with or without leading `@`)
3. Email address (`email`, case-insensitive)

#### Resolution Helper
When processing a request, a fast helper resolves any array of identifier strings into fully-formed `Users` database records in a single query:

```sql
SELECT id, name, username, email FROM Users 
WHERE id IN (...) OR LOWER(username) IN (...) OR LOWER(email) IN (...);
```

---

## 4. Endpoint Catalog

```mermaid
flowchart LR
    subgraph Client ["Third-Party App"]
        REQ["Request + Bearer Token"]
    end

    subgraph Router ["/api/v1 Routes"]
        U["GET /users"]
        G["GET /groups"]
        E_POST["POST /expenses"]
        E_GET["GET /expenses"]
        E_DEL["DELETE /expenses/:id"]
    end

    REQ --> U
    REQ --> G
    REQ --> E_POST
    REQ --> E_GET
    REQ --> E_DEL
```

---

### 4.1 `GET /api/v1/users` (User Directory & Search)
Returns active users in the system so the client can discover identifiers for splitting.

- **Method**: `GET`
- **Path**: `/api/v1/users`
- **Query Parameters**:
  - `q` *(optional, string)*: Filter users matching name, username, or email.
  - `limit` *(optional, integer, default: 50, max: 100)*: Max records to return.
- **Response `200 OK`**:
  ```json
  {
    "users": [
      {
        "id": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "name": "Nitesh",
        "username": "nitesh",
        "email": "anaardana97@gmail.com"
      },
      {
        "id": "48ba6c30-e41b-4007-ac2e-a5894c69e82b",
        "name": "Ankita Singh",
        "username": "ankita",
        "email": "ankitas2899@gmail.com"
      }
    ]
  }
  ```

---

### 4.2 `GET /api/v1/groups` (Group Directory & Members)
Returns all active groups along with their member lists.

- **Method**: `GET`
- **Path**: `/api/v1/groups`
- **Response `200 OK`**:
  ```json
  {
    "groups": [
      {
        "id": "g-main",
        "name": "Hyderabad001",
        "description": "calorie conscious",
        "createdAt": 1787133410,
        "members": [
          {
            "id": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
            "name": "Nitesh",
            "username": "nitesh",
            "email": "anaardana97@gmail.com"
          },
          {
            "id": "48ba6c30-e41b-4007-ac2e-a5894c69e82b",
            "name": "Ankita Singh",
            "username": "ankita",
            "email": "ankitas2899@gmail.com"
          }
        ]
      }
    ]
  }
  ```

---

### 4.3 `POST /api/v1/expenses` (Create Expense)
Creates an expense and distributes debt across participants. Supports both **Equal Splits** and **Exact Splits**.

- **Method**: `POST`
- **Path**: `/api/v1/expenses`
- **Request Headers**: `Content-Type: application/json`, `Authorization: Bearer <KEY>`
- **Request Schema (Zod)**:
  - `name`: String, 1–200 characters (e.g. "Dinner at NoHo").
  - `amount`: Number, positive, up to 10,000,000.
  - `payer`: String (UUID, username, or email of the person who paid).
  - `groupId` *(optional)*: String (group ID to attribute the expense to).
  - `description` *(optional)*: String, max 500 characters.
  - `tags` *(optional)*: Array of strings (e.g. `["dining", "drinks"]`).
  - **Split Specification** (Choose one of the two modes):
    - **Mode A: Equal Split** (`splitType: "equal"`):
      - `participants`: Array of strings (UUIDs, usernames, or emails). Must include at least 1 participant. The payer's share is automatically marked as paid; debts are split equally.
    - **Mode B: Exact Split** (`splitType: "exact"`):
      - `splits`: Array of objects `[{ user: "<identifier>", amount: <number> }]`. Sum of split amounts must equal total `amount`.

#### Request Example (Equal Split Mode):
```json
{
  "name": "Starbucks Coffee",
  "amount": 750,
  "payer": "nitesh",
  "splitType": "equal",
  "participants": ["nitesh", "ankita", "pranjal"],
  "groupId": "g-main",
  "tags": ["coffee", "work"]
}
```

#### Request Example (Exact Custom Split Mode):
```json
{
  "name": "Team Lunch",
  "amount": 1500,
  "payer": "anaardana97@gmail.com",
  "splitType": "exact",
  "splits": [
    { "user": "nitesh", "amount": 500 },
    { "user": "ankita", "amount": 1000 }
  ],
  "tags": ["lunch"]
}
```

- **Response `201 Created`**:
  ```json
  {
    "message": "Expense created successfully",
    "expense": {
      "id": "e4b2d150-71a2-4a0b-8d19-90d4f58c7321",
      "name": "Starbucks Coffee",
      "amount": 750,
      "payer": {
        "id": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "name": "Nitesh",
        "username": "nitesh"
      },
      "groupId": "g-main",
      "splits": [
        { "userId": "2e29333d-...", "name": "Nitesh", "amount": 250, "isPaid": true },
        { "userId": "48ba6c30-...", "name": "Ankita Singh", "amount": 250, "isPaid": false },
        { "userId": "63243515-...", "name": "Pranjal Agnihotri", "amount": 250, "isPaid": false }
      ],
      "createdAt": 1791932400
    }
  }
  ```

---

### 4.4 `GET /api/v1/expenses` (Expense History & Duplicate Check)
Allows third-party clients to inspect recent expenses to avoid posting duplicate entries or to confirm status.

- **Method**: `GET`
- **Path**: `/api/v1/expenses`
- **Query Parameters**:
  - `groupId` *(optional)*: Filter by group.
  - `payer` *(optional)*: Filter by payer (UUID, username, or email).
  - `limit` *(optional, integer, default: 20, max: 100)*.
- **Response `200 OK`**:
  ```json
  {
    "expenses": [
      {
        "id": "e4b2d150-71a2-4a0b-8d19-90d4f58c7321",
        "name": "Starbucks Coffee",
        "amount": 750,
        "payerId": "2e29333d-5310-4fbf-ab89-a8d4a9a81abe",
        "payerName": "Nitesh",
        "groupId": "g-main",
        "createdAt": 1791932400,
        "splitsCount": 3
      }
    ]
  }
  ```

---

### 4.5 `DELETE /api/v1/expenses/:id` (Rollback / Undo Expense)
Allows a third-party app to delete an expense if an automated rule fired erroneously or if a user triggers an undo action.

- **Method**: `DELETE`
- **Path**: `/api/v1/expenses/:id`
- **Query Parameters**:
  - `force` *(optional, boolean)*: Set to `true` to force delete even if someone already settled.
- **Safety Checks**:
  - Verifies expense existence (`404 Not Found`).
  - Prevents deletion if a debtor has already settled (`is_paid = 1`), unless `?force=true` is provided.
  - Deletes `ExpenseTags`, `ExpenseSplits`, and `Expenses` atomically via D1 batch.
- **Response `200 OK`**:
  ```json
  {
    "message": "Expense deleted successfully",
    "expenseId": "e4b2d150-71a2-4a0b-8d19-90d4f58c7321"
  }
  ```

---

## 5. Error Handling & Standard Responses

All errors return standard JSON responses with appropriate HTTP status codes:

| HTTP Status | Code / Condition | Example Body |
| :---: | :--- | :--- |
| `401 Unauthorized` | Missing or invalid API key | `{"error": "Unauthorized: Invalid or missing API key."}` |
| `400 Bad Request` | Validation failure (schema, sum mismatch) | `{"error": "Split sum (740) does not match total amount (750)"}` |
| `404 Not Found` | User, group, or expense not found | `{"error": "User with identifier 'unknown_user' could not be resolved."}` |
| `500 Internal Error` | Database or unhandled error | `{"error": "Internal server error."}` |

---

## 6. Cloudflare Configuration & Secret Setup

### 6.1 Adding the Secret Key to Cloudflare
The secret key is stored securely in Cloudflare's encrypted environment variables.

#### Production:
```bash
# Generate a secure 64-character random key:
openssl rand -hex 32

# Store in Cloudflare Worker secrets (requires user confirmation before deploying):
npx wrangler secret put THIRD_PARTY_API_KEY
```

#### Local Development (`backend/wrangler.toml` or `backend/.dev.vars`):
```toml
# In backend/wrangler.toml [vars]:
THIRD_PARTY_API_KEY = "dev_split_api_secret_key_12345"
```

### 6.2 Binding in `backend/src/types.ts`:
```typescript
export type Bindings = {
  DB: D1Database;
  JWT_SECRET: string;
  CORS_ORIGIN: string;
  THIRD_PARTY_API_KEY?: string; // <-- Added
  // ... other bindings
};
```

---

## 7. Step-by-Step Implementation Plan

### Step 1: Update Environment Bindings
Update `backend/src/types.ts` to include `THIRD_PARTY_API_KEY?: string`.

### Step 2: Create API Key Auth Middleware
Create `backend/src/middleware/apiKeyAuth.ts` to validate Bearer token from the `Authorization` header.

### Step 3: Implement External Routes (`backend/src/routes/external.ts`)
Create a new Hono sub-app `externalRoutes` that mounts the 5 endpoints:
1. `GET /users`
2. `GET /groups`
3. `POST /expenses` (with equal/exact split calculation & identifier resolver)
4. `GET /expenses`
5. `DELETE /expenses/:id`

### Step 4: Mount in Main Worker Router (`backend/src/index.ts`)
Mount the new routes under `/api/v1`:
```typescript
import { externalRoutes } from "./routes/external";

app.route("/api/v1", externalRoutes);
```

---

## 8. Example Client Integration

### 8.1 Example: `curl`
```bash
# 1. Discover users
curl -H "Authorization: Bearer dev_split_api_secret_key_12345" \
  https://split-api.aspkingas.workers.dev/api/v1/users?q=nitesh

# 2. Create equal split expense
curl -X POST https://split-api.aspkingas.workers.dev/api/v1/expenses \
  -H "Authorization: Bearer dev_split_api_secret_key_12345" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Taxi to Airport",
    "amount": 900,
    "payer": "nitesh",
    "splitType": "equal",
    "participants": ["nitesh", "ankita", "pranjal"]
  }'
```

### 8.2 Example: Apple Shortcuts (iOS)
1. Add action **"URL"**: `https://split-api.aspkingas.workers.dev/api/v1/expenses`
2. Add action **"Get Contents of URL"**:
   - Method: `POST`
   - Headers:
     - `Authorization`: `Bearer <YOUR_KEY>`
     - `Content-Type`: `application/json`
   - Request Body: `JSON`
     - `name`: Shortcut Input (Prompt for Text: "What did you spend on?")
     - `amount`: Number (Prompt for Number: "Amount in INR?")
     - `payer`: "nitesh"
     - `splitType`: "equal"
     - `participants`: `["nitesh", "ankita"]`

---

## 9. Comprehensive Test Plan

| Test ID | Scenario | Expected Status | Verification Check |
| :---: | :--- | :---: | :--- |
| **API-01** | Request to `/api/v1/*` without `Authorization` header. | `401 Unauthorized` | Request rejected before reaching handlers. |
| **API-02** | Request with invalid Bearer token. | `401 Unauthorized` | Response: `{"error": "Unauthorized: ..."}`. |
| **API-03** | `GET /api/v1/users?q=nitesh` with valid token. | `200 OK` | Returns array containing Nitesh's record. |
| **API-04** | `GET /api/v1/groups` with valid token. | `200 OK` | Returns list of groups with members. |
| **API-05** | `POST /api/v1/expenses` with `splitType: "equal"` by username (`["nitesh", "ankita"]`). | `201 Created` | Splits correctly calculated (50/50), payer share marked paid, debts active in D1. |
| **API-06** | `POST /api/v1/expenses` with unknown participant username. | `404 Not Found` | Explicit error stating which username could not be resolved. |
| **API-07** | `POST /api/v1/expenses` with `splitType: "exact"` where split sum != amount. | `400 Bad Request` | Returns split sum validation error. |
| **API-08** | `GET /api/v1/expenses?limit=5` | `200 OK` | Returns array of recent 5 expenses. |
| **API-09** | `DELETE /api/v1/expenses/:id` | `200 OK` | Atomically removes expense, splits, and tags; reverts balances. |
