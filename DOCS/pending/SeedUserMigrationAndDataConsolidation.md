# Seed User Migration & Data Consolidation Specification

> **Status**: **Phase 1 COMPLETED (Nitesh, Ankita, Pranjal)** — Executed on 2026-10-14 23:50 IST  
> **Phase 2a Status**: **COMPLETED (Muskan)** — Executed on 2026-12-13 03:29 IST (`u-muskan` $\rightarrow$ `0e7a9a56-f3de-4687-a16f-c030deafc5bf` / `muskanmlk15@gmail.com`)  
> **Phase 2b Status**: **PENDING (TODO: Ishita)**  
> **Scope**: Production Cloudflare D1 Database (`split-db`)  
> **Backup Snapshots**: `backend/backups/prod_pre_user_migration.sql` (Phase 1), `backend/backups/prod_pre_muskan_migration.sql` (Phase 2a)  
> **Target Operation**: Data transfer from legacy seed accounts (`u-*`) to newly authenticated accounts, followed by cleanup and username reclamation.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Target Scope & User Mapping](#2-target-scope--user-mapping)
3. [Exclusion Boundaries (Ashutosh Sharma / Admin Accounts)](#3-exclusion-boundaries)
4. [Current Production Ledger Audit](#4-current-production-ledger-audit)
5. [Critical Safeguards & Risk Mitigation](#5-critical-safeguards--risk-mitigation)
6. [Step-by-Step Execution Procedure](#6-step-by-step-execution-procedure)
7. [Full Migration SQL Script](#7-full-migration-sql-script)
8. [Post-Migration Verification & Health Check](#8-post-migration-verification--health-check)
9. [Rollback Plan & Disaster Recovery](#9-rollback-plan--disaster-recovery)
10. [Handling Unmigrated Users (`u-ishita`)](#10-handling-unmigrated-users)

---

## 1. Executive Summary

During the initial testing phase of the Split expense manager, mockup accounts prefixed with `u-*` (e.g., `u-nitesh`, `u-ankita`, `u-pranjal`, `u-muskan`, `u-ishita`) were seeded to create historical expenses, split shares, friendships, and group memberships.

Real users have now registered using Google OAuth and email/password. As a consequence:
1. Historical financial activity remains linked to the old `u-*` IDs, leaving the newly registered users with empty dashboards.
2. The legacy seed accounts occupy clean usernames (e.g., `nitesh`), forcing real users to adopt suffixed handles (e.g., `Niteshx2`).

This specification outlines the **zero-loss data consolidation process** to:
- Transfer all historical expenses, splits, group memberships, and friendships from the legacy `u-*` seed accounts to their corresponding real authenticated accounts.
- Remove the superseded `u-*` rows from the `Users` table.
- Reclaim the original, clean usernames for the real user accounts.
- Guarantee that all accounts associated with Ashutosh Sharma and `u-asp` remain strictly untouched.

---

## 2. Target Scope & User Mapping

The following 3 users are ready for migration:

| Legacy Seed User | Current Target Real User | Real Identity / Email | Target Auth Type | Current Target Username | New Desired Username |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **`u-nitesh`** | `2e29333d-5310-4fbf-ab89-a8d4a9a81abe` | Nitesh (`anaardana97@gmail.com`) | Email / Password | `Niteshx2` | `nitesh` |
| **`u-ankita`** | `48ba6c30-e41b-4007-ac2e-a5894c69e82b` | Ankita Singh (`ankitas2899@gmail.com`) | Google OAuth | `ankitas2899` | `ankita` |
| **`u-pranjal`** | `63243515-20ef-49b0-9906-6bde414e84cb` | Pranjal Agnihotri (`beingpranjal6@gmail.com`) | Google OAuth | `beingpranjal6` | `pranjal` |

---

## 3. Exclusion Boundaries

Under no circumstances should any statement modify, touch, or delete the following accounts:

| User ID | Name | Email | Username | Reason for Exclusion |
| :--- | :--- | :--- | :--- | :--- |
| `u-asp` | asp | `asp@split.test` | `asp` | Primary Admin seed account. Referenced in groups & expenses. |
| `001ac0ef-d668-4075-8e8f-10c2009d1d0c` | Ashutosh Sharma | `aspkingas@gmail.com` | `aspkingas` | Production Google OAuth identity for Ashutosh Sharma. |
| `24232d06-0453-4563-b059-1bb0184f3d45` | Ashutosh Sharma | `ashutosh.sharma.asp@gmail.com` | `ashutosh.sharma.asp` | Secondary Google OAuth identity for Ashutosh Sharma. |

---

## 4. Current Production Ledger Audit

An audit conducted on production database `split-db` (`e6192c2e-51a9-4e6f-8067-920e82f65341`) confirmed the following distribution:

### 4.1 Target Real Users Current State
- `2e29333d-5310-4fbf-ab89-a8d4a9a81abe` (`Nitesh`):
  - Expenses paid: `0`
  - Splits: `0`
  - Friends: `0`
  - Groups: `0`
  - OAuth Accounts: `0` (Registered via password)
- `48ba6c30-e41b-4007-ac2e-a5894c69e82b` (`Ankita Singh`):
  - Expenses paid: `0`
  - Splits: `0`
  - Friends: `0`
  - Groups: `0`
  - OAuth Accounts: `1` (`google` provider account `113665899646475368097`)
- `63243515-20ef-49b0-9906-6bde414e84cb` (`Pranjal Agnihotri`):
  - Expenses paid: `0`
  - Splits: `0`
  - Friends: `0`
  - Groups: `0`
  - OAuth Accounts: `1` (`google` provider account `117967416672359685653`)

> **Zero-Loss Guarantee**: Because all three target real accounts currently have zero financial records, zero group memberships, and zero friendship links, transferring the legacy ledger will not overwrite or cause collisions with any existing user data.

### 4.2 Seed Users Historical Ledger (To Be Transferred)

#### Expenses to Transfer
| Expense ID | Current Payer | Target Payer | Amount | Title | Group |
| :--- | :--- | :--- | :---: | :--- | :--- |
| `9aadf121-d3e3-4201-8c87-65a51aeeb810` | `u-nitesh` | `2e29333d-5310-4fbf-ab89-a8d4a9a81abe` | ₹4,682.00 | Dine In - NOHO | `g-main` (*Hyderabad001*) |
| `57c619b1-7d43-413c-a445-adbdcab07db9` | `u-nitesh` | `2e29333d-5310-4fbf-ab89-a8d4a9a81abe` | ₹1,452.00 | Ca Phe Bistro | `g-main` (*Hyderabad001*) |
| `2fdceb9e-619a-4c51-8a3b-596c5f82e356` | `u-nitesh` | `2e29333d-5310-4fbf-ab89-a8d4a9a81abe` | ₹2,665.00 | Seven sisters | `g-main` (*Hyderabad001*) |

#### Expense Splits to Transfer
- **`u-nitesh` self-splits** (3 records, marked `is_paid = 1`):
  - `90623064-5e9a-41e9-ab3a-7c653bafa6d8` (₹1,170.50) $\rightarrow$ transfer `user_id` to Nitesh.
  - `54095ec2-2104-4170-859c-b407e661b44b` (₹363.00) $\rightarrow$ transfer `user_id` to Nitesh.
  - `285a6aae-4502-48ec-aec4-e755f753e80f` (₹666.25) $\rightarrow$ transfer `user_id` to Nitesh.
- **`u-ankita` debtor splits** (3 records, marked `is_paid = 0`):
  - `ec4ad4bb-cc81-4d6b-9f23-8a3b1c74bdd7` (₹1,170.50) $\rightarrow$ transfer `user_id` to Ankita.
  - `4eb8c44e-7f12-42e1-ace7-7b73cb58e38f` (₹363.00) $\rightarrow$ transfer `user_id` to Ankita.
  - `5d923507-c2d0-4eee-9e50-f909e26d60be` (₹666.25) $\rightarrow$ transfer `user_id` to Ankita.

#### Group Memberships to Transfer
In group `g-main` (*Hyderabad001*):
- `u-nitesh` $\rightarrow$ `2e29333d-5310-4fbf-ab89-a8d4a9a81abe`
- `u-ankita` $\rightarrow$ `48ba6c30-e41b-4007-ac2e-a5894c69e82b`
- `u-pranjal` $\rightarrow$ `63243515-20ef-49b0-9906-6bde414e84cb`

#### Friendships to Transfer
All 12 friendship rows in `Friends` involving `u-nitesh`, `u-ankita`, and `u-pranjal` must be cleanly pointed to the new IDs, preserving bilateral connections with `u-asp`, `u-muskan`, and `u-ishita`, as well as mutual friendships between each other.

---

## 5. Critical Safeguards & Risk Mitigation

### Safeguard 1: Database Snapshot & Export
Before any DDL or DML is executed on the production D1 database:
```bash
# Export schema + data snapshot from remote production
npx wrangler d1 export split-db --remote --output=./backup_pre_migration_$(date +%Y%m%d_%H%M%S).sql
```
If an export cannot be pulled due to CLI restrictions, export each table's contents to JSON via `wrangler d1 execute split-db --remote --command="SELECT * FROM <table_name>"`.

### Safeguard 2: Enforce Parent-Child Execution Order
SQLite enforces Foreign Key constraints. In the database schema:
- `Expenses.payer_id` references `Users(id)`
- `ExpenseSplits.user_id` references `Users(id)`
- `GroupMembers.user_id` references `Users(id)`
- `Friends.user_id_1` and `Friends.user_id_2` reference `Users(id)`

> [!CAUTION]
> If a `DELETE FROM Users WHERE id = 'u-nitesh'` statement is executed first, SQLite will either fail due to foreign key constraints, or cascade-delete all expenses and splits!
> 
> **Rule**: All child table foreign keys MUST be updated to point to the new user UUIDs **before** deleting the legacy `u-*` rows from `Users`.

### Safeguard 3: Unique Constraint Collision Prevention (`username`)
The `Users` table has a unique index:
```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON Users(username);
```
- Currently, `u-nitesh` holds `username = 'nitesh'`, while Nitesh's new row holds `username = 'Niteshx2'`.
- If an `UPDATE Users SET username = 'nitesh' WHERE id = '2e29...'` is attempted while `u-nitesh` exists, the query will abort with `SQLITE_CONSTRAINT: UNIQUE constraint failed: Users.username`.
- **Mitigation Order**:
  1. Transfer child tables.
  2. Delete `u-nitesh`.
  3. Update `2e29...`'s username from `Niteshx2` to `nitesh`.

### Safeguard 4: Composite Primary Key Handling in `Friends` & `GroupMembers`
- `Friends` has `PRIMARY KEY (user_id_1, user_id_2)`.
- `GroupMembers` has `PRIMARY KEY (group_id, user_id)`.
- If any target new user was already added to `GroupMembers` or `Friends`, a plain `UPDATE` could produce a duplicate primary key error.
- **Verification**: Verified via audit that none of the 3 new users exist in `GroupMembers` or `Friends`. Therefore, `UPDATE` will execute cleanly without primary key collisions.
- For mutual friendships between the users being migrated (e.g., `(u-ankita, u-nitesh)`), both `user_id_1` and `user_id_2` are transformed in a single coordinated query.

### Safeguard 5: Atomic D1 Batch Execution
All statements are bundled into a single file and applied via `wrangler d1 execute split-db --remote --file=...`. D1 executes multi-statement files within a single atomic transaction. If any statement encounters an error, the entire batch rolls back with zero modifications.

---

## 6. Step-by-Step Execution Procedure

```mermaid
flowchart TD
    A["Step 1: Production Backup (Export / Snapshot)"] --> B["Step 2: Pre-Flight Safety Verification"]
    B --> C["Step 3: Update Expenses (payer_id)"]
    C --> D["Step 4: Update ExpenseSplits (user_id)"]
    D --> E["Step 5: Update GroupMembers (user_id)"]
    E --> F["Step 6: Update Friends Table (user_id_1 & user_id_2)"]
    F --> G["Step 7: Delete Obsolete u-* Users"]
    G --> H["Step 8: Reclaim Clean Usernames (@nitesh, @ankita, @pranjal)"]
    H --> I["Step 9: Post-Flight Data Integrity Check"]
```

### Step 1: Pre-Migration Backup
Export the current production database state:
```bash
npx wrangler d1 export split-db --remote --output=./backend/backups/prod_pre_user_migration.sql
```

### Step 2: Pre-Flight Verification
Run a verification query to ensure the target users exist and have no conflicting records:
```bash
npx wrangler d1 execute split-db --remote --command="SELECT id, name, email, username FROM Users WHERE id IN ('2e29333d-5310-4fbf-ab89-a8d4a9a81abe', '48ba6c30-e41b-4007-ac2e-a5894c69e82b', '63243515-20ef-49b0-9906-6bde414e84cb');"
```

### Step 3: Execute Migration Script
Apply the migration script via Wrangler:
```bash
npx wrangler d1 execute split-db --remote --file=./backend/scripts/consolidate_seed_users.sql
```

### Step 4: Post-Migration Ledger Check
Confirm:
1. `u-nitesh`, `u-ankita`, `u-pranjal` no longer exist in `Users`.
2. Total expenses paid by Nitesh equals 3 (₹8,799).
3. Total splits owed by Ankita equals 3 (₹2,199.75).
4. Group `Hyderabad001` has the 3 new UUIDs present.
5. `u-asp` and Ashutosh Sharma accounts have unchanged balances and references.

---

## 7. Full Migration SQL Script

Save as `backend/scripts/consolidate_seed_users.sql`:

```sql
-- ============================================================================
-- Split Expense Manager: Seed User Consolidation Migration
-- Target: Consolidate u-nitesh, u-ankita, u-pranjal into real authenticated accounts
-- Excluded: u-asp and all Ashutosh Sharma accounts
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. EXPENSES: Transfer payer ownership
-- ----------------------------------------------------------------------------
-- u-nitesh -> Nitesh (2e29333d-5310-4fbf-ab89-a8d4a9a81abe)
UPDATE Expenses 
SET payer_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE payer_id = 'u-nitesh';

-- (u-ankita and u-pranjal have 0 paid expenses, included defensively)
UPDATE Expenses 
SET payer_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE payer_id = 'u-ankita';

UPDATE Expenses 
SET payer_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE payer_id = 'u-pranjal';


-- ----------------------------------------------------------------------------
-- 2. EXPENSE SPLITS: Transfer split debtor ownership
-- ----------------------------------------------------------------------------
-- u-nitesh splits -> Nitesh
UPDATE ExpenseSplits 
SET user_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE user_id = 'u-nitesh';

-- u-ankita splits -> Ankita Singh
UPDATE ExpenseSplits 
SET user_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE user_id = 'u-ankita';

-- u-pranjal splits -> Pranjal Agnihotri
UPDATE ExpenseSplits 
SET user_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE user_id = 'u-pranjal';


-- ----------------------------------------------------------------------------
-- 3. GROUP MEMBERS: Transfer group memberships
-- ----------------------------------------------------------------------------
UPDATE GroupMembers 
SET user_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE user_id = 'u-nitesh';

UPDATE GroupMembers 
SET user_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE user_id = 'u-ankita';

UPDATE GroupMembers 
SET user_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE user_id = 'u-pranjal';


-- ----------------------------------------------------------------------------
-- 4. FRIENDS: Transfer friendship connections
-- ----------------------------------------------------------------------------
-- 4.1 Update user_id_1
UPDATE Friends 
SET user_id_1 = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE user_id_1 = 'u-nitesh';

UPDATE Friends 
SET user_id_1 = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE user_id_1 = 'u-ankita';

UPDATE Friends 
SET user_id_1 = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE user_id_1 = 'u-pranjal';

-- 4.2 Update user_id_2
UPDATE Friends 
SET user_id_2 = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE user_id_2 = 'u-nitesh';

UPDATE Friends 
SET user_id_2 = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE user_id_2 = 'u-ankita';

UPDATE Friends 
SET user_id_2 = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE user_id_2 = 'u-pranjal';


-- ----------------------------------------------------------------------------
-- 5. FRIEND REQUESTS & USER TAGS (Defensive transfer)
-- ----------------------------------------------------------------------------
UPDATE FriendRequests 
SET from_user_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE from_user_id = 'u-nitesh';

UPDATE FriendRequests 
SET to_user_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE to_user_id = 'u-nitesh';

UPDATE FriendRequests 
SET from_user_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE from_user_id = 'u-ankita';

UPDATE FriendRequests 
SET to_user_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE to_user_id = 'u-ankita';

UPDATE FriendRequests 
SET from_user_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE from_user_id = 'u-pranjal';

UPDATE FriendRequests 
SET to_user_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE to_user_id = 'u-pranjal';

UPDATE UserTags 
SET user_id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe' 
WHERE user_id = 'u-nitesh';

UPDATE UserTags 
SET user_id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b' 
WHERE user_id = 'u-ankita';

UPDATE UserTags 
SET user_id = '63243515-20ef-49b0-9906-6bde414e84cb' 
WHERE user_id = 'u-pranjal';


-- ----------------------------------------------------------------------------
-- 6. USERS: Delete the obsolete seed accounts
-- ----------------------------------------------------------------------------
DELETE FROM Users WHERE id IN ('u-nitesh', 'u-ankita', 'u-pranjal');


-- ----------------------------------------------------------------------------
-- 7. USERNAMES: Reclaim clean handles for real accounts
-- ----------------------------------------------------------------------------
UPDATE Users 
SET username = 'nitesh' 
WHERE id = '2e29333d-5310-4fbf-ab89-a8d4a9a81abe';

UPDATE Users 
SET username = 'ankita' 
WHERE id = '48ba6c30-e41b-4007-ac2e-a5894c69e82b';

UPDATE Users 
SET username = 'pranjal' 
WHERE id = '63243515-20ef-49b0-9906-6bde414e84cb';
```

---

## 8. Post-Migration Verification & Health Check

Run the following validation query after script execution:

```bash
npx wrangler d1 execute split-db --remote --command="
SELECT 
    u.id, 
    u.name, 
    u.username,
    u.email,
    (SELECT COUNT(*) FROM Expenses WHERE payer_id = u.id) as expenses_paid,
    (SELECT COUNT(*) FROM ExpenseSplits WHERE user_id = u.id) as splits_count,
    (SELECT COUNT(*) FROM Friends WHERE user_id_1 = u.id OR user_id_2 = u.id) as friend_count,
    (SELECT COUNT(*) FROM GroupMembers WHERE user_id = u.id) as group_count
FROM Users u 
ORDER BY u.created_at ASC, u.id ASC;
"
```

### Expected Post-Migration State

| User | Username | Expenses Paid | Splits Count | Friend Count | Group Count |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `u-asp` | `asp` | 0 | 3 | 5 | 1 |
| `u-muskan` | `muskan` | 0 | 0 | 5 | 1 |
| `u-ishita` | `ishita` | 0 | 3 | 5 | 1 |
| `001ac0ef...` | `aspkingas` | 1 | 2 | 1 | 1 |
| `24232d06...` | `ashutosh.sharma.asp` | 1 | 2 | 1 | 1 |
| `2e29333d...` | **`nitesh`** | **3** | **3** | **5** | **1** |
| `48ba6c30...` | **`ankita`** | **0** | **3** | **5** | **1** |
| `63243515...` | **`pranjal`** | **0** | **0** | **5** | **1** |

---

## 9. Rollback Plan & Disaster Recovery

If any unexpected condition occurs during or after migration:

1. **Transaction Auto-Rollback**: Because D1 executes script files within a transaction, any syntax error or constraint failure automatically aborts all changes.
2. **Snapshot Restore**: If data inconsistencies are found post-commit, execute the snapshot taken in Step 1:
   ```bash
   npx wrangler d1 execute split-db --remote --file=./backend/backups/prod_pre_user_migration.sql
   ```
3. **Targeted Reversal**: A dedicated reversal script can re-point records back from the UUIDs to `u-*` and restore original usernames if necessary.

---

## 10. Handling Unmigrated Users (`u-ishita`)

### 10.1 Phase 2 Migration Status (TODO Tracking)

Muskan (`u-muskan`) was consolidated into `0e7a9a56-f3de-4687-a16f-c030deafc5bf` (`muskanmlk15@gmail.com`) on 2026-12-13 via `backend/scripts/consolidate_muskan.sql` (backup: `backend/backups/prod_pre_muskan_migration.sql`).

The remaining seed user (`u-ishita`) has not yet registered a real authenticated account and remains active in the production database until signup is complete.

| Legacy Seed Account | Name | Seed Email | Target Username to Reclaim | Real Account Status | TODO / Next Action |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **`u-muskan`** | Muskan | `muskan@split.test` | `muskan` | ✅ **COMPLETED** | Consolidated into `0e7a9a56-f3de-4687-a16f-c030deafc5bf` (`muskanmlk15@gmail.com`) |
| **`u-ishita`** | Ishita | `ishita@split.test` | `ishita` | ⏳ **PENDING SIGNUP** | Awaiting real user Google OAuth / email registration |

### 10.2 TODO Action Checklist for Phase 2b (`u-ishita`)

- [ ] **Step 1: Detection**: Check production `Users` table for a new registration matching Ishita:
  ```bash
  npx wrangler d1 execute split-db --remote --command="SELECT id, name, email, username FROM Users WHERE email LIKE '%ishita%' OR name LIKE '%Ishita%';"
  ```
- [ ] **Step 2: Note Target UUID**:
  - `ISHITA_REAL_UUID`: `____________________________________`
- [ ] **Step 3: Pre-Migration Backup**: Export snapshot before running Phase 2b:
  ```bash
  npx wrangler d1 export split-db --remote --output=./backend/backups/prod_pre_ishita_migration.sql
  ```
- [ ] **Step 4: Execute Phase 2b Consolidation Script**: Fill in the UUID into the template below and run:
  ```bash
  npx wrangler d1 execute split-db --remote --file=./backend/scripts/consolidate_ishita.sql
  ```
- [ ] **Step 5: Post-Flight Verification**: Confirm clean handle `@ishita` is assigned and `u-ishita` is removed.

---

### 10.3 Phase 2b SQL Script Template (`consolidate_ishita.sql`)

```sql
-- Replace <ISHITA_REAL_UUID> before execution:

-- 1. EXPENSES: Transfer payer and creator ownership (if any)
UPDATE Expenses SET payer_id = '<ISHITA_REAL_UUID>' WHERE payer_id = 'u-ishita';
UPDATE Expenses SET created_by = '<ISHITA_REAL_UUID>' WHERE created_by = 'u-ishita';

-- 2. EXPENSE SPLITS: Transfer split debtor ownership
UPDATE ExpenseSplits SET user_id = '<ISHITA_REAL_UUID>' WHERE user_id = 'u-ishita';

-- 3. GROUPS & GROUP MEMBERS: Transfer group ownership and memberships (check for PK collisions if target joined groups)
UPDATE Groups SET created_by = '<ISHITA_REAL_UUID>' WHERE created_by = 'u-ishita';
UPDATE GroupMembers SET user_id = '<ISHITA_REAL_UUID>' WHERE user_id = 'u-ishita';

-- 4. FRIENDS: Remove any duplicate friendships with existing friends of <ISHITA_REAL_UUID>, then transfer remainder
DELETE FROM Friends
WHERE (user_id_1 = 'u-ishita' AND user_id_2 = '<ISHITA_REAL_UUID>')
   OR (user_id_1 = '<ISHITA_REAL_UUID>' AND user_id_2 = 'u-ishita')
   OR (
     user_id_1 = 'u-ishita'
     AND EXISTS (
       SELECT 1 FROM Friends f2
       WHERE (f2.user_id_1 = '<ISHITA_REAL_UUID>' AND f2.user_id_2 = Friends.user_id_2)
          OR (f2.user_id_1 = Friends.user_id_2 AND f2.user_id_2 = '<ISHITA_REAL_UUID>')
     )
   )
   OR (
     user_id_2 = 'u-ishita'
     AND EXISTS (
       SELECT 1 FROM Friends f2
       WHERE (f2.user_id_1 = '<ISHITA_REAL_UUID>' AND f2.user_id_2 = Friends.user_id_1)
          OR (f2.user_id_1 = Friends.user_id_1 AND f2.user_id_2 = '<ISHITA_REAL_UUID>')
     )
   );
UPDATE Friends SET user_id_1 = '<ISHITA_REAL_UUID>' WHERE user_id_1 = 'u-ishita';
UPDATE Friends SET user_id_2 = '<ISHITA_REAL_UUID>' WHERE user_id_2 = 'u-ishita';

-- 5. FRIEND REQUESTS, USER TAGS & OAUTH ACCOUNTS
UPDATE FriendRequests SET from_user_id = '<ISHITA_REAL_UUID>' WHERE from_user_id = 'u-ishita';
UPDATE FriendRequests SET to_user_id = '<ISHITA_REAL_UUID>' WHERE to_user_id = 'u-ishita';
UPDATE UserTags SET user_id = '<ISHITA_REAL_UUID>' WHERE user_id = 'u-ishita';
UPDATE OAuthAccounts SET user_id = '<ISHITA_REAL_UUID>' WHERE user_id = 'u-ishita';

-- 6. USERS: Delete obsolete seed account
DELETE FROM Users WHERE id = 'u-ishita';

-- 7. USERNAME: Reclaim clean handle
UPDATE Users SET username = 'ishita' WHERE id = '<ISHITA_REAL_UUID>';
```

