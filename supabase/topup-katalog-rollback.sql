-- Rollback Katalog besar (bagian "Katalog besar" di supabase/topup.sql,
-- docs/TOPUP-KATALOG-BESAR.md). Mematikan Gabung Pack dan antrean tugas admin
-- TANPA menghapus pesanan, game, atau nominal:
--   1. semua game dipisah lagi (merge_into dikosongkan), nominal kembar
--      dihitung ulang per game;
--   2. antrean tugas dan daftar katalog Sancay dihapus (isinya hanya tugas
--      dan hasil pemindaian, bisa dibuat ulang);
--   3. kolom baru (merge_into, from_price, store_tags, tags_locked,
--      popular_rank, match_key, match_ok, match_override) dibiarkan karena
--      aditif dan dipakai fungsi katalog di topup.sql.
-- Untuk kembali penuh ke perilaku lama, setelah berkas ini jalankan
-- supabase/topup.sql dari commit sebelum fitur ini.
update public.topup_games set merge_into = null where merge_into is not null;
update public.topup_products set match_override = null where match_override is not null;
drop trigger if exists topup_admin_jobs_dispatch on public.topup_admin_jobs;
drop trigger if exists topup_admin_jobs_guard on public.topup_admin_jobs;
drop function if exists public.topup_admin_overview();
drop function if exists public.topup_admin_family(text);
drop function if exists public.topup_admin_deep_search(jsonb);
drop function if exists public.topup_admin_games(jsonb);
drop function if exists public.topup_job_cancel(bigint);
drop function if exists public.topup_job_retry(bigint);
drop function if exists public.topup_job_finish(bigint, boolean, jsonb, text);
drop function if exists public.topup_job_claim(bigint);
drop function if exists public.topup_job_enqueue(bigint, text, jsonb);
drop function if exists public.topup_import_next(bigint, integer, boolean);
drop function if exists public.topup_import_mark(text, bigint, text);
drop function if exists public.topup_family_candidates();
drop function if exists public.topup_admin_jobs_dispatch_trg();
drop function if exists public.topup_job_dispatch(bigint);
drop function if exists public.topup_admin_jobs_guard();
drop table if exists public.topup_admin_jobs;
drop function if exists public.topup_sancay_catalog_upsert(jsonb, bigint);
drop table if exists public.topup_sancay_catalog;
drop function if exists public.topup_games_meta_apply(jsonb);
drop function if exists public.topup_split(text);
drop function if exists public.topup_merge(text, text[]);
drop function if exists public.topup_split_apply(text);
drop function if exists public.topup_merge_apply(text, text[]);
drop function if exists public.topup_fields_sig(jsonb, boolean);
drop trigger if exists topup_games_family_delete_before on public.topup_games;
drop trigger if exists topup_games_family_delete_after on public.topup_games;
drop function if exists public.topup_games_family_delete();
drop function if exists public.topup_reprice(text);
select public.topup_dedupe(slug) from public.topup_games;
