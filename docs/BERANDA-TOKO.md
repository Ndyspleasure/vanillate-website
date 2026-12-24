# vanillate.id = Vanillate Store

> **Sejak 2026-12-24 situs dibagi tiga kategori** (Store, Discord, Studio).
> Header, footer, dan identitas halaman non-toko diatur di
> `docs/KATEGORI-SITUS.md`. Dokumen ini tinggal mengatur bagian toko.

Keputusan pemilik **2026-12-14**: vanillate.id dirombak sepenuhnya menjadi toko
top up game bernama **Vanillate Store**. Isi komunitas di beranda dihapus.
Halaman lain yang sudah ada dibiarkan, tetapi dibuat tidak menonjol. Bot
Discord Vanillate.ID cukup tampil sebagai banner kecil di beranda.

Cara kerja toko (Duitku, Sancay, relay, Edge Function) tetap di `docs/TOPUP.md`.

## 1. Susunan situs

| Bagian | Isi |
|---|---|
| Beranda `/` | Tata letak ala aplikasi toko, langsung ke produk (permintaan pemilik 2026-12-14): pita atas gelap yang pendek (judul satu baris + kolom cari, tanpa paragraf dan tanpa label di bawah kolom cari), banner promo dari CMS (carousel, bila ada), Flash Sale dari CMS (bila ada acara, `docs/TOPUP-PROMO.md`), tab kategori + grid ikon game (`StoreCatalog`, 4 kolom di ponsel), cara beli (di dalamnya metode bayar dan tiga jaminan toko, ringkas), banner kecil bot Vanillate.ID, FAQ (dengan data terstruktur `FAQPage`) |
| Menu bawah (ponsel) | `StoreBottomNav`: Beranda, Transaksi, Bantuan. Hanya di `/`, `/topup/*`, `/support`; tombol kembali ke atas dinaikkan, Vani kontak disembunyikan di ponsel |
| Transaksi `/topup/riwayat` | Lacak pesanan (invoice + kontak) dan riwayat pembeli yang login Google, dengan empat saringan status berangka (Semua, Belum Bayar, Diproses, Selesai) yang muat satu baris di ponsel, dihitung di browser tanpa query tambahan, dan tombol Beli lagi yang mengisi ulang formulir beli |
| Menu atas | Top Up, Cek Pesanan, Ketentuan, Bantuan, dan tombol "Top Up Sekarang" (sebelumnya "Gabung Discord") |
| Footer | Tiga kolom: **Top Up** (Top Up Game, Cek Pesanan), **Bantuan** (FAQ, Lapor Pesanan, Kontak), **Ketentuan** (Syarat dan Ketentuan, Kebijakan Refund, Kebijakan Privasi). Baris bawah: Store, Discord, Studio |
| `/topup` | Pengalihan ke `/` (RedirectStub, `noindex`) |
| `/topup/faq` | FAQ lengkap toko per kelompok, data terstruktur `FAQPage` (§4a) |
| `/topup/refund` | Kebijakan Refund lengkap (§4a) |
| `/topup/ketentuan` | Syarat dan Ketentuan toko; refund dan saldo diringkas dan menautkan ke `/topup/refund` |
| `/topup/kontak` | Kontak toko: WhatsApp, email, cara lapor pesanan (§4a) |
| Bantuan `/support` | Khusus top up sejak 2026-12-24. Bot dan aplikasi: `docs/KATEGORI-SITUS.md` › Halaman bantuan |

Teks beranda bisa diubah dari `/admin/halaman` tab Beranda (skema dan teks
bawaan di `src/data/pages.ts`). Nama situs, tagline, dan deskripsi SEO ada di
`src/data/site.ts` dan tab Global.

Logo halaman toko memakai `StoreLogo.astro` (emblem resmi ditambah teks
"Vanillate Store") sampai ada berkas logo Store resmi. Halaman Discord dan
Studio memakai `LogoPNG` "Vanillate Studio".

Gambar banner tampil utuh 3:1 di semua ukuran layar (ukuran unggahan 1500x500).
Bila ada banner teks, ponsel memakai 2:1.

## 2. Alamat yang tidak boleh dipindah atau dihapus

Halaman lama tidak dihapus karena dipakai dari luar website:

| Alamat | Dipakai oleh |
|---|---|
| `/dashboard` (pengalihan ke `/discord/dashboard`) | Footer semua pesan bot dan tautan di kode bot |
| `/privacy`, serta `/terms` dan `/terms-matchmaking` (pengalihan) | Discord Developer Portal dan tautan dari bot |
| `/chat`, serta `/products/vanillateID/` dan `/faq/vanillate-id/` (pengalihan) | Tautan dari bot |
| `/topup/invoice/?id=…&k=…` | Email invoice pembeli |
| `/topup/beli/?g=…` | Kartu katalog |
| `/partnership/*` (pengalihan ke `/studio/kerja-sama`) | Tombol broadcast Discord dan email partner |
| `/blog/*`, `/admin/*` | Mesin pencari, CMS |

`/about` dialihkan ke `/studio` (2026-12-24). `/team`, `/changelog`, dan `/faq`
pindah ke `/studio` atau `/discord`, alamat lamanya tetap sebagai pengalihan
(`docs/KATEGORI-SITUS.md`).

**`/topup/faq`, `/topup/refund`, `/topup/ketentuan`, dan `/topup/kontak` dipakai
untuk verifikasi payment gateway** (keputusan pemilik 2026-12-24): isinya boleh
diperbaiki atau ditambah, alamatnya jangan dihapus, dipindah, atau dialihkan.
Dijaga `tests/sections.test.ts`.

## 3. Yang dihapus

- Seksi beranda: angka komunitas, penghitung game live, kartu bot besar,
  Tentang Kita dan prinsip, marquee Showcase Server, ajakan Gabung Discord.
- Showcase Server sekarang hanya di `/discord/fitur/`. Teks di dashboard
  › Share Server ikut diubah (`src/lib/dashboard/share-server.ts`) dan
  `docs/SHOWCASE-SERVER.md` disesuaikan.

## 4. Ketentuan toko

`/topup/ketentuan` terpisah dari `/terms` karena `/terms` adalah ketentuan bot
yang ditautkan dari Discord Developer Portal. Isinya mengikuti alur di
`docs/TOPUP.md` (batas waktu bayar, status Gagal lalu Dikembalikan, refund
manual). **Perubahan alur pesanan wajib ikut memperbarui halaman ini.**
Payment gateway (Duitku) biasanya memeriksa halaman ketentuan, refund, dan
kontak sebelum akun produksi aktif.

## 4a. Empat halaman informasi toko (2026-12-19)

Permintaan pemilik: tautan khusus untuk FAQ, kebijakan refund, syarat dan
ketentuan, dan kontak (juga yang biasa diminta payment gateway).

| Alamat | Isi | Catatan |
|---|---|---|
| `/topup/faq` | FAQ lengkap: Pemesanan, Pembayaran, Proses dan status, Pesanan gagal dan refund, Saldo | Isi di `src/data/store-info.ts` (satu sumber dengan `FAQPage`). FAQ ringkas beranda tetap dari CMS |
| `/topup/refund` | Kapan dana kembali (tabel keadaan), yang tidak bisa dikembalikan, saldo atau transfer, langkah transfer, aturan saldo | Satu-satunya tempat aturan refund lengkap |
| `/topup/ketentuan` | Syarat dan Ketentuan (alamat lama, sudah ada) | §5 dan §6 hanya ringkasan supaya aturan tidak tertulis dua kali; id `#refund` tetap |
| `/topup/kontak` | Kanal resmi, lokasi usaha dan nomor telepon (`businessAddress` dan `whatsappNumber` di `src/data/support.ts`, wajib sama dengan data di iPaymu), cara lapor pesanan, yang perlu disiapkan, identitas toko | Laporan pesanan terisi otomatis tetap di `/support#lapor-pesanan` |

Keempatnya saling menaut lewat `src/components/topup/StoreInfoNav.astro`,
statis, nol query. Teks dijaga `tests/store-info.test.ts` (tanpa tanda pisah,
tanpa nama penyedia). Waktu transfer refund (keputusan pemilik 2026-12-19): **paling lambat
2 x 24 jam kerja** (Senin sampai Jumat, di luar libur nasional) sejak data
rekening lengkap diterima; tertulis di `/topup/refund` §3 dan §4,
`/topup/ketentuan` §5, dan FAQ. Bukan penarikan Vanillate Wallet di bot (aturan
sendiri, `docs/wallet.md`). Jam layanan belum diputuskan.

**Pembayaran terlambat (2026-12-24).** Teks refund dan FAQ mengikuti
`topup_order_mark_paid`: pesanan biasa yang kedaluwarsa lalu tetap dibayar
diproses dan dikirim; hanya pesanan yang memakai saldo (`credit_used > 0`) yang
tidak dikirim dan pembayarannya menjadi saldo. Mengubah fungsi itu berarti
mengubah `/topup/refund#terlambat`, tabel di atasnya, dan FAQ.

## 5. Biaya sumber daya

- Beranda statis. Satu panggilan RPC `topup_catalog` saat halaman dibuka, sama
  seperti `/topup` sebelumnya. Tanpa polling.
- **Daftar game langsung tampil:** `npm prebuild` (`scripts/topup-ikon.mjs`)
  menyimpan hasil `topup_catalog` yang sudah dipanggil untuk ikon, lalu nama,
  ikon, dan tab ditulis ke HTML saat build (`src/lib/topup/kartu.ts`,
  `simpanan.ts`). Harga dan status habis tidak ikut ditulis karena bisa berubah;
  keduanya muncul setelah RPC selesai. Game yang baru dijual atau dimatikan
  mengikuti RPC, dan daftar tersimpan diperbarui setiap website terbit (minimal
  sekali sehari). Nol panggilan database tambahan.
- Seksi yang dihapus mengurangi beban: `LiveGameCounter` (baca snapshot) tidak
  lagi dimuat di beranda, dan daftar Showcase tidak lagi dibaca saat build
  beranda (tetap dibaca untuk halaman produk).
- Selama toko ditutup (`topup_settings.enabled = false`) RPC mengembalikan
  daftar kosong dan beranda menampilkan pemberitahuan bahwa toko sedang
  disiapkan.

## 6. Nama penyedia tidak disebut di halaman publik

Keputusan pemilik 2026-12-14: nama payment gateway dan distributor tidak ditulis
di teks publik (beranda, ketentuan, FAQ). Pakai sebutan umum "penyedia layanan
pembayaran berizin" dan "distributor". Pesan galat untuk pembeli juga tidak
menyebut nama penyedia (Edge Function `topup` hanya mengirim pesan umum).
Pembeli tetap akan melihat halaman pembayaran penyedia saat checkout; itu tidak
bisa disembunyikan.
