-- Trigram indexes behind /search (substring/prefix ILIKE). Prisma cannot express them, so they live here.
-- Source of the search part of the baseline migration (prisma/migrations/*_init); the same indexes are declared in schema.prisma.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS users_username_trgm_idx ON users USING gin (username gin_trgm_ops);
CREATE INDEX IF NOT EXISTS profiles_display_name_trgm_idx ON profiles USING gin ("displayName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS hashtags_tag_trgm_idx ON hashtags USING gin (tag gin_trgm_ops);
CREATE INDEX IF NOT EXISTS categories_name_trgm_idx ON categories USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS videos_caption_trgm_idx ON videos USING gin (caption gin_trgm_ops);
CREATE INDEX IF NOT EXISTS projects_name_trgm_idx ON projects USING gin (name gin_trgm_ops);
