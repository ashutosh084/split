-- Split App: Google OAuth support, approval retirement, and user blocking
-- Run with: wrangler d1 execute split-db --local --file=./migrations/007_oauth_and_user_management.sql

-- 1. OAuth Accounts table (links external Google OAuth identities to local Users)
CREATE TABLE IF NOT EXISTS OAuthAccounts (
    id                  TEXT PRIMARY KEY,
    user_id             TEXT NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    provider            TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    email               TEXT,
    created_at          TEXT DEFAULT (datetime('now')),
    UNIQUE(provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_user     ON OAuthAccounts(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_provider ON OAuthAccounts(provider, provider_account_id);

-- 2. Retire approval flow: mark all historical/pending users as approved
UPDATE Users SET is_approved = 1 WHERE is_approved = 0;

-- 3. Add explicit is_blocked column for admin user blocking/banning
ALTER TABLE Users ADD COLUMN is_blocked INTEGER NOT NULL DEFAULT 0;
