-- Rollback supabase/cms-ping.sql. Tidak ada data yang dihapus.
-- Setelah ini RESTART bot, supaya ia kembali memakai jeda tarik lama.
do $$
declare
  t text;
begin
  foreach t in array array['bot_settings','bot_faqs','partnership_slots','partnership_lobby','partnership_products',
    'partnership_categories','partnership_settings','partnership_recipients','live_chat_messages']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists cms_ping on public.%I', t);
    end if;
  end loop;
  if to_regclass('public.partnership_campaigns') is not null then
    drop trigger if exists cms_ping_cancel on public.partnership_campaigns;
  end if;
end;
$$;
drop function if exists public.cms_ping();
drop function if exists public.cms_ping_version();
