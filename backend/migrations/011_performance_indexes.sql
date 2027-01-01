-- Performance indexes for cursor pagination and deferred balance aggregation
-- Apply locally first: npm run db:local (from backend/)
-- Do NOT edit existing applied migrations (001 through 010).

-- Activity timeline cursor sort: ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_expenses_created_at
  ON Expenses(created_at DESC, id DESC);

-- Group expense timeline cursor sort: WHERE group_id = ? ORDER BY created_at DESC, id DESC
CREATE INDEX IF NOT EXISTS idx_expenses_group_created
  ON Expenses(group_id, created_at DESC, id DESC);

-- Unpaid balance aggregations for dashboard & deferred group summaries
CREATE INDEX IF NOT EXISTS idx_expense_splits_user_paid
  ON ExpenseSplits(user_id, is_paid, expense_id);

-- Expense-level payer lookups within groups
CREATE INDEX IF NOT EXISTS idx_expenses_group_payer
  ON Expenses(group_id, payer_id);
