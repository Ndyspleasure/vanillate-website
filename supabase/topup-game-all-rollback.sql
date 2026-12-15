-- Rollback "Semua region di halaman beli" (docs/TOPUP.md §3b): hapus RPC
-- topup_game_all. Halaman beli otomatis kembali ke topup_game (satu varian,
-- tombol region membuka halaman varian lain). Tidak ada data yang berubah.
drop function if exists public.topup_game_all(text);
