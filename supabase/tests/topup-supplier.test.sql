-- ════════════════════════════════════════════════════════════════════════════
--  Tes supplier luar Sancay (supabase/topup-supplier.sql, docs/TOPUP.md §3m).
--  Dijalankan scripts/test-guild-dashboard-sql.sh setelah suite Katalog besar.
--  Cakupan: buku saldo dan modal rata-rata, kalibrasi, pembatalan, kunci formulir,
--  hak akses, pesanan luar, dana marketplace, laporan, idempoten, rollback.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-supplier.sql
\i supabase/topup-supplier.sql
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000b0a1', 'owner-supplier@contoh.id'),
  ('00000000-0000-0000-0000-00000000b0a2', 'editor-supplier@contoh.id'),
  ('00000000-0000-0000-0000-00000000b0a3', 'viewer-supplier@contoh.id'),
  ('00000000-0000-0000-0000-00000000b0a4', 'pembeli-supplier@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values
  ('00000000-0000-0000-0000-00000000b0a1', 'ownersupplier', 'owner'),
  ('00000000-0000-0000-0000-00000000b0a2', 'editorsupplier', 'admin'),
  ('00000000-0000-0000-0000-00000000b0a3', 'viewersupplier', 'viewer') on conflict do nothing;
-- Pembantu tes: gagal dengan pesan jelas bila hasil berbeda.
create or replace function pg_temp.sama(p_nama text, a anyelement, b anyelement) returns void language plpgsql as $$
begin
  if a is distinct from b then raise exception 'GAGAL: %: dapat %, harusnya %', p_nama, a, b; end if;
end $$;
create or replace function pg_temp.ok(p_nama text, r jsonb, p_harus boolean default true) returns jsonb language plpgsql as $$
begin
  if (r->>'ok')::boolean is distinct from p_harus then raise exception 'GAGAL: %: %', p_nama, r; end if;
  if not p_harus and coalesce(r->>'error', '') = '' then raise exception 'GAGAL: %: tanpa pesan', p_nama; end if;
  return r;
end $$;
set client_min_messages = notice;

-- ─── Buku supplier ──────────────────────────────────────────────────────────
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare
  s integer; r jsonb; v_topup bigint; v_bonus bigint; v_kor bigint; x public.topup_suppliers;
  k uuid := '00000000-0000-4000-8000-00000000b001';
begin
  s := (pg_temp.ok('simpan supplier', public.topup_supplier_save(null, 'RierBux', 'RC', true))->>'id')::integer;
  perform pg_temp.ok('nama kembar', public.topup_supplier_save(null, ' rierbux ', 'RC', true), false);

  r := pg_temp.ok('top up', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 151057, 'coins', 151050, 'request_id', k)));
  v_topup := (r->>'id')::bigint;
  r := pg_temp.ok('top up ulang', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 151057, 'coins', 151050, 'request_id', k)));
  perform pg_temp.sama('ulangan ditandai', (r->>'repeat')::boolean, true);
  perform pg_temp.ok('top up nol koin', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 10, 'coins', 0, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('top up masa depan', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 10, 'coins', 1, 'occurred_at', now() + interval '2 days', 'request_id', gen_random_uuid())), false);
  r := pg_temp.ok('bonus', public.topup_supplier_bonus(jsonb_build_object('supplier_id', s, 'coins', 100, 'reason', 'review', 'request_id', gen_random_uuid())));
  v_bonus := (r->>'id')::bigint;
  perform pg_temp.ok('alasan bonus asing', public.topup_supplier_bonus(jsonb_build_object('supplier_id', s, 'coins', 1, 'reason', 'x', 'request_id', gen_random_uuid())), false);
  select * into x from public.topup_suppliers where id = s;
  perform pg_temp.sama('koin setelah bonus', x.coins, 151150::numeric(16,2));
  perform pg_temp.sama('nilai setelah bonus', x.value, 151057::bigint);
  perform pg_temp.sama('baris buku', (select count(*) from public.topup_supplier_ledger where supplier_id = s), 2::bigint);

  -- Kalibrasi
  perform pg_temp.ok('cek beda', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 151000, 'expect', 151150, 'action', 'check', 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('layar basi', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 151150, 'expect', 151050, 'action', 'check', 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('bonus saat kurang', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 151000, 'expect', 151150, 'action', 'bonus', 'reason', 'promo', 'request_id', gen_random_uuid())), false);
  perform pg_temp.sama('belum pernah cocok', (select checked_at from public.topup_suppliers where id = s), null::timestamptz);
  perform pg_temp.ok('cocok', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 151150, 'expect', 151150, 'action', 'check', 'request_id', gen_random_uuid())));
  if (select checked_at from public.topup_suppliers where id = s) is null then raise exception 'GAGAL: checked_at kosong'; end if;
  perform pg_temp.sama('baris cocok', (select count(*) from public.topup_supplier_ledger where supplier_id = s and kind = 'check' and coins = 0 and value = 0), 1::bigint);
  r := pg_temp.ok('koreksi', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 151050, 'expect', 151150, 'action', 'correction', 'request_id', gen_random_uuid())));
  v_kor := (r->>'id')::bigint;
  perform pg_temp.sama('koin koreksi', (select coins from public.topup_supplier_ledger where id = v_kor), (-100)::numeric(16,2));
  perform pg_temp.sama('nilai koreksi', (select value from public.topup_supplier_ledger where id = v_kor), (-100)::bigint);

  -- Pembatalan: hanya catatan terakhir yang masih berlaku
  perform pg_temp.ok('batal bukan terakhir', public.topup_supplier_void(v_topup, gen_random_uuid()), false);
  perform pg_temp.ok('batal koreksi', public.topup_supplier_void(v_kor, gen_random_uuid()));
  select * into x from public.topup_suppliers where id = s;
  perform pg_temp.sama('koin setelah batal', x.coins, 151150::numeric(16,2));
  perform pg_temp.sama('nilai setelah batal', x.value, 151057::bigint);
  perform pg_temp.ok('batal dua kali', public.topup_supplier_void(v_kor, gen_random_uuid()), false);

  -- Koreksi sampai habis: tidak ada sisa nilai
  r := pg_temp.ok('koreksi habis', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 0, 'expect', 151150, 'action', 'correction', 'request_id', gen_random_uuid())));
  perform pg_temp.sama('nilai habis', (select value from public.topup_suppliers where id = s), 0::bigint);
  perform pg_temp.ok('batal habis', public.topup_supplier_void((r->>'id')::bigint, gen_random_uuid()));
  -- Bonus lalu top up bisa dibatalkan berurutan
  perform pg_temp.ok('batal bonus', public.topup_supplier_void(v_bonus, gen_random_uuid()));
  perform pg_temp.ok('batal top up', public.topup_supplier_void(v_topup, gen_random_uuid()));
  perform pg_temp.sama('kembali nol', (select coins from public.topup_suppliers where id = s), 0::numeric(16,2));

  begin
    perform public.topup_supplier_post(s, 'bonus', 1, 0, '{}');
    raise exception 'GAGAL: owner memanggil penulis buku langsung';
  exception when insufficient_privilege then null; end;
  begin
    update public.topup_suppliers set coins = 9 where id = s;
    raise exception 'GAGAL: owner menulis saldo langsung';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  begin update public.topup_supplier_ledger set coins = 1; raise exception 'GAGAL: buku bisa diubah';
  exception when raise_exception then if sqlerrm like 'GAGAL%' then raise; end if; end;
  begin delete from public.topup_supplier_ledger; raise exception 'GAGAL: buku bisa dihapus';
  exception when raise_exception then if sqlerrm like 'GAGAL%' then raise; end if; end;
end $$;

-- Setiap RPC tulis ditolak untuk editor dan pembeli, tabel tidak terbaca.
create or replace function pg_temp.ditolak(p_sql text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when insufficient_privilege then return; end;
  raise exception 'GAGAL: tidak ditolak: %', p_sql;
end $$;
set role authenticated;
do $$
declare u text; q text;
begin
  foreach u in array array['b0a2', 'b0a3', 'b0a4'] loop
    perform set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-00000000%s"}', u), true);
    foreach q in array array[
      'select public.topup_supplier_save(null, ''Lain'', ''RC'', true)',
      'select public.topup_supplier_topup(''{}'')', 'select public.topup_supplier_bonus(''{}'')',
      'select public.topup_supplier_calibrate(''{}'')', 'select public.topup_supplier_void(1, gen_random_uuid())'] loop
      perform pg_temp.ditolak(q);
    end loop;
    if exists (select 1 from public.topup_suppliers) or exists (select 1 from public.topup_supplier_ledger) then
      raise exception 'GAGAL: % membaca tabel supplier', u; end if;
  end loop;
  raise notice 'LULUS: buku supplier';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Pesanan luar ───────────────────────────────────────────────────────────
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare
  s integer := (select id from public.topup_suppliers where name = 'RierBux');
  e integer := (select id from public.topup_platforms where name = 'Eragim');
  r jsonb; a bigint; b bigint; base jsonb; o public.topup_outside_orders; x public.topup_suppliers;
begin
  perform pg_temp.ok('isi saldo', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 151057, 'coins', 151050,
    'occurred_at', '2026-12-27T13:23:00+07:00', 'request_id', gen_random_uuid())));
  base := jsonb_build_object('supplier_id', s, 'supplier_ref', 'RB-CONTOH1', 'platform_id', e, 'platform_ref', 'ERG/TR-1',
    'game', 'Roblox', 'product', '200 Robux', 'sale', 32000, 'fee', 960, 'coins', 27800,
    'occurred_at', '2026-12-27T13:17:00+07:00', 'request_id', '00000000-0000-4000-8000-00000000b010');
  r := pg_temp.ok('pesanan acuan', public.topup_outside_create(base));
  a := (r->>'id')::bigint;
  select * into o from public.topup_outside_orders where id = a;
  perform pg_temp.sama('modal acuan', o.cost, 27801::bigint);
  perform pg_temp.sama('nama platform disalin', o.platform_name, 'Eragim'::text);
  select * into x from public.topup_suppliers where id = s;
  perform pg_temp.sama('sisa koin', x.coins, 123250::numeric(16,2));
  perform pg_temp.sama('sisa nilai', x.value, 123256::bigint);
  r := pg_temp.ok('kunci sama', public.topup_outside_create(base));
  perform pg_temp.sama('pesanan yang sama', (r->>'id')::bigint, a);

  -- Bonus review tertaut ke pesanan: laba pesanan lama tetap, modal berikutnya turun.
  perform pg_temp.ok('bonus pesanan asing', public.topup_supplier_bonus(jsonb_build_object('supplier_id', s, 'coins', 100, 'reason', 'review', 'order_id', 999999, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('bonus review', public.topup_supplier_bonus(jsonb_build_object('supplier_id', s, 'coins', 100, 'reason', 'review', 'order_id', a, 'request_id', gen_random_uuid())));
  perform pg_temp.sama('modal lama tetap', (select cost from public.topup_outside_orders where id = a), 27801::bigint);

  base := base - 'request_id';
  perform pg_temp.ok('marketplace kembar', public.topup_outside_create(base || jsonb_build_object('platform_ref', ' erg/tr-1 ', 'supplier_ref', 'LAIN', 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('supplier kembar', public.topup_outside_create(base || jsonb_build_object('platform_ref', 'ERG/TR-2', 'supplier_ref', 'rb-contoh1', 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('koin kurang', public.topup_outside_create(base || jsonb_build_object('platform_ref', 'ERG/TR-2', 'supplier_ref', 'RB-2', 'coins', 123351, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('fee berlebih', public.topup_outside_create(base || jsonb_build_object('platform_ref', 'ERG/TR-2', 'supplier_ref', 'RB-2', 'fee', 32001, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('tanpa nomor marketplace', public.topup_outside_create(base || jsonb_build_object('platform_ref', ' ', 'supplier_ref', 'RB-2', 'request_id', gen_random_uuid())), false);
  perform pg_temp.sama('saldo tidak tersentuh', (select coins from public.topup_suppliers where id = s), 123350::numeric(16,2));

  r := pg_temp.ok('pesanan kedua', public.topup_outside_create(base || jsonb_build_object('platform_ref', 'ERG/TR-2', 'supplier_ref', 'RB-2', 'request_id', gen_random_uuid())));
  b := (r->>'id')::bigint;
  perform pg_temp.sama('modal setelah bonus', (select cost from public.topup_outside_orders where id = b), 27779::bigint);

  -- Batal dengan koin kembali, lalu nomor yang sama boleh dipakai lagi.
  perform pg_temp.ok('batal koin kembali', public.topup_outside_cancel(b, true, 'dibatalkan'));
  select * into x from public.topup_suppliers where id = s;
  perform pg_temp.sama('koin kembali', x.coins, 123350::numeric(16,2));
  perform pg_temp.sama('nilai kembali', x.value, 123256::bigint);
  perform pg_temp.ok('batal dua kali', public.topup_outside_cancel(b, true, null), false);
  r := pg_temp.ok('nomor dipakai lagi', public.topup_outside_create(base || jsonb_build_object('platform_ref', 'ERG/TR-2', 'supplier_ref', 'RB-2', 'request_id', gen_random_uuid())));
  -- Batal dengan koin hangus: saldo tetap.
  perform pg_temp.ok('batal koin hangus', public.topup_outside_cancel((r->>'id')::bigint, false, null));
  perform pg_temp.sama('koin hangus', (select coins from public.topup_suppliers where id = s), 95550::numeric(16,2));
  -- Tanpa marketplace: fee selalu 0, nomor tidak wajib.
  r := pg_temp.ok('langsung ke pembeli', public.topup_outside_create(base || jsonb_build_object('platform_id', null, 'platform_ref', null, 'supplier_ref', null, 'coins', 50, 'sale', 100, 'request_id', gen_random_uuid())));
  perform pg_temp.sama('fee langsung', (select fee from public.topup_outside_orders where id = (r->>'id')::bigint), 0::bigint);
  perform pg_temp.ok('batal langsung', public.topup_outside_cancel((r->>'id')::bigint, true, null));

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a2"}', true);
  perform pg_temp.ditolak('select public.topup_outside_create(''{}'')');
  perform pg_temp.ditolak('select public.topup_outside_cancel(1, true, null)');
  if exists (select 1 from public.topup_outside_orders) then raise exception 'GAGAL: editor membaca pesanan luar'; end if;
  raise notice 'LULUS: pesanan luar';
end $$;
reset role;
reset request.jwt.claims;
