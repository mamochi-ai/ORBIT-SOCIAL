-- 表の権限を明示する（新しい Supabase では「新しい表へのAPIアクセスを自動で許可」が既定でオフのため）。
-- アプリはサーバー側の service_role だけで DB を読み書きする。ブラウザ（anon）には表の権限を与えない。
-- authenticated には RLS（所有者のみ）付きで基本操作を許可する（secrets は RLS の方針がなく誰も読めない）。
do $$
declare t text;
begin
  foreach t in array array['workspaces','accounts','personas','connections','secrets','oauth_states','sources','media','posts','revisions',
    'deliveries','jobs','account_daily','post_snapshots','experiments','assignments','pitches','recommendations','ledger','reservations','audit_events']
  loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('revoke all on public.%I from anon', t);
    if t <> 'secrets' then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    else
      execute format('revoke all on public.%I from authenticated', t);
    end if;
  end loop;
end $$;
