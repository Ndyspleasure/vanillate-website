-- Rollback untuk supabase/topup-withdraw.sql (tidak menghapus data ledger/penarikan lama).
drop function if exists public.topup_admin_withdraw_action(bigint, text, text, text);
drop function if exists public.topup_admin_withdrawals(text, text, integer);
drop function if exists public.topup_withdraw_cancel(bigint);
drop function if exists public.topup_withdraw_create(integer, text, text, text, text);
drop function if exists public.topup_my_withdrawals();
drop function if exists public.topup_order_cancel_to_credit(text, text);
drop function if exists public.topup_withdraw_canonical_account(text, text);
