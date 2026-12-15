-- Rollback Top Up Vanillate (supabase/topup.sql). MENGHAPUS data pesanan:
-- jalankan hanya bila fitur dibatalkan dan data pesanan sudah diarsipkan.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'topup-expire-daily';
  end if;
end $$;
-- Katalog besar (antrean tugas, katalog Sancay, Gabung Pack).
drop table if exists public.topup_admin_jobs;
drop table if exists public.topup_sancay_catalog;
drop function if exists public.topup_admin_overview();
drop function if exists public.topup_admin_family(text);
drop function if exists public.topup_admin_games(jsonb);
drop function if exists public.topup_job_cancel(bigint);
drop function if exists public.topup_job_retry(bigint);
drop function if exists public.topup_job_finish(bigint, boolean, jsonb, text);
drop function if exists public.topup_job_claim(bigint);
drop function if exists public.topup_admin_jobs_dispatch_trg();
drop function if exists public.topup_job_dispatch(bigint);
drop function if exists public.topup_admin_jobs_guard();
drop function if exists public.topup_sancay_catalog_upsert(jsonb, bigint);
drop function if exists public.topup_games_meta_apply(jsonb);
drop function if exists public.topup_split(text);
drop function if exists public.topup_merge(text, text[]);
drop function if exists public.topup_split_apply(text);
drop function if exists public.topup_merge_apply(text, text[]);
drop function if exists public.topup_fields_sig(jsonb, boolean);
drop function if exists public.topup_report(date, date);
drop function if exists public.topup_voucher_stats();
drop function if exists public.topup_my_account();
drop function if exists public.topup_my_credit();
drop function if exists public.topup_order_choose_transfer(text);
drop function if exists public.topup_order_refund_credit(text, uuid, text);
drop function if exists public.topup_my_orders();
drop trigger if exists topup_products_dedupe on public.topup_products;
drop function if exists public.topup_products_dedupe_trg();
drop function if exists public.topup_dedupe(text);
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
drop function if exists public.topup_order_set_gateway(text, text);
drop table if exists public.topup_pay_methods;
drop function if exists public.topup_order_set_payment(text, integer, integer, text, text, text, text, text);
drop function if exists public.topup_release_voucher(public.topup_orders);
drop function if exists public.topup_order_create(jsonb);
drop function if exists public.topup_credit_return(public.topup_orders, text);
drop function if exists public.topup_credit_lock(text);
drop function if exists public.topup_credit_balance(text);
drop function if exists public.topup_log(text, text, jsonb);
drop function if exists public.topup_game(text);
drop function if exists public.topup_catalog();
drop function if exists public.topup_price_now(integer);
drop function if exists public.topup_root(text);
drop function if exists public.topup_refresh_price(text);
drop function if exists public.topup_flash_pick(integer);
drop table if exists public.topup_credit_ledger;
drop function if exists public.topup_credit_append_only();
drop table if exists public.topup_events;
drop table if exists public.topup_banners;
-- topup_flash_sales lebih dulu: policy hapusnya membaca topup_flash_items.
drop table if exists public.topup_flash_sales cascade;
drop table if exists public.topup_flash_items;
drop table if exists public.topup_orders;
drop table if exists public.topup_vouchers;
drop table if exists public.topup_products;
drop table if exists public.topup_games;
drop table if exists public.topup_settings;
