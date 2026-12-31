-- Rollback untuk supabase/topup-supplier-store.sql.
-- Tidak menghapus data pesanan lama; hanya menghapus fungsi khusus dan indeks baru.
-- Setelah rollback, jalankan ulang supabase/topup.sql dan supabase/topup-supplier.sql
-- untuk mengembalikan definisi fungsi sebelumnya.

drop function if exists public.topup_order_fulfill(text, text, text, text, integer, numeric, text, uuid);
drop function if exists public.topup_custom_game_save(jsonb);
drop function if exists public.topup_custom_product_save(jsonb);
drop function if exists public.topup_custom_product_delete(integer);
drop function if exists public.topup_custom_reprice_rate(text, numeric);
drop function if exists public.topup_custom_reprice_bot(jsonb);

drop index if exists public.topup_games_supplier_idx;
drop index if exists public.topup_orders_supplier_idx;
drop sequence if exists public.topup_custom_product_id_seq;

alter table public.topup_products drop constraint if exists topup_products_supplier_coins_check;
alter table public.topup_products drop column if exists supplier_coins;
alter table public.topup_orders drop column if exists supplier_id;
alter table public.topup_games drop column if exists supplier_id;
