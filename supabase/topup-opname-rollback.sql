-- Rollback untuk supabase/topup-opname.sql (hanya menghapus fungsi & indeks baca).
drop function if exists public.topup_buyer_detail(text);
drop function if exists public.topup_buyer_list(text, text, integer);
drop function if exists public.topup_buyer_opname();
drop index if exists public.topup_orders_email_lower_idx;
