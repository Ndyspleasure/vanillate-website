-- ════════════════════════════════════════════════════════════════════════════
--  Tes SQL Pesanan Batal ke Saldo & Penarikan Saldo Pembeli (topup-withdraw.sql).
--  Dijalankan scripts/test-guild-dashboard-sql.sh sebelum topup-opname.test.sql.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-withdraw.sql
\i supabase/topup-withdraw.sql
set client_min_messages = notice;

insert into auth.users (id, email, email_confirmed_at) values
  ('33333333-3333-4333-8333-333333333331', 'owner-wd@contoh.id', now()),
  ('33333333-3333-4333-8333-333333333332', 'pembeli-wd@contoh.id', now())
on conflict do nothing;

insert into public.admin_users (id, username, display_name, role) values
  ('33333333-3333-4333-8333-333333333331', 'owner_wd', 'Owner WD', 'owner')
on conflict (id) do update set role = 'owner';

do $$
declare
  v_owner uuid := '33333333-3333-4333-8333-333333333331';
  v_buyer uuid := '33333333-3333-4333-8333-333333333332';
  v_res   jsonb;
  v_wd_id bigint;
  v_bal   integer;
begin
  -- 1. Pesanan paid yang dibatalkan owner via topup_order_cancel_to_credit langsung masuk ke saldo pembelian.
  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, contact_email, cost, price, total, credit_used, pay_method, status, paid_at
  ) values (
    'VT270102WD000001', 'k-wd-1', v_buyer, 'mlbb', 'Mobile Legends', 1, '86 Diamonds',
    '123456', 'pembeli-wd@contoh.id', 45000, 50000, 50000, 0, 'QRIS', 'paid', now()
  ) on conflict (invoice) do nothing;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  v_res := public.topup_order_cancel_to_credit('VT270102WD000001', 'Stok supplier kosong');
  if coalesce((v_res->>'ok')::boolean, false) is not true or (v_res->>'amount')::integer <> 50000 then
    raise exception 'GAGAL: topup_order_cancel_to_credit tidak memasukkan 50000 ke saldo: %', v_res;
  end if;

  -- 2. Pembeli mengajukan WD ke DANA -> saldo tertahan.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);

  -- Rekening tidak didukung ditolak.
  v_res := public.topup_withdraw_create(20000, 'gopay', '081234567890', 'Pembeli WD', null);
  if coalesce((v_res->>'ok')::boolean, true) is not false then
    raise exception 'GAGAL: provider tidak didukung seharusnya ditolak: %', v_res;
  end if;

  -- BRI bukan 15 digit ditolak.
  v_res := public.topup_withdraw_create(20000, 'bri', '1234567890', 'Pembeli WD', null);
  if coalesce((v_res->>'ok')::boolean, true) is not false then
    raise exception 'GAGAL: BRI != 15 digit seharusnya ditolak: %', v_res;
  end if;

  -- DANA valid -> berhasil, saldo berkurang dari 50.000 menjadi 30.000.
  v_res := public.topup_withdraw_create(20000, 'dana', '081234567890', 'Pembeli WD', 'Cairkan');
  if coalesce((v_res->>'ok')::boolean, false) is not true or (v_res->>'balance')::integer <> 30000 then
    raise exception 'GAGAL: WD DANA gagal: %', v_res;
  end if;
  v_wd_id := (v_res->>'id')::bigint;

  -- Pembeli membatalkan WD pending -> saldo kembali 50.000.
  v_res := public.topup_withdraw_cancel(v_wd_id);
  if coalesce((v_res->>'ok')::boolean, false) is not true or (v_res->>'balance')::integer <> 50000 then
    raise exception 'GAGAL: batal WD oleh pembeli gagal: %', v_res;
  end if;

  -- Pembeli mengajukan WD baru ke BCA 25.000 -> owner setujui lalu selesaikan.
  v_res := public.topup_withdraw_create(25000, 'bca', '1234567890', 'Pembeli WD', null);
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: WD BCA gagal: %', v_res;
  end if;
  v_wd_id := (v_res->>'id')::bigint;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);
  v_res := public.topup_admin_withdraw_action(v_wd_id, 'approve', null, null);
  if coalesce((v_res->>'ok')::boolean, false) is not true then raise exception 'GAGAL: approve WD: %', v_res; end if;

  v_res := public.topup_admin_withdraw_action(v_wd_id, 'complete', 'Sudah transfer', 'TRX-BCA-001');
  if coalesce((v_res->>'ok')::boolean, false) is not true then raise exception 'GAGAL: complete WD: %', v_res; end if;

  v_bal := public.topup_credit_balance('pembeli-wd@contoh.id');
  if v_bal <> 25000 then
    raise exception 'GAGAL: saldo akhir setelah WD 25000 seharusnya 25000, dapat %', v_bal;
  end if;

  raise notice 'LULUS: tes SQL batal ke saldo & penarikan saldo pembeli (7 rekening, validasi, batal, selesai).';
end $$;
