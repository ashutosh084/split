# Split — Architecture & Data Models

## 1. System Architecture Diagram

```
┌────────────────────────────────────────────────────────┐
│                   Browser / Client                     │
│               (http://localhost:3000)                  │
│             (or https://split.pages.dev)               │
└───────────────▲────────────────────────┬───────────────┘
                │                        │
       Static HTML/JS/CSS           REST API Calls
       (Next.js Static Export)      (JSON over HTTPS + Cookies)
                │                        │
┌───────────────┴────────────────┐       ▼
│        Cloudflare Pages        │ ┌──────────────────────────────┐
│       (Static Hosting)         │ │      Cloudflare Workers      │
│     frontend/out directory     │ │   (Hono.js API on edge)      │
└────────────────────────────────┘ └──────────────┬───────────────┘
                                                  │
                                                  │ D1 Binding (SQL)
                                                  ▼
                                   ┌──────────────────────────────┐
                                   │        Cloudflare D1         │
                                   │      (Serverless SQLite)     │
                                   └──────────────────────────────┘
```

---

## 2. Database Schema (Cloudflare D1 SQLite)

### Core Tables

#### `Users`
| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | TEXT | PRIMARY KEY | Unique user ID (UUID) |
| `email` | TEXT | UNIQUE, NOT NULL | User login email |
| `username` | TEXT | UNIQUE | Unique handle/username (optional/backfilled) |
| `password_hash`| TEXT | NOT NULL | PBKDF2/WebCrypto hashed password |
| `name` | TEXT | NOT NULL | Display name |
| `is_approved` | INTEGER | NOT NULL DEFAULT 0 | `1` = approved to login, `0` = pending admin approval |
| `is_admin` | INTEGER | NOT NULL DEFAULT 0 | `1` = system administrator |

#### `Friends`
| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `user_id_1` | TEXT | NOT NULL REFERENCES Users(id) | First user ID |
| `user_id_2` | TEXT | NOT NULL REFERENCES Users(id) | Second user ID |
| **PK** | (user_id_1, user_id_2) | PRIMARY KEY | Bidirectional relationship |

#### `FriendRequests`
| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | TEXT | PRIMARY KEY | Request UUID |
| `from_user_id` | TEXT | NOT NULL REFERENCES Users(id) | Sender |
| `to_user_id` | TEXT | NOT NULL REFERENCES Users(id) | Recipient |
| `status` | TEXT | DEFAULT 'pending' | `'pending'`, `'accepted'`, `'rejected'` |
| `created_at` | INTEGER| NOT NULL | Unix epoch timestamp (ms) |

#### `Groups` & `GroupMembers`
| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | TEXT | PRIMARY KEY | Group UUID |
| `name` | TEXT | NOT NULL | Group name (e.g., "Trip to Goa") |
| `description` | TEXT | NULL | Optional description |
| `created_by` | TEXT | NOT NULL REFERENCES Users(id) | Creator user ID |
| `created_at` | INTEGER| NOT NULL | Timestamp |

`GroupMembers` connects `group_id` and `user_id`.

#### `Expenses` & `ExpenseSplits`
| Table | Column | Type | Description |
| :--- | :--- | :--- | :--- |
| **Expenses** | `id` | TEXT PK | Expense UUID |
| | `payer_id` | TEXT FK | Who paid upfront (references Users) |
| | `amount` | REAL NOT NULL | Total amount paid |
| | `name` | TEXT NOT NULL | Expense title |
| | `description` | TEXT | Optional details |
| | `group_id` | TEXT FK | Optional group ID (references Groups) |
| | `created_at` | INTEGER | Timestamp |
| **ExpenseSplits** | `id` | TEXT PK | Split record UUID |
| | `expense_id` | TEXT FK | References Expenses(id) |
| | `user_id` | TEXT FK | Debtor/Participant user ID |
| | `amount_owed`| REAL NOT NULL | Amount allocated to this user |
| | `is_paid` | INTEGER DEFAULT 0| `1` = settled, `0` = pending |
| | `settlement_requested` | INTEGER DEFAULT 0 | `1` = debtor asked to settle |

#### `Tags`, `ExpenseTags`, `UserTags`
- `Tags`: Global pool of tag strings (`id`, `name`).
- `ExpenseTags`: Junction between `Expenses` and `Tags`.
- `UserTags`: Tracks tags frequently used by a user for auto-completion suggestions.

---

## 3. Financial & Splitting Logic

1. **Equal & Custom Splits**:
   - Total of all `amount_owed` in `ExpenseSplits` must strictly equal `amount` on `Expenses`.
   - The payer's own split is marked `is_paid = 1` immediately on creation.
   - Non-payer shares are marked `is_paid = 0`.

2. **Settlement Handshake**:
   - Debtor clicks "Settle Up" → sets `settlement_requested = 1`.
   - Payer sees the request and clicks "Confirm Settlement" → updates `is_paid = 1` and `settlement_requested = 0`.
   - Admin or Payer can also directly mark splits as settled.

3. **Dashboard Aggregations**:
   - **Total Spent (Cash Out)**: Sum of all splits for the user (`ExpenseSplits.user_id = me`).
   - **Total IOUs (You Owe)**: Sum of unpaid splits (`s.user_id = me AND s.is_paid = 0 AND e.payer_id != me`).
   - **Total Lent (You Are Owed)**: Sum of unpaid splits owed by others on expenses paid by user (`e.payer_id = me AND s.is_paid = 0 AND s.user_id != me`).
