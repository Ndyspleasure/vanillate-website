# vanillate.id = Vanillate Store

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
| Footer | Kolom **Vanillate Store** (Top Up, Cek Pesanan, Ketentuan dan Refund, Bantuan) dan **Lainnya** (Bot Vanillate.ID, Dashboard Server, Blog, Kerja Sama, Ketentuan Bot, Privacy) |
| `/topup` | Pengalihan ke `/` (RedirectStub, `noindex`) |
| `/topup/ketentuan` | Ketentuan dan Kebijakan Refund toko |
| Bantuan `/support` | Pilihan produk baru "Vanillate Store (Top Up)" di formulir |

Teks beranda bisa diubah dari `/admin/halaman` tab Beranda (skema dan teks
bawaan di `src/data/pages.ts`). Nama situs, tagline, dan deskripsi SEO ada di
`src/data/site.ts` dan tab Global.

## 2. Alamat yang tidak boleh dipindah atau dihapus

Halaman lama tidak dihapus karena dipakai dari luar website:

| Alamat | Dipakai oleh |
|---|---|
| `/dashboard` | Footer semua pesan bot dan tautan di kode bot |
| `/terms`, `/privacy`, `/terms-matchmaking` | Discord Developer Portal dan tautan dari bot |
| `/products/vanillateID/`, `/faq/vanillate-id/`, `/chat` | Tautan dari bot |
| `/topup/invoice/?id=…&k=…` | Email invoice pembeli |
| `/topup/beli/?g=…` | Kartu katalog |
| `/blog/*`, `/partnership/*`, `/admin/*` | Mesin pencari, portal partner, CMS |

Halaman komunitas lama (`/about`, `/team`, `/changelog`, `/faq`) masih ada di
alamatnya tetapi tidak lagi ditautkan dari menu atau footer. Menghapusnya
adalah keputusan terpisah dari pemilik.

## 3. Yang dihapus

- Seksi beranda: angka komunitas, penghitung game live, kartu bot besar,
  Tentang Kita dan prinsip, marquee Showcase Server, ajakan Gabung Discord.
- Showcase Server sekarang hanya di `/products/vanillateID/`. Teks di dashboard
  › Share Server ikut diubah (`src/lib/dashboard/share-server.ts`) dan
  `docs/SHOWCASE-SERVER.md` disesuaikan.

## 4. Ketentuan toko

`/topup/ketentuan` terpisah dari `/terms` karena `/terms` adalah ketentuan bot
yang ditautkan dari Discord Developer Portal. Isinya mengikuti alur di
`docs/TOPUP.md` (batas waktu bayar, status Gagal lalu Dikembalikan, refund
manual). **Perubahan alur pesanan wajib ikut memperbarui halaman ini.**
Payment gateway (Duitku) biasanya memeriksa halaman ketentuan, refund, dan
kontak sebelum akun produksi aktif.

## 5. Biaya sumber daya

- Beranda statis. Satu panggilan RPC `topup_catalog` saat halaman dibuka, sama
  seperti `/topup` sebelumnya. Tanpa polling.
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
