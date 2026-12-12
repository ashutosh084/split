-- ============================================================================
-- Split Expense Manager: Seed User Consolidation Migration
-- Target: Consolidate u-nitesh, u-ankita, u-pranjal into real authenticated accounts
-- Excluded: u-asp and all Ashutosh Sharma accounts
-- Reference Spec: DOCS/SeedUserMigrationAndDataConsolidation.md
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
