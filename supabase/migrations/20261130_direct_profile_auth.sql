-- Non-destructive migration: add server-side scrypt password_hash column to public.profiles
-- Safe for existing production databases (uses IF NOT EXISTS, no DROP TABLE or DELETE).

alter table public.profiles
  add column if not exists password_hash text;

-- Ensure email lookup stays fast and case-insensitive
create index if not exists idx_profiles_email_lower
  on public.profiles (lower(trim(email)));
