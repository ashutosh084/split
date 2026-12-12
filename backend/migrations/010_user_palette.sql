-- Store per-user UI color palette preference (NULL = defaults to 'phosphor-green')
ALTER TABLE Users ADD COLUMN color_palette TEXT DEFAULT NULL;
