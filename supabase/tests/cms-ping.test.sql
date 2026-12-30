-- ════════════════════════════════════════════════════════════════════════════
--  Tes kabar perubahan CMS (supabase/cms-ping.sql). Dijalankan paling akhir oleh
--  scripts/test-guild-dashboard-sql.sh (memakai admin_users, peran, tests_dev).
--  Cakupan: idempoten, satu kabar per topik selama pending, kabar baru setelah
--  diambil bot, campaign menunggu penerima, hanya pesan customer, admin bisa
--  menyimpan, akun biasa tidak bisa memanggil fungsinya, rollback bersih.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;

create table if not exists public.partnership_slots (id bigint generated always as identity primary key);
create table if not exists public.partnership_lobby (id smallint primary key default 1);
create table if not exists public.partnership_products (key text primary key, name text);
create table if not exists public.partnership_categories (key text primary key);
create table if not exists public.partnership_settings (id smallint primary key default 1, partnership_url text);
create table if not exists public.partnership_campaigns (
  id bigint generated always as identity primary key, status text, cancel_requested boolean not null default false);
create table if not exists public.partnership_recipients (campaign_id bigint, user_id text);
create table if not exists public.live_chat_messages (id serial primary key, sender_type text, content text);

\ir ../cms-ping.sql
\ir ../cms-ping.sql

delete from public.bot_commands where type = 'cms.changed';
create or replace function tests_dev.ping(p_topic text) returns bigint language sql security definer as
  $$ select count(*) from public.bot_commands where type = 'cms.changed' and payload = jsonb_build_object('topic', p_topic)
       and status = 'pending' and created_by is null and bot_slug = 'vanillateID' $$;

-- Admin menyimpan lewat RLS, trigger tetap bisa menulis kabar tanpa pembuat.
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
update public.bot_faqs set answer = answer || ' ';
update public.bot_faqs set answer = rtrim(answer);
select tests_dev.ok(tests_dev.ping('faq') = 1, 'banyak baris dan dua penyimpanan = satu kabar');
select tests_dev.throws($$select public.cms_ping_version()$$, '42501', 'akun biasa tidak bisa memanggil penanda');
reset role;
select set_config('request.jwt.claims', '', false);

update public.bot_commands set status = 'processing' where type = 'cms.changed';
update public.bot_faqs set answer = answer;
select tests_dev.ok(tests_dev.ping('faq') = 1, 'perubahan setelah kabar diambil bot = kabar baru');

update public.bot_settings set value = value;
select tests_dev.ok(tests_dev.ping('settings') = 1, 'setelan');
insert into public.partnership_categories (key) values ('uji-ping');
delete from public.partnership_categories where key = 'uji-ping';
select tests_dev.ok(tests_dev.ping('lobby') = 1, 'isi partnership');

insert into public.partnership_campaigns (status) values ('queued');
select tests_dev.ok(tests_dev.ping('campaign') = 0, 'campaign tanpa penerima belum dikabarkan');
insert into public.partnership_recipients (campaign_id, user_id) values (1, 'a'), (1, 'b');
select tests_dev.ok(tests_dev.ping('campaign') = 1, 'penerima tersimpan = satu kabar');
update public.bot_commands set status = 'done' where type = 'cms.changed';
update public.partnership_campaigns set status = 'running', cancel_requested = false;
select tests_dev.ok(tests_dev.ping('campaign') = 0, 'progres yang ditulis bot tidak memicu kabar');
update public.partnership_campaigns set cancel_requested = true;
update public.partnership_campaigns set cancel_requested = true;
select tests_dev.ok(tests_dev.ping('campaign') = 1, 'pembatalan dikabarkan sekali');

insert into public.live_chat_messages (sender_type, content) values ('admin', 'x');
select tests_dev.ok(tests_dev.ping('livechat') = 0, 'balasan admin tidak memicu kabar');
insert into public.live_chat_messages (sender_type, content) values ('customer', 'rahasia'), ('customer', 'y');
select tests_dev.ok(tests_dev.ping('livechat') = 1, 'pesan customer dikabarkan tanpa isi pesannya');

set role service_role;
select tests_dev.ok(public.cms_ping_version() = 1, 'bot bisa membaca penanda');
reset role;

\ir ../cms-ping-rollback.sql
select tests_dev.ok((select count(*) = 0 from pg_trigger where tgname like 'cms\_ping%')
  and to_regprocedure('public.cms_ping()') is null and to_regprocedure('public.cms_ping_version()') is null, 'rollback bersih');

select 'LULUS - kabar perubahan CMS';
