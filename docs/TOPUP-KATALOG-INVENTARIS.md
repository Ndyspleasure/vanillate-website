# Inventaris katalog Sancay Vault (audit 2026-12-15)

Dokumen ini mencatat isi katalog Sancay Vault yang **bisa dibuktikan** pada
tanggal audit, isi toko Vanillate Store sebelum fitur katalog besar, dan apa
yang belum terbukti. Rancangan teknisnya ada di `docs/TOPUP-KATALOG-BESAR.md`.

## 1. Sumber data dan batasnya

| Sumber | Yang didapat | Batas |
|---|---|---|
| Halaman publik `sancayvault.com` (daftar `GAMES` di beranda) | 2387 entri game: slug, nama, kategori, pack, status terkunci | Hanya pack **1** dan **7**. Pack lain (misalnya pack 16 yang sudah dipakai toko untuk Mobile Legends Indonesia) tidak tampil di daftar publik |
| Halaman publik `/harga-modal/<slug>` untuk setiap entri | Nama nominal, dua kolom modal (tier `protocol` dan `secret`), stok | **Tanpa ID produk Sancay.** ID produk hanya ada di API |
| API Sancay lewat relay VPS | Daftar game per halaman (`last_page`), produk dengan ID asli, `pack=all` | Kunci API hanya di VPS. Audit ini **tidak** memanggil API; angka API diambil oleh antrean setelah dipasang |
| Database toko (proyek CMS) | Isi toko sebelum fitur ini | SELECT saja |

Karena itu, angka di §2 adalah **batas bawah** katalog Sancay. Katalog yang
sebenarnya dihitung oleh tugas **Pindai katalog Sancay** (`catalog_scan`,
`pack=all`, membaca sampai `last_page`) di `/admin/topup/antrean`. Hasilnya
tampil di kotak Sancay halaman itu. Dokumen ini **tidak** menyatakan katalog
lengkap 100%.

## 2. Katalog Sancay yang terbaca (publik, pack 1 dan 7)

| Ukuran | Jumlah |
|---|---|
| Entri game | **2387** (pack 1: 850, pack 7: 1537) |
| Kategori Sancay | Game 819, Layanan Lainnya 1568 |
| Entri terkunci di Sancay (tidak bisa dibeli) | **61** (Genshin Impact 21, Zenless Zone Zero 13, Honkai: Star Rail 12, Honkai Impact 3rd dan lainnya) |
| Entri dengan daftar nominal | 2326 |
| Nominal | **21.222** (15.832 ada stok) |
| Entri yang semua nominalnya habis | 475 |
| Nominal yang namanya terbaca pasti (`matchKey` yakin) | 20.351 (95,9%) |
| Nominal kembar di dalam satu entri | 87 |
| Keluarga game (judul + region sama) | 2018 |
| Keluarga dengan lebih dari satu pack | **338** (707 entri) |
| Kunci nominal di keluarga multi pack | 4195 |
| Kunci yang tidak ada di semua pack keluarganya (celah yang diisi Gabung Pack) | 2268 |
| Kunci yang sumber termurahnya bukan pack pertama | 845 |

Kolom modal `protocol` dan `secret` selalu memilih sumber yang sama di 1946 dari
1946 perbandingan, jadi pilihan Gabung Pack tidak bergantung pada tier akun.

Perkiraan kategori toko (`storeTags`): Game Mobile 745, Voucher & Gift Card 753,
Game PC 407, Lainnya 264, Aplikasi & Hiburan 181, Konsol 168, RPG & Gacha 134
(satu game bisa punya beberapa kategori).

### Contoh: Mobile Legends Indonesia

| Entri | Pack | Nominal |
|---|---|---|
| Mobile Legends (Indonesia) | 1 | 32 |
| Mobile Legends (Indonesia) | 7 | 23 |
| Mobile Legends (Indonesia) (Q) | 1 | 16 |
| `mobile-legends-pack16` (sudah di toko) | 16 | 422 (lewat API) |

Pack 1 dan 7 bersama menghasilkan 37 kunci nominal: 18 ada di dua pack, 14
hanya di pack 1, 5 hanya di pack 7. Untuk 18 nominal yang sama, pack 1 lebih
murah di semua 18. Entri "(Q)" sengaja tidak digabung otomatis karena
penandanya tidak dikenal (lihat §5).

## 3. Game populer Indonesia

Daftar 30 game di `POPULAR_ID` (`supabase/functions/_shared/topup/catalog.ts`)
disusun dari:

- Industry.co.id, game mobile trending di Indonesia (September 2026):
  https://www.industry.co.id/read/155923/5-game-mobile-yang-lagi-trending-di-indonesia-september-2026
- 42matters, top grossing dan most popular di Indonesia:
  https://42matters.com/top-grossing-mobile-games-indonesia,
  https://42matters.com/most-popular-mobile-games-indonesia
- mobilegamer.biz, unduhan teratas 2026:
  https://mobilegamer.biz/2026s-top-10-mobile-game-downloads-so-far-free-fire-max-block-blast-roblox-arrows-more/
- Databoks, unduhan game mobile Indonesia:
  https://databoks.katadata.co.id/en/technology-telecommunications/statistics/698157776a5d2/total-downloads-mobile-games-on-ios-and-google-play-in-indonesia-declined-in-2025
- e27, pertumbuhan game shooter Indonesia:
  https://e27.co/shooter-games-explode-in-indonesia-with-50-per-cent-revenue-surge-20250702/

Urutannya adalah penilaian kami dari sumber itu, bukan data penjualan toko.

| # | Game | Entri Sancay (semua region) | Pack | Nominal | Status di Sancay | Di toko sebelum fitur ini |
|---|---|---|---|---|---|---|
| 1 | Mobile Legends | 23 | 1, 7 (+16 lewat API) | 746 | tersedia | ML ID pack 16, ML PH (disembunyikan) |
| 2 | Free Fire | 26 | 1, 7 | 383 | tersedia | FF ID, BR, PH (disembunyikan) |
| 3 | PUBG Mobile | 6 | 1 | 59 | tersedia | belum |
| 4 | Roblox | 4 | 7 | 17 | tersedia | belum |
| 5 | Honor of Kings | 2 | 1, 7 | 26 | tersedia | belum |
| 6 | Genshin Impact | 21 | 1, 7 | 0 | **terkunci** | tidak bisa |
| 7 | Valorant | 13 | 1, 7 | 84 | tersedia | belum |
| 8 | EA Sports FC Mobile | 7 | 1 | 91 | tersedia | belum |
| 9 | eFootball | 0 | | 0 | **tidak terlihat** di pack publik | belum |
| 10 | Call of Duty Mobile | 8 | 1, 7 | 74 | tersedia | belum |
| 11 | Higgs Domino | 1 | 1 | 6 | tersedia | belum |
| 12 | Honkai: Star Rail | 12 | 1, 7 | 0 | **terkunci** | tidak bisa |
| 13 | Brawl Stars | 1 | 1 | 5 | tersedia | belum |
| 14 | Clash of Clans | 1 | 1 | 5 | tersedia | belum |
| 15 | Last War | 0 | | 0 | **tidak terlihat** di pack publik | belum |
| 16 | Whiteout Survival | 2 | 1, 7 | 18 | tersedia | belum |
| 17 | Zenless Zone Zero | 13 | 1, 7 | 0 | **terkunci** | tidak bisa |
| 18 | Wuthering Waves | 2 | 1, 7 | 14 | tersedia | belum |
| 19 | League of Legends | 26 | 1, 7 | 163 | tersedia | belum |
| 20 | Point Blank | 2 | 1, 7 | 14 | tersedia | belum |
| 21 | Steam Wallet | 2 | 7 | 2 | tersedia | belum |
| 22 | Google Play | 42 | 1, 7 | 268 | tersedia | belum |
| 23 | Magic Chess | 7 | 1, 7 | 154 | tersedia | belum |
| 24 | Blood Strike | 4 | 1, 7 | 92 | tersedia | belum |
| 25 | Delta Force | 2 | 1, 7 | 31 | tersedia | belum |
| 26 | Ragnarok M | 4 | 1, 7 | 59 | tersedia | belum |
| 27 | Clash Royale | 1 | 1 | 6 | tersedia | belum |
| 28 | Candy Crush Saga | 0 | | 0 | **tidak terlihat** di pack publik | belum |
| 29 | 8 Ball Pool | 5 | 1, 7 | 65 | tersedia | belum |
| 30 | Arena Breakout | 2 | 1, 7 | 27 | tersedia | belum |

Ringkas: 24 dari 30 tersedia di pack publik, 3 terkunci di Sancay (HoYoverse),
3 tidak terlihat di pack publik (eFootball, Last War, Candy Crush Saga). Tiga
yang tidak terlihat perlu dicek lewat pemindaian `pack=all`; bila tetap tidak
ada, Sancay memang tidak menjualnya.

## 4. Isi toko sebelum dan sesudah

| | Sebelum (2026-12-15, sebelum PR ini) | Sesudah dipasang |
|---|---|---|
| Toko | Ditutup | Tidak berubah (antrean tidak pernah membuka toko) |
| Game | 5, semua disembunyikan: ML PH (pack 1, 24 nominal), ML ID `mobile-legends-pack16` (pack 16, 422 nominal, 15 kembar), FF BR/PH/ID (pack 1; 7, 8, 20 nominal; Grup "Free Fire") | Hasil Pindai lalu impor semua: setiap entri yang tidak terkunci, disembunyikan sampai admin mencentang Dijual |
| Nominal | 481 | Perkiraan batas bawah dari data publik: 21.222 nominal di 2326 entri, ditambah pack di luar 1 dan 7 |
| Pencocokan antar pack | Hanya nama persis di satu game | Kunci nominal (`matchKey`) di seluruh keluarga Gabung Pack |

Angka "sesudah" yang pasti hanya bisa dibaca setelah antrean berjalan di
produksi (kotak Toko dan Sancay di `/admin/topup/antrean`). Jangan menulis
angka itu di sini sebelum ada hasil pemindaian.

## 5. Yang tidak diimpor atau tidak digabung, dan alasannya

| Kelompok | Jumlah (data publik) | Alasan |
|---|---|---|
| Entri terkunci di Sancay | 61 | Sancay tidak menjualnya; `topup_import_next` melewatinya |
| Entri tanpa nominal di halaman publik | 61 (sama dengan yang terkunci) | Tidak ada yang bisa dijual |
| Nominal yang namanya tidak terbaca pasti | 871 (4,1%) | Diimpor dan bisa dijual, tetapi **tidak pernah** dicocokkan dengan pack lain. Tampil sebagai Perlu ditinjau di CMS. Admin bisa memberi kunci manual |
| Keluarga dengan penanda tidak dikenal (misalnya "(Q)", "(Exclusive)", "(Special)", "(Promo)") | tidak dihitung | Dianggap game berbeda. Tidak digabung otomatis karena bisa berisi produk berbeda (stok terbatas, syarat khusus) |
| Game yang isian akunnya berbeda | ditentukan saat Gabung Pack | Pesanan butuh isian yang sama, jadi tidak digabung |
| Game di Grup Game | ditentukan saat Gabung Pack | Grup sudah menyatukan versi berbeda; Gabung Pack hanya untuk pack berbeda dari versi yang sama |
| Impor yang gagal | dilihat di Antrean | Alasan per game (misalnya `HTTP 404`) disimpan di `topup_sancay_catalog.import_error` dan tampil di kotak Belum di toko. Rantai yang sama tidak mencoba ulang; pindai berikutnya mencoba lagi |

## 6. Mengulang audit

Data audit publik ini dibuat sekali. Audit berikutnya tidak perlu mengulang
crawl publik: jalankan **Pindai katalog Sancay** di `/admin/topup/antrean`, lalu
baca kotak cakupan. Angka di sana memakai API (termasuk pack di luar 1 dan 7)
dan ID produk asli.
