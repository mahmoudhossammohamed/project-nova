-- Trigram indexes behind /search (substring/prefix ILIKE). Prisma cannot express them, so they live here.
-- Idempotent: apply with `npm run db:search-indexes -w @nova/api`. The integrator folds this file into the
-- baseline migration. Search still works without it (sequential scans) – the indexes only make it fast.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS users_username_trgm_idx ON users USING gin (username gin_trgm_ops);
CREATE INDEX IF NOT EXISTS profiles_display_name_trgm_idx ON profiles USING gin ("displayName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS hashtags_tag_trgm_idx ON hashtags USING gin (tag gin_trgm_ops);
CREATE INDEX IF NOT EXISTS categories_name_trgm_idx ON categories USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS videos_caption_trgm_idx ON videos USING gin (caption gin_trgm_ops);
CREATE INDEX IF NOT EXISTS projects_name_trgm_idx ON projects USING gin (name gin_trgm_ops);
