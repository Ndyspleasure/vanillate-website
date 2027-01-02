-- ════════════════════════════════════════════════════════════════════════════
--  Tes SQL Opname & Daftar Member Pembeli (supabase/topup-opname.sql).
--  Dijalankan scripts/test-guild-dashboard-sql.sh setelah topup-supplier-store.test.sql.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-opname.sql
\i supabase/topup-opname.sql
set client_min_messages = notice;

insert into auth.users (id, email, email_confirmed_at) values
  ('22222222-2222-4222-8222-222222222221', 'owner-opname@contoh.id', now()),
  ('22222222-2222-4222-8222-222222222222', 'viewer-opname@contoh.id', now()),
  ('22222222-2222-4222-8222-222222222223', 'pembeli-ok@contoh.id', now())
on conflict do nothing;

insert into public.admin_users (id, username, display_name, role) values
  ('22222222-2222-4222-8222-222222222221', 'owner_opname', 'Owner Opname', 'owner'),
  ('22222222-2222-4222-8222-222222222222', 'viewer_opname', 'Viewer Opname', 'viewer')
on conflict (id) do update set role = excluded.role;

do $$
declare
  v_owner  uuid := '22222222-2222-4222-8222-222222222221';
  v_viewer uuid := '22222222-2222-4222-8222-222222222222';
  v_buyer  uuid := '22222222-2222-4222-8222-222222222223';
  v_op     jsonb;
  v_list   jsonb;
  v_det    jsonb;
  v_denied boolean := false;
begin
  -- 1. Viewer tidak boleh memanggil RPC opname (42501).
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_viewer::text, 'role', 'authenticated')::text, true);
  begin
    perform public.topup_buyer_opname();
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'GAGAL: viewer seharusnya ditolak pada topup_buyer_opname'; end if;

  v_denied := false;
  begin
    perform public.topup_buyer_list(null, 'all', 0);
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'GAGAL: viewer seharusnya ditolak pada topup_buyer_list'; end if;

  v_denied := false;
  begin
    perform public.topup_buyer_detail('pembeli-ok@contoh.id');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'GAGAL: viewer seharusnya ditolak pada topup_buyer_detail'; end if;

  -- 2. Siapkan data pesanan & saldo yang cocok untuk pembeli-ok@contoh.id dan tamu-opname@contoh.id.
  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, contact_email, cost, price, total, credit_used, pay_method, status, paid_at
  ) values (
    'VT270102OPN00001', 'k-opn-1', v_buyer, 'mlbb', 'Mobile Legends', 1, '86 Diamonds',
    '123456', 'pembeli-ok@contoh.id', 18000, 20000, 20000, 0, 'QRIS', 'refunded', now()
  ) on conflict (invoice) do nothing;
  update public.topup_orders set refund_choice = 'credit' where invoice = 'VT270102OPN00001';
  insert into public.topup_credit_ledger (email, amount, kind, invoice, note)
  values ('pembeli-ok@contoh.id', 20000, 'refund', 'VT270102OPN00001', 'Refund uji opname')
  on conflict (invoice, kind) do nothing;

  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, contact_email, cost, price, total, credit_used, pay_method, status, paid_at
  ) values (
    'VT270102OPN00002', 'k-opn-2', v_buyer, 'mlbb', 'Mobile Legends', 1, '86 Diamonds',
    '123456', 'pembeli-ok@contoh.id', 18000, 20000, 12000, 8000, 'QRIS', 'success', now()
  ) on conflict (invoice) do nothing;
  insert into public.topup_credit_ledger (email, amount, kind, invoice)
  values ('pembeli-ok@contoh.id', -8000, 'spend', 'VT270102OPN00002')
  on conflict (invoice, kind) do nothing;

  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, contact_email, cost, price, total, credit_used, pay_method, status, paid_at
  ) values (
    'VT270102OPN00003', 'k-opn-3', null, 'mlbb', 'Mobile Legends', 1, '86 Diamonds',
    '999999', 'tamu-opname@contoh.id', 18000, 20000, 20000, 0, 'QRIS', 'failed', now()
  ) on conflict (invoice) do nothing;

  -- 3. Owner memanggil opname, daftar, dan rincian.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner::text, 'role', 'authenticated')::text, true);

  v_op := public.topup_buyer_opname();
  if coalesce((v_op->>'ok')::boolean, false) is not true then
    raise exception 'GAGAL: opname seharusnya cocok, hasil: %', v_op;
  end if;
  if (v_op->'totals'->>'need_refund_count')::integer < 1 then
    raise exception 'GAGAL: need_refund_count harus >= 1, hasil: %', v_op;
  end if;

  v_list := public.topup_buyer_list('pembeli-ok', 'credit', 0);
  if (v_list->>'total_match')::integer <> 1 then
    raise exception 'GAGAL: cari pembeli-ok filter credit harus 1, hasil: %', v_list;
  end if;
  if (v_list->'rows'->0->>'balance')::integer <> 12000 then
    raise exception 'GAGAL: saldo pembeli-ok harus 12000, hasil: %', v_list;
  end if;
  if coalesce((v_list->'rows'->0->>'verified')::boolean, false) is not true then
    raise exception 'GAGAL: pembeli-ok harus verified=true, hasil: %', v_list;
  end if;

  v_list := public.topup_buyer_list('tamu-opname', 'need_refund', 0);
  if (v_list->>'total_match')::integer <> 1 or (v_list->'rows'->0->>'verified')::boolean is not false then
    raise exception 'GAGAL: tamu-opname filter need_refund tidak cocok, hasil: %', v_list;
  end if;

  v_det := public.topup_buyer_detail('pembeli-ok@contoh.id');
  if (v_det->'summary'->>'balance')::integer <> 12000
     or jsonb_array_length(v_det->'ledger') <> 2
     or jsonb_array_length(v_det->'orders') <> 2
     or jsonb_array_length(v_det->'mismatches') <> 0 then
    raise exception 'GAGAL: detail pembeli-ok tidak cocok, hasil: %', v_det;
  end if;

  -- 4. Simulasikan selisih: pesanan memakai saldo tanpa baris spend di ledger.
  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, contact_email, cost, price, total, credit_used, pay_method, status, paid_at
  ) values (
    'VT270102OPN00004', 'k-opn-bad', v_buyer, 'mlbb', 'Mobile Legends', 1, '86 Diamonds',
    '123456', 'pembeli-ok@contoh.id', 18000, 20000, 15000, 5000, 'QRIS', 'success', now()
  ) on conflict (invoice) do nothing;

  v_op := public.topup_buyer_opname();
  if coalesce((v_op->>'ok')::boolean, true) is not false or (v_op->>'mismatch_count')::integer < 1 then
    raise exception 'GAGAL: opname harus mendeteksi missing_spend, hasil: %', v_op;
  end if;

  v_det := public.topup_buyer_detail('pembeli-ok@contoh.id');
  if jsonb_array_length(v_det->'mismatches') <> 1 or (v_det->'mismatches'->0->>'code') <> 'missing_spend' then
    raise exception 'GAGAL: detail pembeli-ok harus menampilkan missing_spend, hasil: %', v_det;
  end if;

  -- Bersihkan baris rusak uji agar state tetap bersih.
  delete from public.topup_orders where invoice = 'VT270102OPN00004';

  raise notice 'LULUS: tes SQL opname member pembeli (akses, cocok, filter, detail, deteksi selisih).';
end $$;

-- 5. Rollback & pasang ulang (idempoten).
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup-opname-rollback.sql
\i supabase/topup-opname.sql
set client_min_messages = notice;
