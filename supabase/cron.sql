-- ORBIT SOCIAL：毎分の定期実行（Supabase Cron + pg_net）。
-- 実行前に Vault へ次の2つを登録する（値はここに書かない）：
--   select vault.create_secret('https://<公開URL>', 'orbit_app_url');
--   select vault.create_secret('<ORBIT_INTERNAL_SIGNING_KEY と同じ値>', 'orbit_signing_key');
-- 停止：select cron.unschedule('orbit-tick');
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists pgcrypto;

create or replace function public.orbit_call_tick() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  url text := (select decrypted_secret from vault.decrypted_secrets where name = 'orbit_app_url');
  key text := (select decrypted_secret from vault.decrypted_secrets where name = 'orbit_signing_key');
  ts text := floor(extract(epoch from now()))::bigint::text;
  body text := '{}';
begin
  if url is null or key is null then
    raise notice 'orbit tick: Vault の設定がありません';
    return;
  end if;
  perform net.http_post(
    url := url || '/api/internal/tick',
    body := body::jsonb,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-orbit-timestamp', ts,
      'x-orbit-signature', encode(hmac(ts || '.' || body, key, 'sha256'), 'hex')
    ),
    timeout_milliseconds := 55000
  );
end $$;
revoke execute on function public.orbit_call_tick() from public, anon, authenticated;

select cron.schedule('orbit-tick', '* * * * *', $$select public.orbit_call_tick()$$);
