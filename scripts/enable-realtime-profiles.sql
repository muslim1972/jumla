-- ==============================================================================
-- enable-realtime-profiles.sql
-- تفعيل التحديثات اللحظية (Supabase Realtime) لجدول profiles
-- لكي تتحسس صفحة انتظار الموافقة (/awaiting-approval) تفعيل الحساب لحظياً
-- ==============================================================================

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_rel ppr
      join pg_publication pub on pub.oid = ppr.prpubid
      join pg_class c on c.oid = ppr.prrelid
      join pg_namespace n on n.oid = c.relnamespace
      where pub.pubname = 'supabase_realtime'
        and n.nspname = 'public'
        and c.relname = 'profiles'
    ) then
      alter publication supabase_realtime add table public.profiles;
    end if;
  end if;
end $$;
