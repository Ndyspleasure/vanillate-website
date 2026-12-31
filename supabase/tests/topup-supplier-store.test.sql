-- ════════════════════════════════════════════════════════════════════════════
--  Tes SQL produk Store dari supplier luar Sancay (supabase/topup-supplier-store.sql).
--  Dijalankan scripts/test-guild-dashboard-sql.sh setelah topup-supplier.test.sql.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-supplier-store.sql
\i supabase/topup-supplier-store.sql
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'owner-sup-store@contoh.id')
on conflict do nothing;
insert into public.admin_users (id, username, display_name, role) values
  ('11111111-1111-4111-8111-111111111111', 'owner_sup_store', 'Owner Test', 'owner')
on conflict (id) do update set role = 'owner';

do $$
declare
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_sup integer;
  v_sancay integer;
  v_res jsonb;
  v_prod_id integer;
  v_game jsonb;
  v_ord jsonb;
  v_ful jsonb;
  v_rep_rb jsonb;
  v_rep_sc jsonb;
  v_coins numeric;
  v_sancay_coins numeric;
begin
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);

  update public.topup_settings set enabled = true, markup_pct = 6, markup_flat = 0, round_to = 100,
    vault_balance = 0, vault_balance_at = now() where id = 1;

  v_sup := (public.topup_supplier_save(null, 'RierBux Test', 'RC', true)->>'id')::integer;
  v_res := public.topup_supplier_topup(jsonb_build_object(
    'supplier_id', v_sup, 'coins', 50000, 'paid', 50000, 'request_id', gen_random_uuid(), 'occurred_at', now()));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: topup_supplier_topup: %', v_res;
  end if;

  if not exists (select 1 from public.topup_suppliers where auto) then
    perform public.topup_supplier_sancay_start(100000);
  end if;
  select id, coins into v_sancay, v_sancay_coins from public.topup_suppliers where auto;

  -- 1. Buat game Roblox via Username untuk supplier RierBux Test.
  v_res := public.topup_custom_game_save(jsonb_build_object(
    'slug', 'roblox-via-username-test',
    'name', 'Roblox via Username',
    'supplier_id', v_sup,
    'publisher', 'Roblox Corporation',
    'active', true,
    'store_tags', jsonb_build_array('mobile', 'pc')
  ));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: topup_custom_game_save: %', v_res;
  end if;

  -- 2. Tambah nominal 25 Robux (modal Rp3.475).
  v_res := public.topup_custom_product_save(jsonb_build_object(
    'game_slug', 'roblox-via-username-test',
    'code', 'robux:25',
    'name', '25 Robux',
    'denom_label', '25 Robux',
    'cost', 3475,
    'in_stock', true,
    'active', true
  ));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: topup_custom_product_save: %', v_res;
  end if;
  v_prod_id := (v_res->>'id')::integer;
  if v_prod_id < 1000000000 then
    raise exception 'GAGAL: ID nominal custom harus >= 1000000000, dapat %', v_prod_id;
  end if;

  -- 3. Ubah tarif per Robux menjadi Rp140 -> modal 25 Robux = Rp3.500, harga = Rp3.800.
  v_res := public.topup_custom_reprice_rate('roblox-via-username-test', 140);
  if (v_res->>'updated')::integer <> 1 then
    raise exception 'GAGAL: topup_custom_reprice_rate: %', v_res;
  end if;

  -- 4. topup_game harus menampilkan produk in_stock = true WALAU Sancay vault_balance = 0!
  v_game := public.topup_game('roblox-via-username-test');
  if (v_game->'products'->0->>'in_stock')::boolean is not true then
    raise exception 'GAGAL: produk RierBux terpengaruh vault_balance Sancay = 0: %', v_game;
  end if;
  if (v_game->'products'->0->>'price')::integer <> 3800 then
    raise exception 'GAGAL: harga 25 Robux setelah reprice harus 3800, dapat %', v_game->'products'->0->>'price';
  end if;

  -- 5. topup_order_create menerima pesanan walau vault_balance = 0 dan menyimpan supplier_id.
  v_ord := public.topup_order_create(jsonb_build_object(
    'invoice', 'VT261231RB000001',
    'lookup_key', 'kunci-test-rb-1',
    'product_id', v_prod_id,
    'target', 'PlayerRoblox123',
    'email', 'buyer@example.com',
    'method', 'QRIS',
    'vault_balance', 0
  ));
  if coalesce((v_ord->>'ok')::boolean, false) is not true or (v_ord->>'supplier_id')::integer <> v_sup then
    raise exception 'GAGAL: topup_order_create RierBux: %', v_ord;
  end if;

  -- Tandai lunas & proses sukses lewat topup_order_fulfill.
  perform public.topup_order_mark_paid('VT261231RB000001', 3800, 'PAY-RB-1');
  v_ful := public.topup_order_fulfill('VT261231RB000001', 'success', 'RB-TEST01', null, null, 3500, null, v_owner);
  if coalesce((v_ful->>'ok')::boolean, false) is not true or coalesce((v_ful->>'became_final')::boolean, false) is not true then
    raise exception 'GAGAL: topup_order_fulfill: %', v_ful;
  end if;

  -- 6. Saldo RierBux berkurang 3500 RC, saldo Sancay TIDAK berubah!
  select coins into v_coins from public.topup_suppliers where id = v_sup;
  if v_coins <> 46500 then
    raise exception 'GAGAL: saldo RierBux harus 46500 RC, dapat %', v_coins;
  end if;
  if (select coins from public.topup_suppliers where id = v_sancay) <> v_sancay_coins then
    raise exception 'GAGAL: saldo Sancay ikut terpotong oleh pesanan RierBux!';
  end if;

  -- 7. Laporan per supplier: penjualan masuk ke RierBux, bukan Sancay.
  v_rep_rb := public.topup_supplier_report(current_date - 1, current_date + 1, v_sup);
  if (v_rep_rb->'totals'->>'success')::integer <> 1 or (v_rep_rb->'money'->>'revenue')::bigint <> 3800 then
    raise exception 'GAGAL: laporan RierBux tidak mencatat pesanan toko: %', v_rep_rb;
  end if;
  v_rep_sc := public.topup_supplier_report(current_date - 1, current_date + 1, null);
  if exists (select 1 from jsonb_array_elements(v_rep_sc->'by_game') x where x->>'game' = 'Roblox via Username') then
    raise exception 'GAGAL: pesanan RierBux bocor ke laporan Sancay: %', v_rep_sc;
  end if;

  -- 8. Gabung Pack Sancay menolak game supplier luar.
  v_res := public.topup_merge_apply('roblox-via-username-test', array[]::text[]);
  if coalesce((v_res->>'ok')::boolean, true) is not false then
    raise exception 'GAGAL: topup_merge_apply harus menolak game supplier luar';
  end if;

  -- 9. Sinkron otomatis bot: ubah kurs, stok parsial, tutup sementara, dan idempoten saat tidak berubah.
  v_res := public.topup_custom_product_save(jsonb_build_object(
    'game_slug', 'roblox-via-username-test', 'code', 'robux:10', 'name', '10 Robux',
    'denom_label', '10 Robux', 'cost', 1400, 'in_stock', true, 'active', true
  ));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: tambah 10 Robux uji bot: %', v_res;
  end if;
  -- Stok 20 Robux dengan kurs 145: 10 Robux tersedia (modal 1450 -> jual 1600), 25 Robux stok habis.
  v_res := public.topup_custom_reprice_bot(jsonb_build_object(
    'slug', 'roblox-via-username-test', 'rate', 145, 'available', true, 'stock', 20, 'min_qty', 10
  ));
  if coalesce((v_res->>'ok')::boolean, false) is not true or (v_res->>'updated')::integer <> 2 then
    raise exception 'GAGAL: topup_custom_reprice_bot pertama: %', v_res;
  end if;
  if (select count(*) from public.topup_products where game_slug = 'roblox-via-username-test' and code = 'robux:10' and cost = 1450 and price = 1600 and in_stock) <> 1
     or (select count(*) from public.topup_products where game_slug = 'roblox-via-username-test' and code = 'robux:25' and cost = 3625 and not in_stock) <> 1 then
    raise exception 'GAGAL: hasil modal/stok topup_custom_reprice_bot tidak sesuai';
  end if;
  -- Panggil lagi dengan nilai sama -> 0 baris berubah (hemat write).
  v_res := public.topup_custom_reprice_bot(jsonb_build_object(
    'slug', 'roblox-via-username-test', 'rate', 145, 'available', true, 'stock', 20, 'min_qty', 10
  ));
  if (v_res->>'updated')::integer <> 0 or coalesce((v_res->>'changed')::boolean, true) is not false then
    raise exception 'GAGAL: topup_custom_reprice_bot harus idempoten tanpa write ulang: %', v_res;
  end if;
  -- Supplier tidak tersedia -> semua stok habis.
  v_res := public.topup_custom_reprice_bot(jsonb_build_object(
    'slug', 'roblox-via-username-test', 'rate', 145, 'available', false, 'stock', 20, 'min_qty', 10
  ));
  if (select count(*) from public.topup_products where game_slug = 'roblox-via-username-test' and in_stock) <> 0 then
    raise exception 'GAGAL: saat available=false semua nominal harus habis stok';
  end if;

  raise notice 'LULUS: topup-supplier-store (game, nominal, reprice, sync bot, checkout bebas Sancay, fulfill potong buku RierBux, laporan terpisah)';
end $$;

reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-supplier-store-rollback.sql
\i supabase/topup.sql
\i supabase/topup-supplier.sql
\i supabase/topup-supplier-store.sql
set client_min_messages = notice;
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'topup_order_fulfill') then
    raise exception 'GAGAL: pasang ulang topup-supplier-store';
  end if;
  raise notice 'LULUS: rollback & pasang ulang topup-supplier-store';
end $$;
