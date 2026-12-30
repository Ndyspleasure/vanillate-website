-- ════════════════════════════════════════════════════════════════════════════
--  Kabar perubahan CMS ke bot (`cms.changed`).
--
--  Bot dulu bertanya ke Supabase tiap 30 detik sampai 5 menit untuk setelan,
--  FAQ, isi partnership, campaign, dan live chat. Hampir semuanya kosong, tetapi
--  setiap permintaan menghabiskan kuota log. Sekarang trigger di bawah menaruh
--  SATU perintah sistem di antrean `bot_commands` (yang memang sudah dibaca bot)
--  saat datanya benar-benar berubah. Bot tetap menarik semuanya sekali sehari
--  sebagai jaring pengaman. Acuan: docs/DEVELOPER-PANEL.md, bagian kabar perubahan.
--
--  • created_by NULL: hanya mungkin dari trigger, bot menolak bila dibuat akun.
--  • Isi perintah hanya nama topik, tanpa data pelanggan atau pemain.
--  • Kabar yang masih `pending` dipakai bersama. Barisnya dikunci (FOR UPDATE)
--    supaya bot tidak mengambilnya sebelum transaksi ini tersimpan.
--
--  Aditif & idempoten. Rollback: supabase/cms-ping-rollback.sql. Pasang SEBELUM
--  bot versi baru dijalankan (bot lama hanya mencatat "Perintah tidak dikenal").
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.cms_ping_version()
returns integer
language sql
immutable
set search_path = ''
as $$ select 1 $$;
comment on function public.cms_ping_version() is
  'Penanda bagi bot bahwa trigger cms.changed terpasang. Tanpa fungsi ini bot memakai jeda tarik lama.';
revoke execute on function public.cms_ping_version() from public, anon, authenticated;
grant execute on function public.cms_ping_version() to service_role;

create or replace function public.cms_ping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.bot_commands
   where status = 'pending' and type = 'cms.changed' and payload ->> 'topic' = tg_argv[0]
     and created_by is null
   order by id limit 1
   for update;
  if not found then
    insert into public.bot_commands (bot_slug, type, payload, status, created_by)
    values ('vanillateID', 'cms.changed', jsonb_build_object('topic', tg_argv[0]), 'pending', null);
  end if;
  return null;
end;
$$;
revoke execute on function public.cms_ping() from public, anon, authenticated;

-- Isi CMS yang diubah admin: satu kabar per penyimpanan, bukan per baris.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('bot_settings',           'settings'),
      ('bot_faqs',               'faq'),
      ('partnership_slots',      'lobby'),
      ('partnership_lobby',      'lobby'),
      ('partnership_products',   'lobby'),
      ('partnership_categories', 'lobby'),
      ('partnership_settings',   'lobby')
    ) as t (tabel, topik)
  loop
    execute format(
      'create or replace trigger cms_ping after insert or update or delete on public.%I
         for each statement execute function public.cms_ping(%L)', r.tabel, r.topik);
  end loop;
end;
$$;

-- Campaign: CMS membuat campaign dulu, BARU mengisi penerimanya. Kabar dikirim
-- setelah penerima tersimpan, supaya bot tidak menutup campaign tanpa penerima.
create or replace trigger cms_ping
  after insert on public.partnership_recipients
  for each statement execute function public.cms_ping('campaign');
create or replace trigger cms_ping_cancel
  after update of cancel_requested on public.partnership_campaigns
  for each row when (new.cancel_requested and not old.cancel_requested)
  execute function public.cms_ping('campaign');

-- Live chat: hanya pesan dari customer (balasan admin ditulis bot sendiri).
create or replace trigger cms_ping
  after insert on public.live_chat_messages
  for each row when (new.sender_type = 'customer')
  execute function public.cms_ping('livechat');
