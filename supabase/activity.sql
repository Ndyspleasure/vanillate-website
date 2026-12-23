-- ════════════════════════════════════════════════════════════════════════════
--  VANILLATE ACTIVITY — sakelar global di /admin/kontrol
--  (bot: src/activity/status.js + activity/gateway, acuan docs/discord-activity.md
--   di repo bot, PLAN-018)
--
--  `activity_enabled` : sakelar global Vanillate Activity (game di dalam Discord).
--    Bawaan MATI ('false', fail-closed). Bot membaca nilai ini lewat penarik
--    setelan yang sudah ada (tiap 60 detik), lalu menulis berkas status lokal
--    untuk gateway Activity. Selama mati, Activity menolak sesi baru dan menutup
--    koneksi yang sedang berjalan dengan pesan penjelasan.
--
--  `activity_hub_button` : tombol "Main di Vanillate Activity" di Game Hub /game. Bawaan MATI.
--    Hanya berlaku bila activity_enabled juga hidup. Selama Activity belum didistribusikan
--    Discord, hanya tim developer yang bisa meluncurkannya, jadi tombol ini baru dinyalakan
--    saat rilis publik (uji tim memakai App Launcher).
--
--  Sakelar per game `activity_<id>_enabled` (sejak Tebak Kata, docs/discord-activity.md §17 repo bot):
--    lobby Activity hanya menampilkan game yang sakelarnya hidup; game yang dimatikan saat berjalan
--    diakhiri dengan penjelasan. Daftar dan bawaan di src/activity/games.js repo bot.
--    `activity_tebakgambar_enabled` bawaan HIDUP (Tebak Gambar sudah berjalan sebelum sakelar ini ada),
--    game baru bawaan MATI.
--
--  Murni ADITIF dan idempoten (`on conflict do nothing`). Tidak ada tabel baru,
--  tidak ada polling baru, tidak ada query tambahan dari Activity.
--  Pemulihan: supabase/activity-rollback.sql
-- ════════════════════════════════════════════════════════════════════════════

insert into public.bot_setting_categories (key, label, description, icon, sort) values
  ('activity', 'Vanillate Activity', 'Game yang dimainkan langsung di dalam Discord (Embedded App). Masih tahap uji tim.', 'toggle', 88)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_enabled', 'Vanillate Activity', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menyalakan membuka lobby Vanillate Activity bagi siapa pun yang bisa meluncurkan Activity (saat ini hanya tim developer, karena Activity belum didistribusikan). Mematikan menutup semua lobby yang sedang berjalan dengan pesan penjelasan. Berlaku 1 sampai 2 menit tanpa restart. Tidak menambah query database.', null, null, 10)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_hub_button', 'Tombol di Game Hub', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan tombol "Main di Vanillate Activity" di Game Hub /game di SEMUA server, hanya bila Vanillate Activity juga hidup. Nyalakan saat Activity sudah dibuka untuk umum, karena sebelum itu hanya tim developer yang bisa meluncurkannya dan pemain lain akan mendapat pesan gagal. Uji tim cukup lewat tombol roket (App Launcher). Berlaku 1 sampai 2 menit tanpa restart.', null, null, 20)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_tebakgambar_enabled', 'Tebak Gambar (Activity)', 'true', 'boolean', 'activity',
   'Bawaan HIDUP. Menampilkan Tebak Gambar di lobby Vanillate Activity. Mematikan mengakhiri game Tebak Gambar yang sedang berjalan di Activity dengan pesan penjelasan. Tidak memengaruhi Tebak Gambar di Game Hub Discord. Berlaku 1 sampai 2 menit tanpa restart.', null, null, 30)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_tebakkata_enabled', 'Tebak Kata (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Tebak Kata di lobby Vanillate Activity. Mematikan mengakhiri game Tebak Kata yang sedang berjalan di Activity dengan pesan penjelasan. Tidak memengaruhi Tebak Kata di Game Hub Discord. Berlaku 1 sampai 2 menit tanpa restart.', null, null, 40)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_uno_enabled', 'UNO (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan UNO di lobby Vanillate Activity (2 sampai 15 pemain). Mematikan mengakhiri game UNO yang sedang berjalan di Activity dengan pesan penjelasan. Tidak memengaruhi UNO di Game Hub Discord. Berlaku 1 sampai 2 menit tanpa restart.', null, null, 50)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_werewolf_enabled', 'Werewolf Klasik (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Werewolf Klasik di lobby Vanillate Activity (4 sampai 15 pemain, diskusi lewat voice). Mematikan mengakhiri game Werewolf yang sedang berjalan di Activity dengan pesan penjelasan. Tidak memengaruhi Werewolf di Game Hub Discord. Berlaku 1 sampai 2 menit tanpa restart.', null, null, 60)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_pengacara_enabled', 'Pengacara (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Pengacara (persidangan) di lobby Vanillate Activity (8 sampai 15 pemain, sidang lewat voice). Mematikan mengakhiri sidang yang sedang berjalan di Activity dengan pesan penjelasan. Tidak memengaruhi Pengacara di Game Hub Discord. Berlaku 1 sampai 2 menit tanpa restart.', null, null, 70)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_tebaklagu_enabled', 'Tebak Lagu (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Tebak Lagu di lobby Activity untuk 1 sampai 15 pemain. Mematikan sakelar mengakhiri ronde yang sedang berjalan dengan penjelasan. Berlaku dalam 1 sampai 2 menit.', null, null, 80)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_tahu_enabled', 'Tahu Bulat (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Tahu Bulat di lobby Activity untuk satu pemain. Mematikan sakelar menutup lapak yang sedang berjalan dengan penjelasan. Progres memerlukan jalur lokal bot yang aktif. Berlaku dalam 1 sampai 2 menit.', null, null, 90)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_guardian_enabled', 'Sambung Kata Solo (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan Sambung Kata Solo di lobby Activity untuk satu pemain. Mematikan sakelar mengakhiri pertarungan yang sedang berjalan dengan penjelasan. Progres memerlukan jalur lokal bot yang aktif. Berlaku dalam 1 sampai 2 menit.', null, null, 100)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_story_enabled', 'Vanillate Story (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan perjalanan solo dengan progres yang sama seperti di Discord. Progres memerlukan jalur lokal bot yang aktif.', null, null, 110)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_vdungeon_enabled', 'Vanillate Dungeon Solo (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan eksplorasi solo dengan run yang sama seperti di Discord. Progres memerlukan jalur lokal bot yang aktif.', null, null, 120)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, sort) values
  ('activity_test_guild_ids', 'Server uji', '', 'text', 'activity', 'ID server Discord untuk pengujian. Pisahkan dengan koma atau baris baru. Maksimal 32 server.', 125),
  ('activity_public_games', 'Game Activity publik', '', 'text', 'activity', 'Daftar game yang dibuka di luar server uji. Kelola melalui panel Vanillate Activity.', 126)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_werewolf_adv_enabled', 'Werewolf Lanjutan (Activity)', 'false', 'boolean', 'activity',
   '4 sampai 25 pemain. Peran dan aksi malam bersifat privat.', null, null, 61),
  ('activity_skpvp_enabled', 'Sambung Kata PvP (Activity)', 'false', 'boolean', 'activity',
   'Individual, Duo, Trio, dan Squad. Memerlukan jalur lokal bot.', null, null, 101),
  ('activity_skbot_enabled', 'Sambung Kata Player vs Bot (Activity)', 'false', 'boolean', 'activity',
   'Empat tingkat Klasik dan Battle Skill. Memerlukan jalur lokal bot.', null, null, 102),
  ('activity_skglobal_enabled', 'Sambung Kata Player vs Server (Activity)', 'false', 'boolean', 'activity',
   'Antrean lintas server dan Elo. Memerlukan jalur lokal bot.', null, null, 103),
  ('activity_vdungeon_party_enabled', 'Vanillate Dungeon Party (Activity)', 'false', 'boolean', 'activity',
   '2 sampai 4 pemain, progres bersama layanan bot.', null, null, 121)
on conflict (key) do nothing;

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('activity_chess_enabled', 'Vanillate Chess (Activity)', 'false', 'boolean', 'activity',
   'Bawaan MATI. Menampilkan papan catur sentuh di lobby Activity: lawan komputer, teman di ruang yang sama, atau melanjutkan pertandingan dari thread. Aturan, jam, dan rating sama dengan Game Hub. Hanya berlaku bila Game Vanillate Chess juga hidup. Memerlukan jalur lokal bot yang aktif. Berlaku dalam 1 sampai 2 menit.', null, null, 95)
on conflict (key) do nothing;
