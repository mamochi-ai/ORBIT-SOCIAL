-- ORBIT SOCIAL 初期スキーマ（Supabase Postgres）
-- 方針：全表に UUID 主キー・owner_id・作成/更新時刻。媒体別の行は account_id 必須＋(account_id, owner_id) の複合外部キーで
-- 別所有者のアカウント参照を防ぐ。時刻は timestamptz、金額は numeric、設定JSONには schemaVersion。全所有者データに RLS。

create extension if not exists pgcrypto;

-- 更新時刻
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  mode text not null default 'production' check (mode in ('demo','production')),
  global_stop boolean not null default true,
  stop_reason text,
  timezone text not null default 'Asia/Tokyo',
  monthly_cap_yen integer not null default 0 check (monthly_cap_yen >= 0),
  ai_text_enabled boolean not null default false,
  ai_image_enabled boolean not null default false,
  onboarded boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]{2,32}$'),
  name text not null,
  avatar text not null,
  provider text not null default 'threads' check (provider in ('threads')),
  remote_id text,
  handle text,
  connection_state text not null default 'unconnected' check (connection_state in ('unconnected','pending','connected','expired','revoked')),
  mode text not null default 'production' check (mode in ('demo','production')),
  paused boolean not null default true,
  level smallint not null default 2 check (level between 1 and 4),
  auto_send boolean not null default false,
  lv3_grant jsonb,
  daily_cap integer not null default 2 check (daily_cap between 1 and 20),
  min_interval_min integer not null default 180 check (min_interval_min >= 0),
  slots text[] not null default array['07:30','18:30'],
  weekdays smallint[] not null default array[0,1,2,3,4,5,6]::smallint[],
  monthly_cap_yen integer not null default 0 check (monthly_cap_yen >= 0),
  persona_version integer not null default 1,
  note_rss_url text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, slug),
  check (level < 3 or lv3_grant is not null)
);
-- 接続済みの provider + remote_id は一意（所有者を跨いで）
create unique index accounts_connected_remote on public.accounts (provider, remote_id) where connection_state = 'connected' and remote_id is not null;

create table public.personas (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  version integer not null,
  rules jsonb not null check ((rules->>'schemaVersion')::int = 1),
  prompt_version text not null,
  sample_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  unique (account_id, version)
);

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  secret_ref text not null, -- 認証情報本体は secrets 表（サーバー専用）
  scopes text[] not null default '{}',
  expires_at timestamptz,
  connection_state text not null check (connection_state in ('pending','connected','expired','revoked')),
  remote_id text,
  username text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade
);

-- 認証情報（AES-GCMで暗号化済み）。RLSを有効にしポリシーを作らない＝service_role以外は読めない
create table public.secrets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  ciphertext text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.oauth_states (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  state_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  canonical_url text not null,
  guid text not null,
  title text not null default '',
  excerpt text not null default '',
  checked_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  unique (account_id, guid)
);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  object_key text not null,
  mime text not null,
  sha256 text not null,
  rights text not null check (rights in ('owned','licensed','generated','unknown')),
  alt text not null default '',
  generated boolean not null default false,
  label text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  state text not null check (state in ('draft','review','approved','scheduled','publishing','published','held','unknown','failed','cancelled')),
  current_version integer not null default 1,
  scheduled_at timestamptz,
  published_at timestamptz,
  remote_post_id text,
  reason text,
  flags text[] not null default '{}',
  theme text,
  experiment_arm text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  check (state <> 'scheduled' or scheduled_at is not null)
);
create index posts_due on public.posts (state, scheduled_at);

-- 版は追記のみ（本文は更新不可。承認列のみ一度だけ記入可）
create table public.revisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  post_id uuid not null,
  version integer not null,
  text text not null,
  media_id uuid,
  alt text,
  source_ids uuid[] not null default '{}',
  content_hash text not null,
  approved_by text,
  approved_at timestamptz,
  approval_method text check (approval_method in ('manual','auto')),
  rules_version integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  foreign key (post_id, owner_id) references public.posts(id, owner_id) on delete cascade,
  foreign key (media_id, owner_id) references public.media(id, owner_id),
  unique (post_id, version)
);
create or replace function public.revisions_append_only() returns trigger language plpgsql as $$
begin
  if new.text is distinct from old.text or new.media_id is distinct from old.media_id or new.alt is distinct from old.alt
     or new.source_ids is distinct from old.source_ids or new.version <> old.version or new.post_id <> old.post_id then
    raise exception 'revisions are append-only';
  end if;
  if old.approved_at is not null and new.approved_at is distinct from old.approved_at then
    raise exception 'approval is immutable';
  end if;
  return new;
end $$;
create trigger revisions_append_only before update on public.revisions for each row execute function public.revisions_append_only();

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  post_id uuid not null,
  version integer not null,
  stage text not null check (stage in ('reserved','container_created','publish_requested','published','unknown','failed','held')),
  container_id text,
  remote_id text,
  attempt integer not null default 0,
  lease_until timestamptz,
  lease_owner text,
  next_attempt_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  foreign key (post_id, owner_id) references public.posts(id, owner_id) on delete cascade,
  unique (post_id, version) -- 投稿ID＋版に一意な送信記録
);
create index deliveries_due on public.deliveries (stage, next_attempt_at);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid,
  kind text not null check (kind in ('publish','sync','refresh_auth','weekly_pitch','generate','rss')),
  dedupe_key text not null,
  run_at timestamptz not null,
  status text not null check (status in ('queued','running','done','held','failed')),
  payload jsonb not null default '{}',
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  unique (owner_id, dedupe_key)
);
create index jobs_due on public.jobs (run_at, status);

create table public.account_daily (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  local_date date not null,
  followers integer,
  views integer,
  synced_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  unique (account_id, local_date)
);

create table public.post_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  post_id uuid not null,
  observed_at timestamptz not null,
  age_hours integer not null,
  views integer, likes integer, replies integer, reposts integer, quotes integer, -- 取得不能値は NULL
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  foreign key (post_id, owner_id) references public.posts(id, owner_id) on delete cascade
);
create index post_snapshots_post on public.post_snapshots (post_id, observed_at desc);

create table public.experiments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  hypothesis text not null,
  variable text not null,
  metric text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  min_n integer not null check (min_n >= 10),
  status text not null check (status in ('running','held','done','applied','reverted')),
  config jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  check (end_at >= start_at + interval '14 days')
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  experiment_id uuid not null,
  post_id uuid not null,
  arm text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade,
  foreign key (experiment_id, owner_id) references public.experiments(id, owner_id) on delete cascade,
  foreign key (post_id, owner_id) references public.posts(id, owner_id) on delete cascade,
  unique (experiment_id, post_id) -- 重複割当不可
);

create table public.pitches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  week text not null,
  topic text not null,
  audience text not null,
  evidence jsonb not null default '[]',
  sustainability text not null default '',
  effort text not null default '',
  monetization text not null default '',
  risks text not null default '',
  samples text[] not null default '{}',
  researched boolean not null default false,
  decision text not null default 'pending' check (decision in ('pending','adopted','held','rejected')),
  created_account_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (created_account_id, owner_id) references public.accounts(id, owner_id) on delete set null (created_account_id)
);

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  reason text not null,
  kind text not null check (kind in ('theme_ratio','slot','idea')),
  before_json jsonb not null default '{}',
  after_json jsonb not null default '{}',
  applied_at timestamptz,
  reverted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete cascade
);

create table public.ledger (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid,
  kind text not null check (kind in ('revenue','cost')),
  date date not null,
  medium text not null,
  amount numeric(18,4) not null check (amount >= 0),
  currency char(3) not null,
  rate numeric(18,6),
  yen numeric(18,0),
  estimated boolean not null default false,
  external_ref text,
  job_id uuid,
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete set null (account_id),
  unique (owner_id, job_id) -- ジョブ別の二重計上防止
);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid,
  job_id uuid not null,
  max_yen numeric(12,0) not null check (max_yen >= 0),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  state text not null check (state in ('reserved','settled','released')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (account_id, owner_id) references public.accounts(id, owner_id) on delete set null (account_id),
  unique (job_id)
);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  actor text not null,
  action text not null,
  target text not null,
  revision integer,
  redacted_diff jsonb,
  trace_id text not null,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audit_events_owner on public.audit_events (owner_id, occurred_at desc);

-- 更新時刻トリガーと RLS
do $$
declare t text;
begin
  foreach t in array array['workspaces','accounts','personas','connections','secrets','oauth_states','sources','media','posts','revisions',
    'deliveries','jobs','account_daily','post_snapshots','experiments','assignments','pitches','recommendations','ledger','reservations','audit_events']
  loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if t <> 'secrets' then
      execute format('create policy %I_owner on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t, t);
    end if;
  end loop;
end $$;

-- ===== サーバー（service_role）専用の原子的操作 =====

-- 期限到来の投稿（全所有者）
create or replace function public.orbit_due_posts(p_now timestamptz, p_limit int)
returns table (owner_id uuid, post_id uuid) language sql stable as $$
  select owner_id, id from public.posts where state = 'scheduled' and scheduled_at <= p_now
  union
  select owner_id, post_id from public.deliveries
   where stage = 'unknown' or (stage in ('reserved','container_created') and next_attempt_at is not null and next_attempt_at <= p_now)
  limit p_limit
$$;

-- 送信記録の確保とリース取得（行ロック）。他ワーカーの有効なリースがあれば 0 行
create or replace function public.orbit_claim_delivery(p_owner uuid, p_post uuid, p_version int, p_worker text, p_now timestamptz, p_lease_ms int)
returns table (delivery jsonb, created boolean) language plpgsql as $$
declare
  v_account uuid;
  v_row public.deliveries;
  v_created boolean := false;
begin
  select account_id into v_account from public.posts where id = p_post and owner_id = p_owner;
  if v_account is null then return; end if;
  insert into public.deliveries (owner_id, account_id, post_id, version, stage, lease_owner, lease_until)
  values (p_owner, v_account, p_post, p_version, 'reserved', p_worker, p_now + make_interval(secs => p_lease_ms / 1000.0))
  on conflict (post_id, version) do nothing
  returning * into v_row;
  if found then
    v_created := true;
  else
    select * into v_row from public.deliveries where post_id = p_post and version = p_version and owner_id = p_owner for update;
    if v_row.lease_owner is not null and v_row.lease_owner <> p_worker and v_row.lease_until > p_now then
      return;
    end if;
    update public.deliveries set lease_owner = p_worker, lease_until = p_now + make_interval(secs => p_lease_ms / 1000.0)
     where id = v_row.id returning * into v_row;
  end if;
  return query select to_jsonb(v_row), v_created;
end $$;

-- 予算の原子的検査と予約（確定額＋予約済み見積＋今回の最大見積 ≤ 上限、全体と媒体別）
create or replace function public.orbit_reserve_budget(p_owner uuid, p_account uuid, p_job uuid, p_max numeric, p_month text, p_global_cap numeric, p_account_cap numeric)
returns jsonb language plpgsql as $$
declare
  v_used numeric; v_acc_used numeric; v_id uuid; v_warn boolean := false;
begin
  if p_max is null or p_max < 0 then return jsonb_build_object('ok', false, 'reason', 'unknown_price'); end if;
  perform pg_advisory_xact_lock(hashtext('orbit_budget:' || p_owner::text || ':' || p_month));
  if exists (select 1 from public.reservations where job_id = p_job) then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
  if p_global_cap <= 0 and p_max > 0 then return jsonb_build_object('ok', false, 'reason', 'cap_zero'); end if;
  select coalesce(sum(max_yen), 0) into v_used from public.reservations where owner_id = p_owner and month = p_month and state in ('reserved','settled');
  if v_used + p_max > p_global_cap then return jsonb_build_object('ok', false, 'reason', 'exceeded'); end if;
  if v_used + p_max >= p_global_cap * 0.8 then v_warn := true; end if;
  if p_account is not null and p_account_cap is not null then
    if p_account_cap <= 0 and p_max > 0 then return jsonb_build_object('ok', false, 'reason', 'cap_zero'); end if;
    select coalesce(sum(max_yen), 0) into v_acc_used from public.reservations where owner_id = p_owner and account_id = p_account and month = p_month and state in ('reserved','settled');
    if v_acc_used + p_max > p_account_cap then return jsonb_build_object('ok', false, 'reason', 'exceeded'); end if;
    if v_acc_used + p_max >= p_account_cap * 0.8 then v_warn := true; end if;
  end if;
  insert into public.reservations (owner_id, account_id, job_id, max_yen, month, state) values (p_owner, p_account, p_job, p_max, p_month, 'reserved') returning id into v_id;
  return jsonb_build_object('ok', true, 'warn', v_warn, 'reservationId', v_id);
end $$;

revoke all on function public.orbit_due_posts(timestamptz, int) from public, anon, authenticated;
revoke all on function public.orbit_claim_delivery(uuid, uuid, int, text, timestamptz, int) from public, anon, authenticated;
revoke all on function public.orbit_reserve_budget(uuid, uuid, uuid, numeric, text, numeric, numeric) from public, anon, authenticated;
grant execute on function public.orbit_due_posts(timestamptz, int) to service_role;
grant execute on function public.orbit_claim_delivery(uuid, uuid, int, text, timestamptz, int) to service_role;
grant execute on function public.orbit_reserve_budget(uuid, uuid, uuid, numeric, text, numeric, numeric) to service_role;

-- 画像は非公開バケット（外部取得用は期限付き署名URLのみ）
insert into storage.buckets (id, name, public) values ('orbit-media', 'orbit-media', false) on conflict (id) do nothing;
