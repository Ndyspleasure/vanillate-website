# Vanillate Website — Instruksi Claude

Website resmi, **sejak 2026-12-14 tampil sebagai Vanillate Store** (toko top up
game di beranda, `docs/BERANDA-TOKO.md`, `docs/TOPUP.md`), di atas Astro statis
di GitHub Pages + **CMS Admin**
(`/admin/*`, Supabase dengan RLS). CMS ini juga **Panel Developer** bot
Discord **Vanillate.ID** (dulu "Vanillate Sambung Kata"; Sambung Kata kini nama
game/mode-nya; grup sidebar **Discord Bot**) sejak bot v3.0.0 — slash command `/developer` di Discord sudah
dihapus. Repo bot: **`Ndyspleasure/sambung-kata-bot`** (instruksinya di
`CLAUDE.md` repo itu).

## Aturan utama

- **Tujuan utama: hemat sumber daya database** (keputusan pemilik 2026-11-09).
  Kuota Supabase (egress, log ingestion, jumlah query) adalah batas keras.
  Setiap fitur baru dinilai dari biayanya: utamakan **baca sesuai permintaan**
  (saat admin membuka halaman) daripada **dorong terus-menerus** (bot menerbitkan
  snapshot tiap 10 sampai 30 detik walau tidak ada yang melihat); kembalikan
  agregat (`COUNT`, `SUM`, `GROUP BY`), bukan baris mentah; cache hasilnya; beri
  interval lambat dan batas ukuran; jangan menambah polling. Fitur baru dan
  perluasan fitur diizinkan, selama biaya sumber dayanya dipikirkan dan
  dicatat di deskripsi PR. Acuan masalah kuota: `claudereport.md` bot (HO-031,
  BUG-018).
- **Browser hanya memakai anon key + JWT admin.** Token bot, `service_role`
  key, dan kredensial database **tidak pernah** masuk ke kode website.
- **Setelan terkunci wajib dijelaskan.** Opsi atau fitur dashboard dengan
  `available: false` tampil sebagai kotak/catatan penjelasan (`featureLock`,
  teks `locked_note` dari bot), tidak boleh hilang diam-diam dan toggle fitur
  yang seluruhnya terkunci harus mati. Jangan mengarang alasan di website.
  Acuan: `docs/DASHBOARD-SERVER.md` §5c dan `docs/dashboard-setelan-terkunci.md`
  di repo bot.
- **Teks untuk pengguna tanpa tanda pisah.** Di dashboard (Server Hub, Game
  Hub, Social Hub, dst.) jangan memakai `—`, `–`, atau ` - ` sebagai penghubung
  kalimat; pakai titik, koma, atau kata ("sampai", "karena"). Placeholder kosong
  ditulis dengan kata ("tidak diatur", "belum ada"), bukan `—`. Kata ulang baku
  (kata-kata, berturut-turut) tetap boleh. Teks dari registry bot ikut aturan ini.
- Semua teks dari bot/Discord yang masuk `innerHTML` **wajib** lewat `esc()`
  (`src/lib/admin-ui.ts`).
- Aksi ke bot = INSERT ke `bot_commands` lewat `src/lib/dev-panel/client.ts`
  (`kirimPerintah`), dengan `type` yang **sama persis** dengan handler di
  `src/cms/handlers/*` repo bot. Tipe `sys.*` khusus owner (trigger DB + bot).
  Validasi akhir selalu di bot; `src/lib/dev-panel/model.ts` hanya umpan balik.
- Perubahan skema Supabase: SQL **aditif & idempoten** di `supabase/*.sql`
  (+ berkas rollback + tes di `supabase/tests/`), terapkan lewat Supabase MCP
  `apply_migration`. Hindari `DROP` di migrasi (pakai `create or replace` /
  blok `DO … if not exists`) — data lama tidak boleh diubah/dihapus.
- Blog: token Sanity/GitHub **hanya** di secret Edge Function `blog-admin`;
  tipe dokumen Sanity sama persis antara `src/lib/blog/config.ts` dan
  `supabase/functions/blog-admin/logic.ts` (dites). Build produksi sengaja gagal
  bila Sanity tak terjangkau (`BLOG_ALLOW_EMPTY=1` hanya untuk dev/PR).
- **Database game bot = PostgreSQL 17 di VPS bot (sejak 2026-11-22, HO-037)**,
  bukan lagi di Supabase. Proyek Supabase **"Database Bot"** (`ggsshrnpgnfqvlhzxnoq`)
  tinggal untuk tabel dashboard, Share Server, dan Showcase. Acuan di repo bot:
  `docs/database-game.md`, `docs/rencana-database-ke-vps.md`; data baru untuk
  game/fitur sosial: `docs/database-fitur-baru.md`. Proyek Supabase di repo ini
  (`lvfwopnvvqncopvathop`) tetap **khusus CMS & website** (admin, Panel Developer,
  blog, FAQ, konten) — jangan memindahkan data pemain ke proyek CMS. Satu salinan
  ringkas yang sudah ada, `bot_players` (didorong bot untuk halaman Pemain), masih
  di proyek CMS; nasibnya menunggu keputusan pemilik (HO-037, `claudereport.md` bot).
- **Satu pengecualian (PLAN-001, disetujui pemilik 2026-11-03): Vanillate
  Dashboard (`/dashboard`) memakai proyek Database Bot** untuk login Discord,
  RPC `guild_*` & `share_*`, serta Edge Function `dashboard-discord` &
  `topgg-webhook`. Website memegang **hanya URL + anon key**
  (`PUBLIC_BOT_SUPABASE_URL` / `PUBLIC_BOT_SUPABASE_ANON_KEY`, klien kedua
  khusus `src/lib/dashboard/api.ts`). Semua tabelnya RLS tanpa policy; hanya
  7 RPC (`guild_dashboard_get`, `guild_config_save`, `guild_config_request_resync`,
  `guild_dashboard_request_refresh`, `guild_config_audit_list`,
  `share_dashboard_get`, `share_request_submit`) yang bisa dipanggil
  `authenticated`. **`service_role` dan `DATABASE_URL` Database Bot tetap TIDAK
  PERNAH di website**, dan website tidak boleh membaca tabel pemain/gameplay.
  Skema dashboard sekarang dimiliki repo bot (`migrations/0012_dashboard.sql`,
  `0013_share_server.sql`); `supabase/guild-dashboard-schema.sql` &
  `share-server.sql` di sini adalah salinan lama proyek CMS (rollback) dan
  dihapus bersama tabelnya setelah ≥ 7 hari stabil.
- **Pengecualian kedua (keputusan pemilik 2026-11-09): halaman CMS admin boleh
  membaca Database Bot** untuk data Game Hub, Sosial Hub, dan Server Hub bila
  itu lebih hemat daripada snapshot dorong dari bot. Ini melonggarkan larangan
  "website tidak boleh membaca tabel pemain/gameplay" di atas. Syarat yang tetap
  berlaku: (1) **hanya baca**; aksi ke bot tetap lewat `bot_commands`;
  (2) lewat jalur terjaga, yaitu RPC `SECURITY DEFINER` atau Edge Function yang
  memeriksa peran admin CMS, jangan membuka tabel dengan policy RLS publik;
  (3) **agregat**, bukan baris pemain; nama, Discord ID, dan isi tulisan tidak
  ditampilkan kecuali halaman Pemain untuk dukungan; (4) **`service_role` dan
  `DATABASE_URL` tetap TIDAK PERNAH di browser atau kode website**, hanya boleh
  menjadi secret Edge Function di sisi server. Tulis rancangan dan perkiraan
  biayanya di `docs/` sebelum membangun. **Sejak HO-037 (2026-11-22)** data game
  ada di VPS, jadi halaman CMS membaca Server Hub lewat antrean `bot_commands`
  bertipe `read.*` (bukan lagi Edge Function `cms-read`, dipensiunkan);
  `docs/CMS-BACA-DATABASE-BOT.md`.
- Versi & changelog bot **read-only** di sini (SSoT `version.json` /
  `CHANGELOG.json` di repo bot).

## Tes

```bash
npm test          # node --test (model dashboard, edge function, dev-panel model, blog)
npm run test:sql  # Postgres lokal sekali-pakai: skema guild dashboard + Panel Developer
npm run build     # Astro build
```

## 🐛 Mencari bug bot dari data CMS

Bot produksi menulis log & keadaannya ke Supabase project
**`lvfwopnvvqncopvathop`**. Untuk investigasi pakai Supabase MCP
`execute_sql` **hanya SELECT**:

| Tabel | Isi |
|---|---|
| `bot_logs` | Log bot (`level`, `event`, `message`, `meta.stack`) — kelompokkan error/warn 7 hari terakhir. Hanya 30 hari terakhir (`supabase/bot-logs-retention.sql`, pg_cron harian) |
| `bot_panel_snapshots` | Keadaan bot per key: `errors` (Error KB), `autoheal` (incident), `system` (versi & kesehatan), `games`, dll. `updated_at` > 2 menit = bot offline |
| `bot_commands` | Perintah CMS beserta `status`/`error` dari bot |
| `bot_commands` tipe `sys.console.run` | Hasil **Konsol Dev** (git/pm2/npm/node baca-saja di host bot): `result.stdout/stderr/exitCode/cwd`. Status komputer host (RAM, CPU, disk `health.disk`, PM2) ada di snapshot `system`. Claude **tidak** mengirim perintah konsol sendiri — minta owner menjalankannya di Kontrol Server › Konsol, lalu baca hasilnya (SELECT). Acuan repo bot: `CLAUDE.md` › "Mengecek status komputer host" & `docs/panel-developer-cms.md` §8a |

Temuan bug **dicatat di `claudereport.md` repo bot** (papan bug bersama),
lalu diperbaiki lewat PR di repo yang tepat. Data pemain (nama, Discord ID,
isi tulisan) tidak dikutip ke issue/PR/commit.

## Acuan

| Dokumen | Isi |
|---|---|
| `docs/DEVELOPER-PANEL.md` | Panel Developer: arsitektur antrean & snapshot, peran, halaman, kode, database, cara menambah aksi |
| `docs/ADMIN-CMS.md` | Model keamanan CMS, setup Supabase, kontrak data bot, Control Panel (`/admin/kontrol`) |
| `docs/DASHBOARD-SERVER.md` | Vanillate Dashboard (`/dashboard`, admin server login Discord; **data & login di proyek Database Bot sejak PLAN-001**) · §5a 📣 Share Server (tab, `share_*`, Edge Function `topgg-webhook` — `verify_jwt = false`, secret `TOPGG_WEBHOOK_SECRET`, di proyek Database Bot) |
| `docs/DASHBOARD-PANDUAN-KENDALA.md` | **Kendala di Vanillate Dashboard**: pop up (panel tidak mengunci halaman) dan lencana yang tidak bisa ditutup selama kendala ada, satu sumber teks `src/lib/dashboard/issue-guide.ts` (tingkat, judul, penyebab, langkah, tombol per kode), nama izin dua bahasa, aturan diagnosis (`permissionFix` `stale` untuk Administrator, `roleReason`), tombol Cek lagi dan Coba terapkan lagi. Kode kendala baru wajib punya entri dan contoh di `tests/dashboard-issue-guide.test.ts` |
| `docs/DASHBOARD-PERMINTAAN-BOT.md` | Permintaan Dashboard untuk repo bot (RPC atau kolom yang belum ada, dengan alasan dan perkiraan biaya). Aturan hemat sumber daya dashboard (polling, muat malas per tab) ada di `docs/DASHBOARD-SERVER.md` §7 |
| `docs/CMS-BACA-DATABASE-BOT.md` | CMS membaca data bot sesuai permintaan. **Sejak HO-037** (data game pindah ke PostgreSQL di VPS) lewat antrean `bot_commands` tipe `read.*` (baca-saja, agregat, peran viewer, policy RLS `bot-commands-viewer-read.sql`, hasil di `result`, pakai ulang 60 dtk); Edge Function `cms-read` dipensiunkan. Perkiraan biaya, cara menambah tampilan baru (Server Hub, Game Hub, Sosial Hub) |
| `docs/SHOWCASE-SERVER.md` | Daftar server pemakai bot di `/discord/fitur/` (tidak lagi di beranda sejak beranda menjadi Vanillate Store) (bawaan tampil, admin mematikan di dashboard › Share Server, tinjauan tim di `/admin/showcase`), RPC publik `showcase_public_list()` di proyek CMS, SEO dan performa |
| `docs/PARTNERSHIP-JASA.md` | **Struktur Partnership**: `/studio/kerja-sama` (hub pengarah), `/studio/kerja-sama/campaign` (broadcast DM/Lobby), `/studio/kerja-sama/jasa` (hosting & pembuatan bot, isi di tabel `partnership_jasa_page`, editor `/admin/partnership/jasa`, ditarik saat build). Alasan paket jasa tidak memakai `partnership_products` dan perkiraan biaya. Juga **pemantauan layanan partner** (`partner_services`, pemeriksa harian pg_cron, email H-5 lewat Edge Function `partner-reminders`, `/admin/partnership/layanan`) |
| `docs/PARTNER-PORTAL.md` | **Portal Partner** (`/studio/kerja-sama/masuk`, `/studio/kerja-sama/dashboard`): akun partner dibuat owner di `/admin/partnership/partners` (Edge Function `partner-admin`, verify_jwt aktif, `service_role` hanya di sana), partner mencatat pesanan lewat RPC `partner_order_submit` (RLS: partner hanya membaca miliknya), trigger mengantre `bot_commands` `partner.order.report` (`created_by` NULL) yang dilaporkan bot ke channel Discord. Skema `supabase/partner-portal.sql` + tes |
| `docs/PIPELINE-TERBIT.md`, `docs/AUTO-SYNC-DATA.md` | Alur terbit konten & sinkron data dari repo bot |
| `docs/BLOG-PENULIS.md` | **Portal Penulis Blog** (`/blog/masuk`, `/blog/dashboard`): penulis mendaftar sendiri (Google + Discord wajib tertaut), tulisan masuk antrean `blog_submissions` di proyek CMS (draf TIDAK pernah ke Sanity karena dataset public), Edge Function `blog-writer` (sisi penulis) dan aksi tinjau di `blog-admin` (`approve`, `reject`, `deleteSubmission`, ...), halaman CMS `/admin/blog/peninjauan`, email lewat Resend. Skema `supabase/blog-writers.sql` + tes |
| `src/pages/admin/wallet/*` | **💜 Vanillate Wallet di CMS** (PLAN-017 Fase 3 repo bot): ringkasan agregat lewat `read.wallet.summary` (viewer), member, profil `/admin/wallet/pemain/?id=`, Hadiah dari Admin, Hadiah Massal `/admin/wallet/hadiah` (`sys.wallet.gift.bulk`, maks. 200 pemain dan 1 juta VP per kiriman), **Misi Cuan** `/admin/wallet/misi` (buat/ubah misi `sys.wallet.missions`/`sys.wallet.mission.save`, antrean pengajuan `sys.wallet.mission.submissions` hasil ephemeral, Setujui/Tolak `sys.wallet.mission.decide`; bukti gambar hanya di channel staff Discord, CMS menautkan kartunya; model `src/lib/wallet-mission.ts` + tes), Penyesuaian, konfigurasi nilai VP dan akun uji, riwayat moderasi lewat `sys.wallet.*` (khusus owner). Data dibaca sesuai permintaan, hasil berisi data pemain dikosongkan bot setelah 5 menit. Sakelar publik Wallet, Penarikan, dan Transfer di Konfigurasi (`sys.wallet.public.set`, owner, keputusan pemilik 2026-11-24). Acuan `docs/wallet.md` dan `docs/wallet-security-review.md` di repo bot |
| `docs/KATEGORI-SITUS.md` | **Tiga kategori situs** (keputusan pemilik 2026-12-24): Vanillate Store (`/`, `/topup`), Discord (`/discord/*`; alamat lama seperti `/dashboard`, `/terms`, `/changelog` tinggal pengalihan yang **tidak boleh dihapus**, `src/data/moved.ts`), Vanillate Studio (`/studio/*`, `/blog`, `/privacy`; `/products`, `/team`, `/faq`, `/partnership` juga tinggal pengalihan). Satu sumber `src/data/sections.ts` untuk header, footer, judul SEO, dan gambar pratinjau. Nama situs untuk Google tetap satu: "Vanillate". Dokumen hukum per layanan, dan empat link toko yang dipakai verifikasi payment gateway tidak boleh dipindah |
| `docs/BERANDA-TOKO.md` | **vanillate.id = Vanillate Store** (keputusan pemilik 2026-12-14): beranda berisi katalog top up, isi komunitas lama dihapus, halaman lama (bot, blog, dashboard, kerja sama) tetap di alamatnya. Alamat yang dipakai bot dan email invoice tidak boleh pindah. Ketentuan toko `/topup/ketentuan` terpisah dari `/terms` (ketentuan bot) |
| `docs/TOPUP-PEMBAYARAN.md` | **Sejak 2027-01-02 semua metode dikunci ke Midtrans** (keputusan pemilik, setelan di `topup_pay_methods.mode`; Duitku, DOKU, dan iPaymu dinonaktifkan di semua metode, jangan dinyalakan lagi tanpa perintah pemilik). **Empat payment gateway** (keputusan pemilik 2026-12-15, DOKU ditambah 2026-12-16, iPaymu 2026-12-23 lewat relay VPS karena wajib IP statis, kuncinya hanya di `.env` VPS): Duitku, Midtrans, DOKU, dan iPaymu dipakai bersamaan, setiap metode tampil satu kali lewat gateway termurah (`topup_pay_methods`, mode Otomatis/terkunci/mati, CMS `/admin/topup/pembayaran`). Biaya Duitku dari API `getpaymentmethod`, Midtrans, DOKU, dan iPaymu dari tarif yang diisi admin (tidak dipakai sebelum diisi). Satu pesanan = satu tagihan di satu gateway (`pay_gateway` dicatat sebelum tagihan), kabar lunas dicek ulang ke gateway asal |
| `docs/TOPUP.md` §3m | **Supplier luar Sancay, kalibrasi saldo, dan dana marketplace** (keputusan pemilik 2026-12-27): `/admin/topup/supplier`, `/luar`, `/dana`, khusus owner. Buku `topup_supplier_ledger` append-only dengan modal rata-rata bergerak, ditulis hanya lewat RPC `topup_supplier_*`, `topup_outside_*`, `topup_payout_*` (`is_owner()`). Laporan menggabungkan `topup_report` dan `topup_outside_report`. Skema `supabase/topup-supplier.sql` + tes |
| `docs/TOPUP.md` §3t | **Stok Akun Eragim** (keputusan pemilik 2026-12-31, bawaan mati): `/admin/topup/eragim-akun`, khusus owner. Satu Data = stok satu produk, satu catatan = satu akun. Akun tersimpan terkunci di PostgreSQL VPS; di `bot_commands` isinya selalu tersandi (`src/lib/topup/amplop.ts`, pasangan `eragim/amplop.js` di repo bot, ubah bersamaan). Isi akun tidak pernah ditulis ke tabel Supabase, log, atau URL |
| `docs/TOPUP-SALDO.md` | **Saldo Vanillate Store** (keputusan pemilik 2026-12-14): pesanan gagal yang sudah dibayar, pembeli memilih jadikan saldo atau transfer; saldo tanpa masa berlaku, terikat email pesanan (email wajib), dipakai lewat login Google dengan email sama. Buku `topup_credit_ledger` append-only, lock per email, satu RPC `topup_my_account` di Transaksi |
| `docs/TOPUP-KATALOG-BESAR.md` | **Katalog besar Vanillate Store**: pencocokan nominal antar pack (`matchKey`), Gabung Pack (`merge_into`, ID produk Sancay tidak pernah diganti, yang dijual = ada stok lalu modal termurah), kategori toko `store_tags`, antrean tugas admin `topup_admin_jobs` (pg_net + Vault ke Edge Function `topup-jobs` verify_jwt off, satu tugas besar sekaligus, tanpa cron), CMS `/admin/topup/antrean`. Inventaris katalog Sancay dan batas buktinya: `docs/TOPUP-KATALOG-INVENTARIS.md`. Claude tidak mengisi antrean lewat SQL tanpa perintah tertulis pemilik |
| `docs/TOPUP-PROMO.md` | **Banner dan Flash Sale Vanillate Store** (`/admin/topup/banner`, `/admin/topup/flashsale`): banner carousel beranda (gambar di bucket `product-media/toko-banner/`, tautan hanya `/` atau `https://`), acara flash sale dengan kuota per nominal. Harga ditegakkan `topup_order_create` lewat `topup_flash_pick`/`topup_price_now` (tidak di bawah modal, kuota atomik, `expect_price` menolak harga yang berubah). Nol query tambahan: ikut `topup_catalog()` |
| `docs/DESAIN-ANTI-SLOP.md` | **Daftar periksa desain anti AI slop** untuk setiap halaman baru atau yang dirombak: tulis subjek dan tugas halaman dulu, ciri yang dihindari (judul beraksen, aurora, gradasi hiasan, sudut dan bayangan seragam, gerak berlebihan, kata promosi kosong, angka karangan), lantai mutu, perintah grep sebelum PR |
| `docs/BLOG.md` | Blog `/blog`: ditulis & diterbitkan di `/admin/blog`, disimpan di **Sanity** (project `62jp784l`, dataset `production` public) lewat Edge Function `blog-admin` (secret `SANITY_WRITE_TOKEN`, `GITHUB_DISPATCH_TOKEN`); halaman dibangun statis saat build |
