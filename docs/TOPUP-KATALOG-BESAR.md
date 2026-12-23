# Katalog besar Vanillate Store

Rancangan fitur yang membuat seluruh katalog Sancay Vault bisa masuk toko
tanpa menambah beban saat pembeli membuka toko. Inventaris katalog dan isi
toko sebelum fitur ini: `docs/TOPUP-KATALOG-INVENTARIS.md`. Alur pesanan dan
pembayaran tetap di `docs/TOPUP.md`.

## 1. Ringkasan

| Bagian | Isi |
|---|---|
| Pencocokan nominal | `matchKey(label, gameName)` membaca nominal menjadi kunci (`diamond:86`, `weekly-pass:1`, ...) dan menandai yakin atau tidak. Hanya kunci yakin yang dicocokkan antar pack |
| Gabung Pack | Game yang sama dari pack berbeda (`merge_into`) tampil sebagai satu kartu. Untuk setiap kunci nominal, yang dijual adalah yang ada stok, lalu modal termurah, lalu ID terkecil. Nominal yang hanya ada di satu pack tetap dijual (mengisi celah) |
| Kategori toko | `store_tags` (Game Mobile, Game PC, Konsol, RPG & Gacha, Voucher & Gift Card, Aplikasi & Hiburan, Lainnya) ditebak dari nama dan kategori Sancay, bisa dikunci admin. Populer = centang admin atau `popular_rank` |
| Antrean tugas admin | Tabel `topup_admin_jobs`. INSERT dari CMS (atau SQL pemilik) memicu pg_net ke Edge Function `topup-jobs`, yang memanggil relay lalu menulis hasil. Tugas besar dipecah menjadi langkah berantai |
| CMS | `/admin/topup/antrean` (cakupan + antrean) dan daftar game per halaman di `/admin/topup/katalog` |
| Toko | Tab kategori, pencarian dengan alias (ml, ff, hok, ...), 48 kartu per tampilan dengan Tampilkan lagi |

## 2. Aturan yang tidak boleh dilanggar

1. **ID produk Sancay dipakai apa adanya** sebagai `topup_products.id`.
   Pesanan lama tetap menunjuk produk yang sama. Gabung Pack tidak menyalin
   atau mengganti ID; ia hanya memilih produk mana yang dijual.
2. **Tidak ada nominal yang dibuang** karena ada yang lebih murah. Yang kalah
   diberi `dup_of` dan muncul lagi otomatis bila pemenangnya habis, hilang,
   atau dimatikan admin.
3. **Dua produk yang berbeda tidak pernah dicocokkan.** Kunci memuat jenis
   item, jumlah, bonus, dan region; nama yang tidak terbaca pasti hanya
   dicocokkan dengan nama yang persis sama di pack yang sama. Game hanya
   digabung bila isian akunnya sama dan tidak masuk Grup Game (Gabung Pack
   otomatis). Penempelan pack cadangan ke varian grup dipilih admin, lihat §2a. Penanda yang
   tidak dikenal ("(Q)", "(Special)", "(Promo)") membuat game dianggap
   berbeda.
4. **Harga tidak berubah tanpa kendali.** Harga jual tetap
   `modal × (1 + markup) + markup tetap`, dibulatkan ke atas, tidak pernah di
   bawah modal. Game yang digabung memakai markup induknya. Pesanan tetap
   memakai `expect_price`, jadi harga yang berubah di tengah jalan ditolak.
5. **Antrean tidak pernah membuka toko atau menyalakan game.** Game hasil
   impor selalu disembunyikan sampai admin mencentang Dijual.
6. Pesanan selalu dicatat di game induk (`topup_root`), jadi riwayat dan Beli
   lagi tetap benar walau game digabung atau dipisah kemudian.

## 2a. Pack cadangan untuk varian Grup Game

Varian yang tampil di Grup Game (misalnya Free Fire, wilayah Vietnam) boleh
menjadi induk Gabung Pack. Pack lain dari game dan wilayah yang sama yang
tidak masuk grup ditempel ke varian itu lewat `topup_merge_apply` (CMS
Katalog, Gabung) supaya nominal yang hanya ada di pack lain ikut dijual dan
nominal yang sama punya stok cadangan. Aturan:

- Anggota wajib di luar grup. Varian grup lain tidak pernah ikut tergabung.
- Isian akun wajib sama (`topup_fields_sig`), jadi pack yang meminta Zone ID
  tidak ditempel ke pack tanpa Zone ID.
- Wilayah tidak diperiksa mesin. Pasangan dipilih admin per wilayah; pack
  tanpa keterangan wilayah tidak ditempel sebelum wilayahnya pasti.
- Gabung Pack otomatis (`planFamilies`) tetap melewati game dalam grup.
- Biaya: nol query tambahan. Toko tetap satu panggilan `topup_catalog()`,
  halaman game satu `topup_game()`; isinya saja yang bertambah nominal.
- Rollback: `supabase/topup-merge-grup-rollback.sql` mengembalikan penolakan
  induk dalam grup tanpa mengubah gabungan yang sudah ada.

## 2b. Bentuk label yang dikenali `matchKey`

Selain bentuk dasar (`86 Diamonds`, `Weekly Pass`, `$5 Cash`), `matchKey` juga
mengenali:

- **Nama game disingkat di depan tanda pisah** (gaya 3), misalnya
  `Mobile Legends - 51 + 5 Diamonds` di game `Mobile Legends Global`. Awalan
  dibuang hanya bila semua katanya ada di nama game dan awalan itu tanpa
  kurung atau angka, jadi `(Philippines)` atau `(First Top-Up Bonus)` tetap
  ikut kunci.
- **Dua satuan** (A4), misalnya `1980 Crystals + 360 Diamonds`. Kedua bagian
  disimpan berurutan dan tidak dijumlahkan (`2 GB + 1 GB` tidak sama dengan
  `3 GB`, karena kuotanya bisa berbeda jenis).
- **`denom_label` kosong dari Sancay** (produk e-wallet "DENOM GEDE"): kunci
  dihitung dari nama produk (`||`, bukan `??`).

- **Rincian bonus dalam kurung** (2026-12-23): `42 Diamond ( 39 + 3 Bonus )`
  sama dengan `42 Diamond`, hanya bila jumlah rinciannya cocok dengan angka di
  depannya (selisih paling banyak 1%, untuk salah ketik Sancay).
- **Nama game dan wilayah milik game sendiri** di depan, di ujung, atau dalam
  kurung (`Valorant 475 VP (Malaysia)`, `GAME FREE FIRE 5 Diamonds`), juga
  `(Instant)`. Wilayah lain tetap menjadi pembeda.
- **Voucher** (`voucherKey`): `Razer Gold PIN (US) - USD 1` sama dengan `1 USD`.
  Hanya bila ada tepat satu angka, satu mata uang, dan semua kata lain adalah
  kata merek atau wilayah game itu. Satu kata asing saja membuatnya dilewati.
- **Bonus top up pertama** (`firstTopUpKey`): dasar dan bonus ikut kunci
  (`first top-up:50+50`). `50+Bonus` (jumlah tidak tertulis) dan
  `500 + 500 Diamonds (First Recharge)` (tidak jelas dasar atau total) tidak ditebak.
- **Ejaan paket**: `x2` dan `2x`, `1 Week Tinder Plus` dan `Tinder Plus 1 Week`,
  `Wild Cores` dan `Cores`, serta daftar pendek `ALIAS`.

Kelompok yang labelnya cocok tetapi modalnya berbeda lebih dari 25% (misalnya
Google Play US 5 USD) belum tentu barang yang sama. Kelompok itu dikunci
terpisah dengan `match_override` berawalan `cek:`. Kosongkan kunci manualnya di
CMS bila sudah dipastikan sama, supaya nominalnya digabung.

Kunci yang tetap tidak yakin dibiarkan "Perlu ditinjau". Admin menyatukan
pasangan yang pasti sama lewat `match_override` (trigger menjalankan
`topup_dedupe`). Nama generik seperti `Package 1` atau wilayah berbeda
(CIS dan ROW) tidak disatukan.

**Setelah kode ini berubah, Edge Function `topup-admin`, `topup-webhook`,
`topup`, dan `topup-jobs` wajib dideploy ulang** dengan SHA merge terbaru.
Fungsi yang masih menunjuk SHA lama akan menghitung kunci dengan kode lama
pada sinkron berikutnya. Mengubah `match_key` saja tidak memicu trigger, jadi
setelah memperbaiki kunci lewat SQL jalankan `topup_dedupe(<induk>)` untuk
setiap induk yang terdampak.

## 3. Data

Semua perubahan di `supabase/topup.sql` (aditif, idempoten). Rollback khusus
fitur ini: `supabase/topup-katalog-rollback.sql` (melepas gabungan, membuang
tabel antrean dan katalog Sancay, menyisakan kolom baru tanpa makna).

| Objek | Isi |
|---|---|
| `topup_games.merge_into` | Induk Gabung Pack (FK ke slug, `on delete set null`) |
| `topup_games.from_price` | Cache harga Mulai per keluarga, diisi `topup_refresh_price` |
| `topup_games.store_tags`, `tags_locked`, `popular_rank` | Kategori toko (maks. 4), kunci admin, peringkat populer |
| `topup_products.match_key`, `match_ok`, `match_override` | Kunci nominal otomatis, yakin atau tidak, kunci manual admin |
| `topup_sancay_catalog` | Hasil pemindaian terakhir: satu baris per entri Sancay, plus `import_root` dan `import_error` |
| `topup_admin_jobs` | Antrean: `type`, `params` (maks. 4 KB), `status`, `result` (maks. 200 KB), `error`, `parent_id`, `root_id` |

`topup_dedupe(slug)` menghitung pemenang di seluruh keluarga. Kunci partisi:
`match_override`, lalu `match_key` bila yakin, lalu nama di dalam satu game.

## 4. Antrean tugas admin

```
CMS (JWT editor) ──INSERT──▶ topup_admin_jobs ──trigger──▶ pg_net POST
                                                            │ x-jobs-secret (Vault)
                                                            ▼
                                          Edge Function topup-jobs (verify_jwt off)
                                            claim ▶ runJob ▶ relay VPS ▶ RPC service_role
                                            ▶ enqueue langkah berikut ▶ finish
```

| Jenis | Isi | Batas per langkah |
|---|---|---|
| `catalog_scan` | Membaca daftar game Sancay pack satu per satu (`pack=all` = pack 1 sampai 20 kecuali pack 10), halaman demi halaman sampai `last_page`, menyimpan ke `topup_sancay_catalog` | 5 halaman, jeda 300 md |
| `import` | Mengimpor game dari pemindaian terakhir yang belum ada (atau daftar `slugs`), mengisi kategori dan peringkat | 8 game |
| `sync_all` | Sinkron modal, stok, dan nominal semua game (termasuk yang disembunyikan dan digabung) | 10 game |
| `auto_merge` | Menyusun keluarga (`planFamilies`) lalu `topup_merge_apply` | sekali jalan |
| `search`, `preview`, `add_game`, `sync` | Versi satu game dari aksi CMS | sekali jalan |

Pagar:

- Satu tugas besar (`catalog_scan`, `import`, `sync_all`, `auto_merge`)
  sekaligus, baik dari CMS maupun SQL langsung.
- 30 tugas per jam per admin; rem darurat 600 tugas per jam untuk seluruh
  antrean (tugas ke-601 langsung gagal dengan penjelasan).
- Langkah berikut tidak diantrekan bila tugas induk dibatalkan.
- Satu tugas diambil sekali (`topup_job_claim`); tugas macet bisa diulang
  dari CMS (antre > 2 menit, berjalan > 10 menit, atau gagal).
- Riwayat antrean lebih dari 30 hari dihapus saat tugas baru dibuat (tanpa
  cron).
- Tanpa pg_net atau rahasia Vault, tugas langsung gagal dengan pesan
  "Antrean belum disiapkan", bukan menunggu selamanya.

Claude **tidak** memasukkan tugas lewat SQL kecuali pemilik memintanya secara
tertulis di percakapan. Perintah seperti "Tambahkan semua game yang tersedia
di Sancay" dijalankan dengan:

```sql
insert into public.topup_admin_jobs (type, params) values ('catalog_scan', '{"pack":"all","then_import":true}');
```

## 5. Setup (pemilik)

1. Terapkan `supabase/topup.sql` lewat Supabase MCP `apply_migration`.
   Ekstensi `pg_net` dan `supabase_vault` harus aktif.
2. Buat rahasia acak minimal 32 karakter (sendiri, jangan ditempel di chat).
3. Simpan di Vault dengan nama `topup_jobs_secret`:
   `select vault.create_secret('<rahasia>', 'topup_jobs_secret');`
4. Simpan nilai yang sama sebagai secret Edge Function `TOPUP_JOBS_SECRET`.
5. Deploy Edge Function `topup-jobs` dengan **verify_jwt = false** (dipanggil
   pg_net, bukan browser; pengamannya rahasia di atas). Secret relay
   (`TOPUP_RELAY_URL`, `TOPUP_RELAY_SECRET`) sama dengan fungsi `topup`.
6. Deploy ulang `topup`, `topup-admin`, dan `topup-webhook` (memakai
   `topup_root`, keluarga, dan `merge_into`).
7. Di `/admin/topup/antrean`: **Pindai katalog Sancay**, periksa angkanya, lalu
   **Impor game populer** atau **Impor semua yang belum ada**. Gabung Pack
   otomatis berjalan di akhir impor.
8. Di `/admin/topup/katalog`: buka game, periksa nominal Perlu ditinjau,
   centang Dijual untuk game yang ingin dijual.

## 6. Perkiraan biaya

| Kegiatan | Biaya |
|---|---|
| Pembeli membuka toko | Tetap satu RPC `topup_catalog()`. Harga Mulai dibaca dari cache `from_price`, bukan dihitung per nominal. Ukuran respons naik sekitar 0,3 KB per game yang **Dijual** (sekitar 50 sampai 100 KB terkompresi bila 2000 game dijual). Game yang disembunyikan tidak ikut. Bila egress mulai berat, pindahkan daftar game ke build statis |
| Halaman game | Tetap satu RPC `topup_game(slug)`; produk dibaca dari keluarga (beberapa baris lebih banyak) |
| Pindai katalog | Sekitar 48 panggilan relay (±50 game per halaman) dan 10 langkah antrean; masing-masing satu upsert |
| Impor seluruh katalog | Satu panggilan relay per game (±2300) dan ±290 langkah antrean. Sekali jalan, bukan berkala |
| Sinkron seluruh katalog | Satu panggilan relay per game, 10 per langkah. Hanya saat diklik |
| CMS katalog | Satu RPC per halaman daftar (50 game) dan satu per game yang dibuka |
| CMS antrean | Tiga SELECT/RPC saat dibuka dan saat Muat ulang. Tanpa polling |
| Latar | **Tidak ada cron atau polling baru.** Tugas hanya berjalan karena INSERT |
| Edge Function | Satu pemanggilan per langkah antrean, berjalan di latar (`EdgeRuntime.waitUntil`) |

Kuota API Sancay: batas resmi tidak diumumkan. Jeda 300 md dan batas langkah
di atas menjaga laju di bawah ±3 permintaan per detik.

Sancay juga membatasi laju katalog dengan pesan "Catalogue processing is
temporarily busy. Retry after N seconds" (terlihat saat pemindaian pertama
di produksi, 2026-12-15). Pemindai dan importer mengenali pesan itu
(`busyWait` di `jobs.ts`): menunggu sesuai yang diminta (maks. 20 detik,
sampai 3 kali per permintaan), lalu bila masih sibuk melanjutkan di langkah
berikut dari halaman atau game yang sama, bukan gagal. Satu langkah berhenti
menunggu setelah sekitar 60 detik supaya jauh di bawah batas waktu Edge
Function. Game yang tertunda karena sibuk tidak ditandai gagal.

Sancay yang **lambat** diperlakukan sama (2026-12-15, pemindaian pertama gagal
dengan `Relay 504` dan `internal`): relay memutus permintaan katalog setelah 12
detik, Edge Function setelah 15 detik, dan tunnel bisa membalas 504. Status
500, 502, 503, 504 dan galat `internal`, `upstream_unreachable`,
`relay_unreachable` ditunggu 10 detik lalu dicoba lagi. Supaya Sancay yang mati
total tidak membuat antrean berputar terus, ada batas `MAX_STALLS` (8 langkah
berturut-turut tanpa kemajuan, `params.stall`): pemindaian lalu berhenti
dengan galat yang jelas, dan importer mencatat game yang macet itu gagal lalu
lanjut ke game berikutnya. Satu halaman atau game yang berhasil mengembalikan
hitungan ke nol.

**Pack 10 tidak dipindai (keputusan pemilik 2026-12-15).** Pemindaian pertama
`pack=all` ternyata berisi sekitar 1.308 halaman (±78 ribu judul), hampir
semuanya pack 10: kode game PC (Steam), DLC, software, dan akses gift card.
Itu bukan top up dan tidak dijual di Vanillate Store. Sejak itu "semua pack"
berarti pack 1 sampai 20 kecuali pack 10 (`SCAN_PACKS` dan `EXCLUDED_PACKS` di
`jobs.ts`), dipindai satu pack per rantai langkah (`params.packs` = pack yang
masih menunggu). Pack kosong selesai di halaman 1. Baris pack 10 yang terselip
tidak disimpan, dan permintaan `pack: "10"` ditolak tanpa memanggil Sancay.
Semua hasil impor tetap tersembunyi sampai pemilik memilih yang dijual.

Nomor pack yang tidak ada (mis. pack 3) tidak ditolak Sancay: filternya
diabaikan dan yang kembali seluruh katalog (1.308 halaman). Pemindai hanya
menyimpan baris yang pack-nya sama dengan yang diminta; halaman pertama yang
berisi tetapi tanpa satu pun baris pack itu berarti pack tidak ada, dan
pemindai langsung pindah ke pack berikutnya.

**Kategori Game Keys dan Software tidak dijual (keputusan pemilik 2026-12-16).**
Di pack lain pun Sancay menaruh kode lisensi dengan kategori `Game Keys` dan
`Software` (352 game dari impor 2026-12-15). Alasannya sama dengan pack 10.
Sejak keputusan ini (`EXCLUDED_CATEGORIES` dan `excludedCategory()` di
`jobs.ts`):

- pemindai membuang baris kategori itu, jadi impor berikutnya tidak menambahnya;
  halaman yang seluruhnya berisi kategori itu tidak membuat pack dianggap tidak ada;
- `sync_all` menyaring kategori itu di query (`or=(category.is.null,category.not.in.(...))`),
  hemat sekitar 352 panggilan Sancay setiap sinkron semua game;
- 352 game lama tidak dihapus (pesanan dan riwayat tetap utuh). Semuanya tetap
  tersembunyi (`active = false`) dan diberi `note` "Tidak dijual: kategori ...".
  Sinkron satu game dan Tambah game manual tetap bisa dipakai pemilik bila suatu
  saat berubah pikiran.

## 7. Kode dan tes

| Berkas | Isi |
|---|---|
| `supabase/functions/_shared/topup/catalog.ts` | `matchKey`, `familyKey`, `storeTags`, `POPULAR_ID`, `planFamilies`, `pickSources` (murni) |
| `supabase/functions/_shared/topup/jobs.ts` · `supabase/functions/topup-jobs/` | Pelaksana antrean (IO disuntik) dan Edge Function |
| `src/lib/topup/katalog-admin.ts` | Ringkasan tugas, rantai, status nominal untuk CMS |
| `src/pages/admin/topup/antrean.astro` · `katalog.astro` | Halaman CMS |
| `src/lib/topup/groups.ts` · `src/components/topup/StoreCatalog.astro` | Kategori, alias pencarian, tampilan bertahap di toko |
| `tests/topup-catalog.test.ts`, `topup-jobs.test.ts`, `topup-katalog-admin.test.ts`, `topup-groups.test.ts` | Pencocokan nominal, kategori, keluarga, antrean, CMS, toko |
| `supabase/tests/topup-katalog.test.sql` | Impor, Gabung Pack, pilihan stok dan modal, pesanan, CMS, antrean, idempoten, rollback |
