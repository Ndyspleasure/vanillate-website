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
  -- Pack Sancay: tersimpan, sinkron tanpa pack tidak menghapusnya, nilai aneh ditolak.
  perform public.topup_sync_apply('{"slug":"mobile-legends","name":"ML","fields":[],"sancay_pack":"11"}', '[]');
  perform public.topup_sync_apply('{"slug":"mobile-legends","name":"ML","fields":[]}', '[]');
  perform public.topup_sync_apply('{"slug":"mobile-legends","name":"ML","fields":[],"sancay_pack":"x; drop"}', '[]');
  select sancay_pack = '11' into ok from public.topup_games where slug = 'mobile-legends';
  if not ok then raise exception 'GAGAL: pack Sancay tidak tersimpan atau tertimpa'; end if;
  if (public.topup_catalog())::text like '%sancay_pack%' then raise exception 'GAGAL: pack bocor ke katalog publik'; end if;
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

-- Saldo Vault: modal di atas saldo ditolak sebelum pesanan dibuat dan tampil stok habis.
do $$
declare r jsonb; c integer; n integer;
begin
  select cost into c from public.topup_products where id = 3312;
  select count(*) into n from public.topup_orders;
  r := public.topup_order_create(jsonb_build_object('invoice','VT261216VAULT001','lookup_key','v1','product_id',3312,
         'target','1','zone','2','method','SP','vault_balance', c - 1));
  if (r->>'ok')::boolean or not coalesce((r->>'vault_short')::boolean, false) then raise exception 'GAGAL: saldo Vault kurang tidak ditolak: %', r; end if;
  if (select count(*) from public.topup_orders) <> n then raise exception 'GAGAL: pesanan tercatat walau saldo Vault kurang'; end if;
  if (select vault_balance from public.topup_settings) <> c - 1 then raise exception 'GAGAL: saldo Vault tidak disimpan'; end if;
  r := public.topup_game('mobile-legends');
  if (r->'products'->0->>'in_stock')::boolean then raise exception 'GAGAL: nominal di atas saldo Vault masih tampil ada stok'; end if;
  -- Saldo lama (lebih dari 30 menit) tidak dipakai katalog.
  update public.topup_settings set vault_balance_at = now() - interval '31 minutes';
  if not (public.topup_game('mobile-legends')->'products'->0->>'in_stock')::boolean then raise exception 'GAGAL: saldo Vault lama masih menutup nominal'; end if;
  -- Saldo cukup: katalog terbuka lagi dan pesanan jalan.
  perform public.topup_vault_balance_set(c);
  if not (public.topup_game('mobile-legends')->'products'->0->>'in_stock')::boolean then raise exception 'GAGAL: saldo Vault cukup tetap menutup nominal'; end if;
  r := public.topup_order_create(jsonb_build_object('invoice','VT261216VAULT002','lookup_key','v2','product_id',3312,
         'target','1','zone','2','method','SP','vault_balance', c));
  if not (r->>'ok')::boolean then raise exception 'GAGAL: saldo Vault cukup tetap ditolak: %', r; end if;
  delete from public.topup_orders where invoice = 'VT261216VAULT002';
  update public.topup_settings set vault_balance = null, vault_balance_at = null;
  raise notice 'LULUS: saldo Vault (tolak sebelum tagihan, stok habis 30 menit)';
end $$;

-- Grup game: varian aktif satu grup tampil di topup_game, katalog membawa nama grup.
do $$
declare r jsonb;
begin
  insert into public.topup_games (slug, name, active, sort) values ('ml-global', 'Mobile Legends Global', true, 1),
    ('ml-off', 'Mobile Legends Mati', false, 2);
  update public.topup_games set group_name = 'Mobile Legends', variant_label = 'Indonesia' where slug = 'mobile-legends';
  update public.topup_games set group_name = ' mobile legends ', variant_label = 'Global' where slug = 'ml-global';
  update public.topup_games set group_name = 'Mobile Legends' where slug = 'ml-off';
  r := public.topup_game('ml-global');
  if r->>'group' <> 'mobile legends' or jsonb_array_length(r->'variants') <> 2 then raise exception 'GAGAL: varian grup salah (%)', r->'variants'; end if;
  if (r->'variants')::text like '%ml-off%' then raise exception 'GAGAL: varian nonaktif ikut tampil'; end if;
  if r->'variants'->0->>'label' <> 'Indonesia' then raise exception 'GAGAL: label varian atau urutan salah (%)', r->'variants'; end if;
  r := public.topup_catalog();
  if not exists (select 1 from jsonb_array_elements(r->'games') x where x->>'slug' = 'mobile-legends' and x->>'group' = 'Mobile Legends' and x->>'variant' = 'Indonesia')
    then raise exception 'GAGAL: katalog tanpa grup (%)', r->'games'; end if;
  begin
    update public.topup_games set group_name = repeat('x', 61) where slug = 'ml-global';
    raise exception 'GAGAL: nama grup terlalu panjang diterima';
  exception when check_violation then null;
  end;
  update public.topup_games set group_name = null, variant_label = null where slug = 'mobile-legends';
  if jsonb_array_length(public.topup_game('mobile-legends')->'variants') <> 0 then raise exception 'GAGAL: game tanpa grup punya varian'; end if;
  delete from public.topup_games where slug in ('ml-global', 'ml-off');
  raise notice 'LULUS: grup game';
end $$;

-- Nominal kembar (docs/TOPUP.md §3c): yang termurah dijual, sisanya dup_of.
do $$
declare r jsonb; ok boolean;
begin
  perform public.topup_sync_apply('{"slug":"kembar","name":"Game Kembar","fields":[]}',
    '[{"id":9101,"name":"MOBILE LEGENDS 12 Diamond","cost":3910,"price":4200},
      {"id":9102,"name":"mobile legends  12 diamond ","cost":3859,"price":4100},
      {"id":9103,"name":"MOBILE LEGENDS 19 Diamond","cost":5959,"price":6300}]');
  update public.topup_games set active = true where slug = 'kembar';
  select dup_of = 9102 into ok from public.topup_products where id = 9101;
  if not coalesce(ok, false) then raise exception 'GAGAL: kembar yang lebih mahal tidak disembunyikan'; end if;
  select bool_and(dup_of is null) into ok from public.topup_products where id in (9102, 9103);
  if not ok then raise exception 'GAGAL: nominal termurah atau tunggal ikut disembunyikan'; end if;
  r := public.topup_game('kembar');
  if jsonb_array_length(r->'products') <> 2 or exists (select 1 from jsonb_array_elements(r->'products') x where (x->>'id')::integer = 9101) then
    raise exception 'GAGAL: kembar masih tampil di halaman beli: %', r->'products'; end if;
  r := public.topup_order_create('{"invoice":"VT261215KEMBAR01","lookup_key":"k","product_id":9101,"target":"1","method":"SP"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: kembar yang disembunyikan bisa dipesan'; end if;
  -- Stok termurah habis: yang ada stoknya dijual.
  perform public.topup_sync_apply('{"slug":"kembar","name":"Game Kembar","fields":[]}',
    '[{"id":9101,"name":"MOBILE LEGENDS 12 Diamond","cost":3910,"price":4200},
      {"id":9102,"name":"MOBILE LEGENDS 12 Diamond","cost":3859,"price":4100,"in_stock":false},
      {"id":9103,"name":"MOBILE LEGENDS 19 Diamond","cost":5959,"price":6300}]');
  select (select dup_of is null from public.topup_products where id = 9101) and (select dup_of = 9101 from public.topup_products where id = 9102) into ok;
  if not ok then raise exception 'GAGAL: kembar yang ada stoknya tidak menggantikan yang habis'; end if;
  -- Modal berubah lewat webhook harga: termurah baru dijual.
  perform public.topup_sync_apply('{"slug":"kembar","name":"Game Kembar","fields":[]}',
    '[{"id":9101,"name":"MOBILE LEGENDS 12 Diamond","cost":3910,"price":4200},
      {"id":9102,"name":"MOBILE LEGENDS 12 Diamond","cost":3859,"price":4100},
      {"id":9103,"name":"MOBILE LEGENDS 19 Diamond","cost":5959,"price":6300}]');
  perform public.topup_price_apply('[{"id":9101,"cost":3000,"price":3200}]');
  select dup_of = 9101 into ok from public.topup_products where id = 9102;
  if not coalesce(ok, false) then raise exception 'GAGAL: perubahan modal tidak menghitung ulang kembar'; end if;
  -- Admin mematikan yang termurah: kembaran berikutnya tampil, pilihan admin tetap.
  update public.topup_products set active = false where id = 9101;
  select (select dup_of is null from public.topup_products where id = 9102)
     and (select not active and dup_of is null from public.topup_products where id = 9101) into ok;
  if not ok then raise exception 'GAGAL: mematikan nominal tidak memunculkan kembarannya'; end if;
  -- Sinkron tidak menyalakan lagi yang dimatikan admin.
  perform public.topup_sync_apply('{"slug":"kembar","name":"Game Kembar","fields":[]}',
    '[{"id":9101,"name":"MOBILE LEGENDS 12 Diamond","cost":3000,"price":3200},
      {"id":9102,"name":"MOBILE LEGENDS 12 Diamond","cost":3859,"price":4100}]');
  select not active into ok from public.topup_products where id = 9101;
  if not ok then raise exception 'GAGAL: sinkron menimpa pilihan admin pada nominal kembar'; end if;
  delete from public.topup_games where slug = 'kembar';
  raise notice 'LULUS: nominal kembar';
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

-- Batas voucher per pembeli: dikenali dari email, ID game, atau akun; pesanan batal tidak dihitung.
do $$
declare r jsonb; u integer;
begin
  insert into public.topup_vouchers (code, kind, value, per_user_limit) values ('SEKALI', 'flat', 500, 1);
  r := public.topup_order_create('{"invoice":"VT261215PU000001","lookup_key":"pu1","product_id":3312,"target":"777","zone":"1","email":"a@contoh.id","method":"SP","voucher":"SEKALI"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pemakaian pertama ditolak: %', r; end if;
  r := public.topup_order_create('{"invoice":"VT261215PU000002","lookup_key":"pu2","product_id":3312,"target":"777","zone":"1","email":"lain@contoh.id","method":"SP","voucher":"SEKALI"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: ID game yang sama lolos batas per pembeli'; end if;
  r := public.topup_order_create('{"invoice":"VT261215PU000003","lookup_key":"pu3","product_id":3312,"target":"888","zone":"1","email":"A@Contoh.id","method":"SP","voucher":"SEKALI"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: email yang sama lolos batas per pembeli'; end if;
  select used into u from public.topup_vouchers where code = 'SEKALI';
  if u <> 1 then raise exception 'GAGAL: voucher yang ditolak tetap terhitung (used=%)', u; end if;
  r := public.topup_order_create('{"invoice":"VT261215PU000004","lookup_key":"pu4","product_id":3312,"target":"999","zone":"1","email":"b@contoh.id","method":"SP","voucher":"SEKALI"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pembeli lain ditolak: %', r; end if;
  -- Pesanan pertama batal sebelum dibayar: pembeli itu boleh memakai lagi.
  perform public.topup_order_cancel('VT261215PU000001', 'failed', 'x');
  r := public.topup_order_create('{"invoice":"VT261215PU000005","lookup_key":"pu5","product_id":3312,"target":"777","zone":"1","email":"a@contoh.id","method":"SP","voucher":"SEKALI"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan batal ikut dihitung: %', r; end if;
  begin
    update public.topup_vouchers set description = repeat('x', 301) where code = 'SEKALI';
    raise exception 'GAGAL: deskripsi voucher lebih dari 300 karakter diterima';
  exception when check_violation then null;
  end;
  update public.topup_vouchers set description = 'Promo uji.' where code = 'SEKALI';
  raise notice 'LULUS: batas voucher per pembeli';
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
  begin
    perform public.topup_voucher_stats();
    raise exception 'GAGAL: non-admin membaca statistik voucher';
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

-- Riwayat pesanan tamu (user_id IS NULL) ikut tampil bila email akun terverifikasi cocok.
insert into auth.users (id, email, email_confirmed_at)
  values ('00000000-0000-0000-0000-00000000a002', 'tamu@contoh.id', now()),
         ('00000000-0000-0000-0000-00000000a003', 'belumverif@contoh.id', null)
  on conflict do nothing;
select public.topup_order_create(jsonb_build_object(
  'invoice', 'VT261213GUEST001', 'lookup_key', 'kunci_guest_001', 'product_id', 3312,
  'target', '111222', 'zone', '333', 'email', 'Tamu@Contoh.ID', 'method', 'QRIS'
));
select public.topup_order_create(jsonb_build_object(
  'invoice', 'VT261213GUEST002', 'lookup_key', 'kunci_guest_002', 'product_id', 3312,
  'target', '111222', 'zone', '333', 'email', 'belumverif@contoh.id', 'method', 'QRIS'
));
select public.topup_order_create(jsonb_build_object(
  'invoice', 'VT261213OWNED001', 'lookup_key', 'kunci_owned_001',
  'user_id', '00000000-0000-0000-0000-00000000a001', 'product_id', 3312,
  'target', '111222', 'zone', '333', 'email', 'tamu@contoh.id', 'method', 'QRIS'
));
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a002"}';
do $$
declare r jsonb := public.topup_my_orders();
begin
  if jsonb_array_length(r) <> 1 or r->0->>'invoice' <> 'VT261213GUEST001' then
    raise exception 'GAGAL: riwayat pesanan tamu terverifikasi salah: %', r;
  end if;
  raise notice 'LULUS: riwayat pesanan tamu cocok email terverifikasi (tidak mengambil milik user_id lain)';
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a003"}';
do $$
declare r jsonb := public.topup_my_orders();
begin
  if jsonb_array_length(r) <> 0 then
    raise exception 'GAGAL: email belum terverifikasi bisa melihat pesanan tamu: %', r;
  end if;
  raise notice 'LULUS: email belum terverifikasi tidak melihat pesanan tamu';
end $$;
reset role;
reset request.jwt.claims;
delete from public.topup_orders where invoice in ('VT261213GUEST001', 'VT261213GUEST002', 'VT261213OWNED001');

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
do $$
declare r jsonb; x jsonb;
begin
  r := public.topup_voucher_stats();
  select e into x from jsonb_array_elements(r) e where e->>'code' = 'HEMAT10';
  if (x->>'claimed')::integer <> 1 or (x->>'success')::integer <> 1 or (x->>'buyers')::integer <> 1
     or (x->>'discount')::integer <> 1500 or (x->>'revenue')::integer <> 21700 then
    raise exception 'GAGAL: statistik voucher salah: %', x; end if;
  select e into x from jsonb_array_elements(r) e where e->>'code' = 'SEKALI';
  if (x->>'claimed')::integer <> 2 or (x->>'cancelled')::integer <> 1 or (x->>'pending')::integer <> 2 or (x->>'buyers')::integer <> 2 then
    raise exception 'GAGAL: statistik voucher batal/menunggu salah: %', x; end if;
  if r::text ~ 'contoh\.id|777' then raise exception 'GAGAL: statistik membocorkan data pembeli'; end if;
  raise notice 'LULUS: statistik voucher (agregat, viewer)';
end $$;
reset role;
reset request.jwt.claims;

-- Editor CMS boleh mengatur grup game (kolom group_name dan variant_label).
-- Memakai pengguna editor yang sama dengan tes banner di bawah.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a0ed', 'editor-topup@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values ('00000000-0000-0000-0000-00000000a0ed', 'editortopup', 'admin') on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$
begin
  update public.topup_games set group_name = 'Mobile Legends', variant_label = 'Indonesia' where slug = 'mobile-legends';
  if not found then raise exception 'GAGAL: editor tidak bisa mengatur grup'; end if;
  update public.topup_games set group_name = null, variant_label = null where slug = 'mobile-legends';
  raise notice 'LULUS: editor mengatur grup game';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Saldo pembeli (docs/TOPUP-SALDO.md) ───────────────────────────────────
update public.topup_products set in_stock = true, active = true, gone = false, price_override = 23000 where id = 3312;
do $$
declare r jsonb; o public.topup_orders; bal integer;
begin
  -- 1. Pesanan gagal setelah dibayar → pembeli memilih saldo.
  r := public.topup_order_create('{"invoice":"VT261214SALDO001","lookup_key":"s1","product_id":3312,"target":"7","zone":"1","method":"SP","email":"Saldo@Contoh.id"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan saldo 1: %', r; end if;
  perform public.topup_order_mark_paid('VT261214SALDO001', 23000, 'R1');
  perform public.topup_order_apply('VT261214SALDO001', 'failed', null, null, 'X', null, 'gagal', null);
  r := public.topup_order_refund_credit('VT261214SALDO001');
  if not (r->>'ok')::boolean or (r->>'amount')::integer <> 23000 then raise exception 'GAGAL: refund ke saldo: %', r; end if;
  if public.topup_credit_balance('saldo@contoh.id') <> 23000 then raise exception 'GAGAL: saldo setelah refund'; end if;
  if (public.topup_order_refund_credit('VT261214SALDO001')->>'ok')::boolean then raise exception 'GAGAL: refund ke saldo dua kali'; end if;
  if (select status from public.topup_orders where invoice = 'VT261214SALDO001') <> 'refunded' then raise exception 'GAGAL: status refund saldo'; end if;
  begin
    update public.topup_credit_ledger set amount = 999999 where invoice = 'VT261214SALDO001';
    raise exception 'GAGAL: buku saldo bisa diubah';
  exception when raise_exception then
    if sqlerrm like 'GAGAL%' then raise; end if;
  end;

  -- Tanpa metode pembayaran dan saldo tidak dipakai: ditolak.
  r := public.topup_order_create('{"invoice":"VT261214SALDO009","lookup_key":"s9","product_id":3312,"target":"7","zone":"1","email":"saldo@contoh.id"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: pesanan tanpa metode diterima'; end if;

  -- 2. Dibayar penuh dengan saldo: langsung lunas tanpa tagihan; gagal → saldo kembali otomatis.
  r := public.topup_order_create('{"invoice":"VT261214SALDO002","lookup_key":"s2","product_id":3312,"target":"7","zone":"1","email":"lain@contoh.id","use_credit":true,"credit_email":"saldo@contoh.id"}');
  if not (r->>'paid')::boolean or (r->>'credit_used')::integer <> 23000 or (r->>'subtotal')::integer <> 0 then raise exception 'GAGAL: bayar penuh saldo: %', r; end if;
  select * into o from public.topup_orders where invoice = 'VT261214SALDO002';
  if o.status <> 'paid' or o.contact_email <> 'saldo@contoh.id' or o.pay_method <> 'SALDO' then raise exception 'GAGAL: pesanan saldo penuh: %', to_jsonb(o); end if;
  if public.topup_credit_balance('saldo@contoh.id') <> 0 then raise exception 'GAGAL: saldo tidak terpotong'; end if;
  r := public.topup_order_create('{"invoice":"VT261214SALDO008","lookup_key":"s8","product_id":3312,"target":"7","zone":"1","use_credit":true,"credit_email":"saldo@contoh.id"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: saldo kosong tanpa metode diterima'; end if;
  r := public.topup_order_apply('VT261214SALDO002', 'failed', null, null, 'X', null, 'gagal', null);
  if r->'order'->>'status' <> 'refunded' or not (r->>'became_final')::boolean then raise exception 'GAGAL: saldo penuh gagal tidak otomatis kembali: %', r; end if;
  if public.topup_credit_balance('saldo@contoh.id') <> 23000 then raise exception 'GAGAL: saldo tidak kembali otomatis'; end if;
  if not public.topup_order_claim_notify('VT261214SALDO002') then raise exception 'GAGAL: pesanan dikembalikan tidak diberi tahu'; end if;

  -- 3. Sebagian saldo: kedaluwarsa → saldo kembali; dibayar terlambat → jadi saldo.
  insert into public.topup_credit_ledger (email, amount, kind, invoice) values ('parsial@contoh.id', 10000, 'late', 'VT261214SALDO001');
  r := public.topup_order_create('{"invoice":"VT261214SALDO003","lookup_key":"s3","product_id":3312,"target":"7","zone":"1","use_credit":true,"credit_email":"parsial@contoh.id"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: saldo sebagian tanpa metode diterima'; end if;
  if public.topup_credit_balance('parsial@contoh.id') <> 10000 then raise exception 'GAGAL: penolakan memotong saldo'; end if;
  r := public.topup_order_create('{"invoice":"VT261214SALDO003","lookup_key":"s3","product_id":3312,"target":"7","zone":"1","method":"SP","use_credit":true,"credit_email":"parsial@contoh.id"}');
  if (r->>'paid')::boolean or (r->>'subtotal')::integer <> 13000 or (r->>'credit_used')::integer <> 10000 then raise exception 'GAGAL: saldo sebagian: %', r; end if;
  if public.topup_credit_balance('parsial@contoh.id') <> 0 then raise exception 'GAGAL: saldo sebagian tidak terpotong'; end if;
  update public.topup_orders set pay_expires_at = now() - interval '1 hour' where invoice = 'VT261214SALDO003';
  perform public.topup_expire_unpaid();
  if public.topup_credit_balance('parsial@contoh.id') <> 10000 then raise exception 'GAGAL: saldo tidak kembali saat kedaluwarsa'; end if;
  if public.topup_order_mark_paid('VT261214SALDO003', 13000, 'R3') is not null then raise exception 'GAGAL: bayar terlambat diproses'; end if;
  if public.topup_credit_balance('parsial@contoh.id') <> 23000 then raise exception 'GAGAL: bayar terlambat tidak jadi saldo'; end if;
  if (select status from public.topup_orders where invoice = 'VT261214SALDO003') <> 'refunded' then raise exception 'GAGAL: status bayar terlambat'; end if;

  -- 4. Sebagian saldo, gagal, pembeli memilih transfer: bagian saldo kembali sekali.
  insert into public.topup_credit_ledger (email, amount, kind, invoice) values ('tf@contoh.id', 5000, 'late', 'VT261214SALDO002');
  r := public.topup_order_create('{"invoice":"VT261214SALDO004","lookup_key":"s4","product_id":3312,"target":"7","zone":"1","method":"SP","use_credit":true,"credit_email":"tf@contoh.id"}');
  perform public.topup_order_mark_paid('VT261214SALDO004', 18000, 'R4');
  perform public.topup_order_apply('VT261214SALDO004', 'failed', null, null, 'X', null, 'gagal', null);
  if not (public.topup_order_choose_transfer('VT261214SALDO004')->>'ok')::boolean then raise exception 'GAGAL: pilih transfer'; end if;
  if (public.topup_order_choose_transfer('VT261214SALDO004')->>'ok')::boolean then raise exception 'GAGAL: pilih transfer dua kali'; end if;
  if (public.topup_order_refund_credit('VT261214SALDO004')->>'ok')::boolean then raise exception 'GAGAL: pembeli berganti ke saldo setelah transfer'; end if;
  if public.topup_credit_balance('tf@contoh.id') <> 5000 then raise exception 'GAGAL: bagian saldo tidak kembali saat transfer'; end if;
  if not public.topup_order_refund('VT261214SALDO004', 'transfer BCA', null) then raise exception 'GAGAL: admin tandai transfer'; end if;
  if public.topup_credit_balance('tf@contoh.id') <> 5000 then raise exception 'GAGAL: bagian saldo kembali dua kali'; end if;
  raise notice 'LULUS: saldo (refund, bayar penuh, sebagian, kedaluwarsa, terlambat, transfer)';
end $$;

-- Saldo milik akun Google terverifikasi; tabel buku saldo tertutup untuk pembeli.
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-00000000a5a1', 'SALDO@contoh.id', now()) on conflict do nothing;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a5a2', 'tf@contoh.id') on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a5a1"}';
do $$
declare r jsonb;
begin
  r := public.topup_my_account();
  if (r->'credit'->>'balance')::integer <> 23000 or r->'credit'->>'email' <> 'saldo@contoh.id'
     or jsonb_array_length(r->'credit'->'history') < 3 then raise exception 'GAGAL: saldo akun: %', r->'credit'; end if;
  if exists (select 1 from public.topup_credit_ledger) then raise exception 'GAGAL: pembeli membaca buku saldo langsung'; end if;
  begin
    perform public.topup_order_refund_credit('VT261214SALDO004');
    raise exception 'GAGAL: pembeli memanggil refund_credit langsung';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a5a2"}';
do $$
begin
  if public.topup_my_credit()->>'email' is not null then raise exception 'GAGAL: email belum terverifikasi dapat saldo'; end if;
  raise notice 'LULUS: saldo akun & batas akses';
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$
declare r jsonb := public.topup_report(current_date - 1, current_date + 1);
begin
  -- 23000 (saldo@) + 23000 (parsial@) + 5000 (tf@)
  if (r->'totals'->>'credit_outstanding')::integer <> 51000 then raise exception 'GAGAL: laporan saldo: %', r->'totals'; end if;
  raise notice 'LULUS: laporan saldo';
end $$;
reset role;
reset request.jwt.claims;

-- ─── Banner & Flash Sale (docs/TOPUP-PROMO.md) ─────────────────────────────
do $$
declare r jsonb; fs bigint; it bigint; n integer;
begin
  update public.topup_products set price_override = 23000, in_stock = true, active = true, gone = false where id = 3312;
  insert into public.topup_banners (title, link, sort) values ('Promo A', '/topup/beli/?g=mobile-legends', 1);
  insert into public.topup_banners (title, active) values ('Mati', false);
  insert into public.topup_banners (title, ends_at) values ('Lewat', now() - interval '1 hour');
  insert into public.topup_banners (title, starts_at) values ('Nanti', now() + interval '1 day');
  r := public.topup_catalog();
  if jsonb_array_length(r->'banners') <> 1 or r->'banners'->0->>'title' <> 'Promo A' then raise exception 'GAGAL: banner aktif: %', r->'banners'; end if;
  begin
    insert into public.topup_banners (title, link) values ('x', '//jahat.example');
    raise exception 'GAGAL: tautan // diterima';
  exception when check_violation then null;
  end;
  begin
    insert into public.topup_banners (title, link) values ('x', 'javascript:alert(1)');
    raise exception 'GAGAL: tautan javascript diterima';
  exception when check_violation then null;
  end;
  begin
    insert into public.topup_banners (title, image) values ('x', 'http://tidak-aman.example/a.png');
    raise exception 'GAGAL: gambar http diterima';
  exception when check_violation then null;
  end;
  raise notice 'LULUS: banner (jadwal, aktif, tautan aman)';

  -- Flash sale berjalan: harga turun di katalog, halaman beli, dan checkout.
  insert into public.topup_flash_sales (title, starts_at, ends_at) values ('Flash Siang', now() - interval '1 hour', now() + interval '1 hour') returning id into fs;
  insert into public.topup_flash_items (sale_id, product_id, price, quota) values (fs, 3312, 22000, 2) returning id into it;
  if public.topup_price_now(3312) <> 22000 then raise exception 'GAGAL: harga flash'; end if;
  r := public.topup_catalog()->'flash';
  if not (r->>'live')::boolean or (r->'items'->0->>'price')::integer <> 22000 or (r->'items'->0->>'normal_price')::integer <> 23000 then
    raise exception 'GAGAL: flash di katalog: %', r; end if;
  if r::text like '%"cost"%' or r::text like '%21500%' then raise exception 'GAGAL: modal bocor di flash'; end if;
  r := public.topup_game('mobile-legends')->'products'->0;
  if (r->>'price')::integer <> 22000 or (r->>'normal_price')::integer <> 23000 or (r->'flash'->>'left')::integer <> 2 then
    raise exception 'GAGAL: flash di halaman beli: %', r; end if;
  if (public.topup_catalog()->'games'->0->>'from_price')::integer <> 22000 then raise exception 'GAGAL: from_price tidak ikut flash'; end if;

  -- Harga yang dilihat pembeli berbeda: ditolak tanpa memakai kuota.
  r := public.topup_order_create('{"invoice":"VT261214FLASH000","lookup_key":"f0","product_id":3312,"target":"1","zone":"2","method":"SP","expect_price":23000}');
  if (r->>'ok')::boolean or not (r->>'price_changed')::boolean then raise exception 'GAGAL: harga berubah diterima: %', r; end if;
  if (select sold from public.topup_flash_items where id = it) <> 0 then raise exception 'GAGAL: kuota terpakai oleh pesanan yang ditolak'; end if;

  r := public.topup_order_create('{"invoice":"VT261214FLASH001","lookup_key":"f1","product_id":3312,"target":"1","zone":"2","method":"SP","expect_price":22000}');
  if not (r->>'ok')::boolean or (r->>'subtotal')::integer <> 22000 then raise exception 'GAGAL: checkout flash: %', r; end if;
  if (select flash_item_id from public.topup_orders where invoice = 'VT261214FLASH001') <> it then raise exception 'GAGAL: item flash tidak dicatat'; end if;
  -- Voucher tidak berlaku: kuota flash dikembalikan.
  r := public.topup_order_create('{"invoice":"VT261214FLASH009","lookup_key":"f9","product_id":3312,"target":"1","zone":"2","method":"SP","voucher":"TIDAKADA"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: voucher palsu diterima'; end if;
  if (select sold from public.topup_flash_items where id = it) <> 1 then raise exception 'GAGAL: kuota tidak kembali saat voucher ditolak'; end if;
  r := public.topup_order_create('{"invoice":"VT261214FLASH002","lookup_key":"f2","product_id":3312,"target":"1","zone":"2","method":"SP"}');
  -- Kuota habis: kembali ke harga normal; pembeli yang melihat harga flash ditolak.
  r := public.topup_order_create('{"invoice":"VT261214FLASH003","lookup_key":"f3","product_id":3312,"target":"1","zone":"2","method":"SP","expect_price":22000}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: harga flash setelah kuota habis'; end if;
  r := public.topup_order_create('{"invoice":"VT261214FLASH004","lookup_key":"f4","product_id":3312,"target":"1","zone":"2","method":"SP"}');
  if (r->>'subtotal')::integer <> 23000 or (select flash_item_id from public.topup_orders where invoice = 'VT261214FLASH004') is not null then
    raise exception 'GAGAL: kuota habis tetap harga flash: %', r; end if;
  if (select sold from public.topup_flash_items where id = it) <> 2 then raise exception 'GAGAL: kuota terjual'; end if;
  -- Item habis tetap tampil (label Habis di beranda) dengan angka terjual = kuota.
  if (public.topup_catalog()->'flash'->'items'->0->>'sold')::integer <> 2 then raise exception 'GAGAL: item habis di katalog'; end if;

  -- Batal mengembalikan kuota; dibayar setelah kedaluwarsa mengklaim ulang.
  perform public.topup_order_cancel('VT261214FLASH001', 'expired', 'Batas waktu habis');
  if (select sold from public.topup_flash_items where id = it) <> 1 then raise exception 'GAGAL: kuota tidak kembali saat batal'; end if;
  if public.topup_order_mark_paid('VT261214FLASH001', 22000, 'RF1') is null then raise exception 'GAGAL: bayar terlambat flash'; end if;
  if (select sold from public.topup_flash_items where id = it) <> 2 then raise exception 'GAGAL: kuota tidak diklaim ulang'; end if;

  -- Harga flash tidak pernah di bawah modal.
  update public.topup_flash_items set price = 100, quota = null where id = it;
  if public.topup_price_now(3312) <> 21500 then raise exception 'GAGAL: flash di bawah modal'; end if;
  if (public.topup_catalog()->'flash'->'items'->0->>'price')::integer <> 21500 then raise exception 'GAGAL: katalog flash di bawah modal'; end if;

  -- Acara berakhir: harga normal. Acara dalam 2 hari: tampil sebagai segera, harga tetap normal.
  update public.topup_flash_sales set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' where id = fs;
  if public.topup_price_now(3312) <> 23000 or public.topup_catalog()->'flash' <> 'null'::jsonb then raise exception 'GAGAL: flash berakhir masih berlaku'; end if;
  update public.topup_flash_sales set starts_at = now() + interval '1 day', ends_at = now() + interval '1 day 2 hours' where id = fs;
  r := public.topup_catalog()->'flash';
  if (r->>'live')::boolean or public.topup_price_now(3312) <> 23000 then raise exception 'GAGAL: flash mendatang: %', r; end if;
  -- Dua acara berjalan: acara pertama tanpa nominal yang bisa ditampilkan dilewati.
  update public.topup_flash_sales set starts_at = now() - interval '2 hours', ends_at = now() + interval '1 hour' where id = fs;
  update public.topup_flash_items set price = 30000 where id = it;  -- tidak lebih murah: tidak tampil
  insert into public.topup_flash_sales (title, starts_at, ends_at) values ('Flash Lain', now() - interval '1 hour', now() + interval '2 hours') returning id into n;
  insert into public.topup_flash_items (sale_id, product_id, price) values (n, 3312, 22500);
  r := public.topup_catalog()->'flash';
  if r->>'title' <> 'Flash Lain' or (r->'items'->0->>'price')::integer <> 22500 then raise exception 'GAGAL: acara kosong menutupi acara lain: %', r; end if;
  delete from public.topup_flash_sales where id = n;
  update public.topup_flash_sales set active = false where id = fs;
  if public.topup_catalog()->'flash' <> 'null'::jsonb then raise exception 'GAGAL: flash mati tetap tampil'; end if;
  raise notice 'LULUS: flash sale (harga, kuota atomik, batal, terlambat, modal, jadwal)';
end $$;

-- Akses: pembeli tidak membaca tabel promo; viewer hanya baca; editor kelola.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a0ed', 'editor-topup@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values ('00000000-0000-0000-0000-00000000a0ed', 'editortopup', 'admin') on conflict do nothing;
set role anon;
do $$
begin
  begin
    perform 1 from public.topup_flash_items limit 1;
    raise exception 'GAGAL: anon membaca topup_flash_items';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.topup_price_now(3312);
    raise exception 'GAGAL: anon memanggil topup_price_now';
  exception when insufficient_privilege then null;
  end;
  if jsonb_array_length(public.topup_catalog()->'banners') <> 1 then raise exception 'GAGAL: anon tidak melihat banner'; end if;
end $$;
reset role;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$
begin
  if (select count(*) from public.topup_banners) < 4 then raise exception 'GAGAL: viewer tidak membaca banner'; end if;
  begin
    insert into public.topup_banners (title) values ('viewer');
    raise exception 'GAGAL: viewer menambah banner';
  exception when insufficient_privilege then null;
  end;
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$
declare n integer;
begin
  insert into public.topup_banners (title, theme) values ('Editor', 'teal');
  update public.topup_banners set active = false where title = 'Editor';
  delete from public.topup_banners where title = 'Editor';
  -- Item yang sudah terjual tidak terhapus, acaranya juga tidak.
  delete from public.topup_flash_items where sold > 0;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: item terjual terhapus'; end if;
  delete from public.topup_flash_sales;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: acara dengan item terjual terhapus'; end if;
  begin
    update public.topup_flash_items set sold = 0;
    raise exception 'GAGAL: editor mengubah jumlah terjual';
  exception when insufficient_privilege then null;
  end;
  raise notice 'LULUS: akses banner & flash sale';
end $$;
reset role;
reset request.jwt.claims;

-- Dua gateway: rute per metode (isi awal satu kali, pilihan admin tetap), gateway
-- pesanan dicatat sekali sebelum tagihan, hanya service_role.
do $$
declare ok boolean; r jsonb;
begin
  select count(*) >= 18 into ok from public.topup_pay_methods;
  if not ok then raise exception 'GAGAL: isi awal metode pembayaran'; end if;
  select duitku_codes @> '{SP}' and midtrans_code = 'other_qris' and mode = 'auto' into ok from public.topup_pay_methods where code = 'QRIS';
  if not ok then raise exception 'GAGAL: rute QRIS bawaan'; end if;
  begin
    insert into public.topup_pay_methods (code, name, duitku_codes) values ('X_BAD', 'Bad', '{"a;b"}');
    raise exception 'GAGAL: kode Duitku aneh diterima';
  exception when check_violation then null;
  end;
  begin
    update public.topup_pay_methods set mode = 'paypal' where code = 'QRIS';
    raise exception 'GAGAL: mode aneh diterima';
  exception when check_violation then null;
  end;
  r := public.topup_order_create('{"invoice":"VT261215GW000001","lookup_key":"gw1","product_id":3312,"target":"42","zone":"1","email":"gw@contoh.id","method":"QRIS"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan dengan kode metode baru: %', r; end if;
  select pay_gateway = 'duitku' into ok from public.topup_orders where invoice = 'VT261215GW000001';
  if not ok then raise exception 'GAGAL: gateway bawaan bukan duitku'; end if;
  if not public.topup_order_set_gateway('VT261215GW000001', 'midtrans') then raise exception 'GAGAL: gateway tidak tercatat'; end if;
  perform public.topup_order_set_payment('VT261215GW000001', 150, 20000, 'QRIS', 'snap-token', 'https://app.sandbox.midtrans.com/x', null, null);
  if public.topup_order_set_gateway('VT261215GW000001', 'duitku') then raise exception 'GAGAL: gateway berubah setelah tagihan dibuat'; end if;
  select pay_gateway = 'midtrans' into ok from public.topup_orders where invoice = 'VT261215GW000001';
  if not ok then raise exception 'GAGAL: gateway tertimpa'; end if;
  begin
    perform public.topup_order_set_gateway('VT261215GW000001', 'paypal');
    raise exception 'GAGAL: gateway aneh diterima';
  exception when raise_exception then
    if sqlerrm like 'GAGAL%' then raise; end if;
  end;
  raise notice 'LULUS: rute metode & gateway pesanan';
end $$;
-- Gateway ketiga DOKU: kolom dan isi awal kode, mode dan gateway pesanan 'doku'.
do $$
declare ok boolean; r jsonb;
begin
  select doku_code = 'QRIS' and doku_fee_checked_at is null into ok from public.topup_pay_methods where code = 'QRIS';
  if not ok then raise exception 'GAGAL: isi awal kode DOKU QRIS'; end if;
  select doku_code = 'VIRTUAL_ACCOUNT_BCA' into ok from public.topup_pay_methods where code = 'BCA_VA';
  if not ok then raise exception 'GAGAL: isi awal kode DOKU BCA VA'; end if;
  if exists (select 1 from public.topup_pay_methods where code = 'GOPAY' and doku_code is not null) then raise exception 'GAGAL: GoPay tidak ada di DOKU'; end if;
  update public.topup_pay_methods set mode = 'doku' where code = 'DANA';
  update public.topup_pay_methods set mode = 'auto' where code = 'DANA';
  begin
    update public.topup_pay_methods set doku_code = 'qris;x' where code = 'QRIS';
    raise exception 'GAGAL: kode DOKU aneh diterima';
  exception when check_violation then null;
  end;
  r := public.topup_order_create('{"invoice":"VT261216DK000001","lookup_key":"dk1","product_id":3312,"target":"42","zone":"1","email":"dk@contoh.id","method":"QRIS"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan DOKU: %', r; end if;
  if not public.topup_order_set_gateway('VT261216DK000001', 'doku') then raise exception 'GAGAL: gateway doku tidak tercatat'; end if;
  select pay_gateway = 'doku' into ok from public.topup_orders where invoice = 'VT261216DK000001';
  if not ok then raise exception 'GAGAL: gateway doku'; end if;
  raise notice 'LULUS: gateway DOKU';
end $$;

-- Gateway keempat iPaymu: isi awal kode, mode, gateway pesanan.
do $$
declare ok boolean; r jsonb;
begin
  select ip_code = 'va:bri' and ip_fee_checked_at is null into ok from public.topup_pay_methods where code = 'BRI_VA';
  if not ok then raise exception 'GAGAL: isi awal kode iPaymu BRI VA'; end if;
  if exists (select 1 from public.topup_pay_methods where mode = 'ipaymu') then raise exception 'GAGAL: isi awal mengubah mode'; end if;
  update public.topup_pay_methods set mode = 'ipaymu' where code = 'DANA';
  update public.topup_pay_methods set mode = 'auto' where code = 'DANA';
  begin
    update public.topup_pay_methods set ip_code = 'cc:cc;x' where code = 'QRIS';
    raise exception 'GAGAL: kode iPaymu aneh diterima';
  exception when check_violation then null;
  end;
  r := public.topup_order_create('{"invoice":"VT261223IP000001","lookup_key":"ip1","product_id":3312,"target":"43","zone":"1","email":"ip@contoh.id","method":"QRIS"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan iPaymu: %', r; end if;
  if not public.topup_order_set_gateway('VT261223IP000001', 'ipaymu') then raise exception 'GAGAL: gateway ipaymu tidak tercatat'; end if;
  select pay_gateway = 'ipaymu' into ok from public.topup_orders where invoice = 'VT261223IP000001';
  if not ok then raise exception 'GAGAL: gateway ipaymu'; end if;
  update public.topup_pay_methods set ip_code = null where code = 'DANAMON_VA';
  raise notice 'LULUS: gateway iPaymu';
end $$;

-- Batas bayar per metode: kolom divalidasi, waktu pesanan ikut, terkunci setelah tagihan dibuat.
do $$
declare ok boolean;
begin
  if exists (select 1 from public.topup_pay_methods where expiry_min is not null) then raise exception 'GAGAL: batas bayar terisi sendiri'; end if;
  update public.topup_pay_methods set expiry_min = 120 where code = 'BRI_VA';
  begin
    update public.topup_pay_methods set expiry_min = 4 where code = 'BRI_VA';
    raise exception 'GAGAL: batas bayar 4 menit diterima';
  exception when check_violation then null;
  end;
  if not public.topup_order_set_expiry('VT261223IP000001', 5) then raise exception 'GAGAL: batas bayar pesanan tidak diubah'; end if;
  select pay_expires_at = created_at + interval '5 minutes' into ok from public.topup_orders where invoice = 'VT261223IP000001';
  if not ok then raise exception 'GAGAL: batas bayar pesanan salah'; end if;
  begin
    perform public.topup_order_set_expiry('VT261223IP000001', 1441);
    raise exception 'SALAH';
  exception when raise_exception then
    if sqlerrm = 'SALAH' then raise exception 'GAGAL: batas bayar 1441 menit diterima'; end if;
  end;
  if public.topup_order_set_expiry('VT261215GW000001', 30) then raise exception 'GAGAL: batas bayar berubah setelah tagihan dibuat'; end if;
  raise notice 'LULUS: batas bayar per metode';
end $$;

-- DOKU SNAP VA: kolom channel + partnerServiceId, divalidasi.
do $$
declare ok boolean;
begin
  update public.topup_pay_methods set doku_snap_channel = 'VIRTUAL_ACCOUNT_BRI', doku_snap_psid = '13925' where code = 'BRI_VA';
  select doku_snap_psid = '13925' into ok from public.topup_pay_methods where code = 'BRI_VA';
  if not ok then raise exception 'GAGAL: SNAP BRI tidak tersimpan'; end if;
  begin
    update public.topup_pay_methods set doku_snap_psid = '12 34' where code = 'BRI_VA';
    raise exception 'GAGAL: partnerServiceId aneh diterima';
  exception when check_violation then null;
  end;
  begin
    update public.topup_pay_methods set doku_snap_channel = 'QRIS' where code = 'BRI_VA';
    raise exception 'GAGAL: channel SNAP bukan VA diterima';
  exception when check_violation then null;
  end;
  update public.topup_pay_methods set doku_snap_channel = null, doku_snap_psid = null where code = 'BRI_VA';
  raise notice 'LULUS: DOKU SNAP VA';
end $$;
-- Kode DOKU yang dikosongkan admin tidak terisi lagi saat skema dijalankan ulang.
update public.topup_pay_methods set doku_code = null where code = 'OVO';
-- Pilihan admin tidak ditimpa saat skema dijalankan ulang.
update public.topup_pay_methods set mode = 'midtrans', mt_fee_pct = 0.7 where code = 'QRIS';
set client_min_messages = warning;
\i supabase/topup.sql
set client_min_messages = notice;
do $$ begin
  if not exists (select 1 from public.topup_pay_methods where code = 'QRIS' and mode = 'midtrans' and mt_fee_pct = 0.7) then
    raise exception 'GAGAL: isi awal menimpa pilihan admin';
  end if;
  if exists (select 1 from public.topup_pay_methods where code = 'OVO' and doku_code is not null) then
    raise exception 'GAGAL: isi awal DOKU menimpa pilihan admin';
  end if;
  if exists (select 1 from public.topup_pay_methods where code = 'DANAMON_VA' and ip_code is not null) then
    raise exception 'GAGAL: isi awal iPaymu menimpa pilihan admin';
  end if;
  raise notice 'LULUS: isi awal metode idempoten';
end $$;
set role anon;
do $$ begin
  begin
    perform 1 from public.topup_pay_methods;
    raise exception 'GAGAL: anon membaca rute pembayaran';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.topup_order_set_gateway('VT261215GW000001', 'duitku');
    raise exception 'GAGAL: anon memanggil set_gateway';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.topup_order_set_expiry('VT261215GW000001', 30);
    raise exception 'GAGAL: anon memanggil set_expiry';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$ begin
  if (select count(*) from public.topup_pay_methods) < 18 then raise exception 'GAGAL: viewer tidak membaca rute'; end if;
  update public.topup_pay_methods set mode = 'off' where code = 'QRIS';
  if exists (select 1 from public.topup_pay_methods where code = 'QRIS' and mode = 'off') then raise exception 'GAGAL: viewer mengubah rute'; end if;
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$ begin
  update public.topup_pay_methods set mode = 'auto', mt_fee_checked_at = now() where code = 'QRIS';
  if not exists (select 1 from public.topup_pay_methods where code = 'QRIS' and mode = 'auto') then raise exception 'GAGAL: editor tidak bisa mengubah rute'; end if;
  insert into public.topup_pay_methods (code, name, kind, duitku_codes) values ('JENIUS', 'Jenius Pay', 'ewallet', '{JP}');
  delete from public.topup_pay_methods where code = 'JENIUS';
  raise notice 'LULUS: akses rute pembayaran (viewer baca, editor kelola)';
end $$;
reset role;
reset request.jwt.claims;

-- Order manual owner: tanpa gateway, tepat sekali per formulir, batal hanya sebelum terkirim.
do $$
declare
  r jsonb; o public.topup_orders; c integer;
  v_on boolean := (select enabled from public.topup_settings where id = 1);
  a constant text := '00000000-0000-0000-0000-00000000a0ad';
  base jsonb;
begin
  update public.topup_settings set enabled = false;
  update public.topup_games set active = true where slug = 'mobile-legends';
  update public.topup_products set active = true, in_stock = true, gone = false, dup_of = null where id = 3312 returning cost into c;
  base := jsonb_build_object('product_id', 3312, 'target', '777', 'zone', '1', 'received', c + 500, 'expect_cost', c, 'actor', a, 'actor_name', 'Owner', 'vault_balance', c);
  r := public.topup_order_create_manual(base || '{"invoice":"VT261224MN000001","lookup_key":"k","request_id":"00000000-0000-4000-8000-000000000001"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: order manual ditolak saat toko tutup: %', r; end if;
  select * into o from public.topup_orders where invoice = 'VT261224MN000001';
  if o.status <> 'paid' or not o.manual or o.fee <> 0 or o.total <> c + 500 or o.manual_by::text <> a or o.paid_at is null then raise exception 'GAGAL: isi order manual salah'; end if;
  r := public.topup_order_create_manual(base || '{"invoice":"VT261224MN000002","lookup_key":"k","request_id":"00000000-0000-4000-8000-000000000001"}');
  if not (r->>'repeat')::boolean or r->>'invoice' <> 'VT261224MN000001' then raise exception 'GAGAL: klik ganda membuat order baru'; end if;
  r := public.topup_order_create_manual(base || '{"invoice":"VT261224MN000003","lookup_key":"k","request_id":"00000000-0000-4000-8000-000000000003"}');
  if r->>'duplicate' is distinct from 'VT261224MN000001' then raise exception 'GAGAL: order kembar tidak diperingatkan'; end if;
  r := public.topup_order_create_manual(base || '{"invoice":"VT261224MN000003","lookup_key":"k","request_id":"00000000-0000-4000-8000-000000000003","confirm_duplicate":true,"received":0}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: konfirmasi kembar atau uang 0 ditolak'; end if;
  r := public.topup_order_create_manual(base || jsonb_build_object('invoice','VT261224MN000004','lookup_key','k','request_id','00000000-0000-4000-8000-000000000004','target','778','expect_cost', c - 1));
  if not coalesce((r->>'cost_changed')::boolean, false) then raise exception 'GAGAL: modal naik tetap diterima'; end if;
  r := public.topup_order_create_manual(base || jsonb_build_object('invoice','VT261224MN000004','lookup_key','k','request_id','00000000-0000-4000-8000-000000000004','target','778','vault_balance', c - 1));
  if (r->>'ok')::boolean then raise exception 'GAGAL: saldo Vault kurang tetap diterima'; end if;
  if exists (select 1 from public.topup_orders where invoice in ('VT261224MN000002', 'VT261224MN000004')) then raise exception 'GAGAL: order yang ditolak tersimpan'; end if;

  -- Fee platform: belum diatur ditolak, fee disimpan dan nama platform disalin.
  declare v_id integer; b2 jsonb := base || '{"invoice":"VT261226PF000001","lookup_key":"k","request_id":"00000000-0000-4000-8000-0000000000f1","target":"779"}';
  begin
    if (select count(*) from public.topup_platforms where fee_pct is not null) <> 3 then raise exception 'GAGAL: platform awal'; end if;
    update public.topup_platforms set fee_pct = null where name = 'itemku' returning id into v_id;
    b2 := b2 || jsonb_build_object('platform_id', v_id, 'fee', 300);
    if (public.topup_order_create_manual(b2)->>'ok')::boolean then raise exception 'GAGAL: platform tanpa fee diterima'; end if;
    update public.topup_platforms set fee_pct = 5 where id = v_id;
    if (public.topup_order_create_manual(b2 || jsonb_build_object('fee', c + 501))->>'ok')::boolean then raise exception 'GAGAL: fee melebihi harga jual'; end if;
    if not (public.topup_order_create_manual(b2)->>'ok')::boolean then raise exception 'GAGAL: order platform ditolak'; end if;
    select * into o from public.topup_orders where invoice = 'VT261226PF000001';
    if o.fee <> 300 or o.pay_name <> 'itemku' or o.total <> c + 500 then raise exception 'GAGAL: fee platform tidak tersimpan'; end if;
    delete from public.topup_events where invoice = o.invoice;
    delete from public.topup_orders where invoice = o.invoice;
  end;

  -- Batal: ditolak bila ada pengiriman baru sejak dicek, atau baru saja dikirim.
  perform public.topup_order_claim_dispatch('VT261224MN000001');
  select * into o from public.topup_orders where invoice = 'VT261224MN000001';
  if public.topup_order_cancel_manual(o.invoice, null, a::uuid) then raise exception 'GAGAL: batal padahal ada pengiriman baru'; end if;
  if public.topup_order_cancel_manual(o.invoice, o.last_dispatch_at, a::uuid) then raise exception 'GAGAL: batal saat pengiriman masih berjalan'; end if;
  update public.topup_orders set last_dispatch_at = now() - interval '5 minutes' where invoice = o.invoice returning * into o;
  if not public.topup_order_cancel_manual(o.invoice, o.last_dispatch_at, a::uuid) then raise exception 'GAGAL: order belum terkirim tidak bisa dibatalkan'; end if;
  if public.topup_order_claim_dispatch(o.invoice) is not null then raise exception 'GAGAL: order batal masih bisa dikirim'; end if;

  -- Gagal: pembeli tidak bisa memilih pengembalian sendiri, owner bisa.
  update public.topup_orders set contact_email = 'manual@contoh.id' where invoice = o.invoice;
  if (public.topup_order_refund_credit(o.invoice)->>'ok')::boolean or (public.topup_order_choose_transfer(o.invoice)->>'ok')::boolean then
    raise exception 'GAGAL: pembeli memilih pengembalian order manual';
  end if;
  r := public.topup_order_refund_credit(o.invoice, a::uuid, 'x');
  if (r->>'amount')::integer is distinct from c + 500 then raise exception 'GAGAL: owner tidak bisa menjadikan saldo'; end if;
  perform public.topup_order_apply('VT261224MN000003', 'failed', null, null, 'INVALID_TARGET', 'm', 'Pilih cara pengembalian dana di halaman pesanan.', null);
  if (select public_message from public.topup_orders where invoice = 'VT261224MN000003') not like '%Hubungi admin%' then raise exception 'GAGAL: pesan pembeli order manual salah'; end if;
  update public.topup_settings set enabled = v_on;
  raise notice 'LULUS: order manual owner';
end $$;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$ declare n integer; begin
  if (select count(*) from public.topup_platforms) <> 3 then raise exception 'GAGAL: admin tidak bisa membaca platform'; end if;
  update public.topup_platforms set fee_pct = 1; get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: bukan owner mengubah fee platform'; end if;
  begin
    insert into public.topup_platforms (name, fee_pct) values ('Lain', 1);
    raise exception 'GAGAL: bukan owner menambah platform';
  exception when insufficient_privilege then null; end;
  raise notice 'LULUS: fee platform hanya diubah owner';
end $$;
reset request.jwt.claims;
do $$ begin
  perform public.topup_order_create_manual('{}');
  raise exception 'GAGAL: pengguna login memanggil topup_order_create_manual';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.topup_order_cancel_manual('VT261224MN000003', null, null);
  raise exception 'GAGAL: pengguna login memanggil topup_order_cancel_manual';
exception when insufficient_privilege then null;
end $$;
reset role;

set client_min_messages = warning;
\i supabase/topup-rollback.sql
\i supabase/topup.sql
set client_min_messages = notice;
do $$ begin
  if not exists (select 1 from public.topup_settings) then raise exception 'GAGAL: pasang ulang setelah rollback'; end if;
  raise notice 'LULUS: rollback & pasang ulang';
end $$;
