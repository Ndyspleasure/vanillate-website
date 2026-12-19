-- ════════════════════════════════════════════════════════════════════════════
--  SAKELAR GAME DI /admin/kontrol › Mode & Game (bot: src/game/gameSwitch.js)
--
--  Satu toggle per game di Game Hub /game. Mati = game hilang dari hub, tombol
--  lama ditolak, dan tidak ada proses latar bot yang menyentuh jaringan atau
--  database untuk game itu. Acuan lengkap: docs/game-switch.md di repo bot.
--
--  Murni ADITIF dan idempoten (`on conflict do nothing`): nilai yang sudah ada
--  (mis. game_werewolf_enabled, game_pengacara_enabled) tidak pernah ditimpa.
--  Bawaan 'true' = game menyala, jadi memasang ini tidak mengubah perilaku bot.
--  Pengecualian: game yang belum dibuka untuk umum (TOGGLES `defaultEnabled: false`, kini
--  game_vdungeon_enabled, game_tebakgambar_enabled, game_tebakkata_enabled, dan game_chess_enabled) dan fitur turunannya (SUBSWITCHES, kini game_vdungeon_party_enabled dan game_chess_ranked/bot/random/bullet_enabled
--  untuk mode party) diisi 'false'. Bot memperlakukan baris yang belum ada sebagai MATI untuk
--  keduanya (fail-closed), jadi game dan mode party terbuka hanya saat pemilik menyalakan
--  sakelarnya di /admin/kontrol › Mode & Game (berlaku 1 sampai 2 menit, tanpa restart
--  dan tanpa .env). Mode party juga butuh game induknya menyala. Memasang baris ini tidak
--  mengubah apa pun bagi pemain.
--  Daftar baris dihasilkan dari gameSwitch.sqlRows() (dijaga test/gameSwitch.test.js).
--  Game baru: tambahkan entri di TOGGLES lalu jalankan ulang file ini dengan baris baru.
--  Pemulihan: delete from public.bot_settings where key in (...kunci game_*_enabled baru...);
--             (Vanillate Dungeon saja: delete from public.bot_settings where key in ('game_vdungeon_enabled', 'game_vdungeon_party_enabled');)
--             (Tebak Gambar saja: delete from public.bot_settings where key = 'game_tebakgambar_enabled';)
--             (Tebak Kata saja: delete from public.bot_settings where key = 'game_tebakkata_enabled';)
--             (Vanillate Chess saja: delete from public.bot_settings where key like 'game_chess%';)
-- ════════════════════════════════════════════════════════════════════════════

insert into public.bot_settings (key, label, value, kind, category, help, min_value, max_value, sort) values
  ('game_sambungkata_enabled', 'Game Sambung Kata', 'true', 'boolean', 'mode', 'Game utama. Mati total: hilang dari Game Hub, DM ajakan kembali berhenti, poller lawan lintas server berhenti, dan sinkron daftar pemain dan antrean kata ke CMS berhenti. Mode PvP, PvB, Server, Dungeon tetap punya sakelar sendiri.', null, null, 45),
  ('game_werewolf_enabled', 'Game Werewolf', 'true', 'boolean', 'mode', 'Werewolf Klasik. Mematikannya juga mematikan Werewolf Lanjutan.', null, null, 50),
  ('game_werewolf_adv_enabled', 'Game Werewolf Lanjutan', 'true', 'boolean', 'mode', 'Werewolf Lanjutan (54 peran). Bisa dimatikan sendiri tanpa mengubah Werewolf Klasik.', null, null, 55),
  ('game_pengacara_enabled', 'Game Pengacara', 'true', 'boolean', 'mode', 'Roleplay ruang sidang.', null, null, 60),
  ('game_uno_enabled', 'Game UNO', 'true', 'boolean', 'mode', 'Permainan kartu UNO.', null, null, 65),
  ('game_tebaklagu_enabled', 'Game Tebak Lagu', 'true', 'boolean', 'mode', 'Mati total: hilang dari Game Hub dan tidak ada permintaan ke penyedia lagu atau node audio.', null, null, 70),
  ('game_tahu_enabled', 'Game Tahu Bulat', 'true', 'boolean', 'mode', 'Progres pemain tetap tersimpan, hanya tidak bisa dimainkan. Dashboard lama yang masih terbuka juga ditolak.', null, null, 75),
  ('game_story_enabled', 'Game Vanillate Story', 'true', 'boolean', 'mode', 'Progres pemain tetap tersimpan, hanya tidak bisa dimainkan. Dashboard lama yang masih terbuka juga ditolak.', null, null, 80),
  ('game_vdungeon_enabled', 'Game Vanillate Dungeon', 'false', 'boolean', 'mode', 'RPG dungeon satu pemain. Bawaan MATI: nyalakan sakelar ini untuk membuka game bagi semua server sekaligus (berlaku 1 sampai 2 menit, tanpa restart). Mematikannya lagi menyembunyikan game dari Game Hub tanpa menghapus progres pemain. Run yang sedang berjalan ditolak di klik berikutnya dan bisa dilanjutkan setelah game menyala lagi.', null, null, 85),
  ('game_vdungeon_party_enabled', 'Vanillate Dungeon: mode party', 'false', 'boolean', 'mode', 'Mode party (2 sampai 4 pemain, thread khusus) di dalam Vanillate Dungeon. Bawaan MATI supaya mode solo bisa dibuka lebih dulu. Menyala hanya bila Game Vanillate Dungeon juga menyala. Mematikannya tidak menghentikan party yang sedang berjalan (selesai alami), tetapi lobby dan party baru tidak bisa dibuka.', null, null, 86),
  ('game_tebakgambar_enabled', 'Game Tebak Gambar', 'false', 'boolean', 'mode', 'Game sampingan tebak gambar buram yang makin jelas. Bawaan MATI: nyalakan sakelar ini untuk membuka game bagi semua server sekaligus (berlaku 1 sampai 2 menit, tanpa restart). Mematikannya lagi menyembunyikan game dari Game Hub dan menghentikan game yang sedang berjalan sebelum soal berikutnya. Tidak ada data pemain yang tersimpan.', null, null, 90),
  ('game_tebakkata_enabled', 'Game Tebak Kata', 'false', 'boolean', 'mode', 'Game sampingan teka-teki kata dari gambar, potongan huruf, dan tanda (satu gambar, tanpa petunjuk, 60 detik per soal). Bawaan MATI: nyalakan sakelar ini untuk membuka game bagi semua server sekaligus (berlaku 1 sampai 2 menit, tanpa restart). Mematikannya lagi menyembunyikan game dari Game Hub dan menghentikan game yang sedang berjalan sebelum soal berikutnya. Tidak ada data pemain yang tersimpan.', null, null, 95),
  ('game_chess_enabled', 'Game Vanillate Chess', 'false', 'boolean', 'mode', 'Catur 1 lawan 1 di thread (teman, lawan acak, bot, ruang privat). Bawaan MATI: nyalakan sakelar ini untuk membuka game bagi semua server sekaligus (berlaku 1 sampai 2 menit, tanpa restart). Mematikannya menyembunyikan game dari Game Hub dan menolak tantangan baru. Pertandingan yang sedang berjalan tetap bisa diselesaikan. Rating dan riwayat pemain tetap tersimpan. Mode Ranked, lawan bot, lawan acak, dan Bullet punya sakelar sendiri.', null, null, 100),
  ('game_chess_ranked_enabled', 'Vanillate Chess: Ranked', 'false', 'boolean', 'mode', 'Pertandingan Ranked (rating Elo per Bullet, Blitz, Rapid dan leaderboard). Bawaan MATI supaya Casual bisa diuji lebih dulu. Selama mati semua pertandingan Casual. Rating yang sudah ada tetap tersimpan.', null, null, 101),
  ('game_chess_bot_enabled', 'Vanillate Chess: lawan bot', 'false', 'boolean', 'mode', 'Lawan komputer 5 tingkat. Mesin berjalan di worker thread dan memakai CPU host. Bawaan MATI sampai beban CPU VPS diukur.', null, null, 102),
  ('game_chess_random_enabled', 'Vanillate Chess: lawan acak', 'false', 'boolean', 'mode', 'Antrean lawan acak lintas server. Bawaan MATI sampai jumlah pemain cukup. Tantang Teman dan Ruang Privat tetap bisa dipakai.', null, null, 103),
  ('game_chess_bullet_enabled', 'Vanillate Chess: Bullet 2+1', 'false', 'boolean', 'mode', 'Time control Bullet 2+1 (eksperimen). Bawaan MATI karena batas kecepatan Discord bisa membuat pemain kehilangan waktu.', null, null, 104)
on conflict (key) do nothing;
