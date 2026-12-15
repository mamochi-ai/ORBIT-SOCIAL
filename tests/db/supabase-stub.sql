-- ローカル検証用：Supabase の auth / storage / ロールの最小スタブ
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
grant usage on schema public to anon, authenticated, service_role;
-- 表の権限はマイグレーションで明示する（既定の自動付与に頼らないことを検証するため、ここでは付与しない）
