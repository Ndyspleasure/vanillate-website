-- Rollback supabase/topup-supplier.sql. MENGHAPUS catatan supplier, pesanan luar,
-- dan dana marketplace: jalankan hanya setelah datanya diarsipkan.
drop function if exists public.topup_outside_report(date, date);
drop function if exists public.topup_payout_void(bigint);
drop function if exists public.topup_payout_create(jsonb);
drop function if exists public.topup_funds_date(text, date);
drop function if exists public.topup_funds_list(text);
drop function if exists public.topup_funds_all();
drop table if exists public.topup_funds;
drop table if exists public.topup_payouts;
drop index if exists public.topup_orders_manual_ok_idx;
alter table public.topup_platforms drop column if exists hold_days;
drop function if exists public.topup_outside_cancel(bigint, boolean, text);
drop function if exists public.topup_outside_create(jsonb);
drop function if exists public.topup_supplier_void(bigint, uuid);
drop function if exists public.topup_supplier_calibrate(jsonb);
drop function if exists public.topup_supplier_bonus(jsonb);
drop function if exists public.topup_supplier_topup(jsonb);
drop function if exists public.topup_supplier_save(integer, text, text, boolean);
drop function if exists public.topup_supplier_input_error(jsonb);
drop function if exists public.topup_supplier_guard();
drop function if exists public.topup_supplier_value_out(public.topup_suppliers, numeric);
drop function if exists public.topup_supplier_post(integer, text, numeric, bigint, jsonb);
drop table if exists public.topup_supplier_ledger;
drop table if exists public.topup_outside_orders;
drop table if exists public.topup_suppliers;
drop function if exists public.topup_supplier_append_only();
