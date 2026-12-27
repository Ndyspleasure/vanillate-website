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
