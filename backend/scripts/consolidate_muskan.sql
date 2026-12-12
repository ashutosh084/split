-- ============================================================================
-- Split Expense Manager: Phase 2a Seed User Consolidation Migration (Muskan)
-- Target: Consolidate u-muskan into Muskan Malik (0e7a9a56-f3de-4687-a16f-c030deafc5bf)
-- Excluded: u-ishita, u-asp, and all other user accounts
-- Reference Spec: DOCS/pending/SeedUserMigrationAndDataConsolidation.md
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. EXPENSES: Transfer payer and creator ownership (defensive)
-- ----------------------------------------------------------------------------
UPDATE Expenses
SET payer_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE payer_id = 'u-muskan';

UPDATE Expenses
SET created_by = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE created_by = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 2. EXPENSE SPLITS: Transfer split debtor ownership
-- ----------------------------------------------------------------------------
UPDATE ExpenseSplits
SET user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 3. GROUPS & GROUP MEMBERS: Transfer group ownership and memberships
-- ----------------------------------------------------------------------------
UPDATE Groups
SET created_by = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE created_by = 'u-muskan';

UPDATE GroupMembers
SET user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 4. FRIENDS: Deduplicate overlapping friendships, then transfer remainder
-- ----------------------------------------------------------------------------
-- Remove any u-muskan friendship row that already exists for 0e7a9a56...
-- (specifically Pranjal 63243515-20ef-49b0-9906-6bde414e84cb) to avoid PK collision
DELETE FROM Friends
WHERE (user_id_1 = 'u-muskan' AND user_id_2 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf')
   OR (user_id_1 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf' AND user_id_2 = 'u-muskan')
   OR (
     user_id_1 = 'u-muskan'
     AND EXISTS (
       SELECT 1 FROM Friends f2
       WHERE (f2.user_id_1 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf' AND f2.user_id_2 = Friends.user_id_2)
          OR (f2.user_id_1 = Friends.user_id_2 AND f2.user_id_2 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf')
     )
   )
   OR (
     user_id_2 = 'u-muskan'
     AND EXISTS (
       SELECT 1 FROM Friends f2
       WHERE (f2.user_id_1 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf' AND f2.user_id_2 = Friends.user_id_1)
          OR (f2.user_id_1 = Friends.user_id_1 AND f2.user_id_2 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf')
     )
   );

UPDATE Friends
SET user_id_1 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id_1 = 'u-muskan';

UPDATE Friends
SET user_id_2 = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id_2 = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 5. FRIEND REQUESTS, USER TAGS & OAUTH ACCOUNTS (Defensive transfer)
-- ----------------------------------------------------------------------------
UPDATE FriendRequests
SET from_user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE from_user_id = 'u-muskan';

UPDATE FriendRequests
SET to_user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE to_user_id = 'u-muskan';

UPDATE UserTags
SET user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id = 'u-muskan';

UPDATE OAuthAccounts
SET user_id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf'
WHERE user_id = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 6. USERS: Delete the obsolete seed account
-- ----------------------------------------------------------------------------
DELETE FROM Users
WHERE id = 'u-muskan';


-- ----------------------------------------------------------------------------
-- 7. USERNAME: Reclaim clean handle @muskan for real account
-- ----------------------------------------------------------------------------
UPDATE Users
SET username = 'muskan'
WHERE id = '0e7a9a56-f3de-4687-a16f-c030deafc5bf';
