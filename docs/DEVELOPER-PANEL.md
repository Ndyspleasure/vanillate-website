# 🧭 Panel Developer (V3) — CMS Admin menggantikan `/developer`

Sejak bot **Sambung Kata v3.0.0**, slash command `/developer` di Discord dihapus.
Semua fitur Developer Dashboard lama dijalankan dari CMS ini. Pasangan dokumen di
repo bot: `sambung-kata-bot/docs/panel-developer-cms.md` (handler, peta fitur
lama → baru, cara menambah aksi).

> **Nama & menu:** bot "Vanillate Sambung Kata" kini bernama **Vanillate.ID**
> (Sambung Kata tetap nama game/mode-nya). Di sidebar CMS, pengaturan bot
> (Kontrol Bot, Promo) dan Panel Developer digabung dalam satu grup
> **Discord Bot** (`grup-bot` di `src/layouts/AdminLayout.astro`). Nama tabel
> (`bot_*`) dan kunci `bot_slug = 'sambung-kata'` tidak berubah. Slug halaman
> produk kini `vanillateID` (`/products/vanillateID/`) dan kategori FAQ
> `vanillate-id`; URL lama `/products/sambung-kata/` dan `/faq/sambung-kata/…`
> menjadi stub redirect.

## 1. Arsitektur singkat

| Arah | Tabel | Siapa menulis | Siapa membaca |
|---|---|---|---|
| website → bot | `bot_commands` (antrean perintah) | admin login (INSERT `pending`) | bot (service_role): klaim, eksekusi, tulis `status`/`result`/`error`/`progress`/`heartbeat_at` |
| bot → website | `bot_panel_snapshots` (14 key: `system`, `games`, `polls`, `broadcast`, `events`, `errors`, `tutorial`, `campaign`, `social`, `autoheal`, `words`, `share`, `tahu`, `story`). Snapshot hanya dikirim bot bila isinya berubah, jadi isinya harus data yang jarang berubah; angka yang berubah terus dibaca sesuai permintaan lewat perintah | bot (service_role) | admin login |
| bot → website | storage `bot-backups` (privat) | bot | **owner** saja (signed URL ±10 menit) |
| state | `bot_settings` (sudah ada) | admin di `/admin/kontrol` | bot (`remoteConfig`) |

- Browser **hanya** memegang anon key + JWT admin. Token bot, service_role key,
  dan kredensial database tidak pernah ada di website (`src/lib/dev-panel/client.ts`).
- Setiap perintah divalidasi ulang di bot. Validasi di website
  (`src/lib/dev-panel/model.ts`) hanya umpan balik cepat.

## 2. Peran

| Peran | Bisa |
|---|---|
| `viewer` | Melihat semua halaman & snapshot. **Tidak bisa** mengirim perintah (ditolak RLS). |
| `admin` | Semua perintah biasa (pemain, game, broadcast biasa, kata, promo, event, error, tutorial per pemain, campaign, sosial). |
| `owner` | Semua di atas + perintah `sys.*`: restart/update bot, deploy slash command, backup DB, bersihkan log, reset tutorial massal, keputusan & kontrol Auto-Heal, broadcast 🚨 Darurat. |

Lapisan penjaga: RLS INSERT `bot_commands` (admin, `created_by = auth.uid()`) →
trigger `bot_commands_owner_guard` (`sys.*` hanya owner) → bot membaca ulang peran
pembuat dari `admin_users` → validasi payload per handler. Konfirmasi ketik di UI
(`RESTART`, `UPDATE`, `RESET SEMUA`, `BROADCAST`, `DARURAT`) adalah lapis kenyamanan.

## 3. Halaman

| Halaman | Isi |
|---|---|
| `/admin/developer` | Ringkasan & sistem (server, game aktif, kesehatan, versi & changelog read-only, maintenance/pengumuman, statistik DB & ekonomi), **Live Log** (`log.tail`: ≤ 500 baris terakhir dari memori bot sejak menyala — bot tidak menulis file log; riwayat 30 hari di `/admin/logs`) |
| `/admin/developer/kontrol-server` | **Owner**: cek update → Update & Restart (ketik `UPDATE`), Restart (ketik `RESTART`), Restart bot Eragim (`sys.eragim.restart`), Restart bot GameMarket (`sys.gamemarket.restart`), 🚀 **Slash Command** (`sys.commands.preview` → pratinjau tambah/hapus/tetap → `sys.commands.deploy`, ketik `DEPLOY`; setara `npm run deploy`, daftar dari command yang dimuat bot), backup DB + unduh (signed URL) + hapus, bersihkan log, **Konsol** allowlist baca-saja (`sys.console.catalog`/`sys.console.run`: git · npm · pm2 · node, tanpa shell; aktif bila `DEV_CONSOLE_ENABLED=1` di host bot) |
| `/admin/games` | Monitor game semua mode + aksi per room (End, Force Turn, Set Word, Eliminate, Revive, Spawn Event) + broadcast ke semua game aktif. **Vanillate Dungeon (party)** tampil di Game sampingan dari snapshot `games` yang sama (adapter memori di bot, tanpa kiriman baru): anggota, fase, siapa yang belum memilih; satu aksi, **Akhiri game** (tanpa jeda masuk ulang bagi anggota) |
| `/admin/pemain` | Cermin `bot_players` + **Kelola pemain** (profil live `player.view` + semua aksi per pemain), **Ranking live** (`player.list`), **Banned** (`player.banned`, unban) |
| `/admin/kata` | Statistik (snapshot `words`), antrean pending (terima/tolak), cari kata, review ulang cepat, export TXT/CSV (membuat sesi), review massal (`word.bulk`) |
| `/admin/promo` | Daftar promo, analitik per kode, nyalakan/matikan, buat & ubah promo |
| `/admin/developer/broadcast` | Composer DM (Semua / 👑 Owner server / 🛡️ Owner + Admin / 🚨 Darurat (owner) / 🧪 Test), pratinjau, polling opsional, progres live, riwayat |
| `/admin/developer/polling` | Polling aktif & riwayat, pemilih per opsi, batalkan polling |
| `/admin/developer/event` | Peluang event (jumlah ≤ 1), statistik & reset, perilaku Penjajah |
| `/admin/developer/error` | Error terbaru, detail Error ID, ubah status, fingerprint, recovery, tandai semua kejadian satu kode fixed (`error.setStatusByCode`) |
| `/admin/developer/tutorial` | Status tutorial seluruh pemain, sesi berjalan, aksi per pemain, reset massal (owner) |
| `/admin/developer/campaign` | Statistik DM campaign + kirim paksa ke satu pemain |
| `/admin/developer/sosial` | Social Monitor: kartu 🤖 Vani (Chat AI: sakelar, server pemasang channel dari snapshot `social.vani`; pemakaian kuota Neurons, pemutus sirkuit, antrean, dan sesi dibaca sesuai permintaan lewat perintah `social.vani` dari memori bot, hanya agregat), server pemakai SocialHub, detail, atur/matikan channel fitur, ✍️ Pemantau Kata-Kata (🗑️ hapus tulisan yang belum terkirim: `social.kata.remove`; salinan daftar di `bot_commands.result` dikosongkan setelah 60 menit oleh `supabase/social-kata-retention.sql`), 🚩 Laporan Kata-Kata (laporan member atas kartu 💌 per tulisan `social.kata.reports`, keputusan tolak atau tindak dengan batasi kiriman, kurangi pelindung, ban, DM penulis `social.kata.report.decide`, sanksi aktif dan cabut `social.kata.sanctions` / `social.kata.sanction.revoke`; hasil berisi data pemain dikosongkan bot setelah 5 menit; model `src/lib/kata-report.ts` + tes; acuan `docs/sosial-hub.md` §3d repo bot) |
| `/admin/developer/share-server` | 📣 Share Server: statistik jaringan & vote, antrean, broadcast, laporan iklan 🚩 (abaikan / tahan server), detail server, 🔓 Cabut Terhambat, aturan (`sys.share.rules`, owner). Snapshot `share`; perintah `share.*` |
| `/admin/developer/tahu-bulat` | 🥟 Tahu Bulat (game idle di hub `/game`, pengganti `/developer` bot Tahu Bulat lama): ringkasan pemain, kolam donasi, 10 besar, aktivitas terbaru; detail, export User ID aktif, reset progres satu pemain (ketik `RESET`). Snapshot `tahu`; perintah `tahu.detail`, `tahu.reset`, `tahu.exportIds`. Data pemain di database game bot (tabel `tahu_*`), bukan proyek CMS |
| `/admin/developer/story` | 🌇 Vanillate Story (game di hub `/game`): ringkasan pemain (total, aktif 30 hari, baru hari ini, utang lunas, hari tertinggi) dan aktivitas terbaru; detail, export User ID aktif, reset progres satu pemain (ketik `RESET`). Juga kartu tingkat kekalahan per minggu (`outcomes`) dan aturan kesulitan (`rules`, edit khusus owner lewat `sys.story.rules`, berlaku seketika). Snapshot `story`; perintah `story.detail`, `story.reset`, `story.exportIds`, `sys.story.rules`. Data pemain di database game bot, bukan proyek CMS |
| `/admin/developer/autoheal` | Status & breaker, approval tertunda (keputusan owner), buka kunci deploy, uji sandbox, simulasi heal, incident, izin aktif |
| `/admin/operasi` | Konsol semua aksi sederhana + **riwayat perintah** |
| `/admin/kontrol` | Setting (state): maintenance, pengumuman (+ judul), changelog di lobby, gerbang tutorial, DM campaign/hari, mode, tunable, fitur, **Intent Server Members** (`guild_members_intent`, bawaan MATI, berlaku saat restart; bila Discord menolak, bot restart sendiri tanpa intent dan setting kembali OFF — acuan bot: `docs/verification.md`) |

Semua halaman: status loading → menunggu bot → hasil/error dari bot, peringatan
"bot mungkin offline" bila snapshot > 2 menit, dan perintah yang belum dijawab
tetap di antrean (bisa dicek di riwayat).

### 3a. Polling, batas idle, dan biaya baca

Semua halaman memakai `startAdminPolling` (`src/lib/admin-polling.ts`): polling
berhenti saat tab tersembunyi, tidak pernah tumpang tindih, dan refresh sekali
saat tab kembali tampak.

| Interval | Halaman |
|---|---|
| 30 dtk | `/admin/developer` (Ringkasan & Sistem), `/admin/games` (pemantauan langsung; keduanya `idleMs: 0`, tidak berhenti sendiri) |
| 60 dtk | `/admin/developer/polling`, `autoheal`, `broadcast` (riwayat), `error`, `sosial`, `share-server`, `/admin/operasi`, `/admin/kata`, `/admin/promo`, `/admin/partnership/history` (detail) |

- **Batas idle 30 menit** (opsi `idleMs`, bawaan 30 menit): bila tidak ada
  interaksi (pointerdown, keydown, wheel/scroll, touchstart) selama itu, polling
  berhenti. Interaksi berikutnya melanjutkan polling dan langsung refresh
  sekali. `idleMs: 0` = tidak pernah berhenti; dipakai Games dan Kesehatan
  Sistem karena dipakai sebagai layar pantau.
- `kirimPerintah` menunggu hasil dengan membaca satu baris `bot_commands`;
  jeda awal 2 dtk, naik 250 ms per putaran sampai 3 dtk (timeout tidak berubah).
- Perintah baca-saja (`quiet` di `src/cms/registry.js` repo bot) tidak
  mempercepat snapshot dan hanya menjaga polling perintah cepat 60 detik
  (bukan 3 menit), jadi pembacaan satu kali tidak menaikkan beban. Ini perilaku
  di sisi bot; angka kuota sesungguhnya tidak diukur di sini.

Snapshot `system` juga memuat `activity` (objek baru dari bot):
`supportAi` {chats, maxChats, pending, maxQueue, usersToday, enabled},
`leveling` {cachedMembers, pendingDelta, voiceSessions}, `verification`
{sessions, cooldowns}, `streakHolds`, dan `remoteConfigLoaded`. Semuanya hanya
hitungan di memori bot (hilang saat restart, tanpa isi pesan atau identitas
pemain) dan ditampilkan di tab "Aktivitas di memori bot". Bot lama tidak
mengirimnya, halaman menampilkan keterangan "belum dikirim" tanpa error;
`remoteConfigLoaded === false` memunculkan peringatan pengaturan CMS belum
termuat. Halaman yang sama juga menampilkan `intents.guildMembers`,
`health.disk`, `health.loopLag`, `control.busy`, dan `db.conn` (termasuk 5 query
teratas) yang sudah dikirim bot; semuanya dari snapshot yang sama, tanpa query
baru.

## 4. Kode

| Berkas | Peran |
|---|---|
| `src/lib/dev-panel/client.ts` | `kirimPerintah` (INSERT + tunggu hasil, polling 1–3 dtk), `bacaPerintah`, `riwayatPerintah`, `bacaSnapshot(s)`, `muatUlangDariBot` (`panel.refresh`) |
| `src/lib/dev-panel/model.ts` | Logika murni tanpa DOM (peran, kesegaran, format, validasi broadcast/event, label mode) — diuji `tests/dev-panel-model.test.ts` |
| `src/lib/dev-panel/ui.ts` | Potongan tampilan (`stat`, `table`, `section`, `pill`, `freshness`, `progressBar`) + `formCard`/`pasangAksi` (satu-satunya jalur form → perintah) + `unduhTeks` |
| `src/lib/dev-panel/actions.ts` | Registry form aksi sederhana (`GRUP`) dipakai `/admin/operasi`, `/admin/pemain`, `/admin/promo`, `/admin/developer/tutorial`, `/admin/developer/campaign` |

Semua teks dari bot/Discord masuk `innerHTML` lewat `esc()`.

## 5. Database

| Berkas | Isi |
|---|---|
| `supabase/developer-panel-schema.sql` | `bot_panel_snapshots` + RLS baca admin, kolom `bot_commands.progress`/`heartbeat_at`, trigger `bot_commands_owner_guard`, bucket privat `bot-backups` (50 MB, `application/gzip`) + policy baca/hapus owner. Aditif, idempoten, **tanpa DROP**. |
| `supabase/developer-panel-settings.sql` | 2 kategori (`tutorial`, `campaign`) + 5 setting baru bernilai NULL (bot mengisinya dari nilai lokal) |
| `supabase/developer-panel-rollback.sql` | Pemulihan (kebalikan dua berkas di atas) |
| `supabase/bot-faqs.sql` | Tabel `bot_faqs` — **FAQ Bot Discord** (Pusat Bantuan `/help` › 🛟 & DM bot), terpisah dari FAQ website `faqs`. RLS sama dengan `faqs`; isi awal = FAQ bawaan bot (sekali saja). Dikelola di `/admin/faq/bot`, ditarik bot tiap 2 menit (`src/support/faqSync.js`), pengganti `/supportfaq`. Rollback: `supabase/bot-faqs-rollback.sql` |
| `supabase/developer-terminal.sql` | Mempersempit policy SELECT `bot_commands`: baris `sys.*` (termasuk keluaran Konsol) **hanya owner**; admin lain tetap membaca perintah non-`sys`. Rollback: `supabase/developer-terminal-rollback.sql` |
| `supabase/tests/developer-panel*.sql` | Tes SQL (peran, trigger owner, RLS snapshot & bucket, baris `sys.*` hanya owner, idempoten) — `npm run test:sql` |

Status produksi: `developer-panel-schema.sql` **sudah diterapkan** (2026-10-17,
migrasi `developer_panel_v3_*`). `developer-panel-settings.sql` diterapkan
**setelah** website v3 live — halaman Kontrol lama menyimpan semua field saat
Simpan dan akan menimpa nilai NULL; halaman v3 hanya menulis field yang diubah.

### Kabar perubahan (`cms.changed`)

Sejak 2026-12-30 (keputusan pemilik, hemat kuota log Supabase 1 GB per bulan) bot tidak lagi
menanyakan setelan, FAQ, isi partnership, campaign, dan live chat berulang-ulang. Bot menariknya
sekali sehari, dan trigger `cms_ping` (`supabase/cms-ping.sql`) menaruh perintah sistem
`cms.changed` `{ topic }` di `bot_commands` saat datanya berubah.

| Topik | Pemicu |
|---|---|
| `settings` | `bot_settings` |
| `faq` | `bot_faqs` |
| `lobby` | `partnership_slots`, `_lobby`, `_products`, `_categories`, `_settings` |
| `campaign` | penerima baru di `partnership_recipients`, atau `cancel_requested` menjadi true |
| `livechat` | pesan customer di `live_chat_messages` |

Kabar yang masih `pending` dipakai bersama, jadi banyak perubahan beruntun tetap satu perintah.
Isinya hanya nama topik. Biaya per kabar: satu baris kecil dan sekitar empat permintaan bot.
Tabel CMS baru yang perlu dibaca bot **wajib** memakai trigger ini, bukan polling baru.
**Urutan pasang:** SQL dulu, lalu update bot. Setelah rollback SQL, bot harus di-restart.
Tes: `supabase/tests/cms-ping.test.sql`.

## 6. Menambah aksi

1. Handler di bot (`src/cms/handlers/*`, lihat dokumen pasangan di repo bot).
2. Aksi sederhana → entri di `GRUP` (`actions.ts`); UI kaya → halaman di
   `src/pages/admin/developer/` + item menu di `src/layouts/AdminLayout.astro`.
3. `type` harus sama persis dengan handler bot. Aksi sistem → prefiks `sys.`.
4. Validasi cepat yang mencerminkan aturan bot → `model.ts` + tes.

## 7. Tes

```bash
npm test          # node --test: model dashboard, edge function, dev-panel model
npm run test:sql  # Postgres lokal sekali-pakai: skema guild dashboard + Panel Developer
npm run build     # Astro build (semua halaman admin ikut dibangun)
```
