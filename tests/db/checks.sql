-- マイグレーションの受入検査（失敗時は例外）
\set ON_ERROR_STOP on
insert into auth.users values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.workspaces (owner_id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.accounts (id, owner_id, slug, name, avatar) values
  ('a1111111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'marmot', '限界マーモット', 'marmot'),
  ('a2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'other', '他人', 'robot');

-- 10: 別所有者のアカウントを参照する行は作れない（複合外部キー）
do $$ begin
  begin
    insert into public.posts (owner_id, account_id, state) values ('11111111-1111-4111-8111-111111111111', 'a2222222-0000-4000-8000-000000000001', 'draft');
    raise exception 'FAIL: cross-owner post inserted';
  exception when foreign_key_violation then null; end;
end $$;

insert into public.posts (id, owner_id, account_id, state, scheduled_at) values
  ('b1111111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'a1111111-0000-4000-8000-000000000001', 'scheduled', now() - interval '1 minute');
insert into public.revisions (owner_id, account_id, post_id, version, text, content_hash) values
  ('11111111-1111-4111-8111-111111111111', 'a1111111-0000-4000-8000-000000000001', 'b1111111-0000-4000-8000-000000000001', 1, '本文', 'h');

-- 版は追記のみ
do $$ begin
  begin
    update public.revisions set text = '改ざん' where post_id = 'b1111111-0000-4000-8000-000000000001';
    raise exception 'FAIL: revision text updated';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;

-- 10: RLS（所有者2から所有者1の行は見えない・更新できない）
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
do $$ declare n int; begin
  select count(*) into n from public.posts; if n <> 0 then raise exception 'FAIL: RLS leak posts %', n; end if;
  update public.posts set state = 'cancelled' where id = 'b1111111-0000-4000-8000-000000000001';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: RLS update %', n; end if;
end $$;
-- secrets はログイン中のユーザーに権限そのものがない
do $$ declare n int; begin
  begin
    select count(*) into n from public.secrets;
    raise exception 'FAIL: secrets readable by authenticated';
  exception when insufficient_privilege then null; end;
end $$;
-- ブラウザ用の anon には表の権限がない
set role anon;
do $$ declare n int; begin
  begin
    select count(*) into n from public.posts;
    raise exception 'FAIL: anon can read posts';
  exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
do $$ begin
  begin
    perform public.orbit_reserve_budget('22222222-2222-4222-8222-222222222222', null, gen_random_uuid(), 1, '2026-12', 100, null);
    raise exception 'FAIL: authenticated can call budget function';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 06: 同一ジョブを2ワーカーで取得 → 2つ目はリース中で0行
do $$ declare n int; begin
  select count(*) into n from public.orbit_claim_delivery('11111111-1111-4111-8111-111111111111', 'b1111111-0000-4000-8000-000000000001', 1, 'w1', now(), 120000);
  if n <> 1 then raise exception 'FAIL: first claim %', n; end if;
  select count(*) into n from public.orbit_claim_delivery('11111111-1111-4111-8111-111111111111', 'b1111111-0000-4000-8000-000000000001', 1, 'w2', now(), 120000);
  if n <> 0 then raise exception 'FAIL: second worker claimed'; end if;
  select count(*) into n from public.deliveries; if n <> 1 then raise exception 'FAIL: deliveries %', n; end if;
  -- リース期限後は回収可能
  select count(*) into n from public.orbit_claim_delivery('11111111-1111-4111-8111-111111111111', 'b1111111-0000-4000-8000-000000000001', 1, 'w2', now() + interval '3 minutes', 120000);
  if n <> 1 then raise exception 'FAIL: stale lease not recovered'; end if;
  -- 別所有者のIDでは取得できない
  select count(*) into n from public.orbit_claim_delivery('22222222-2222-4222-8222-222222222222', 'b1111111-0000-4000-8000-000000000001', 1, 'w3', now() + interval '9 minutes', 120000);
  if n <> 0 then raise exception 'FAIL: cross-owner claim'; end if;
end $$;

-- 11: 予算100円・残30円で20円を2件 → 1件のみ通過。0円設定は課金0
insert into public.reservations (owner_id, job_id, max_yen, month, state) values ('11111111-1111-4111-8111-111111111111', gen_random_uuid(), 70, '2026-12', 'settled');
do $$ declare r1 jsonb; r2 jsonb; z jsonb; begin
  r1 := public.orbit_reserve_budget('11111111-1111-4111-8111-111111111111', null, gen_random_uuid(), 20, '2026-12', 100, null);
  r2 := public.orbit_reserve_budget('11111111-1111-4111-8111-111111111111', null, gen_random_uuid(), 20, '2026-12', 100, null);
  if (r1->>'ok')::boolean is not true or (r2->>'ok')::boolean is not false then raise exception 'FAIL: budget % %', r1, r2; end if;
  z := public.orbit_reserve_budget('22222222-2222-4222-8222-222222222222', null, gen_random_uuid(), 20, '2026-12', 0, null);
  if z->>'reason' <> 'cap_zero' then raise exception 'FAIL: zero cap %', z; end if;
  z := public.orbit_reserve_budget('22222222-2222-4222-8222-222222222222', null, gen_random_uuid(), null, '2026-12', 1000, null);
  if z->>'reason' <> 'unknown_price' then raise exception 'FAIL: unknown price %', z; end if;
end $$;

-- 接続済み provider+remote_id は一意
update public.accounts set remote_id = 'R1', connection_state = 'connected' where id = 'a1111111-0000-4000-8000-000000000001';
do $$ begin
  begin
    update public.accounts set remote_id = 'R1', connection_state = 'connected' where id = 'a2222222-0000-4000-8000-000000000001';
    raise exception 'FAIL: duplicate connected remote id';
  exception when unique_violation then null; end;
end $$;
-- Lv.3以上は許可範囲が必須
do $$ begin
  begin
    update public.accounts set level = 3 where id = 'a1111111-0000-4000-8000-000000000001';
    raise exception 'FAIL: lv3 without grant';
  exception when check_violation then null; end;
end $$;
select 'DB checks passed' as result;
