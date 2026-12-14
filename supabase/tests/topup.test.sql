-- ════════════════════════════════════════════════════════════════════════════
--  Tes Top Up Vanillate (supabase/topup.sql). Dijalankan oleh
--  scripts/test-guild-dashboard-sql.sh setelah suite Panel Developer
--  (memakai admin_users, is_admin*). Cakupan: RLS (pembeli tidak membaca tabel,
--  katalog publik tanpa modal), harga dari database, voucher atomik + kuota,
--  status sekali jalan (lunas, kirim, final tidak ditimpa), kedaluwarsa
--  mengembalikan voucher, sinkron tidak menimpa pilihan admin, laporan khusus
--  admin, idempoten, rollback.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
set client_min_messages = warning;
\i supabase/topup.sql
\i supabase/topup.sql
set client_min_messages = notice;

do $$
declare r jsonb; ok boolean; n integer;
begin
  -- Katalog: game + produk lewat sinkron (pilihan admin tetap).
  perform public.topup_sync_apply(
    '{"slug":"mobile-legends","sancay_id":12,"name":"Mobile Legends","category":"Games","fields":[{"name":"target","label":"User ID","required":true},{"name":"zone","label":"Zone","required":true}]}',
    '[{"id":3312,"name":"86 Diamonds","denom_label":"86 Diamonds","cost":21500,"price":22600,"in_stock":true},
      {"id":3313,"name":"172 Diamonds","cost":43000,"price":45200,"in_stock":false}]');
  update public.topup_games set active = true, nickname_code = 'mobile-legends', markup_pct = 7 where slug = 'mobile-legends';
  update public.topup_products set price_override = 23000 where id = 3312;
  perform public.topup_sync_apply('{"slug":"mobile-legends","name":"ML baru","fields":[]}',
    '[{"id":3312,"name":"86 Diamonds","cost":21600,"price":22700}]');
  select active and markup_pct = 7 and name = 'Mobile Legends' into ok from public.topup_games where slug = 'mobile-legends';
  if not ok then raise exception 'GAGAL: sinkron menimpa pilihan admin'; end if;
  select gone into ok from public.topup_products where id = 3313;
  if not ok then raise exception 'GAGAL: produk yang hilang dari Sancay tidak ditandai gone'; end if;
  select price_override = 23000 and cost = 21600 into ok from public.topup_products where id = 3312;
  if not ok then raise exception 'GAGAL: override harga hilang atau modal tidak diperbarui'; end if;
  -- Kembalikan field zone untuk tes berikut.
  perform public.topup_sync_apply('{"slug":"mobile-legends","name":"Mobile Legends","fields":[{"name":"target","label":"User ID","required":true},{"name":"zone","label":"Zone","required":true}]}',
    '[{"id":3312,"name":"86 Diamonds","cost":21500,"price":22600}]');
  raise notice 'LULUS: sinkron katalog';
end $$;

-- Toko tertutup: katalog kosong, pesanan ditolak.
do $$
declare r jsonb;
begin
  r := public.topup_catalog();
  if (r->>'enabled')::boolean or jsonb_array_length(r->'games') <> 0 then raise exception 'GAGAL: toko mati tetap menampilkan game'; end if;
  r := public.topup_order_create('{"invoice":"VT261213AAAAAAAA","lookup_key":"k","product_id":3312,"target":"1","zone":"2","method":"SP"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: pesanan saat toko mati diterima'; end if;
  update public.topup_settings set enabled = true;
  raise notice 'LULUS: sakelar toko';
end $$;

-- Anon: tidak bisa membaca tabel; katalog publik tanpa modal.
set role anon;
do $$
declare r jsonb; ok boolean;
begin
  begin
    perform 1 from public.topup_products limit 1;
    raise exception 'GAGAL: anon membaca topup_products';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.topup_order_create('{}');
    raise exception 'GAGAL: anon memanggil topup_order_create';
  exception when insufficient_privilege then null;
  end;
  r := public.topup_game('mobile-legends');
  if r is null or (r->'products'->0) ? 'cost' then raise exception 'GAGAL: katalog publik membocorkan modal'; end if;
  if (r->'products'->0->>'price')::integer <> 23000 then raise exception 'GAGAL: harga override tidak dipakai'; end if;
  if jsonb_array_length(r->'products') <> 1 then raise exception 'GAGAL: produk gone ikut tampil'; end if;
  r := public.topup_catalog();
  if (r->'games'->0->>'from_price')::integer <> 23000 then raise exception 'GAGAL: from_price salah'; end if;
  raise notice 'LULUS: akses anon & katalog publik';
end $$;
reset role;

-- Override di bawah modal: katalog menampilkan harga yang sama dengan checkout (tidak di bawah modal).
do $$
declare r jsonb; c integer;
begin
  update public.topup_products set price_override = 100 where id = 3312 returning cost into c;
  r := public.topup_game('mobile-legends');
  if (r->'products'->0->>'price')::integer <> c then raise exception 'GAGAL: katalog menampilkan harga di bawah modal (%)', r->'products'; end if;
  if (public.topup_catalog()->'games'->0->>'from_price')::integer <> c then raise exception 'GAGAL: from_price di bawah modal'; end if;
  update public.topup_products set price_override = 23000 where id = 3312;
  raise notice 'LULUS: harga katalog tidak di bawah modal';
end $$;

-- Pesanan + voucher + alur status.
do $$
declare r jsonb; ok boolean; o public.topup_orders;
begin
  insert into public.topup_vouchers (code, kind, value, quota, max_discount) values ('HEMAT10', 'percent', 10, 1, 5000);
  r := public.topup_order_create('{"invoice":"VT261213BBBBBBBB","lookup_key":"kunci1","product_id":3312,"target":"123","method":"SP"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: zone wajib tidak dicek'; end if;
  r := public.topup_order_create('{"invoice":"VT261213BBBBBBBB","lookup_key":"kunci1","product_id":3312,"target":"123","zone":"22","method":"SP","voucher":"hemat10","price":1}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan valid ditolak: %', r; end if;
  -- 10% dari 23000 = 2300 (di bawah batas 5000 dan selisih modal 1500 → dibatasi 1500).
  if (r->>'subtotal')::integer <> 21500 then raise exception 'GAGAL: diskon boleh membuat harga di bawah modal: %', r; end if;
  r := public.topup_order_create('{"invoice":"VT261213CCCCCCCC","lookup_key":"k2","product_id":3312,"target":"9","zone":"1","method":"SP","voucher":"HEMAT10"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: kuota voucher terlampaui'; end if;

  if not public.topup_order_set_payment('VT261213BBBBBBBB', 200, 21700, 'QRIS', 'DK1', 'https://pay', null, 'qr') then
    raise exception 'GAGAL: tagihan tidak tersimpan'; end if;
  if public.topup_order_set_payment('VT261213BBBBBBBB', 200, 1, 'QRIS', 'DK2', 'https://x', null, null) then
    raise exception 'GAGAL: tagihan bisa ditimpa'; end if;

  if public.topup_order_mark_paid('VT261213BBBBBBBB', 100, 'DK1') is not null then raise exception 'GAGAL: bayar kurang dianggap lunas'; end if;
  if public.topup_order_mark_paid('VT261213BBBBBBBB', 21700, 'DK1') is null then raise exception 'GAGAL: lunas ditolak'; end if;
  if public.topup_order_mark_paid('VT261213BBBBBBBB', 21700, 'DK1') is not null then raise exception 'GAGAL: lunas dua kali'; end if;

  if public.topup_order_claim_dispatch('VT261213BBBBBBBB') is null then raise exception 'GAGAL: klaim kirim pertama ditolak'; end if;
  if public.topup_order_claim_dispatch('VT261213BBBBBBBB') is not null then raise exception 'GAGAL: kirim ganda dalam 30 detik'; end if;
  -- Setelah 20 percobaan otomatis, kirim ulang manual admin tetap bisa.
  update public.topup_orders set dispatch_attempts = 20, last_dispatch_at = now() - interval '1 minute' where invoice = 'VT261213BBBBBBBB';
  if public.topup_order_claim_dispatch('VT261213BBBBBBBB') is not null then raise exception 'GAGAL: batas 20 percobaan tidak berlaku'; end if;
  if not public.topup_order_reset_dispatch('VT261213BBBBBBBB') then raise exception 'GAGAL: reset kirim ulang ditolak'; end if;
  if public.topup_order_claim_dispatch('VT261213BBBBBBBB') is null then raise exception 'GAGAL: kirim ulang manual tetap terblokir'; end if;

  r := public.topup_order_apply('VT261213BBBBBBBB', 'processing', 'VSK1', null, null, null, null, 21500);
  if (r->>'became_final')::boolean then raise exception 'GAGAL: processing dianggap final'; end if;
  r := public.topup_order_apply('VT261213BBBBBBBB', 'success', 'VSK1', 'SN-1', null, null, null, 21500);
  if not (r->>'became_final')::boolean then raise exception 'GAGAL: success tidak final'; end if;
  r := public.topup_order_apply('VT261213BBBBBBBB', 'failed', 'VSK1', null, 'X', null, null, null);
  if (r->>'became_final')::boolean or r->'order'->>'status' <> 'success' then raise exception 'GAGAL: status final ditimpa'; end if;
  if not public.topup_order_claim_notify('VT261213BBBBBBBB') or public.topup_order_claim_notify('VT261213BBBBBBBB') then
    raise exception 'GAGAL: notifikasi tidak sekali'; end if;
  if public.topup_order_refund('VT261213BBBBBBBB', 'x', null) then raise exception 'GAGAL: refund pesanan sukses'; end if;
  raise notice 'LULUS: alur pesanan, voucher, status';
end $$;

-- Kedaluwarsa mengembalikan voucher.
do $$
declare r jsonb; u integer;
begin
  insert into public.topup_vouchers (code, kind, value) values ('POTONG500', 'flat', 500);
  r := public.topup_order_create('{"invoice":"VT261213DDDDDDDD","lookup_key":"k3","product_id":3312,"target":"5","zone":"1","method":"BC","voucher":"POTONG500"}');
  update public.topup_orders set pay_expires_at = now() - interval '1 hour' where invoice = 'VT261213DDDDDDDD';
  if public.topup_expire_unpaid() <> 1 then raise exception 'GAGAL: pesanan lewat waktu tidak kedaluwarsa'; end if;
  select used into u from public.topup_vouchers where code = 'POTONG500';
  if u <> 0 then raise exception 'GAGAL: voucher tidak dikembalikan (used=%)', u; end if;
  if public.topup_order_cancel('VT261213DDDDDDDD', 'failed', 'x') then raise exception 'GAGAL: batal dua kali'; end if;
  raise notice 'LULUS: kedaluwarsa & voucher kembali';
end $$;

-- Laporan & riwayat: hanya admin / pemilik pesanan.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a001', 'pembeli@contoh.id') on conflict do nothing;
update public.topup_orders set user_id = '00000000-0000-0000-0000-00000000a001' where invoice = 'VT261213BBBBBBBB';
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a001"}';
do $$
declare r jsonb;
begin
  r := public.topup_my_orders();
  if jsonb_array_length(r) <> 1 or r->0->>'invoice' <> 'VT261213BBBBBBBB' then raise exception 'GAGAL: riwayat pembeli salah: %', r; end if;
  if (r->0) ? 'cost' then raise exception 'GAGAL: riwayat membocorkan modal'; end if;
  if r->0->>'game_slug' <> 'mobile-legends' or (r->0->>'game_active')::boolean is not true then
    raise exception 'GAGAL: riwayat tanpa data Beli lagi: %', r->0;
  end if;
  begin
    perform public.topup_report(current_date - 1, current_date);
    raise exception 'GAGAL: non-admin membaca laporan';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.topup_orders) then raise exception 'GAGAL: pembeli membaca tabel pesanan langsung'; end if;
  raise notice 'LULUS: riwayat pembeli & batas akses';
end $$;
reset role;
-- Beli lagi hanya bila nominal yang sama masih dijual; bila habis, game tetap aktif.
update public.topup_products set in_stock = true, active = true, gone = false where id = 3312;
set role authenticated;
do $$
begin
  if (public.topup_my_orders()->0->>'buy_again')::boolean is not true then raise exception 'GAGAL: Beli lagi mati padahal nominal dijual'; end if;
end $$;
reset role;
update public.topup_products set in_stock = false where id = 3312;
set role authenticated;
do $$
declare r jsonb := public.topup_my_orders();
begin
  if (r->0->>'buy_again')::boolean or not (r->0->>'game_active')::boolean then
    raise exception 'GAGAL: nominal habis harus menjadi Cari produk serupa: %', r->0;
  end if;
  raise notice 'LULUS: Beli lagi dan Cari produk serupa';
end $$;
reset role;
update public.topup_products set in_stock = true where id = 3312;
reset request.jwt.claims;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a0ad', 'admin-topup@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values ('00000000-0000-0000-0000-00000000a0ad', 'admintopup', 'viewer') on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$
declare r jsonb;
begin
  r := public.topup_report(current_date - 1, current_date + 1);
  if (r->'totals'->>'success')::integer <> 1 or (r->'money'->>'profit')::integer <> 21700 - 200 - 21500 then
    raise exception 'GAGAL: laporan salah: %', r; end if;
  begin
    update public.topup_settings set markup_pct = 50;
    if exists (select 1 from public.topup_settings where markup_pct = 50) then raise exception 'GAGAL: viewer mengubah setelan'; end if;
  exception when insufficient_privilege then null;
  end;
  raise notice 'LULUS: laporan admin & viewer hanya baca';
end $$;
reset role;
reset request.jwt.claims;

set client_min_messages = warning;
\i supabase/topup-rollback.sql
\i supabase/topup.sql
set client_min_messages = notice;
do $$ begin
  if not exists (select 1 from public.topup_settings) then raise exception 'GAGAL: pasang ulang setelah rollback'; end if;
  raise notice 'LULUS: rollback & pasang ulang';
end $$;
