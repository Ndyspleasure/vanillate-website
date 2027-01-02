# Top Up Game (vanillate.id/topup)

Toko top up game yang terhubung ke distributor **SANCAY VAULT** (tier Secret,
`https://api.sancayvault.com/api/vsecret`) dengan pembayaran **Duitku**, **Midtrans**, **DOKU**, dan **iPaymu** (gateway termurah per metode, `docs/TOPUP-PEMBAYARAN.md`)
(QRIS, VA, e-wallet). Bawaan **mati** (`topup_settings.enabled = false`) sampai
pemilik menyalakannya di `/admin/topup/katalog`.

## 1. Arsitektur

```
Pembeli (browser, anon key)
   │  RPC publik topup_catalog / topup_game
   │  Edge Function `topup` (methods, nickname, voucher, checkout, status, find)
   ▼
Supabase CMS (lvfwopnvvqncopvathop)
   │  tabel topup_* (RLS), fungsi service_role
   │  Edge Function `topup-webhook` (callback Duitku + petunjuk Sancay)
   │  Edge Function `topup-admin` (aksi CMS, peran dicek dari admin_users)
   │
   │  HTTPS + HMAC (X-Relay-Ts, X-Relay-Nonce, X-Relay-Sig), lewat Cloudflare Tunnel
   ▼
Relay di VPS bot (PM2 "vanillate topup", 127.0.0.1:8790)
   │  satu-satunya pemegang SANCAY_API_KEY, IP VPS di whitelist Sancay
   ▼
Sancay Vault API
```

Alasan relay: Sancay membatasi API key per IP (whitelist). Edge Function tidak
punya IP tetap, VPS punya. Dengan relay, **API key Sancay tidak pernah ada di
Supabase maupun website**, dan relay hanya meneruskan rute yang diizinkan
(allowlist), dengan batas nominal per pesanan dan per hari. Kode relay ada di
repo bot: `topup/relay/` dan `docs/topup-relay.md`.

## 2. Alur pesanan

1. Pembeli memilih game dan nominal, mengisi ID akun (cek nickname lewat relay
   bila game mendukung), memilih metode bayar, mengisi email atau WA.
2. `checkout`: `topup_order_create` menghitung harga dari database (bukan dari
   browser), mengklaim voucher secara atomik, lalu Edge Function meminta
   pembayaran ke Duitku (`/v2/inquiry`). Gagal di Duitku = pesanan dibatalkan
   dan voucher dilepas.
3. Duitku memanggil `topup-webhook` (form-urlencoded). Tanda tangan dicek, lalu
   status **dicek ulang** ke Duitku (`transactionStatus`) sebelum
   `topup_order_mark_paid`.
4. Pesanan lunas dikirim ke Sancay lewat relay: `POST /order` dengan
   `ref_id = invoice` (kunci idempoten) dan `max_price = modal saat checkout`
   (Sancay menolak 409 bila harga naik, saldo tidak terpotong, margin aman).
5. Status akhir datang dari petunjuk webhook Sancay (`order.update`) atau dari
   cek malas saat pembeli membuka halaman invoice. Webhook Sancay **tidak
   dipercaya isinya** (tanda tangannya memakai API key yang sengaja tidak kita
   simpan); ia hanya memicu cek ulang lewat relay.
6. Pesanan akhir memicu notifikasi: Discord (webhook staff) dan email pembeli (gagal kirim dikabarkan ke Discord)
   berisi tautan invoice.

Status: `unpaid → paid → processing → success | failed`, plus `expired`
(belum dibayar lewat batas waktu) dan `refunded` (dana dikembalikan, hanya
dari `failed`: pembeli memilih saldo, atau owner menandai transfer selesai).
Status akhir tidak pernah ditimpa. Saldo pembeli (store credit) dan pilihan
pengembalian dana: `docs/TOPUP-SALDO.md`.

Kegagalan sementara (saldo Sancay habis, Sancay tidak terjangkau) membuat
pesanan tetap `paid` dan dicoba lagi (maks. 20 kali, jeda kunci 30 detik);
admin diberi tahu di Discord. Admin bisa menekan **Coba kirim lagi** atau
**Cek status** di `/admin/topup`.

## 3. Halaman

| Halaman | Isi |
|---|---|
| `/` (beranda) | Katalog game (RPC `topup_catalog`, komponen `src/components/topup/StoreCatalog.astro`). `/topup` sejak 2026-12-14 hanya pengalihan ke beranda (`docs/BERANDA-TOKO.md`) |
| `/topup/ketentuan` | Syarat dan Ketentuan toko (terpisah dari `/terms` bot). FAQ, refund, dan kontak di `/topup/faq`, `/topup/refund`, `/topup/kontak` (`docs/BERANDA-TOKO.md` §4a) |
| `/topup/beli/?g=<slug>` | Form beli (RPC `topup_game`). **Pilih ID tersimpan** (keputusan pemilik 2026-12-25): maksimal 3 ID akun terakhir per game dan region dari pesanan di perangkat itu (`localStorage` `vanillate-id-akun`, `src/lib/topup/id-akun.ts`), tombol di bawah kolom ID membuka panel daftar, tidak terisi otomatis, bisa dihapus. Tombol tersembunyi bila belum ada ID. Disimpan setelah pesanan dibuat. Tanpa query |
| `/topup/invoice/?id=<invoice>&k=<kunci>` | Status pesanan. Memeriksa ulang tiap 10 detik hanya saat belum final dan tab terlihat, maks. 30 menit |
| `/topup/riwayat` | Cari pesanan (invoice + email/WA) atau riwayat akun Google (`topup_my_orders`). Tombol **Beli lagi** muncul bila toko buka, game aktif, dan nominal yang sama masih dijual (`buy_again`); game, nominal, dan ID akun dibawa ke `/topup/beli` lewat `sessionStorage` (bukan URL). Bila tidak, tombol **Cari produk serupa**: game masih aktif ke `/topup/beli/?g=` (nominal lain), game tutup ke katalog kategori yang sama (`/?kat=`). Tanpa query tambahan |
| `/support#lapor-pesanan` | **Lapor pesanan lewat WhatsApp** (keputusan pemilik 2026-12-14: masalah top up langsung ke WhatsApp, tanpa email). Pembeli memilih pesanan (dari `localStorage` `topup:<invoice>` perangkat ini, riwayat akun Google lewat `topup_my_orders`, atau ketik nomor invoice), memilih masalah, menulis catatan, lalu wa.me terbuka dengan pesan berisi invoice, game, produk, ID akun, status, waktu, dan total. **Kunci akses dan alamat halaman admin tidak pernah ikut** (keputusan pemilik 2026-12-14); admin mencari nomor invoice di `/admin/topup`. Halaman invoice menautkan `?invoice=` dan menyimpan kuncinya di perangkat supaya pesanan muncul di daftar. Logika `src/lib/topup/report.ts` (tes `tests/topup-report.test.ts`), komponen `src/components/topup/StoreOrderReport.astro` |
| `/admin/topup` | Pesanan, ringkasan hari ini, saldo Sancay, cek, kirim ulang, refund. Kolom cari mencocokkan invoice atau ID akun persis, atau sebagian catatan owner (misalnya nomor pesanan marketplace, `saringPesanan`), satu SELECT saat dimuat. `?q=` mengisi kolom cari (hanya untuk admin, tidak ditautkan dari halaman publik) |
| `/admin/topup/manual` | **Order Manual** (khusus owner): order untuk pembeli yang membayar langsung, tanpa payment gateway (§3j) |
| `/admin/topup/katalog` | Pengaturan toko, sinkron katalog, lihat nominal lalu tambah game dari Sancay (saring per **Pack** dan **Kategori**, tombol **Muat lagi** untuk halaman berikutnya, saringan hasil di browser: sembunyikan yang sudah di toko, urutkan, batas harga mulai), harga per game/produk |

**Pencarian katalog Sancay (CMS).** Kata kunci, pack, kategori, dan halaman
diteruskan apa adanya ke `GET /products` Sancay lewat relay (`searchOptions()`
dan `sancaySearchPath()` di `logic.ts`); pencocokan kata kunci terjadi di
Sancay. Dari tiap hasil hanya diambil `slug`, `name`, `category`, `image`,
`from_price`, `denom_count`, dan pack (`searchGames()`). Pilihan kategori
disusun dari kategori game di toko dan hasil pencarian sebelumnya. Bila Sancay
mengembalikan hasil kosong untuk suatu kategori (nilainya tidak dikenali),
Edge Function meminta sekali lagi tanpa kategori lalu menyaring sendiri dan
membalas `category_local: true`, sehingga halaman berikutnya langsung memakai
cara itu. Saringan "sudah di toko", urutan, dan batas harga hanya atas hasil
yang sudah termuat (`src/lib/topup/katalog-search.ts`), nol permintaan
tambahan.

**Lihat nominal sebelum menambah (CMS).** Setiap hasil pencarian punya tombol
**Lihat nominal** (aksi `preview_game` Edge Function `topup-admin`, peran
editor). Jendela pratinjau menampilkan nama, pack, kategori, isian akun, dan
semua nominal dari termurah: nama nominal, modal, perkiraan harga jual dengan
markup saat ini, dan stok. Tombol **Tambah ke toko** di jendela itu sama dengan
tombol Tambah. Pratinjau **tidak menulis apa pun** ke database (`previewGame()`
di `logic.ts`, `previewSancayGame()` di `service.ts`, dites di
`tests/topup-logic.test.ts` dan `tests/topup-service.test.ts`). Biaya: satu
panggilan relay `GET /products/<slug>` (sama dengan Sinkron) dan dua SELECT
markup per klik, hasilnya disimpan di memori halaman sehingga membuka game yang
sama lagi tidak memanggil relay.

**Pack Sancay.** Satu game bisa muncul beberapa kali di katalog Sancay karena
berasal dari penyedia berbeda yang disebut *Pack* (contoh dari support Sancay:
Pack 1 biasanya termurah untuk Mobile Legends, Pack 11 produk resmi dari
pengembang). Pencarian CMS bisa disaring per pack (parameter `pack` relay), tiap
hasil diberi label pack, dan pack ikut tersimpan di kolom `topup_games.sancay_pack`
saat game ditambahkan (`packOf()` di `logic.ts`: hanya angka 1 sampai 3 digit;
bila respons Sancay menyebutkan pack sendiri, nilai itu yang dipakai). Sinkron
tanpa info pack tidak menghapus pack yang tersimpan. Kolom ini **hanya untuk
CMS**: tabel `topup_games` tidak bisa dibaca anon dan `topup_catalog()` /
`topup_game()` tidak menyertakannya (dites di `supabase/tests/topup.test.sql`).
Biaya: satu kolom, tanpa query tambahan.
| `/admin/topup/grup` | Grup Game: satukan beberapa game menjadi satu kartu di toko (§3b) |
| `/admin/topup/voucher` | Voucher (langsung lewat RLS, editor), batas total dan per pembeli, statistik `topup_voucher_stats()` (§3a) |
| `/admin/topup/banner`, `/admin/topup/flashsale` | Banner beranda dan Flash Sale (`docs/TOPUP-PROMO.md`) |
| `/admin/topup/laporan` | Laporan agregat `topup_report` |

Harga jual = `modal + markup% + markup tetap`, dibulatkan ke atas ke
kelipatan `round_to`, tidak pernah di bawah modal. Game dan produk bisa punya
override. Potongan voucher dan harga flash sale tidak pernah membuat harga di
bawah modal.

### 3a. Voucher: batas dan statistik

- **Batas total** (`topup_vouchers.quota`): jumlah pesanan semua pembeli.
  `used` naik saat checkout dan turun lagi bila pesanan batal sebelum dibayar.
- **Batas per pembeli** (`topup_vouchers.per_user_limit`, kosong = tanpa
  batas): diperiksa di `topup_order_create` setelah baris voucher terkunci,
  jadi dua checkout bersamaan dari pembeli yang sama tidak bisa lolos berdua.
  Pembeli dianggap sama bila **salah satu** cocok: akun login (`user_id`),
  email, atau ID game (game + target + zone). Pesanan yang batal sebelum
  dibayar tidak dihitung. Pratinjau voucher di halaman beli tidak tahu siapa
  pembelinya, jadi penolakan batas per pembeli baru muncul saat checkout.
- **Deskripsi dan Detail voucher** (`topup_vouchers.description`, maks. 300
  karakter, diisi di CMS): setelah pembeli menekan Pakai di halaman beli, aksi
  `voucher` Edge Function `topup` ikut mengirim `info` (kode, manfaat, deskripsi,
  dan syarat yang disusun `voucherInfo()` di `logic.ts`: minimal belanja, game,
  batas per pembeli, masa berlaku). Tampil di lipatan **Detail voucher**, juga
  saat voucher tidak cocok supaya pembeli tahu syaratnya. Kode yang tidak ada
  atau mati tidak mendapat detail. Kuota dan jumlah terpakai tidak dikirim.
  Teks dimasukkan dengan `textContent`. Biaya: nol query tambahan kecuali satu
  baca nama game untuk voucher khusus game, hanya saat tombol Pakai ditekan.
  Kolom `note` tetap catatan internal dan tidak ditampilkan.
- **Statistik** (`topup_voucher_stats()`, admin CMS termasuk viewer): agregat
  per kode, yaitu berhasil, menunggu, gagal setelah bayar, batal sebelum bayar,
  perkiraan jumlah pembeli, total potongan, dan omzet pesanan berhasil. Tanpa email,
  ID game, atau invoice. Halaman menjumlahkannya per jenis (persen, nominal).
  Perkiraan pembeli memakai satu kunci per pesanan (akun, lalu email, lalu ID
  game), jadi pembeli yang memakai kunci berbeda (tamu lalu login, atau email
  berbeda dengan ID game yang sama) terhitung lebih dari sekali: angkanya batas
  atas. Hitungan pasti butuh pencocokan transitif yang mahal untuk query
  agregat; batas per pembeli saat checkout tidak terpengaruh.
  Biaya: satu query agregat saat halaman dibuka (indeks parsial
  `topup_orders_voucher_idx`), tanpa polling. Hitungan per pembeli saat
  checkout juga memakai indeks itu dan hanya berjalan untuk voucher yang
  punya batas per pembeli.

### 3b. Grup game (satu kartu untuk beberapa game)

Katalog Sancay memecah satu game menjadi banyak produk (Free Fire Indonesia,
Free Fire Brazil, Free Fire Malaysia, ...), jadi beranda toko cepat penuh.
Admin bisa menyatukannya menjadi **satu kartu** di halaman tersendiri
**`/admin/topup/grup`** (menu Top Up › Grup Game, sejak 2026-12-15 dipisah dari
Katalog atas permintaan pemilik supaya tidak tercampur dengan harga dan markup;
Katalog hanya menampilkan lencana grup dan tautan ke halaman ini):

- **Buat grup baru**: isi nama grup, centang minimal dua game yang belum punya
  grup, periksa label pilihan. Label disarankan otomatis dari nama game
  (`saranLabel()`: `Garena Free Fire (ID)` jadi `Indonesia`, `(BR)` jadi
  `Brazil`, `(PH)` jadi `Filipina`).
- **Grup yang ada**: ganti nama grup (semua varian ikut), ubah label, centang
  Dijual, naik turunkan urutan pilihan (`pindahVarian()`, penomoran mulai dari
  Urutan terkecil grup supaya posisi kartu di toko tidak bergeser), tambah atau
  keluarkan game, bubarkan grup. Peringatan tampil bila belum ada varian yang
  Dijual (kartu tidak tampil) atau baru satu (tombol pilihan region belum muncul).
- Biaya halaman: satu SELECT `topup_games` saat dibuka, satu UPDATE per
  perubahan lewat RLS (kolom yang memang sudah boleh diubah editor), tanpa
  polling dan tanpa perubahan skema. Logika murni di `src/lib/topup/groups.ts`
  (`susunGrup`, `saranLabel`, `pindahVarian`), tes `tests/topup-groups.test.ts`.

Kolom yang dipakai:

- **Grup (nama kartu di toko)** (`topup_games.group_name`, maks. 60 karakter):
  game dengan nama grup sama masuk satu kartu. Huruf besar kecil dan spasi di
  ujung tidak dibedakan. Kolom ini menawarkan nama grup yang sudah ada.
- **Label varian** (`topup_games.variant_label`, maks. 40 karakter): teks tombol
  pilihan di halaman beli, misalnya `Indonesia`, `Brazil`. Kosong = nama game.
- **Urutan** varian dan posisi kartu mengikuti kolom Urutan yang sudah ada.

Perilaku untuk pembeli:

- Beranda (`StoreCatalog.astro` + `src/lib/topup/groups.ts`): satu kartu per
  grup dengan nama grup, gambar varian pertama yang punya gambar, harga
  "Mulai" termurah dari semua varian, label "N pilihan", dan tanda Populer bila
  salah satu varian populer. Kartu membuka varian pertama yang masih ada
  stoknya. Pencarian cocok dengan nama grup, nama varian, dan label varian.
  Kategori kartu = gabungan kategori variannya.
- Halaman beli: judul memakai nama grup, lalu tombol **Pilih region atau
  versi** berisi varian aktif (RPC `topup_game` mengirim `group` dan
  `variants`). Hanya nominal satu region yang tampil. Sejak 2026-12-16 pindah
  varian terjadi di halaman yang sama tanpa muat ulang: `topup_game` varian itu
  dimuat sekali saat tombolnya diklik lalu disimpan di memori, daftar nominal
  berganti dengan satu gerak pudar 160 ms (mati bila `prefers-reduced-motion`),
  dan `?g=` di alamat ikut berganti. ID akun dan Server yang sudah diketik
  tetap, nominal yang sudah dipilih dilepas. Bila varian gagal dimuat, tombol
  membuka halaman varian itu. (Pemilik sempat mencoba semua region tampil
  sekaligus di PR #228, dibatalkan karena Mobile Legends 9 region = 1.229
  nominal dan sekitar 252 kB per buka halaman.)
- **Konfirmasi sebelum bayar**: tombol Bayar sekarang membuka pop up Periksa
  pesananmu (`<dialog>`) berisi game, region (bila grup), nominal, isian akun,
  nama akun (bila sudah dicek), pembayaran, dan total. Tagihan baru dibuat
  setelah pembeli menekan Bayar sekarang di pop up. Nol query tambahan.
- Pesanan, invoice, riwayat, voucher, dan flash sale tetap per game (nama
  game lengkap, misalnya "Free Fire Brazil"), jadi tidak ada yang berubah di
  alur pesanan.

Biaya: dua kolom teks. `topup_catalog()` ikut mengirim `group` dan `variant`
per game (tanpa query tambahan), `topup_game()` menambah satu subquery kecil
atas `topup_games` hanya bila game itu masuk grup. Penggabungan kartu terjadi di
browser. Tes: `supabase/tests/topup.test.sql` (LULUS: grup game, editor
mengatur grup game) dan `tests/topup-groups.test.ts`.

### 3c. Nominal kembar disembunyikan otomatis

Katalog Sancay kadang punya dua kode untuk nominal yang sama persis dengan
modal berbeda (ditemukan 2026-12-15: 15 pasang di Mobile Legends Pack 16,
contoh "MOBILE LEGENDS 12 Diamond" modal 3.859 dan 3.910). Sejak itu sistem
memilih sendiri (keputusan pemilik 2026-12-15):

- **Kunci kembar** = nama nominal (`denom_label`, atau `name`) tanpa beda huruf
  besar kecil dan spasi berlebih, di dalam satu game. Nama yang hanya mirip
  (4776 dan 4784 Diamond) bukan kembar.
- **Yang dijual**: di antara nominal yang Dijual admin dan masih ada di Sancay,
  yang ada stoknya dulu, lalu modal termurah, lalu id terkecil. Sisanya diberi
  `topup_products.dup_of` (id kembaran yang dijual) dan tidak tampil, tidak
  bisa dipesan, dan tidak ikut harga "Mulai", flash sale, atau Beli lagi.
- **Pilihan admin tidak disentuh.** `dup_of` terpisah dari `active`. Nominal
  yang dimatikan admin tidak ikut bersaing, jadi mematikan yang termurah
  membuat kembaran berikutnya tampil. Untuk sengaja menjual yang lebih mahal,
  matikan yang lebih murah.
- **Dihitung ulang** oleh `topup_dedupe(slug)` di akhir `topup_sync_apply`,
  setelah `topup_price_apply` (webhook harga), dan lewat trigger saat admin
  mengubah Dijual. Satu UPDATE per game yang hanya menulis baris yang berubah.
- CMS Katalog menandai baris "Kembar, disembunyikan otomatis" dan jumlahnya di
  ringkasan game.

Biaya: satu kolom, nol query tambahan di halaman publik (hanya syarat
`dup_of is null` pada query yang sudah ada). Tes: `supabase/tests/topup.test.sql`
(LULUS: nominal kembar).

**Sejak katalog besar (`docs/TOPUP-KATALOG-BESAR.md`)** pencocokan berlaku di
seluruh keluarga Gabung Pack (game induk dan pack yang digabung ke sana), dan
kuncinya bertingkat: kunci manual admin (`match_override`), lalu kunci nominal
otomatis bila namanya terbaca pasti (`match_key`, misalnya `diamond:86`), lalu
nama seperti di atas di dalam satu game. Nominal yang namanya tidak terbaca
pasti tidak pernah dicocokkan dengan pack lain.

### 3d. Nominal mengikuti saldo Sancay Vault

Pesanan yang modalnya melebihi saldo Vault tidak bisa dikirim (Sancay menjawab
`INSUFFICIENT_BALANCE`). Dulu itu baru ketahuan setelah pembeli membayar. Sekarang:

1. **Checkout** membaca saldo lewat relay `GET /balance` tepat sebelum
   `topup_order_create`, lalu meneruskannya sebagai `vault_balance`. Database
   menolak nominal dengan `cost > vault_balance` sebelum voucher, saldo pembeli,
   atau tagihan dipakai (`vault_short: true`), dan Discord diberi tahu sekali per
   penolakan. Relay tidak terjangkau = tanpa angka, pesanan tetap jalan dan
   pengiriman dicoba ulang otomatis seperti biasa.
2. **Katalog**: saldo terakhir disimpan di `topup_settings.vault_balance`
   (`vault_balance_at`). `topup_game()` menandai nominal yang modalnya melebihi
   saldo sebagai stok habis, hanya bila saldo dibaca maks. 30 menit lalu. Saldo
   diperbarui saat checkout dan saat admin membuka `/admin/topup`. Setelah mengisi
   saldo Vault, buka `/admin/topup` sekali supaya nominal langsung terbuka lagi
   (tanpa itu terbuka sendiri paling lambat 30 menit kemudian).

Batas: pesanan lunas yang belum terkirim tidak dikurangkan dari saldo, jadi dua
pesanan bersamaan masih bisa melebihi saldo; yang kedua menunggu saldo diisi dan
dikirim ulang otomatis. Biaya: satu panggilan relay per checkout (nol query
tambahan), satu UPDATE baris `topup_settings` per checkout, katalog tanpa query
tambahan. Tes: `tests/topup-service.test.ts`, `supabase/tests/topup.test.sql`
(LULUS: saldo Vault).

### 3e. Harga terbaru sebelum tagihan

Sancay menolak pesanan bila harganya di atas `max_price` (modal saat checkout).
Kalau modal di database basi, pembeli baru tahu setelah membayar
(`PRICE_LIMIT_EXCEEDED`, kejadian 2026-12-23). Karena itu:

- **Checkout** (`ensureFreshPrice`): bila produk terakhir disinkronkan lebih dari
  1 menit lalu, game itu disinkronkan dulu, baru pesanan dibuat. Harga jual
  berubah = ditolak lewat `expect_price` tanpa tagihan, dan halaman beli memuat
  ulang harganya. Sancay tidak terjangkau = harga berumur di bawah 10 menit
  tetap dipakai, yang lebih lama ditolak sebelum ditagih.
- **Webhook Sancay** (`priceHint`): kabar `price.update`, `product.new`, dan
  `stock.update` menyinkron game yang disebut. Jeda dihitung per game, dengan
  jatah seluruh toko karena isi webhook tidak bisa diverifikasi.
- **Sinkron semua** di `/admin/topup/katalog` memakai antrean `sync_all` dengan
  `only_active` (game dijual dan anggota Gabung Pack). Sancay sibuk = ditunggu
  dan diulang, bukan langsung gagal.
- Sisa celah: harga naik di antara tagihan dibuat dan dibayar. `max_price` tetap
  modal saat checkout, jadi toko tidak rugi dan dana pembeli dikembalikan.

### 3f. Invoice resmi (cetak atau PDF)

`src/lib/topup/invoice.ts` membuat dokumen A4 untuk pesanan yang sudah dibayar,
dibuka dari CMS (`/admin/topup` › Detail › **Invoice toko**) dan dari
halaman invoice pembeli. PDF dibuat lewat dialog cetak browser, dari data yang
sudah dimuat: tanpa query, penyimpanan, atau pustaka tambahan. Modal, laba, nama
distributor, dan nama gateway tidak pernah masuk dokumen (dites), email pembeli
disamarkan. Nama akun dari distributor datang di kolom SN (`IGN: Nama`) dan
dipisah oleh `akunDanSn`.

**Bukti kirim tanpa nama toko** (`buktiHtml`, CMS saja, pesanan berhasil) untuk
marketplace yang melarang identitas toko: hanya nomor transaksi, game, produk,
akun tujuan, waktu, dan status. Nama toko, situs, logo, kontak, harga, cara bayar,
dan email tidak boleh ditambahkan (dites). `@page` tanpa margin supaya browser
tidak mencetak alamat halaman.

**Bukti pembelian supplier** (`pembelianHtml`, pesanan luar, khusus owner): transaksi owner ke
supplier saja (nomor supplier, yang dibayar, `supplier_paid_at`). Harga jual, marketplace, dan jam
pembeli tidak boleh dicampur (dites), dan dokumen menyebut dibuat toko, bukan supplier.

### 3g. Cek nama akun

Sancay menyediakan cek nama gratis (`GET /nickname`, tidak memotong saldo Vault).
Tombolnya muncul di halaman beli bila `topup_games.nickname_code` terisi. SN dari
pesanan tidak bisa dipakai karena baru ada setelah terkirim.

`/admin/topup/katalog` › **Cocokkan Cek nama** mengusulkan kode untuk semua game
dijual yang meminta ID akun (`src/lib/topup/cek-nama.ts`). Nama harus sama setelah
region dibuang. Bila Sancay hanya punya kode umum, kode itu dipakai semua region.
Bila ada kode per region, tiap game memakai kode regionnya dan region tanpa kode
sendiri tidak dicentang. Kode region lain tidak pernah diusulkan. Cek nama tidak
memastikan region akun cocok dengan produk. Kode yang sudah ada tidak ditimpa. Biaya: satu SELECT dan satu
panggilan relay saat dibuka, satu UPDATE per kode saat disimpan.

Hasil di halaman beli berupa kartu (`src/lib/topup/cek-nama-hasil.ts`): hijau
ditemukan, merah tidak ditemukan, kuning bila belum bisa diperiksa.

**Format ID** ada di satu tempat, `supabase/functions/_shared/topup/account-id.ts`
(checkout, cek nama, Order Manual): huruf, angka, dan `_ . @ + -`, atau Riot ID
`Nama#TAG` (nama boleh berspasi, spasi di sekitar tagar dibuang). Kolom berlabel
Riot ID wajib memakai tagar. Dokumentasi Sancay tidak menyebut format Riot ID,
jadi ID dikirim utuh dengan tagar. Belum ada kode cek nama untuk game Riot, dan
relay menolak tagar di `/nickname`: ubah `topup/relay/core.js` di repo bot bila
kodenya nanti diisi.

### 3h. Ikon game dan region awal

Gambar asli dari distributor sampai 2 MB dan servernya lambat, jadi website
menyimpan salinan WebP 192 px di `public/topup-ikon/` (daftarnya
`src/data/topup-ikon.json`, dipakai lewat `ikon()`). `scripts/topup-ikon.mjs`
jalan otomatis sebelum build dan hanya mengambil ikon game baru (maks. 60 per
build, satu panggilan `topup_catalog()`), tidak pernah menggagalkan build. Game
yang belum punya salinan memakai gambar asli. Bila gambar asli diganti di alamat
yang sama, jalankan `node scripts/topup-ikon.mjs --ulang` lalu commit. Nol
egress Supabase untuk ikon.

Kartu toko membuka region Indonesia bila stoknya ada, dan tombol Indonesia
selalu paling depan (`src/lib/topup/groups.ts`).

### 3i. Daftar nominal di halaman beli

`src/lib/topup/nominal.ts` (murni, tes `tests/topup-nominal.test.ts`) mengatur
tampilan nominal di browser, **nol query tambahan**. ID produk, harga, dan nama
di pesanan tidak berubah.

- **Nama rapi** (`labelNominal`): nama game dan region milik game sendiri dibuang
  ("MOBILE LEGENDS 11 Diamond" jadi "11 Diamond"), rincian bonus pindah ke baris
  kecil. Teks yang tidak dikenali dibiarkan apa adanya.
- **Tab** mata uang game dan "Paket dan pass": lebih dari 12 nominal dan kedua
  jenis ada. Gift card dan voucher tidak memakai tab.
- **Cari dan rentang harga**: lebih dari 24 nominal. Digambar 24 sekali tampil.
- Nominal flash sale selalu di depan supaya tidak tersembunyi di balik
  "Tampilkan lagi".
- **Panduan ID** (`panduanId`): kalimat singkat letak ID. Catatan khusus tetap
  dari kolom catatan game di CMS.

### 3j. Order manual owner

Keputusan pemilik 2026-12-24. Pembeli membayar langsung ke owner (transfer atau
tunai), owner memilih nominal dan ID di `/admin/topup/manual`, lalu order langsung
dikirim ke Sancay. Tidak ada tagihan, jadi tidak ada biaya payment gateway.

- **Khusus owner** (aksi `manual_create` dan `manual_cancel` di `topup-admin`),
  karena memotong saldo Vault tanpa bukti bayar dari sistem.
- Pesanan masuk `topup_orders` dengan `manual = true`, status awal `paid`, fee 0,
  `total` = uang yang diterima (boleh 0). Kirim, cek status, notifikasi, laporan,
  dan bukti kirim memakai alur yang sama dengan pesanan toko.
- **Lebih ketat dari checkout:** harga dan saldo Vault wajib bisa dicek. Modal naik
  sejak ringkasan ditampilkan, stok habis, atau saldo kurang = order tidak dibuat.
  Tetap jalan saat toko ditutup. Gamenya harus aktif di katalog, kecuali dipilih
  dari Cari di semua pack (§3k).
- **Klik ganda aman:** satu formulir punya satu `manual_request` (unik). ID dan
  nominal yang sama dalam 30 menit terakhir perlu dikonfirmasi lagi.
- **Batal** hanya selama status `paid` (belum masuk ke Sancay), minimal 60 detik
  setelah percobaan kirim terakhir, dan hanya bila Sancay sendiri menjawab pesanan
  tidak ada (404 dengan `status: false`). Relay atau Sancay tidak terjangkau =
  tidak dibatalkan. Sancay tidak punya API pembatalan untuk order yang diterima.
- **Gagal di Sancay:** menurut dokumentasi Sancay saldo Vault kembali otomatis.
  Uang pembeli dikembalikan owner lalu ditandai di Pesanan. Pembeli tidak bisa
  memilih pengembalian sendiri, supaya dana tidak kembali dua kali.
- Batas relay (`TOPUP_MAX_ORDER`, `TOPUP_DAILY_CAP`) dipakai bersama toko.
- **Pilihan produk:** game (grup toko, §3b), lalu region, lalu nominal. Region
  wajib dipilih sendiri bila lebih dari satu, Indonesia paling depan, dan ikut
  tampil di ringkasan. Game yang salah atau belum punya label diperbaiki di
  `/admin/topup/grup`.
- **Salin region dan nominal:** tombol di bawah pilihan nominal menyalin teks
  region, baris kosong, lalu nama nominal (tanpa harga modal), untuk menulis judul
  dan deskripsi produk. Tombol **Salin nominal** menyalin nama nominalnya saja.
  Tanpa query.
- Biaya: tanpa polling. Satu order = satu baca saldo Vault, satu cek harga, dan
  beberapa query kecil. Daftar game satu SELECT ringan saat halaman dibuka
  (empat kolom teks), pencarian di browser.
- Alternatif yang tidak dipilih: metode bayar tersembunyi di halaman beli (terbuka
  untuk publik) dan order di luar database (tidak masuk laporan).
- Urutan pasang: `supabase/topup.sql`, Edge Function `topup`, `topup-admin`,
  `topup-webhook`, baru website (halaman Pesanan membaca kolom baru).

### 3k. Cari di semua pack (Order Manual)

Keputusan pemilik 2026-12-26: owner berjualan di marketplace pihak ketiga dan
perlu nominal yang tidak ada di toko. Kotak **Cari di semua pack** di
`/admin/topup/manual` mencari satu nominal di seluruh pack.

- **Cari** membaca data tersimpan lewat RPC `topup_admin_deep_search` (hanya baca,
  `is_admin()`), termasuk game yang disembunyikan dan pack yang digabung. Isinya:
  nominal persis (termurah dulu), saran gabungan dua nominal, dan nominal terdekat.
  Game Keys, Software, dan pack 10 tidak ikut.
- **Nominal boleh kosong** (permintaan pemilik 2026-12-27): hasilnya daftar produk
  per pack dengan jumlah nominal dan modal termurah. **Lihat nominal** memuat isi
  satu produk (`p.slug`, satu RPC, maks. 300 nominal termurah), lalu Pilih seperti
  biasa. Urutan pasang: `topup_admin_deep_search` dulu, baru website.
- **Cek langsung ke Sancay** menanyakan nama game ke semua pack (`pack=all`), menarik
  game yang belum tersimpan (`add_game`, tetap tersembunyi dari toko), lalu
  menyegarkan game cocok yang datanya lebih dari 10 menit (`sync`), satu per satu.
  Game yang gagal disebut namanya. "Tidak dijual Sancay" hanya ditulis bila semua
  yang cocok berhasil dicek.
- **Game tersembunyi** hanya bisa dipesan lewat halaman ini: browser mengirim
  `allow_hidden`, `topup_order_create_manual` yang memutuskan, dan aksinya khusus
  owner. Checkout toko tidak berubah.
- **Gabungan** selalu dari satu keluarga game dan satu satuan. Setiap bagian menjadi
  order sendiri yang diperiksa owner, dengan uang diterima diisi per bagian. Satu bagian bisa berhasil sementara yang lain gagal.
- **Peringatan** tampil bila region tidak tertulis di nama game atau isi nominal
  tidak terbaca pasti. Cek nama akun belum mendukung game tersembunyi.
- Biaya: nol polling. Satu klik Cari = satu RPC (sekitar 0,1 detik untuk Mobile
  Legends, maks. 300 game, hasil dibatasi 60 + 12 + 10 baris). Satu cek langsung =
  1 sampai 10 halaman daftar dan satu sinkron per game yang cocok, bisa dihentikan.
- Alternatif yang tidak dipilih: memindai seluruh katalog tiap pencarian (lebih dari
  seribu halaman) dan membuka semua game di toko.
- Urutan pasang: `supabase/topup.sql`, Edge Function `topup-admin`, baru website.
  Kode murni `src/lib/topup/cari-pack.ts`, tes `tests/topup-cari-pack.test.ts` dan
  `supabase/tests/topup-katalog.test.sql`.

### 3l. Fee platform di Order Manual

Permintaan pemilik 2026-12-26: order dari VCGamers, itemku, Eragim, dan marketplace
lain dipotong fee, jadi laba harus dihitung setelah fee.

- Tarif di tabel `topup_platforms` (fee persen dan fee tetap), diatur owner di
  **Atur fee platform** pada `/admin/topup/manual`. Admin lain hanya bisa membaca.
  Fee yang belum diisi (`fee_pct` NULL) membuat platform belum bisa dipilih.
- Tarif awal memakai fee penjual kategori **Top Up** di halaman resmi (dilihat
  2026-12-26). Kategori lain berbeda dan dikoreksi per order:

  | Platform | Top Up | Kategori lain | Sumber |
  |---|---|---|---|
  | VCGamers | 4% | Voucher 2%, Higgs Games Island 10% | `vcgamers.com/about/bantuan-docs/biaya-administrasi-berjualan` |
  | itemku | 5% | Voucher 4% (PSN, Xbox, Nintendo, Roblox 5%), Currency 2% (Roblox 6%) | `tokoku.itemku.com/berjualan-di-itemku` |
  | Eragim | 3% | Joki 5%, tarik saldo Rp3.000 per penarikan (di luar hitungan per order) | `eragim.com/help` |
- Saat order, owner memilih **Dijual lewat**. Fee dihitung dari harga jual dan boleh
  dikoreksi per order, karena potongan bisa berbeda menurut kategori atau promo.
- Tersimpan di `topup_orders.fee` dan `pay_name`, jadi Pesanan dan Laporan langsung
  menghitung laba bersih. Mengubah tarif tidak mengubah pesanan lama.
- Laba atau rugi tampil langsung saat harga atau fee diketik, lalu lagi di ringkasan
  dengan peringatan merah. Order rugi tidak diblokir, karena bisa disengaja.
- **Saran harga** muncul bila rugi atau labanya di bawah laba di toko (`hargaToko`
  dikurangi modal, jadi mengikuti markup yang diatur owner). Harga saran sudah
  menghitung fee, dibulatkan naik ke Rp100, dan hanya bisa disalin. Kolom harga
  tidak diubah, karena order bisa sudah terjual dengan harga lama. Nol query.
- Bagian kedua dari gabungan (§3k) tidak memakai fee tetap lagi.
- Pembeli tidak melihat fee (`publicOrder`). Biaya: satu SELECT kecil saat halaman dibuka.
- Urutan pasang: `supabase/topup.sql`, Edge Function `topup-admin`, baru website.

### 3m. Supplier luar, kalibrasi, dan dana marketplace

**Robux via Username dan izin orang tua** (pemilik, 2027-01-02): begitu RierBux menulis terkirim, atau mengisi
batas persetujuan orang tua (hanya terisi setelah dikirim), pesanan website langsung **berhasil**. Bila masih
menunggu, halaman invoice dan email menampilkan cara klaim beserta batas waktunya. Status akhir tidak berubah
sendiri: bila orang tua menolak atau batasnya lewat, owner mengembalikan dana manual setelah melihat dashboard RierBux.

Untuk pesanan yang dipenuhi lewat supplier selain Sancay (contoh RierBux).
Keputusan pemilik 2026-12-27: lacak saldo supplier **dan** dana marketplace, bonus
review ikut dicatat. Rancangan: `docs/superpowers/specs/2026-12-27-supplier-kalibrasi-design.md`.
Skema `supabase/topup-supplier.sql` (dan rollback), tes `supabase/tests/topup-supplier.test.sql`.

| Halaman (owner) | Isi |
|---|---|
| `/admin/topup/supplier` | Saldo per supplier, catat top up dan bonus, kalibrasi, riwayat |
| `/admin/topup/luar` | Catat pesanan luar, 100 pesanan terakhir, batalkan |
| `/admin/topup/dana` | Dana ditahan, bisa dicairkan, sudah cair |
| `/admin/topup/laporan` | Sancay dan luar digabung (semua admin, agregat) |

- **Modal rata-rata bergerak.** Modal pesanan = nilai saldo x koin terpakai / koin
  tersisa saat itu, dibulatkan ke rupiah. Bonus bernilai Rp0, jadi menurunkan modal
  pesanan berikutnya, bukan yang lama. Contoh: Rp151.057 = 151.050 RC, pesanan
  27.800 RC bermodal Rp27.801.
- **Buku `topup_supplier_ledger` hanya bisa ditambah** (trigger). Salah ketik
  dibatalkan dari catatan terakhir yang masih berlaku. Pesanan dibatalkan di Pesanan
  Luar, dengan saldo kembali atau hangus (menjadi kerugian).
- **Kalibrasi** membandingkan saldo asli dengan catatan. Lebih = bonus atau koreksi Rp0.
  Kurang = pesanan yang lupa, atau koreksi yang menjadi kerugian.
- **Anti dobel:** `request_id` per formulir, nomor pesanan unik per marketplace dan per
  supplier selama pesanannya tidak batal. Baris supplier dikunci, saldo tidak bisa minus.
- **Dana marketplace** dihitung dari pesanan luar dan Order Manual yang berhasil lewat
  platform. Bisa dicairkan = tanggal pesanan (WIB) + `topup_platforms.hold_days`, yang
  diatur di Order Manual › Atur fee platform (Eragim 14 hari, lainnya kosong). Satu
  pencairan berisi banyak pesanan dari satu platform, selisihnya masuk Laporan.
  `topup_platform_names` mengingat nama lama, jadi mengganti nama platform tidak
  memutus dana Order Manual, dan nama lama tidak bisa dipakai platform lain.
- **Invoice pesanan luar** = `VT` + tanggal WIB + `L` + id (contoh `VT261227L0001`),
  dihitung `invoiceLuar`, tidak disimpan karena keduanya tidak pernah berubah. Tampil di
  halaman Pesanan (owner) dan bisa dicari. Bukti kirim dan invoice toko memakai dokumen
  §3f. Data akun (satu kolom bebas, karena sebutannya berbeda di tiap game), nama pengguna,
  dan waktu terkirim disimpan di pesanan (kolom `target`, `nickname`, `done_at`, semuanya
  opsional, hanya dibaca owner). `barisAkun` memecah "server 1234, zone 5678" menjadi baris
  sendiri di dokumen. `buyer_paid_at` = jam pembeli membayar di marketplace, kosong = baris
  Dibayar tidak ditulis. Jam pesanan bisa dikoreksi, tanggalnya tidak (dipakai nomor invoice). Diisi saat mencatat
  atau dilengkapi lewat `topup_outside_details`. Durasi = waktu terkirim dikurangi waktu pesanan.
- **Pembelian kelipatan ("2x"):** kolom `qty` (bawaan 1, paling banyak 999). Harga jual dan saldo
  terpakai diisi per barang di formulir, yang disimpan di `sale`, `fee`, `coins`, dan `cost` tetap
  total, jadi laporan dan dana tidak berubah. Fee satu angka per pesanan. Supplier bayar langsung
  diisi total, karena biaya pembayarannya tidak bisa dibagi. Tampil di daftar, bukti, dan invoice.
  Jumlah bisa dikoreksi di detail pesanan (`topup_outside_details`) tanpa mengubah uang, asal
  harga jual terbagi rata.
- **Supplier bayar langsung** (contoh Mobapay, keputusan pemilik 2026-12-27) tidak punya
  saldo: kolom `direct`, dibuat dengan `p_unit` NULL. Modal pesanan = rupiah yang dibayar,
  tanpa buku saldo, top up, bonus, atau kalibrasi. Cara bayar terkunci setelah ada catatan.
- **Sancay otomatis** (keputusan pemilik 2026-12-27). Owner menekan Sambungkan Sancay
  sekali di Supplier. Sejak itu trigger `topup_sancay_track` mencatat setiap pesanan
  toko dan Order Manual: diproses atau berhasil memotong saldo sebesar harga Sancay,
  gagal mengembalikannya. Kesalahan pencatatan tidak menggagalkan pesanan, hanya masuk
  jejaknya (`supplier_failed`). 1 saldo = Rp1 tanpa rata-rata, saldo tercatat boleh minus.
  Laba pesanan tetap dari `topup_orders`. Biaya atau bonus top up masuk laba akhir.
  Top up tetap dicatat owner. Saldo asli dibaca lewat relay hanya saat tombol diklik.
- **Dicatat bot Eragim** (keputusan pemilik 2026-12-28): pesanan Robux yang diselesaikan bot
  masuk Pesanan Luar lewat RPC `topup_outside_bot` (hanya `service_role`, dari VPS; supplier
  RierBux dan marketplace Eragim dikunci di fungsinya). Isi pemeriksaannya sama dengan owner,
  karena keduanya memakai `topup_outside_insert`. Satu RPC per pesanan selesai. Saldo RierBux yang
  tercatat harus cukup, jadi top up tetap dicatat owner.
- **Laba per supplier:** saringan di Laporan memakai satu RPC `topup_supplier_report`
  (Sancay = NULL). Selisih pencairan hanya ada di Semua supplier.
- **Laba akhir** = laba pesanan + selisih pencairan + selisih top up Sancay - kerugian koreksi - modal hangus.
- **Keamanan:** tabel RLS, dibaca owner saja, ditulis hanya lewat RPC yang memeriksa
  `is_owner()`. Laporan agregat memeriksa `is_admin()`. Tanpa secret dan Edge Function.
- **Biaya:** Supplier 2 query saat dibuka, Pesanan Luar 3, Dana 1 per tab, Laporan 1 RPC
  tambahan per klik, Pesanan 1 RPC dan (owner) 1 SELECT tambahan, simpan 1 RPC lalu muat ulang. Daftar maks. 100 baris, yang lebih lama lewat Cari, tanpa polling
  dan cron. Toko publik tidak menambah query.
- **Urutan pasang:** `supabase/topup-supplier.sql` lalu website. Sebelum SQL terpasang,
  Laporan tetap tampil tanpa pesanan luar dan Order Manual berjalan seperti biasa.

### 3n. Tempel pesanan Eragim

Permintaan pemilik 2026-12-28. Eragim tidak punya API, jadi owner menyalin halaman rincian
penjualan (Ctrl+A, Ctrl+C) dan menempelnya di **Pesanan Luar** atau **Order Manual**.

- CMS tidak pernah membuka Eragim. Teks dibaca di browser, tidak dikirim atau disimpan utuh.
  Nama pembeli di Eragim tidak dibaca.
- **Pesanan Luar:** terisi platform, nomor pesanan, game, produk, jumlah, harga per barang, fee
  asli, data akun, dan waktu. Saldo supplier diisi owner.
- **Order Manual:** terisi ID, server, harga, fee, dan catatan nomor pesanan. Game dan nominal
  dipilih owner. Pesanan lebih dari 1 barang dibuat satu order per barang. Setelah berhasil ada
  tombol **Salin balasan untuk pembeli**.
- Peringatan merah: belum ada waktu pembayaran, sudah ditandai terkirim, nomor sudah tercatat, atau
  Penghasilan Akhir tidak sama dengan harga dikurangi fee (misalnya ada diskon).
  Nomor diperiksa di kedua tempat. Kunci anti dobel di database hanya ada di Pesanan Luar.
- Teks yang meragukan (dua pesanan, dua produk, data akun ganjil) ditolak, bukan ditebak.
- **Biaya:** 2 SELECT kecil per klik Isi formulir. Tanpa SQL baru, polling, atau secret.
- Kode `src/lib/topup/tempel.ts`, `src/components/TempelPesanan.astro`, tes
  `tests/topup-tempel.test.ts`. Bila Eragim mengubah susunan halaman, perbarui contoh di tes itu.

Bot pemantau Eragim di repo bot (`eragim/`, `docs/eragim-bot.md` di sana) mengirim kabar
Discord dengan tautan `#tempel=<base64url>` ke kedua halaman ini. Isi setelah `#` tidak pernah
dikirim ke server dan langsung dihapus dari alamat (`teksDariTautan`). Tautan hanya mengisi kotak;
owner tetap menekan **Isi formulir** dan menyimpan sendiri. Nol query tambahan.

### 3o. Bot Eragim

`/admin/topup/eragim`, khusus owner: sakelar (Mati, Dengan persetujuan, Otomatis) dan tombol
Setujui atau Tolak untuk pesanan Robux via Username yang dibeli bot di RierBux. Aturan pembelian,
batas belanja, dan pengamannya ada di repo bot (`docs/eragim-bot.md` §6). Halaman ini hanya
menampilkan dan mengirim keputusan.

- Perintah `sys.eragim.status`, `sys.eragim.mode`, `sys.eragim.decide` (owner, dijaga trigger DB
  dan bot). Hasilnya memuat username Roblox pembeli, jadi dikosongkan bot setelah 5 menit.
- **Biaya:** satu baris `bot_commands` setiap halaman dibuka atau tombol ditekan. Tanpa polling
  berkala, snapshot, tabel, atau query ke database game.
- Pesanan selesai dicatat bot ke Pesanan Luar lewat RPC `topup_outside_bot` (§3m).
- **Produk via Login** (2026-12-31): modal dan harganya tersambung sendiri ke Robux Instan RierBux dari nama
  produknya, tampil di Harga Eragim. Sejak 2027-01-02 pesanannya dibeli bot lewat API, kecuali formulirnya memuat kode
  cadangan atau isian lain. Sandi pembeli tidak pernah sampai ke CMS. `docs/eragim-bot.md` §10.2 di repo bot.
- **Gift In Game** (keputusan pemilik 2026-12-29, bawaan mati): sakelar, cara pembeli masuk server
  (Add friend atau Link server), dan daftar produk Eragim yang dibelikan barang RierBux tertentu.
  Perintah `sys.eragim.gift.set`, `sys.eragim.gift.search`, `sys.eragim.gift.map`. Setelannya
  disimpan di berkas VPS, bukan tabel. Aturannya: `docs/eragim-bot.md` §9 di repo bot. Bila bot di
  VPS belum memuat fitur ini, bagian Gift tidak tampil.
- **Gift langsung dibeli** (pemilik, 2026-12-30): tidak lagi ditahan sampai admin RierBux aktif. Pembeli yang
  salah akun direfund lewat chat admin lalu dibelikan ulang, dan tahapnya tampil di sini, contoh "Menunggu
  refund RierBux". Aturannya: `docs/eragim-bot.md` §9.2a di repo bot. Pesan umum untuk produk lain (§7.2) tidak tampil di sini.
- **AI Vani** (pemilik, 2026-12-30, bawaan mati): sakelar `sys.eragim.ai.set`. AI hanya memeriksa username
  dan konfirmasi pembeli saat bot buntu (`docs/eragim-bot.md` §9.6 di repo bot). Kuncinya di `.env` VPS.
- **Pencarian dan halaman** (pemilik, 2026-12-30): pesanan dan produk gift tampil 10, 25, 50, atau 100
  baris per halaman. Daftar dimuat sekali, lalu dicari dan dibalik di browser tanpa perintah baru.
  Setelah menyimpan, bot hanya mengirim produk yang berubah (`ringkas: true`, `gabungStatus`), karena
  jumlah produk tidak dibatasi.
- **Harga otomatis** (pemilik, 2026-12-30, bawaan mati): `/admin/topup/eragim-harga`, khusus owner. Bot
  menaikkan harga di Eragim saat modal RierBux naik, dengan untung rupiah yang sama. Bila modalnya turun lagi
  selama 24 jam, kenaikan dari bot dikembalikan, paling rendah ke harga awal owner (2026-12-31). Halaman ini memuat
  sakelar, usulan yang menunggu persetujuan, riwayat, dan produk yang dijaga. Perintah
  `sys.eragim.harga.status`, `.mode`, `.decide`. Menyalakannya meminta izin owner agar bot mencentang
  Syarat dan Ketentuan Eragim setiap menyimpan harga. Aturannya: `docs/eragim-bot.md` §10 di repo bot.
  Mode Otomatis tidak meminta persetujuan (pemilik, 2026-12-30), kecuali perubahan pertama dan kenaikan lebih dari dua kali lipat.
  Biaya: satu baris `bot_commands` per muat atau aksi, tanpa polling dan tanpa tabel.
- **Sambungkan ke Sancay** (pemilik, 2026-12-30): di halaman yang sama, satu produk Eragim disambungkan ke
  barang Sancay supaya harganya ikut dijaga, dengan paling banyak 10 pack (utama dan cadangan). Saran
  cadangan memakai Gabung Pack toko (`match_key`), lima SELECT kecil hanya saat diminta.
  Harga jual dipatok ke modal pack termahal yang disambungkan, dan halaman menunjukkan pack untuk dibeli sekarang. Hanya harga, pesanannya tetap diproses owner. Perintah
  `sys.eragim.sancay.search`, `.items`, `.map`, dibaca bot lewat relay di VPS (`docs/eragim-bot.md` §10.1
  di repo bot), tanpa Edge Function dan tanpa tabel.

### 3p. Bot GameMarket

Marketplace kedua, terpisah dari Eragim (keputusan pemilik 2026-12-31). Di sidebar, Top Up memuat
kelompok **Marketplace Eragim** dan **Marketplace GameMarket**. Khusus owner, bawaan mati.

- `/admin/topup/gamemarket`: sakelar, Setujui atau Tolak, status pesanan, dan restart. Perintah
  `sys.gamemarket.status`, `.mode`, `.decide`, `.restart`.
- `/admin/topup/gamemarket-listing`: kurs, potongan penarikan, dan Robux per barang untuk tiap listing.
  Perintah `sys.gamemarket.listing.list`, `.listing.map`, `.kurs`.
  Kurs bawaannya otomatis dari bank sentral dikurangi pengaman, diambil bot di VPS (repo bot,
  `docs/gamemarket-bot.md` §3). Bisa diganti isian sendiri.
  **Harga otomatis** ada di halaman yang sama (pemilik, 2026-12-31), bawaan mati: harga listing dinaikkan saat
  modal RierBux naik atau kurs turun. Perintah `sys.gamemarket.harga.mode`, `.harga.decide` (repo bot, §9).
  **Gift In Game** ada di halaman yang sama (pemilik, 2026-12-31), bawaan mati: sakelar, cara pembeli masuk server
  (add friend atau link), dan sambungan listing ke barang gift RierBux. Perintah `sys.gamemarket.gift.set`,
  `.gift.search`, dan `.listing.map` dengan `id`, `slug`, `item` (repo bot, §11). Terkunci dengan penjelasan sampai
  Bot GameMarket di-restart.
  **Sambungkan hasil bulk upload** (`sys.gamemarket.gift.bulk`): memasangkan semua listing GameMarket ke barang gift Bot
  Eragim lewat judulnya, memeriksa dulu, lalu menyimpan setelah owner setuju. Tunggu paling lama 4 menit (repo bot, §11.1).
- Aturan pembelian dan pengamannya: `docs/gamemarket-bot.md` di repo bot. API key hanya di `.env` VPS.
- **Biaya:** satu baris `bot_commands` per muat atau aksi, tanpa polling dan tanpa tabel.
- Pesanan selesai belum tercatat otomatis, jadi catat di Pesanan Luar.

### 3q. Batas Belanja

`/admin/topup/batas-belanja`, khusus owner: batas per pesanan dan per hari untuk Bot Eragim dan Bot
GameMarket di satu halaman dengan satu tombol Simpan (keputusan pemilik 2026-12-31, jangan dipecah lagi ke
halaman tiap bot). Angka kedua bot tetap terpisah. Perintah `sys.eragim.batas` dan `sys.gamemarket.batas`,
hanya untuk bot yang angkanya berubah. Angkanya mengalahkan `.env`, disimpan di berkas VPS, dan berlaku
tanpa restart. **Biaya:** dua baris `bot_commands` saat dibuka, satu atau dua saat disimpan, tanpa polling.

### 3r. Supplier VCGamers

`/admin/topup/vcgamers`, khusus owner (keputusan pemilik 2026-12-31, bawaan mati): sakelar dengan pernyataan
izin tertulis dari VCGamers, dan daftar produk Eragim yang dibelikan variasi VCGamers tertentu. Persetujuan
pesanan tetap di Bot Eragim, batasnya tetap di Batas Belanja. Aturan: `docs/eragim-bot.md` §11 di repo bot.

- Perintah `sys.eragim.vcgamers.status`, `.set`, `.baca`, `.variasi`, `.map`. Bot membaca satu halaman produk
  hanya saat diminta.
- Pesanan selesai dicatat lewat RPC `topup_outside_bot_vcgamers` (hanya `service_role`). Supplier
  `VCGamers Mitra` didaftarkan SQL yang sama dengan saldo 0, lalu diisi owner di halaman Supplier.
- **Komputer VCGamers** `/admin/topup/komputer-vcgamers` (keputusan pemilik 2027-01-01, pengganti Login Browser):
  VCGamers dibuka dan dipesan di komputer owner, bukan di VPS. Halaman ini memasangkan komputernya
  (`.pasangkan`, hanya kunci publik) dan menampilkan apakah komputernya tersambung dan sudah login. Sandi,
  OTP, sesi, dan PIN tidak pernah keluar dari komputer itu. Pengamannya: `docs/eragim-bot.md` §11.2.
- **Biaya:** satu baris `bot_commands` per muat atau aksi, tanpa polling dan tanpa tabel.

### 3s. Produk toko dari supplier luar Sancay (contoh: Roblox via Username, RierBux)

Produk Vanillate Store yang tidak memakai Sancay Vault ditandai lewat kolom `topup_games.supplier_id`
yang merujuk ke baris supplier di `topup_suppliers` (mis. **RierBux**). Skema `supabase/topup-supplier-store.sql`
(rollback `topup-supplier-store-rollback.sql`, tes `supabase/tests/topup-supplier-store.test.sql`).

- **Bebas dari Sancay:** `topup_game()`, `topup_order_create()`, `ensureFreshPrice()`, `dispatch()`, `refresh()`,
  `advance()`, dan `sync_all` tidak mengecek saldo Vault, tidak menyinkron ke Sancay, dan tidak mengirim
  pesanan ke Sancay. Trigger `topup_sancay_book` juga melewati pesanan dengan `supplier_id IS NOT NULL`
  sehingga buku Sancay tidak pernah terpotong.
- **Checkout & pembayaran:** pembeli memakai halaman beli dan empat payment gateway yang sama (QRIS, VA,
  e-wallet, dan Saldo Vanillate Store). Begitu lunas, kabar masuk ke Discord dengan tautan `/admin/topup/?q=<invoice>`.
- **Penyelesaian & buku saldo:** owner memproses pesanan di supplier asalnya (mis. RierBux) lalu memperbarui
  status (`processing` / `success` / `failed`) dari bagian **Proses Supplier** di Detail `/admin/topup`
  (aksi `fulfill_supplier` di `topup-admin`, RPC `topup_order_fulfill`). Menandai Berhasil otomatis memotong
  saldo supplier di `topup_supplier_ledger` (modal rata-rata bergerak) dan mengirim email bukti ke pembeli;
  menandai Gagal membuka pilihan refund (saldo toko atau transfer). Laporan per supplier (`topup_supplier_report`)
  menghitung penjualan ini di supplier asalnya, bukan Sancay.
- **CMS Katalog (`/admin/topup/katalog`):** editor bisa menambah game supplier luar (`topup_custom_game_save`),
  menambah/mengubah/menghapus nominal (`topup_custom_product_save`, `topup_custom_product_delete`), dan
  mengubah tarif per 1 Robux sekaligus (`topup_custom_reprice_rate`).
- **Sinkron otomatis dari bot VPS:** RPC `topup_custom_reprice_bot` (khusus `service_role`) menerima kurs per unit,
  status `available`, `stock`, dan `min_qty` hasil bacaan bot Eragim dari API RierBux, lalu hanya memperbarui baris
  yang modal atau status stoknya benar-benar berubah.
- **Biaya:** nol polling dan nol panggilan relay Sancay; satu kolom `supplier_id` di game dan pesanan; sinkron bot
  menumpang bacaan RierBux 10 menitan yang sudah ada dan hanya menulis saat kurs atau stok berubah.

### 3t. Stok Akun Eragim

`/admin/topup/eragim-akun`, khusus owner (keputusan pemilik 2026-12-31, bawaan mati). Tipe produk "Akun" di
Eragim hanya boleh satu stok, jadi stoknya diisi di sini dan bot Eragim mengirim satu akun per unit yang dibeli.
Satu **Data** untuk satu produk Eragim, satu catatan bernomor untuk satu akun. Aturan pengiriman dan
penyimpanannya: `docs/eragim-bot.md` §12 di repo bot.

- **Isi akun** disimpan terkunci di PostgreSQL VPS dan **tidak pernah terbaca di Supabase**. Di `bot_commands`
  isinya tersandi dengan kunci sekali pakai antara halaman dan bot (`src/lib/topup/amplop.ts`, pasangan
  `eragim/amplop.js` di repo bot). Dua berkas itu diubah bersamaan, kecocokannya dijaga `tests/topup-stok-akun.test.ts`.
- **Tempelan** (`src/lib/topup/stok-akun.ts`): bila ada nomor, setiap nomor satu akun dan baris tanpa nomor ikut akun
  di atasnya. Tanpa nomor, setiap baris satu akun. Teks sebelum nomor pertama ditolak, tidak ditebak.
- **Terkunci**: akun sudah diambil untuk satu pesanan. Bila pesanannya berhenti, owner memeriksa chat lalu memilih
  Tandai terkirim atau Kembalikan ke stok. Bot menolak selama pesanannya masih dikerjakan.
- **Bot Eragim** (`/admin/topup/eragim`): pesanan akun punya tahap `kosong` (tombol Coba lagi, perintah
  `sys.eragim.akun.ulang`) dan `akun`. Pesanan pertama selalu menunggu Setujui.
- **Biaya**: satu `bot_commands` per tombol, dan jawabannya sudah membawa daftar terbaru. Tanpa polling dan tanpa
  tabel Supabase baru. Hasilnya dikosongkan bot setelah dibaca.

### 3u. Push Produk Eragim

`/admin/topup/eragim-push`, khusus owner (keputusan pemilik 2027-01-01, bawaan mati). Bot memakai kuota push harian
di Eragim untuk produk yang paling banyak dilihat dan terjual. Seluruh kuota, berapa pun rank tokonya, dibagi rata ke jam yang dipilih owner. Tidak ada
persetujuan per produk. Setiap push dikabarkan di Discord beserta alasannya. Aturannya: `docs/eragim-bot.md` §13 di repo bot.

- **Halaman:** sakelar, calon berikutnya, jam push (WIB), daftar produk yang dilarang, dan riwayat 50 push.
- **Perintah:** `sys.eragim.push.status`, `.mode`, `.jam`, `.kecuali`. Setelannya di berkas VPS, bukan tabel. Validasi akhir di bot.
- **Terkunci:** tombol Otomatis mati dengan penjelasan selama bot di VPS belum memuat fitur ini.
- **Biaya:** satu baris `bot_commands` per muat atau aksi. Jawabannya sudah status lengkap, tanpa polling dan tanpa tabel.

## 4. Biaya sumber daya

- **Tanpa polling latar.** Tidak ada cron yang memanggil Sancay atau Duitku.
  Satu pg_cron harian (`topup-expire-daily`, 01.41 WIB) menandai pesanan
  kedaluwarsa dan memangkas `topup_events` > 180 hari.
- Katalog publik = satu RPC kecil per kunjungan (tanpa modal, tanpa data
  pembeli). Daftar metode bayar di-cache 5 menit di Edge Function.
- Halaman invoice memeriksa ulang hanya selama pesanan belum final dan tab
  terlihat. Satu cek = satu panggilan Edge Function, yang hanya memanggil
  relay bila kunci cek (30 detik) bebas.
- Cek harga saat checkout (§3e): satu SELECT kecil, dan bila harga berumur
  lebih dari 1 menit, satu panggilan relay dan satu `topup_sync_apply` untuk game itu.
- Petunjuk harga/stok dari Sancay disinkronkan maks. sekali per 2 menit per
  game, 20 game per petunjuk, dan 100 game per 10 menit untuk seluruh toko (`HINT`).
- Relay di VPS: proses Node kecil (batas memori PM2 120 MB), nol query.
- Pencarian katalog di CMS: satu panggilan relay per klik Cari atau Muat lagi
  (dua bila kategori tidak dikenali Sancay, hanya di halaman pertama), nol
  query database. Saringan hasil berjalan di browser.
- Lapor pesanan di `/support`: nol query tanpa login (daftar dari `localStorage`),
  satu RPC `topup_my_orders` bila login, satu panggilan `status` hanya untuk
  pesanan lokal yang dipilih. Pesan disusun di browser, tidak ada tabel baru.

## 5. Keamanan

- Browser: anon key + JWT saja. Modal, kunci invoice, dan kontak pembeli tidak
  pernah keluar dari RPC publik. Invoice hanya bisa dibuka dengan kunci acak
  24 karakter (`lookup_key`).
- Semua fungsi tulis `topup_*` hanya untuk `service_role` (dipanggil Edge
  Function). Tabel RLS: admin membaca, editor mengubah kolom tertentu.
- Secret hanya di Edge Function (lihat §6) dan `.env` VPS.
- Relay: HMAC dengan jendela 5 menit + anti replay, allowlist rute, validasi
  `ref_id`/`product_id`/`max_price`, batas nominal per pesanan dan per hari.

## 6. Setup (pemilik)

1. **Duitku**: daftar merchant, buat proyek, catat *Merchant Code* dan
   *API Key* (sandbox dulu). Callback URL:
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook`.
   Return URL diisi otomatis per transaksi.
2. **Rumus tanda tangan Duitku** mengikuti dokumentasi Duitku versi 2.0
   (Des 2026): HMAC-SHA256 dengan API key untuk inquiry, daftar metode, cek
   status, dan callback (MD5 lama usang sejak April 2026). Callback juga masih
   menerima HMAC V2 dan MD5 lama selama masa transisi. Inquiry dan daftar metode
   HMAC sudah lolos di sandbox 2026-12-13
   (`supabase/functions/_shared/topup/logic.ts`).
   Uji bayar sandbox: QRIS butuh aplikasi staging Shopee atau Nusapay, jadi
   lebih mudah memakai Virtual Account (minimal Rp10.000) lalu membayar nomor
   VA di halaman demo `https://sandbox.duitku.com/payment/demo/demosuccesstransaction.aspx`.
3. **VPS** (lihat `docs/topup-relay.md` di repo bot): isi `.env`
   (`SANCAY_API_KEY`, `TOPUP_RELAY_SECRET` minimal 32 karakter acak), jalankan
   PM2 `vanillate topup`, tambah hostname tunnel
   `topup-relay.vanillate.id → http://127.0.0.1:8790` di Cloudflare Tunnel
   yang sudah ada, dan masukkan IP VPS (IPv4 dan IPv6) ke whitelist Sancay.
3b. **Midtrans** (opsional, gateway kedua): Payment Notification URL di
   dashboard Midtrans (Settings › Configuration) diisi URL `topup-webhook` yang
   sama. Tarif per metode diisi di `/admin/topup/pembayaran`. Rincian:
   `docs/TOPUP-PEMBAYARAN.md`.
3c. **DOKU** (opsional, gateway ketiga): secret `DOKU_CLIENT_ID`,
   `DOKU_SECRET_KEY`, `DOKU_SANDBOX`. URL notifikasi dikirim per pesanan ke
   `topup-webhook`. Tarif per metode diisi di `/admin/topup/pembayaran`.
   Rincian: `docs/TOPUP-PEMBAYARAN.md` §4a.
   Nomor VA langsung di invoice (DOKU Direct API SNAP): secret `DOKU_PRIVATE_KEY`
   dan `DOKU_PUBLIC_KEY`, lalu channel + partnerServiceId per VA di CMS.
   Rincian: `docs/TOPUP-PEMBAYARAN.md` §4b.
3d. **iPaymu** (opsional, gateway keempat): VA dan API key di `.env` VPS (relay),
   secret `IPAYMU_ENABLED=1` di Supabase. Tarif dan mode di
   `/admin/topup/pembayaran`. Rincian: `docs/TOPUP-PEMBAYARAN.md` §4c.
4. **Sancay**: URL webhook =
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook`.
5. **Database**: terapkan `supabase/topup.sql` (aditif, idempoten). Rollback
   `supabase/topup-rollback.sql`. Tes `npm run test:sql`.
6. **Edge Function**: deploy `topup`, `topup-admin` (verify_jwt aktif) dan
   `topup-webhook` (**verify_jwt = false**, karena dipanggil Duitku/Sancay).
   Fungsi yang terpasang hanya berisi satu `import` ke berkas repo ini di
   `raw.githubusercontent.com` yang **dikunci ke SHA commit** (dikemas saat deploy).
   Memperbarui = deploy ulang dengan SHA merge yang baru; kembali = SHA lama.
   Secret:

| Secret | Isi |
|---|---|
| `TOPUP_RELAY_URL` | `https://topup-relay.vanillate.id` |
| `TOPUP_RELAY_SECRET` | sama dengan di `.env` VPS |
| `DUITKU_MERCHANT_CODE`, `DUITKU_API_KEY` | dari dashboard Duitku |
| `DUITKU_SANDBOX` | `1` (bawaan sandbox), `0` untuk produksi |
| `MIDTRANS_SERVER_KEY` | opsional, gateway kedua (`docs/TOPUP-PEMBAYARAN.md`). Server Key sandbox (`SB-Mid-server-…`) atau produksi |
| `MIDTRANS_SIGNATURE_KEY` | Signature Secret Key Midtrans (Settings › Access Keys), untuk memverifikasi notifikasi lunas. Kosong = memakai Server Key |
| `MIDTRANS_SANDBOX` | `1` (bawaan sandbox), `0` untuk produksi |
| `IPAYMU_ENABLED` | opsional, `1` = iPaymu dipakai (kuncinya hanya di `.env` VPS) |
| `TOPUP_SITE_URL` | `https://vanillate.id` |
| `TOPUP_CALLBACK_URL` | opsional, bawaan URL `topup-webhook` |
| `TOPUP_DISCORD_WEBHOOK_URL` | opsional, notifikasi staff |
| `TOPUP_MAIL_KEY` | opsional, API key Vanillate Mail. Diisi = email pembeli lewat `api.vanillate.id` dengan satu kunci anti ganda per invoice (diulang sekali bila gagal sementara); dihapus = kembali ke Resend langsung |
| `TOPUP_MAIL_SENDER` | opsional, alamat pengirim Vanillate Mail, bawaan `topup@notify.vanillate.id` |
| `RESEND_API_KEY`, `TOPUP_MAIL_FROM` | opsional, email pembeli tanpa `TOPUP_MAIL_KEY` |

7. Di `/admin/topup/katalog`: **Sinkron**, tambah game dari pencarian Sancay,
   atur markup, lalu nyalakan toko. Untuk mengimpor seluruh katalog sekaligus, siapkan
   antrean (Edge Function `topup-jobs`, rahasia `TOPUP_JOBS_SECRET` dan Vault
   `topup_jobs_secret`) sesuai `docs/TOPUP-KATALOG-BESAR.md` §5, lalu pakai
   `/admin/topup/antrean`. Relay tetap mode sandbox Sancay
   (`TOPUP_SANCAY_SANDBOX=1`) sampai uji coba selesai.

## 7. Kode

Dua gateway (Duitku dan Midtrans, rute per metode, halaman `/admin/topup/pembayaran`): `docs/TOPUP-PEMBAYARAN.md`.

| Berkas | Isi |
|---|---|
| `supabase/topup.sql` · `topup-rollback.sql` · `tests/topup.test.sql` | Skema, RPC, fungsi service_role, pg_cron |
| `supabase/functions/_shared/topup/logic.ts` | Logika murni (hash, tanda tangan, harga, invoice, pemetaan status) |
| `supabase/functions/_shared/topup/service.ts` | Alur checkout, kirim ke Sancay, cek, notifikasi (IO disuntik, dites) |
| `supabase/functions/topup*/index.ts` | Tiga Edge Function |
| `src/lib/topup/*` · `src/pages/topup/*` · `src/pages/admin/topup/*` | Klien dan halaman |
| `tests/topup-logic.test.ts` · `tests/topup-service.test.ts` | Tes `npm test` |
