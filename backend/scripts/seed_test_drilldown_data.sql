-- ============================================================================
-- Seed Test Data for Financial Tile Drill-Down (Local Database)
-- Target: split-db (--local)
-- ============================================================================

-- 1. Insert Additional Test Users (if not present)
INSERT OR IGNORE INTO Users (id, email, password_hash, name, username, is_approved, is_admin, is_blocked)
VALUES 
  ('2e29333d-5310-4fbf-ab89-a8d4a9a81abe', 'nitesh@split.test', 'TEST_HASH', 'Nitesh', 'nitesh', 1, 0, 0),
  ('48ba6c30-e41b-4007-ac2e-a5894c69e82b', 'ankita@split.test', 'TEST_HASH', 'Ankita Singh', 'ankita', 1, 0, 0),
  ('63243515-20ef-49b0-9906-6bde414e84cb', 'pranjal@split.test', 'TEST_HASH', 'Pranjal Agnihotri', 'pranjal', 1, 0, 0);

-- 2. Insert Friendships between asp (6694ae63-65e9-40be-abe4-c2cf595a555d) and all test users
INSERT OR IGNORE INTO Friends (user_id_1, user_id_2)
VALUES 
  ('2e29333d-5310-4fbf-ab89-a8d4a9a81abe', '6694ae63-65e9-40be-abe4-c2cf595a555d'),
  ('48ba6c30-e41b-4007-ac2e-a5894c69e82b', '6694ae63-65e9-40be-abe4-c2cf595a555d'),
  ('63243515-20ef-49b0-9906-6bde414e84cb', '6694ae63-65e9-40be-abe4-c2cf595a555d');

-- 3. Create Group: Goa Trip 2026
INSERT OR IGNORE INTO Groups (id, name, description, created_by, created_at)
VALUES 
  ('g-goa-2026', 'Goa Trip 2026', 'Vacation expenses and villa rentals', '6694ae63-65e9-40be-abe4-c2cf595a555d', 1728950000);

-- 4. Group Members for Goa Trip 2026
INSERT OR IGNORE INTO GroupMembers (group_id, user_id)
VALUES 
  ('g-goa-2026', '6694ae63-65e9-40be-abe4-c2cf595a555d'),
  ('g-goa-2026', '2e29333d-5310-4fbf-ab89-a8d4a9a81abe'),
  ('g-goa-2026', '48ba6c30-e41b-4007-ac2e-a5894c69e82b'),
  ('g-goa-2026', '63243515-20ef-49b0-9906-6bde414e84cb');

-- 5. Insert Tags
INSERT OR IGNORE INTO Tags (id, name)
VALUES 
  ('tag-food', 'food'),
  ('tag-travel', 'travel'),
  ('tag-fun', 'entertainment'),
  ('tag-groceries', 'groceries');

-- ----------------------------------------------------------------------------
-- 6. Expenses & Splits
-- ----------------------------------------------------------------------------

-- EXPENSE 1: Group Expense (Nitesh paid, asp owes Nitesh Rs 500)
INSERT OR REPLACE INTO Expenses (id, payer_id, amount, name, description, group_id, created_at)
VALUES 
  ('exp-test-1', '2e29333d-5310-4fbf-ab89-a8d4a9a81abe', 2000.0, 'Dinner at Fishermans Wharf', 'Seafood and drinks', 'g-goa-2026', 1728980000);

INSERT OR REPLACE INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid)
VALUES 
  ('split-t1-1', 'exp-test-1', '2e29333d-5310-4fbf-ab89-a8d4a9a81abe', 500.0, 1),
  ('split-t1-2', 'exp-test-1', '6694ae63-65e9-40be-abe4-c2cf595a555d', 500.0, 0),
  ('split-t1-3', 'exp-test-1', '48ba6c30-e41b-4007-ac2e-a5894c69e82b', 500.0, 0),
  ('split-t1-4', 'exp-test-1', '63243515-20ef-49b0-9906-6bde414e84cb', 500.0, 0);

INSERT OR REPLACE INTO ExpenseTags (expense_id, tag_id)
VALUES ('exp-test-1', 'tag-food');


-- EXPENSE 2: Standalone Direct Expense (Ankita paid, asp owes Ankita Rs 350 - No Group)
INSERT OR REPLACE INTO Expenses (id, payer_id, amount, name, description, group_id, created_at)
VALUES 
  ('exp-test-2', '48ba6c30-e41b-4007-ac2e-a5894c69e82b', 700.0, 'Airport Cab to Terminal 3', 'Cab fare split', NULL, 1728970000);

INSERT OR REPLACE INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid)
VALUES 
  ('split-t2-1', 'exp-test-2', '48ba6c30-e41b-4007-ac2e-a5894c69e82b', 350.0, 1),
  ('split-t2-2', 'exp-test-2', '6694ae63-65e9-40be-abe4-c2cf595a555d', 350.0, 0);

INSERT OR REPLACE INTO ExpenseTags (expense_id, tag_id)
VALUES ('exp-test-2', 'tag-travel');


-- EXPENSE 3: Group Expense (asp paid Rs 3600, Pranjal owes Rs 1200, Nitesh owes Rs 1200)
INSERT OR REPLACE INTO Expenses (id, payer_id, amount, name, description, group_id, created_at)
VALUES 
  ('exp-test-3', '6694ae63-65e9-40be-abe4-c2cf595a555d', 3600.0, 'Scuba Diving and Water Sports', 'Grand Island scuba package', 'g-goa-2026', 1728960000);

INSERT OR REPLACE INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid)
VALUES 
  ('split-t3-1', 'exp-test-3', '6694ae63-65e9-40be-abe4-c2cf595a555d', 1200.0, 1),
  ('split-t3-2', 'exp-test-3', '63243515-20ef-49b0-9906-6bde414e84cb', 1200.0, 0),
  ('split-t3-3', 'exp-test-3', '2e29333d-5310-4fbf-ab89-a8d4a9a81abe', 1200.0, 0);

INSERT OR REPLACE INTO ExpenseTags (expense_id, tag_id)
VALUES ('exp-test-3', 'tag-fun');


-- EXPENSE 4: Standalone Direct Expense (asp paid Rs 800, Ashutosh owes Rs 400 - No Group)
INSERT OR REPLACE INTO Expenses (id, payer_id, amount, name, description, group_id, created_at)
VALUES 
  ('exp-test-4', '6694ae63-65e9-40be-abe4-c2cf595a555d', 800.0, 'Weekend Grocery Run', 'Supermarket bill', NULL, 1728950000);

INSERT OR REPLACE INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid)
VALUES 
  ('split-t4-1', 'exp-test-4', '6694ae63-65e9-40be-abe4-c2cf595a555d', 400.0, 1),
  ('split-t4-2', 'exp-test-4', '7dd54912-f76c-4b64-854e-584aebe58ee8', 400.0, 0);

INSERT OR REPLACE INTO ExpenseTags (expense_id, tag_id)
VALUES ('exp-test-4', 'tag-groceries');
