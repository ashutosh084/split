-- Track the user who created each expense (distinct from payer_id)
ALTER TABLE Expenses ADD COLUMN created_by TEXT REFERENCES Users(id);

-- Backfill historical expenses where creator was not recorded
UPDATE Expenses SET created_by = payer_id WHERE created_by IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_created_by ON Expenses(created_by);
