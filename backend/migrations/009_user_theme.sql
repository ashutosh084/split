-- Store per-user UI theme preference (NULL = not yet selected; UI defaults to 'tactical')
ALTER TABLE Users ADD COLUMN theme TEXT DEFAULT NULL;
