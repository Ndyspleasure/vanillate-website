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
-- topup.sql boleh dijalankan lagi sesudahnya tanpa mencabut hak kolom hold_days.
\i supabase/topup.sql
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
  k uuid := '00000000-0000-4000-8000-00000000b001'; k2 uuid := gen_random_uuid();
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
  perform pg_temp.ok('batal koreksi', public.topup_supplier_void(v_kor, k2));
  perform pg_temp.sama('ulangan batal', (public.topup_supplier_void(v_kor, k2)->>'repeat')::boolean, true);
  perform pg_temp.ok('kunci batal dipakai catatan lain', public.topup_supplier_void(v_bonus, k2), false);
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

-- ─── Dana marketplace ───────────────────────────────────────────────────────
insert into public.topup_orders (invoice, lookup_key, game_slug, game_name, product_id, product_name, target, cost, price, fee, total,
    pay_method, pay_name, status, manual, manual_note, paid_at, created_at) values
  ('VT261226SPLR0001', 'k', 'g', 'Mobile Legends', 1, '86 Diamonds', '1', 20000, 25000, 750, 25000, 'MANUAL', 'Eragim', 'success', true, 'ERG/TR-S1', now(), '2026-12-26T23:30:00+07:00'),
  ('VT261226SPLR0002', 'k', 'g', 'Mobile Legends', 1, '86 Diamonds', '1', 20000, 25000, 750, 25000, 'MANUAL', 'Eragim', 'failed', true, 'ERG/TR-S2', now(), '2026-12-26T10:00:00+07:00'),
  ('VT261226SPLR0003', 'k', 'g', 'Mobile Legends', 1, '86 Diamonds', '1', 20000, 25000, 0, 25000, 'MANUAL', 'Pembayaran langsung', 'success', true, null, now(), '2026-12-26T10:00:00+07:00'),
  ('VT261226SPLR0004', 'k', 'g', 'Mobile Legends', 1, '86 Diamonds', '1', 20000, 25000, 1250, 25000, 'MANUAL', 'itemku', 'success', true, 'OD1', now(), '2026-12-26T10:00:00+07:00');
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare
  r jsonb; x jsonb; a text; n integer; pay bigint; s integer; v bigint;
  k uuid := '00000000-0000-4000-8000-00000000b020';
  baris jsonb;
begin
  perform pg_temp.sama('lama tahan Eragim', (select hold_days from public.topup_platforms where name = 'Eragim'), 14::smallint);
  select 'L' || id into a from public.topup_outside_orders where platform_ref = 'ERG/TR-1';
  r := public.topup_funds_list('held');
  -- Tersisa: pesanan luar acuan, Order Manual Eragim yang sukses, dan itemku. Yang gagal dan langsung tidak ikut.
  perform pg_temp.sama('jumlah dana', jsonb_array_length(r->'rows') + jsonb_array_length(public.topup_funds_list('ready')->'rows'), 3);
  select e into baris from jsonb_array_elements((r->'rows') || (public.topup_funds_list('ready')->'rows')) e where e->>'key' = a;
  perform pg_temp.sama('tanggal cair', baris->>'available_on', '2027-01-10');
  perform pg_temp.sama('perkiraan diterima', (baris->>'expected')::bigint, 31040::bigint);
  select e into baris from jsonb_array_elements(r->'rows') e where e->>'key' = 'VT261226SPLR0004';
  perform pg_temp.sama('tanpa lama tahan', baris->>'available_on', null::text);
  perform pg_temp.sama('nomor dari catatan', baris->>'ref', 'OD1');

  perform pg_temp.ok('tanggal kunci asing', public.topup_funds_date('L999999', '2026-12-01'), false);
  perform pg_temp.ok('ubah tanggal', public.topup_funds_date('VT261226SPLR0004', '2026-12-26'));
  select e into baris from jsonb_array_elements(public.topup_funds_list('ready')->'rows') e where e->>'key' = 'VT261226SPLR0004';
  perform pg_temp.sama('bisa dicairkan', baris->>'state', 'ready');
  perform pg_temp.ok('tanggal kembali otomatis', public.topup_funds_date('VT261226SPLR0004', null));
  perform pg_temp.sama('kembali belum diatur', (select count(*) from jsonb_array_elements(public.topup_funds_list('held')->'rows') e where e->>'key' = 'VT261226SPLR0004'), 1::bigint);

  x := jsonb_build_object('received', 31040 + 24250 - 3000, 'received_on', '2026-12-27', 'note', 'tarik saldo');
  perform pg_temp.ok('campuran platform', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a, 'VT261226SPLR0004'), 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('kunci tidak dikenal', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a, 'L999999'), 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('tanpa pesanan', public.topup_payout_create(x || jsonb_build_object('keys', '[]'::jsonb, 'request_id', gen_random_uuid())), false);
  perform pg_temp.sama('belum ada pencairan', (select count(*) from public.topup_payouts), 0::bigint);
  r := pg_temp.ok('cairkan dua', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a, 'VT261226SPLR0001', a), 'request_id', k)));
  pay := (r->>'id')::bigint;
  perform pg_temp.sama('selisih', (select received - expected from public.topup_payouts where id = pay), (-3000)::bigint);
  r := pg_temp.ok('ulang', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a, 'VT261226SPLR0001'), 'request_id', k)));
  perform pg_temp.sama('pencairan sama', (r->>'id')::bigint, pay);
  perform pg_temp.ok('sudah cair', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a), 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('tanggal setelah cair', public.topup_funds_date(a, '2026-12-01'), false);
  r := public.topup_funds_list('paid');
  perform pg_temp.sama('dua sudah cair', jsonb_array_length(r->'rows'), 2);
  perform pg_temp.sama('daftar pencairan', (r->'payouts'->0->>'count')::integer, 2);
  perform pg_temp.ok('batal pesanan cair', public.topup_outside_cancel(substr(a, 2)::bigint, true, null), false);

  perform pg_temp.ok('batal pencairan', public.topup_payout_void(pay));
  perform pg_temp.ok('batal pencairan lagi', public.topup_payout_void(pay), false);
  perform pg_temp.sama('kembali ke daftar', jsonb_array_length(public.topup_funds_list('paid')->'rows'), 0);

  -- Pencarian: pesanan di luar 100 baris pertama tetap terjangkau.
  r := public.topup_funds_list('held', 'od1');
  perform pg_temp.sama('cari nomor', r->'rows'->0->>'key', 'VT261226SPLR0004');
  perform pg_temp.sama('jumlah cocok', (r->>'match')::integer, 1);
  perform pg_temp.sama('cari platform', (public.topup_funds_list('held', 'ITEMKU')->>'match')::integer, 1);
  perform pg_temp.sama('tanda khusus dicari apa adanya', (public.topup_funds_list('held', '%')->>'match')::integer, 0);

  -- Platform diganti nama: tanggal cair tetap, pesanan lama dan baru bisa cair bersama.
  update public.topup_platforms set name = 'Eragim Baru' where name = 'Eragim';
  select e into baris from jsonb_array_elements(public.topup_funds_list('held')->'rows' || (public.topup_funds_list('ready')->'rows')) e where e->>'key' = a;
  perform pg_temp.sama('nama terbaru', baris->>'platform', 'Eragim Baru');
  select e into baris from jsonb_array_elements(public.topup_funds_list('held')->'rows' || (public.topup_funds_list('ready')->'rows')) e where e->>'key' = 'VT261226SPLR0001';
  perform pg_temp.sama('Order Manual ikut nama terbaru', baris->>'platform', 'Eragim Baru');
  perform pg_temp.sama('tanggal cair Order Manual tetap', baris->>'available_on', '2027-01-09');
  begin
    insert into public.topup_platforms (name, fee_pct, fee_flat, active) values ('eragim', 1, 0, true);
    raise exception 'GAGAL: nama lama dipakai platform lain';
  exception when unique_violation then null; end;
  perform pg_temp.ok('cair setelah ganti nama', public.topup_payout_create(x || jsonb_build_object('keys', jsonb_build_array(a, 'VT261226SPLR0001'), 'request_id', gen_random_uuid())));
  update public.topup_platforms set name = 'Eragim', hold_days = 15 where name = 'Eragim Baru';
  update public.topup_platforms set hold_days = 14 where name = 'Eragim';

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a2"}', true);
  perform pg_temp.ditolak('select public.topup_funds_list(''held'')');
  perform pg_temp.ditolak('select public.topup_funds_date(''L1'', null)');
  perform pg_temp.ditolak('select public.topup_payout_create(''{}'')');
  perform pg_temp.ditolak('select public.topup_payout_void(1)');
  if exists (select 1 from public.topup_payouts) or exists (select 1 from public.topup_funds) then raise exception 'GAGAL: editor membaca dana'; end if;
  raise notice 'LULUS: dana marketplace';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Laporan ────────────────────────────────────────────────────────────────
-- Keadaan saat ini: pesanan acuan (27 Des), satu batal hangus (27.779), pencairan selisih -3000.
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare
  s integer := (select id from public.topup_suppliers where name = 'RierBux');
  r jsonb; l jsonb; d jsonb; v bigint; base jsonb; hangus bigint; hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  r := public.topup_outside_report('2026-12-27', '2026-12-27');
  perform pg_temp.sama('laba acuan', (r->'money'->>'profit')::bigint, 3239::bigint);
  perform pg_temp.sama('selisih pencairan', (r->'adjust'->>'payout_diff')::bigint, (-3000)::bigint);

  base := jsonb_build_object('supplier_id', s, 'game', 'Roblox', 'product', 'x', 'sale', 1000, 'coins', 100);
  perform pg_temp.ok('malam', public.topup_outside_create(base || jsonb_build_object('occurred_at', '2026-12-26T23:30:00+07:00', 'request_id', gen_random_uuid())));
  perform pg_temp.ok('dini hari', public.topup_outside_create(base || jsonb_build_object('occurred_at', '2026-12-27T00:30:00+07:00', 'request_id', gen_random_uuid())));
  r := public.topup_outside_report('2026-12-26', '2026-12-27');
  select e into d from jsonb_array_elements(r->'by_day') e where e->>'d' = '2026-12-26';
  perform pg_temp.sama('pesanan 26 Des', (d->>'orders')::integer, 1);
  select e into d from jsonb_array_elements(r->'by_day') e where e->>'d' = '2026-12-27';
  perform pg_temp.sama('pesanan 27 Des', (d->>'orders')::integer, 2);

  -- Kerugian: koreksi yang dibatalkan tidak dihitung, koin hangus pada tanggal batal.
  select sum(cost) into hangus from public.topup_outside_orders where status = 'cancelled' and not coins_returned;
  l := pg_temp.ok('koreksi', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'action', 'correction', 'request_id', gen_random_uuid(),
    'expect', (select coins from public.topup_suppliers where id = s), 'actual', (select coins - 1000 from public.topup_suppliers where id = s))));
  v := -(select value from public.topup_supplier_ledger where id = (l->>'id')::bigint);
  r := public.topup_outside_report(hari, hari);
  perform pg_temp.sama('rugi koreksi', (r->'adjust'->>'correction_loss')::bigint, v);
  perform pg_temp.sama('rugi hangus', (r->'adjust'->>'cancel_loss')::bigint, hangus);
  perform pg_temp.ok('batal koreksi', public.topup_supplier_void((l->>'id')::bigint, gen_random_uuid()));
  r := public.topup_outside_report(hari, hari);
  perform pg_temp.sama('koreksi batal', (r->'adjust'->>'correction_loss')::bigint, 0::bigint);

  -- Rincian gabungan sama dengan jumlah kedua laporan.
  r := public.topup_outside_report('2026-12-20', '2027-01-20');
  l := public.topup_report('2026-12-20', '2027-01-20');
  perform pg_temp.sama('omzet per supplier', (select sum((e->>'revenue')::bigint) from jsonb_array_elements(r->'by_supplier') e),
    ((l->'money'->>'revenue')::bigint + (r->'money'->>'revenue')::bigint)::numeric);
  perform pg_temp.sama('laba per marketplace', (select sum((e->>'profit')::bigint) from jsonb_array_elements(r->'by_platform') e),
    ((l->'money'->>'profit')::bigint + (r->'money'->>'profit')::bigint)::numeric);
  select e into d from jsonb_array_elements(r->'by_platform') e where e->>'name' = 'Eragim';
  perform pg_temp.sama('Eragim dari dua sumber', (d->>'orders')::integer, 2);

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a3"}', true);
  perform pg_temp.sama('viewer membaca laporan', (public.topup_outside_report('2026-12-27', '2026-12-27')->'totals'->>'success')::integer, 2);
  begin perform public.topup_outside_report('2026-12-27', '2026-12-26'); raise exception 'GAGAL: rentang terbalik';
  exception when raise_exception then if sqlerrm like 'GAGAL%' then raise; end if; end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a4"}', true);
  perform pg_temp.ditolak('select public.topup_outside_report(''2026-12-27'', ''2026-12-27'')');
  raise notice 'LULUS: laporan luar';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Supplier bayar langsung (tanpa saldo) ──────────────────────────────────
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare s integer; b integer; r jsonb; o jsonb; v_id bigint; v_loss bigint; h date := (now() at time zone 'Asia/Jakarta')::date; k uuid := gen_random_uuid();
begin
  perform pg_temp.ok('nama saldo kosong tetap ditolak', public.topup_supplier_save(null, 'Mobapay', ' ', true), false);
  s := (pg_temp.ok('supplier langsung', public.topup_supplier_save(null, 'Mobapay', null, true))->>'id')::integer;
  perform pg_temp.sama('ditandai langsung', (select direct from public.topup_suppliers where id = s), true);
  perform pg_temp.ok('jenis boleh diubah selama kosong', public.topup_supplier_save(s, 'Mobapay', 'MP', true));
  perform pg_temp.sama('jadi bersaldo', (select direct from public.topup_suppliers where id = s), false);
  perform pg_temp.ok('kembali langsung', public.topup_supplier_save(s, 'Mobapay', null, true));

  perform pg_temp.ok('top up', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 10, 'coins', 10, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('bonus', public.topup_supplier_bonus(jsonb_build_object('supplier_id', s, 'coins', 10, 'reason', 'promo', 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('kalibrasi', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', 0, 'expect', 0, 'action', 'check', 'request_id', gen_random_uuid())), false);

  o := jsonb_build_object('supplier_id', s, 'supplier_ref', 'MP-1', 'game', 'Mobile Legends', 'product', '86 Diamonds', 'sale', 25000, 'coins', 20500, 'request_id', k);
  perform pg_temp.ok('modal nol', public.topup_outside_create(o || jsonb_build_object('coins', 0.4)), false);
  r := pg_temp.ok('pesanan langsung', public.topup_outside_create(o));
  v_id := (r->>'id')::bigint;
  perform pg_temp.sama('modal = yang dibayar', (r->>'cost')::bigint, 20500::bigint);
  perform pg_temp.sama('klik ulang', (pg_temp.ok('ulang', public.topup_outside_create(o))->>'id')::bigint, v_id);
  perform pg_temp.ok('nomor kembar', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid())), false);
  perform pg_temp.sama('saldo tetap nol', (select coins from public.topup_suppliers where id = s), 0::numeric(16,2));
  perform pg_temp.sama('tanpa buku saldo', (select count(*) from public.topup_supplier_ledger where supplier_id = s), 0::bigint);
  perform pg_temp.ok('jenis terkunci', public.topup_supplier_save(s, 'Mobapay', 'MP', true), false);
  perform pg_temp.ok('ganti nama boleh', public.topup_supplier_save(s, 'MobaPay', null, true));
  select id into b from public.topup_suppliers where not direct and not auto and exists (select 1 from public.topup_supplier_ledger l where l.supplier_id = topup_suppliers.id) limit 1;
  perform pg_temp.ok('supplier bersaldo terkunci', public.topup_supplier_save(b, 'Lain', null, true), false);

  v_loss := (public.topup_outside_report(h, h)->'adjust'->>'cancel_loss')::bigint;
  perform pg_temp.ok('uang kembali', public.topup_outside_cancel(v_id, true, null));
  perform pg_temp.sama('tanpa kerugian', (public.topup_outside_report(h, h)->'adjust'->>'cancel_loss')::bigint, v_loss);
  v_id := (pg_temp.ok('pesanan kedua', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid())))->>'id')::bigint;
  perform pg_temp.ok('uang hangus', public.topup_outside_cancel(v_id, false, null));
  perform pg_temp.sama('modal menjadi kerugian', (public.topup_outside_report(h, h)->'adjust'->>'cancel_loss')::bigint, v_loss + 20500);
  raise notice 'LULUS: supplier bayar langsung';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Sancay tercatat otomatis ───────────────────────────────────────────────
do $$
declare
  owner text := '{"sub":"00000000-0000-0000-0000-00000000b0a1"}'; r jsonb; s integer; v_top bigint; x public.topup_suppliers; h date := (now() at time zone 'Asia/Jakarta')::date;
  buat text := $q$insert into public.topup_orders (invoice, lookup_key, game_slug, game_name, product_id, product_name, target, cost, price, total, pay_method, status)
    values ($1, 'k', 'g', 'Game', 1, 'Produk', '1', $2, $2 + 100, $2 + 100, 'QR', $3)$q$;
begin
  delete from public.topup_orders where invoice like 'VT261227SNCY%';
  execute buat using 'VT261227SNCY0001', 1000, 'success';
  execute buat using 'VT261227SNCY0002', 2000, 'processing';
  execute buat using 'VT261227SNCY0003', 3000, 'paid';
  -- Belum disambungkan: perubahan pesanan tidak mencatat apa pun.
  update public.topup_orders set status = 'failed' where invoice = 'VT261227SNCY0003';
  perform pg_temp.sama('belum tersambung', (select count(*) from public.topup_supplier_ledger where invoice is not null), 0::bigint);

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a2"}', true);
  begin perform public.topup_supplier_sancay_start(50000); raise exception 'GAGAL: editor menyambungkan Sancay';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', owner, true);
  perform pg_temp.ok('saldo kosong', public.topup_supplier_sancay_start(null), false);
  s := (pg_temp.ok('sambung', public.topup_supplier_sancay_start(50000))->>'id')::integer;
  perform pg_temp.ok('sambung dua kali', public.topup_supplier_sancay_start(50000), false);
  select * into x from public.topup_suppliers where id = s;
  perform pg_temp.sama('saldo awal = saldo asli', x.coins, 50000::numeric(16,2));
  perform pg_temp.sama('pesanan lama ikut tercatat', (select count(*) from public.topup_supplier_ledger where supplier_id = s and kind = 'order'),
    (select count(*) from public.topup_orders where status in ('processing', 'success') and coalesce(cost_actual, cost) > 0));

  -- Diterima memotong sekali, harga akhir berbeda dikoreksi, gagal mengembalikan.
  execute buat using 'VT261227SNCY0004', 4000, 'paid';
  update public.topup_orders set status = 'processing' where invoice = 'VT261227SNCY0004';
  update public.topup_orders set status = 'success', cost_actual = 4000 where invoice = 'VT261227SNCY0004';
  update public.topup_orders set updated_at = now() where invoice = 'VT261227SNCY0004';
  perform pg_temp.sama('potong sekali', (select coins from public.topup_suppliers where id = s), 46000::numeric(16,2));
  update public.topup_orders set cost_actual = 3900, status = 'success' where invoice = 'VT261227SNCY0002';
  perform pg_temp.sama('harga akhir', (select coins from public.topup_suppliers where id = s), (46000 + 2000 - 3900)::numeric(16,2));
  execute buat using 'VT261227SNCY0005', 5000, 'paid';
  update public.topup_orders set status = 'processing' where invoice = 'VT261227SNCY0005';
  update public.topup_orders set status = 'failed' where invoice = 'VT261227SNCY0005';
  update public.topup_orders set status = 'refunded' where invoice = 'VT261227SNCY0005';
  perform pg_temp.sama('gagal kembali sekali', (select coins from public.topup_suppliers where id = s), 44100::numeric(16,2));

  -- Top up yang lupa dicatat tidak boleh menghentikan pesanan: saldo tercatat boleh minus.
  execute buat using 'VT261227SNCY0006', 60000, 'paid';
  update public.topup_orders set status = 'success' where invoice = 'VT261227SNCY0006';
  perform pg_temp.sama('boleh minus', (select coins from public.topup_suppliers where id = s), (-15900)::numeric(16,2));
  perform pg_temp.sama('pesanan tetap berhasil', (select status from public.topup_orders where invoice = 'VT261227SNCY0006'), 'success'::text);
  v_top := (pg_temp.ok('top up Sancay', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 100700, 'coins', 100000, 'request_id', gen_random_uuid())))->>'id')::bigint;
  perform pg_temp.sama('biaya top up masuk laporan', (public.topup_outside_report(h, h)->'adjust'->>'topup_diff')::bigint, (-700)::bigint);
  -- Pesanan otomatis sesudahnya tidak mengunci pembatalan salah ketik.
  execute buat using 'VT261227SNCY0007', 100, 'paid';
  update public.topup_orders set status = 'success' where invoice = 'VT261227SNCY0007';
  perform pg_temp.ok('batal top up', public.topup_supplier_void(v_top, gen_random_uuid()));
  perform pg_temp.sama('biaya batal', (public.topup_outside_report(h, h)->'adjust'->>'topup_diff')::bigint, 0::bigint);
  perform pg_temp.ok('saldo awal tidak bisa dibatalkan', public.topup_supplier_void((select min(id) from public.topup_supplier_ledger where supplier_id = s), gen_random_uuid()), false);
  perform pg_temp.ok('top up lagi', public.topup_supplier_topup(jsonb_build_object('supplier_id', s, 'paid', 100000, 'coins', 100000, 'request_id', gen_random_uuid())));
  -- Selisih kurang dihitung 1 saldo = Rp1, bukan rata-rata.
  select * into x from public.topup_suppliers where id = s;
  r := pg_temp.ok('kalibrasi', public.topup_supplier_calibrate(jsonb_build_object('supplier_id', s, 'actual', x.coins - 250, 'expect', x.coins, 'action', 'correction', 'request_id', gen_random_uuid())));
  perform pg_temp.sama('nilai koreksi Sancay', (select value from public.topup_supplier_ledger where id = (r->>'id')::bigint), (-250)::bigint);

  perform pg_temp.ok('pesanan luar lewat Sancay', public.topup_outside_create(jsonb_build_object('supplier_id', s, 'game', 'G', 'product', 'P', 'sale', 10, 'coins', 1, 'request_id', gen_random_uuid())), false);
  perform pg_temp.ok('ubah Sancay', public.topup_supplier_save(s, 'Lain', 'RC', false), false);
  begin update public.topup_suppliers set coins = -1 where not auto; raise exception 'GAGAL: supplier biasa minus';
  exception when check_violation then null; end;

  -- Pencatatan yang rusak tidak boleh menggagalkan pesanan.
  alter table public.topup_supplier_ledger add constraint tes_rusak check (invoice is distinct from 'VT261227SNCY0008');
  execute buat using 'VT261227SNCY0008', 100, 'paid';
  update public.topup_orders set status = 'success' where invoice = 'VT261227SNCY0008';
  perform pg_temp.sama('pesanan selamat', (select status from public.topup_orders where invoice = 'VT261227SNCY0008'), 'success'::text);
  perform pg_temp.sama('kegagalan dicatat', (select count(*) from public.topup_events where invoice = 'VT261227SNCY0008' and kind = 'supplier_failed'), 1::bigint);
  alter table public.topup_supplier_ledger drop constraint tes_rusak;
  raise notice 'LULUS: Sancay otomatis';
end $$;
reset request.jwt.claims;

-- ─── Data pembeli dan waktu terkirim ────────────────────────────────────────
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000b0a1"}';
do $$
declare s integer; v_id bigint; v_dua bigint; o jsonb; x public.topup_outside_orders;
begin
  s := (pg_temp.ok('supplier', public.topup_supplier_save(null, 'Data Pembeli', null, true))->>'id')::integer;
  o := jsonb_build_object('supplier_id', s, 'game', 'Roblox', 'product', '200 Robux', 'sale', 100, 'coins', 50,
    'occurred_at', '2026-12-27T13:24:00+07:00', 'target', ' #2615347 ', 'nickname', '', 'done_at', '2026-12-27T13:31:00+07:00');
  perform pg_temp.ok('terkirim sebelum dipesan', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'done_at', '2026-12-27T13:23:00+07:00')), false);
  perform pg_temp.ok('terkirim di masa depan', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'done_at', now() + interval '1 day')), false);
  perform pg_temp.ok('akun terlalu panjang', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'target', repeat('a', 121))), false);
  v_id := (pg_temp.ok('pesanan', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid())))->>'id')::bigint;
  select * into x from public.topup_outside_orders where id = v_id;
  perform pg_temp.sama('akun dirapikan', x.target, '#2615347');
  perform pg_temp.sama('nama kosong', x.nickname, null::text);
  perform pg_temp.sama('jumlah bawaan', x.qty, 1);
  perform pg_temp.sama('waktu terkirim', x.done_at, timestamptz '2026-12-27T13:31:00+07:00');
  perform pg_temp.ok('lengkapi', public.topup_outside_details(v_id, '{"target":"ID 1, server 2","nickname":"Budi","done_at":"2026-12-27T14:00:00+07:00"}'));
  perform pg_temp.ok('waktu salah', public.topup_outside_details(v_id, '{"done_at":"2026-12-27T13:00:00+07:00"}'), false);
  select * into x from public.topup_outside_orders where id = v_id;
  perform pg_temp.sama('hasil', concat_ws('|', x.target, x.nickname, x.cost, x.sale), 'ID 1, server 2|Budi|50|100');
  -- Koreksi waktu pesanan dan waktu pembeli membayar.
  perform pg_temp.ok('koreksi waktu', public.topup_outside_details(v_id, '{"occurred_at":"2026-12-27T13:17:00+07:00","buyer_paid_at":"2026-12-27T13:18:00+07:00","done_at":"2026-12-27T13:25:00+07:00"}'));
  perform pg_temp.ok('dibayar sebelum dipesan', public.topup_outside_details(v_id, '{"buyer_paid_at":"2026-12-27T13:16:00+07:00"}'), false);
  perform pg_temp.ok('terkirim sebelum dibayar', public.topup_outside_details(v_id, '{"buyer_paid_at":"2026-12-27T13:20:00+07:00","done_at":"2026-12-27T13:19:00+07:00"}'), false);
  perform pg_temp.ok('ganti tanggal', public.topup_outside_details(v_id, '{"occurred_at":"2026-12-26T23:59:00+07:00"}'), false);
  perform pg_temp.ok('waktu kosong', public.topup_outside_details(v_id, '{"occurred_at":""}'), false);
  perform pg_temp.ok('tanpa waktu pesanan', public.topup_outside_details(v_id, '{"buyer_paid_at":"2026-12-27T13:18:00+07:00"}'));
  select * into x from public.topup_outside_orders where id = v_id;
  perform pg_temp.sama('waktu pesanan', x.occurred_at, timestamptz '2026-12-27T13:17:00+07:00');
  perform pg_temp.sama('waktu dibayar', x.buyer_paid_at, timestamptz '2026-12-27T13:18:00+07:00');
  perform pg_temp.sama('uang tetap', concat_ws('|', x.cost, x.sale), '50|100');
  perform pg_temp.ok('jam supplier', public.topup_outside_details(v_id, '{"supplier_paid_at":"2026-12-27T13:24:00+07:00","done_at":"2026-12-27T13:25:00+07:00"}'));
  select * into x from public.topup_outside_orders where id = v_id;
  perform pg_temp.sama('waktu bayar supplier', x.supplier_paid_at, timestamptz '2026-12-27T13:24:00+07:00');
  perform pg_temp.ok('terkirim sebelum supplier dibayar', public.topup_outside_details(v_id, '{"supplier_paid_at":"2026-12-27T13:24:00+07:00","done_at":"2026-12-27T13:23:00+07:00"}'), false);
  -- Pembelian kelipatan: uang tetap total, jumlah hanya keterangan.
  perform pg_temp.ok('jumlah nol', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'qty', 0)), false);
  perform pg_temp.ok('jumlah pecahan', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'qty', 1.5)), false);
  perform pg_temp.ok('jumlah berlebih', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'qty', 1000)), false);
  perform pg_temp.ok('harga tidak terbagi', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'qty', 3)), false);
  v_dua := (pg_temp.ok('kelipatan', public.topup_outside_create(o || jsonb_build_object('request_id', gen_random_uuid(), 'qty', 2)))->>'id')::bigint;
  select * into x from public.topup_outside_orders where id = v_dua;
  perform pg_temp.sama('kelipatan tetap total', concat_ws('|', x.qty, x.sale, x.coins::bigint, x.cost), '2|100|50|50');
  perform pg_temp.ok('koreksi jumlah', public.topup_outside_details(v_dua, '{"qty":"4"}'));
  perform pg_temp.ok('koreksi tidak terbagi', public.topup_outside_details(v_dua, '{"qty":"3"}'), false);
  perform pg_temp.ok('koreksi kosong', public.topup_outside_details(v_dua, '{"qty":""}'), false);
  perform pg_temp.ok('tanpa jumlah', public.topup_outside_details(v_dua, '{}'));
  select * into x from public.topup_outside_orders where id = v_dua;
  perform pg_temp.sama('jumlah terkoreksi, uang tetap', concat_ws('|', x.qty, x.sale, x.coins::bigint, x.cost), '4|100|50|50');
  perform pg_temp.ok('supplier dibayar di masa depan', public.topup_outside_details(v_id, jsonb_build_object('supplier_paid_at', now() + interval '1 day')), false);
  perform pg_temp.ok('batal', public.topup_outside_cancel(v_id, true, null));
  perform pg_temp.ok('batal tidak bisa diubah', public.topup_outside_details(v_id, '{"target":"x"}'), false);
  perform pg_temp.ok('tidak ada', public.topup_outside_details(0, '{}'), false);
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a3"}', true);
  begin perform public.topup_outside_details(v_id, '{}'); raise exception 'GAGAL: viewer mengubah data pembeli';
  exception when insufficient_privilege then null; end;
  raise notice 'LULUS: data pembeli pesanan luar';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Laporan per supplier ───────────────────────────────────────────────────
do $$
declare r jsonb; luar jsonb; sancay jsonb; e jsonb; m bigint := 0; a date := '2026-12-20'; b date := '2027-01-20'; v_adj bigint := 0; k text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a3"}', true);
  luar := public.topup_outside_report(a, b);
  sancay := public.topup_report(a, b);
  r := public.topup_supplier_report(a, b, null);
  foreach k in array array['revenue', 'fee', 'cost', 'profit'] loop
    perform pg_temp.sama('Sancay ' || k, (r->'money'->>k)::numeric, (sancay->'money'->>k)::numeric);
  end loop;
  perform pg_temp.sama('Sancay per hari', r->'by_day', sancay->'by_day');
  perform pg_temp.sama('Sancay lewat id', public.topup_supplier_report(a, b, (select id from public.topup_suppliers where auto)), r);
  perform pg_temp.sama('daftar tanpa Sancay', (select count(*) from jsonb_array_elements(r->'suppliers')), (select count(*) from public.topup_suppliers where not auto));
  v_adj := (r->'adjust'->>'topup_diff')::bigint - (r->'adjust'->>'correction_loss')::bigint - (r->'adjust'->>'cancel_loss')::bigint;
  -- Jumlah semua supplier harus sama dengan laporan gabungan, tidak ada yang hilang atau dobel.
  for e in select * from jsonb_array_elements(r->'suppliers') loop
    r := public.topup_supplier_report(a, b, (e->>'id')::integer);
    m := m + (r->'money'->>'profit')::bigint;
    v_adj := v_adj + (r->'adjust'->>'topup_diff')::bigint - (r->'adjust'->>'correction_loss')::bigint - (r->'adjust'->>'cancel_loss')::bigint;
  end loop;
  perform pg_temp.sama('jumlah laba supplier luar', m, (luar->'money'->>'profit')::bigint);
  perform pg_temp.sama('jumlah penyesuaian', v_adj, (luar->'adjust'->>'topup_diff')::bigint - (luar->'adjust'->>'correction_loss')::bigint - (luar->'adjust'->>'cancel_loss')::bigint);
  begin perform public.topup_supplier_report(b, a, null); raise exception 'GAGAL: rentang terbalik';
  exception when raise_exception then if sqlerrm like 'GAGAL%' then raise; end if; end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a4"}', true);
  begin perform public.topup_supplier_report(a, b, null); raise exception 'GAGAL: pembeli membaca laporan';
  exception when insufficient_privilege then null; end;
  raise notice 'LULUS: laporan per supplier';
end $$;
reset request.jwt.claims;

-- ─── Pesanan uji coba tidak masuk laporan ───────────────────────────────────
do $$
declare a date := '2026-12-20'; b date := '2027-01-20'; o public.topup_orders; v_laba bigint; t0 jsonb; s0 jsonb; r0 jsonb; t1 jsonb; s1 jsonb; r1 jsonb;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a3"}', true);
  select * into o from public.topup_orders where status = 'success' and created_at between a + 1 and b limit 1;
  perform pg_temp.sama('ada pesanan berhasil', o.invoice is not null, true);
  v_laba := o.total + o.credit_used - o.fee - coalesce(o.cost_actual, o.cost);
  t0 := public.topup_report(a, b); s0 := public.topup_supplier_report(a, b, null); r0 := public.topup_outside_report(a, b);
  update public.topup_orders set sn = 'SANDBOX-ABC123' where invoice = o.invoice;
  t1 := public.topup_report(a, b); s1 := public.topup_supplier_report(a, b, null); r1 := public.topup_outside_report(a, b);
  perform pg_temp.sama('laporan: berhasil', (t1->'totals'->>'success')::int, (t0->'totals'->>'success')::int - 1);
  perform pg_temp.sama('laporan: laba', (t1->'money'->>'profit')::bigint, (t0->'money'->>'profit')::bigint - v_laba);
  perform pg_temp.sama('per supplier: berhasil', (s1->'totals'->>'success')::int, (s0->'totals'->>'success')::int - 1);
  perform pg_temp.sama('per supplier: laba', (s1->'money'->>'profit')::bigint, (s0->'money'->>'profit')::bigint - v_laba);
  perform pg_temp.sama('tabel supplier', (select coalesce(sum((x->>'orders')::int), 0) from jsonb_array_elements(r1->'by_supplier') x),
    (select sum((x->>'orders')::int) from jsonb_array_elements(r0->'by_supplier') x) - 1);
  update public.topup_orders set sn = o.sn where invoice = o.invoice;
  raise notice 'LULUS: pesanan uji coba di luar laporan';
end $$;
reset request.jwt.claims;

-- ─── Dicatat bot Eragim ─────────────────────────────────────────────────────
set role authenticated;
do $$ begin
  -- Owner pun tidak boleh melewati jalur bot dari browser.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000b0a1"}', true);
  perform pg_temp.ditolak('select public.topup_outside_bot(''{}'')');
  perform pg_temp.ditolak('select public.topup_outside_bot_vcgamers(''{}'')');
  perform pg_temp.ditolak('select public.topup_outside_insert(''{}'', null)');
end $$;
reset role;
reset request.jwt.claims;
set role service_role;
do $$
declare
  s public.topup_suppliers; x public.topup_suppliers; o public.topup_outside_orders; r jsonb; v_id bigint;
  p jsonb := jsonb_build_object('platform_ref', 'ERG/TR-BOT1', 'supplier_ref', 'RB-BOT1', 'product', '10 Robux Roblox Top Up via Username', 'qty', 1,
    'sale', 2000, 'fee', 60, 'coins', 10, 'target', 'Username: contoh_1', 'occurred_at', '2026-12-28T10:00:00+07:00', 'buyer_paid_at', '2026-12-28T10:01:00+07:00',
    'supplier_paid_at', '2026-12-28T10:02:00+07:00', 'done_at', '2026-12-28T10:03:00+07:00', 'request_id', '00000000-0000-4000-8000-00000000b0b1', 'supplier_id', 999);
begin
  select * into s from public.topup_suppliers where name = 'RierBux';
  r := public.topup_outside_bot(p);
  if not (r->>'ok')::boolean then raise exception 'GAGAL: bot mencatat: %', r; end if;
  v_id := (r->>'id')::bigint;
  select * into o from public.topup_outside_orders where id = v_id;
  select * into x from public.topup_suppliers where id = s.id;
  if (o.supplier_id, o.platform_name, o.game, o.sale, o.fee, o.actor) is distinct from (s.id, 'Eragim'::text, 'Roblox'::text, 2000::bigint, 60::bigint, null::uuid) then raise exception 'GAGAL: isi catatan bot %', o; end if;
  if x.coins <> s.coins - 10 then raise exception 'GAGAL: saldo setelah bot'; end if;
  -- Diulang, juga dengan kunci lain: tidak memotong saldo lagi.
  r := public.topup_outside_bot(p || jsonb_build_object('request_id', gen_random_uuid()));
  if (r->>'id')::bigint <> v_id or not (r->>'repeat')::boolean then raise exception 'GAGAL: bot dobel %', r; end if;
  r := public.topup_outside_bot(p || jsonb_build_object('platform_ref', 'ERG/TR-BOT2', 'supplier_ref', 'RB-BOT2', 'coins', 999999999, 'request_id', gen_random_uuid()));
  if (r->>'ok')::boolean then raise exception 'GAGAL: bot melewati saldo'; end if;
  if (select coins from public.topup_suppliers where id = s.id) <> x.coins then raise exception 'GAGAL: saldo berubah'; end if;
  -- VCGamers: terdaftar sekali walau SQL diulang, saldo kosong ditolak, lalu hanya saldonya yang terpotong.
  p := p || jsonb_build_object('platform_ref', 'ERG/TR-BOT3', 'supplier_ref', 'TRX-1', 'game', 'Mobile Legends', 'request_id', gen_random_uuid());
  r := public.topup_outside_bot_vcgamers(p);
  if (r->>'ok')::boolean then raise exception 'GAGAL: saldo VCGamers kosong diterima'; end if;
  if (select count(*) from public.topup_suppliers where name = 'VCGamers Mitra' and unit = 'Rp' and not auto and not direct) <> 1 then raise exception 'GAGAL: supplier VCGamers Mitra'; end if;
  update public.topup_suppliers set coins = 1000, value = 1000 where name = 'VCGamers Mitra';
  r := public.topup_outside_bot_vcgamers(p);
  if not (r->>'ok')::boolean then raise exception 'GAGAL: bot mencatat VCGamers: %', r; end if;
  if (select coins from public.topup_suppliers where name = 'VCGamers Mitra') <> 990 or (select coins from public.topup_suppliers where id = s.id) <> x.coins then raise exception 'GAGAL: saldo VCGamers'; end if;
  if (select game from public.topup_outside_orders where id = (r->>'id')::bigint) <> 'Mobile Legends' then raise exception 'GAGAL: game VCGamers'; end if;
  if not (public.topup_outside_bot_vcgamers(p)->>'repeat')::boolean then raise exception 'GAGAL: VCGamers dobel'; end if;
  raise notice 'LULUS: dicatat bot Eragim';
end $$;
reset role;

-- ─── Rollback dan pasang ulang ──────────────────────────────────────────────
set client_min_messages = warning;
\i supabase/topup-supplier-rollback.sql
do $$ begin
  if to_regclass('public.topup_suppliers') is not null or exists (select 1 from pg_proc where proname ~ '^topup_(supplier|sancay_book|sancay_track|outside|funds|payout)') then
    raise exception 'GAGAL: rollback menyisakan objek'; end if;
  if (select count(*) from public.topup_orders where invoice like 'VT261226SPLR%') <> 4 then raise exception 'GAGAL: rollback menghapus pesanan Sancay'; end if;
end $$;
\i supabase/topup-supplier.sql
delete from public.topup_orders where invoice like 'VT261226SPLR%' or invoice like 'VT261227SNCY%';
set client_min_messages = notice;
do $$ begin
  if to_regclass('public.topup_funds') is null then raise exception 'GAGAL: pasang ulang'; end if;
  raise notice 'LULUS: rollback supplier & pasang ulang';
end $$;
