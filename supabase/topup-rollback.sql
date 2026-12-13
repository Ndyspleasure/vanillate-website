-- Rollback Top Up Vanillate (supabase/topup.sql). MENGHAPUS data pesanan:
-- jalankan hanya bila fitur dibatalkan dan data pesanan sudah diarsipkan.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'topup-expire-daily';
  end if;
end $$;
drop function if exists public.topup_report(date, date);
drop function if exists public.topup_my_orders();
drop function if exists public.topup_price_apply(jsonb);
drop function if exists public.topup_sync_apply(jsonb, jsonb);
drop function if exists public.topup_expire_unpaid();
drop function if exists public.topup_order_refund(text, text, uuid);
drop function if exists public.topup_order_claim_notify(text);
drop function if exists public.topup_order_apply(text, text, text, text, text, text, text, integer);
drop function if exists public.topup_order_claim_check(text);
drop function if exists public.topup_order_claim_dispatch(text);
drop function if exists public.topup_order_reset_dispatch(text);
drop function if exists public.topup_order_mark_paid(text, integer, text);
drop function if exists public.topup_order_cancel(text, text, text, text);
drop function if exists public.topup_order_set_payment(text, integer, integer, text, text, text, text, text);
drop function if exists public.topup_release_voucher(public.topup_orders);
drop function if exists public.topup_order_create(jsonb);
drop function if exists public.topup_log(text, text, jsonb);
drop function if exists public.topup_game(text);
drop function if exists public.topup_catalog();
drop table if exists public.topup_events;
drop table if exists public.topup_orders;
drop table if exists public.topup_vouchers;
drop table if exists public.topup_products;
drop table if exists public.topup_games;
drop table if exists public.topup_settings;
