# Split — Database Migrations Guide (Cloudflare D1)

Cloudflare D1 is a serverless SQLite database. In this project, database migrations are stored in `backend/migrations/` as sequentially numbered SQL files (`001_initial.sql`, `002_friend_requests.sql`, `003_user_tags.sql`, `004_settlement_requests.sql`, `005_groups.sql`, `006_username.sql`).

---

## ⚠️ Mandatory Migration Rules

1. **Always Create a New Sequential Migration**:
   - Whenever any schema change, new table, or column DDL is needed, **always create the next sequential migration file** (e.g., `007_<feature_name>.sql`).
   - **Never edit or delete previously applied migration files** (`001_initial.sql` through `006_username.sql`).
2. **Always Inform the User**:
   - Explicitly inform the user whenever a new migration file is created.
   - Detail the schema changes introduced and provide the exact commands to run for local and remote execution.
3. **Non-Destructive DDL**:
   - Ensure all statements use `IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN` or safe conditional checks to prevent data loss.

---

## 1. Creating a New Migration

1. Check the highest numbered migration in `backend/migrations/` (e.g. `006_username.sql`).
2. Create the next sequential SQL file (e.g. `backend/migrations/007_new_feature.sql`).
3. Ensure all statements are idempotent:
   ```sql
   -- Split App: Migration 007 - <Description>
   -- Run local: npx wrangler d1 execute split-db --local --file=./migrations/007_new_feature.sql
   -- Run remote: npx wrangler d1 execute split-db --remote --file=./migrations/007_new_feature.sql

   CREATE TABLE IF NOT EXISTS NewTable (
       id TEXT PRIMARY KEY,
       ...
   );
   ```

---

## 2. Applying Migrations Locally

To apply a specific migration to your local D1 database:

```bash
cd backend
npx wrangler d1 execute split-db --local --file=./migrations/00X_your_migration.sql
```

Or run via npm:
```bash
npm run db:migrate:local -- ./migrations/00X_your_migration.sql
```

To apply initial schema from scratch:
```bash
npm run db:local
```

---

## 3. Applying Migrations to Remote (Production) D1

> ⚠️ **CONFIRMATION REQUIRED**: Always get user confirmation before executing remote D1 migrations or exports.

### Step 1: Export a Remote Backup (Recommended)
```bash
cd backend
npx wrangler d1 export split-db --remote --output=./backups/backup_$(date +%Y%m%d_%H%M%S).sql
```

### Step 2: Execute Migration on Remote Database
```bash
cd backend
npx wrangler d1 execute split-db --remote --file=./migrations/00X_your_migration.sql
```

Or via npm:
```bash
npm run db:migrate:remote -- ./migrations/00X_your_migration.sql
```

### Step 3: Verify Remote Tables
```bash
npx wrangler d1 execute split-db --remote --command="SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

---

## 4. Useful D1 SQLite Inspection Queries

```bash
# List all registered users
npx wrangler d1 execute split-db --local --command="SELECT id, email, username, name, is_approved, is_admin FROM Users;"

# Approve all local test users quickly
npx wrangler d1 execute split-db --local --command="UPDATE Users SET is_approved = 1;"

# Check recent expenses and split counts
npx wrangler d1 execute split-db --local --command="SELECT e.id, e.name, e.amount, u.name as payer, count(s.id) as split_count FROM Expenses e JOIN Users u ON e.payer_id = u.id LEFT JOIN ExpenseSplits s ON e.id = s.expense_id GROUP BY e.id;"
```
