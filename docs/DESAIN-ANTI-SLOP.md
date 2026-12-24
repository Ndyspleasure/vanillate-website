# Desain anti AI slop

Daftar periksa desain untuk setiap halaman baru atau halaman yang dirombak di
vanillate.id (toko, CMS, dashboard). Tujuannya: halaman terasa dibuat untuk
Vanillate Store dan pembelinya, bukan template yang bisa dipasang di situs mana pun.

Ringkasan ini ditulis ulang dengan kata-kata sendiri dari tiga sumber yang
dipelajari pada 2026-12-14:

- `anthropics/skills`, skill `frontend-design` (cara merancang dan daftar ciri halaman buatan AI)
- `eid0lon/zero-slop`, skill `no-slop` (katalog pola yang bisa dicari di kode)
- `Leonxlnx/taste-skill` (pemeriksaan di browser pada beberapa lebar layar)

Tidak ada berkas dari repo itu yang disalin ke sini.

## 1. Sebelum menulis kode

1. **Tulis subjek, pengunjung, dan satu tugas utama halaman.** Contoh beranda:
   pembeli game mobile di ponsel, tugasnya memilih game lalu top up. Semua
   keputusan visual diambil dari situ.
2. **Layar pertama menunjukkan produknya.** Untuk toko berarti kolom cari dan
   daftar game, bukan paragraf penjelasan.
3. **Rancang singkat dulu:** warna (pakai token merek di `tailwind.config.mjs`),
   font, sketsa urutan bagian. Lalu tanya: "apakah ini yang akan saya buat untuk
   situs apa pun?" Bila ya, ganti bagian itu dan catat alasannya di PR.
4. **Satu hal yang berani, sisanya tenang.** Sebelum selesai, buang satu hiasan.

## 2. Ciri yang dihindari

Semua boleh dipakai bila memang dibutuhkan isi atau diminta pemilik, tetapi
jangan dipakai karena kebiasaan.

| Ciri | Contoh di kode | Gantinya |
|---|---|---|
| Satu kata di judul dibuat miring atau berwarna lain | `<span class="italic text-amber-400">` | Judul satu warna, kalimatnya yang bekerja |
| Bulatan warna kabur di latar, aurora, partikel | `.aurora`, `blur-3xl`, lingkaran `bg-white/10` | Latar polos |
| Gradasi sebagai hiasan, terutama ungu, biru, merah muda | `bg-gradient-to-br from-violet-500 to-fuchsia-500` | Warna datar dari token merek |
| Efek kaca | `backdrop-blur` + `bg-white/10` | Latar padat (boleh untuk bilah lengket supaya isi di bawahnya tetap terbaca) |
| Semua sudut sama sangat bulat, bayangan tebal di mana-mana | `rounded-3xl`, `shadow-xl` | Tingkatan: wadah `rounded-2xl`, isi `rounded-xl`, kecil `rounded-lg`; bayangan hanya untuk yang benar-benar melayang (menu, dialog) |
| Kartu membesar atau naik saat disentuh | `hover:scale-105`, `hover:-translate-y` | Ubah warna atau garis tepi; gerak hanya untuk aksi pengguna |
| Animasi muncul di setiap bagian | `fade-up` pada tiap section | Paling banyak satu momen gerak; selalu hormati `prefers-reduced-motion` |
| Label kecil huruf kapital di atas setiap judul | `text-xs uppercase tracking-widest` | Hapus, atau tulis sebagai kalimat biasa |
| Nomor 01/02/03 untuk isi yang bukan urutan | | Nomor hanya untuk langkah yang memang berurutan (Cara beli) |
| Isi dipotong jadi kartu identik ikon + judul + paragraf | grid 3 kartu fitur | Daftar biasa, tabel, atau satu kalimat |
| Kata promosi kosong | "seamless", "powerful", "solusi terbaik", "revolusioner" | Kata kerja yang jelas: "Bayar", "Cek pesanan" |
| Angka atau testimoni karangan | "10K+ pembeli", "99,9% sukses" | Hanya angka nyata dari database; tidak ada = tidak ditulis |

## 3. Lantai mutu (wajib, tidak perlu diumumkan)

- Rapi di lebar 390, 768, 1024, dan 1440 px. Beranda toko diperiksa di ponsel lebih dulu.
- Fokus keyboard terlihat. `outline-none` hanya bila ada pengganti (`ring`).
- Kontras teks cukup; teks isi tidak lebih kecil dari 14 px di ponsel.
- Setiap input punya label (boleh `sr-only`), tombol ikon punya nama.
- Keadaan muat, kosong, galat, dan berhasil ditulis jelas: apa yang terjadi dan apa langkah berikutnya.
- Teks tanpa tanda pisah sebagai penghubung (aturan `CLAUDE.md`), tombol menyebut aksinya.
- Nama gerbang pembayaran dan distributor tidak muncul di teks publik.

## 4. Periksa sebelum PR

Cari ciri di atas di berkas yang diubah:

```bash
grep -nE "italic text-|aurora|blur-3xl|bg-gradient|backdrop-blur|rounded-3xl|shadow-(xl|2xl)|hover:scale|hover:-translate-y|uppercase tracking" src/pages/index.astro src/components/topup/*.astro
```

Hasil grep bukan vonis: tiap temuan dinilai, lalu yang dipertahankan diberi
alasan di deskripsi PR. Setelah itu ambil tangkapan layar ponsel dan desktop
(Playwright, mock RPC seperti di PR toko sebelumnya) dan lihat sendiri hasilnya.

## 5. Yang sudah diterapkan

- **Beranda toko (PR #210):**
  - Judul satu warna.
  - Bulatan aurora dihapus.
  - Sudut kolom cari, kotak Cara beli, banner, dan flash sale diturunkan satu tingkat, dan bayangan tebalnya dihapus.
  - Tema banner teks dan kotak flash sale jadi warna datar, tanpa gradasi dan lingkaran hiasan.
  - Kotak inisial game (bila belum ada gambar) dan bilah kuota flash sale jadi warna datar. Label diskon dibuat gelap supaya tetap terbaca di atas gambar apa pun.
  - Gambar game tidak lagi membesar saat disentuh.
  - Kolom CMS `heroTitleAccent` tetap ada tetapi tampil sebagai teks biasa.
- **Halaman top up lain (PR #210):**
  - Transaksi: aurora dihapus, kotak lacak tanpa bayangan tebal, kartu saldo dan kotak inisial game jadi warna datar, label saldo tidak lagi huruf kapital.
  - Footer (semua halaman): judul kolom jadi teks tebal biasa, tagline tanpa font mono.
  - Ketentuan: label di atas judul dihapus, tanggal tanpa font mono.
  - Invoice: label "Nomor invoice" ditulis biasa. Font mono tetap untuk nomor invoice, nomor bayar, dan SN karena itu kode.
  - Beli: kolom isian punya cincin fokus, lencana "Flash sale" dan "Populer" tidak lagi huruf kapital, ruang atas halaman dikurangi di ponsel.
  - Bilah bayar di layar kecil (`#bar`): total dan tombol Bayar selalu terlihat setelah nominal dipilih. Bila ada yang kurang, pesannya tampil di bilah dan bagian yang kurang digulir ke tengah layar.
- **Bantuan `/support` (dirombak):**
  - Judul satu warna tanpa label di atasnya, aurora dan animasi masuk dihapus.
  - Urutan mengikuti tugas: lapor pesanan top up dulu, FAQ toko, lalu bot Discord dan lainnya.
  - Kotak klaim yang tidak bisa dibuktikan ("< 24 jam", "Manusia", "Gratis", "Aktif") dan kartu kanal komunitas dihapus.
  - Formulir bantuan: label opsional dan langkah tanpa huruf kapital mono, tombol tidak bergeser saat disentuh, sudut turun satu tingkat. Font mono tetap untuk nomor WhatsApp, email, Support ID, dan isi pesan.
- **Halaman Discord dan Studio lama (2026-12-24):** fitur bot, produk, pembaruan, panduan, pengurus, founder, kerja sama, blog, dokumen hukum, 404.
  - Warna teks emas dan teal di mode terang digelapkan lewat `textColor` di `tailwind.config.mjs` (minimal 4,5:1). Latar dan garis tetap emas merek. Pakai selalu pasangan `text-amber-600 dark:text-amber-400`.
  - Aurora, gradasi hiasan, kartu miring 3D, judul beraksen, dan animasi masuk dihapus dari kode. `.eyebrow` kini judul kecil biasa untuk daftar samping, bukan label di atas judul.
  - `/discord/pembaruan`: 8 rilis terbaru tampil penuh, sisanya dilipat per bulan (isi tetap ada di HTML).
  - Angka jangkauan dihitung dari daftar server pemakai bot saat build. Klaim "150.000+ anggota aktif", "+300%", dan "Ribuan server" dihapus karena tidak punya sumber.
  - Ponsel: Vani (tombol Bantuan) pindah ke kanan bawah dan mengecil supaya tidak menutupi tombol isi halaman.
- **Belum diubah, dengan alasan:**
  - Palet krem, hitam, dan kuning adalah warna merek Vanillate.
  - Font isi Inter dipakai di seluruh situs, jadi menggantinya perlu keputusan terpisah.
  - Halaman lama (`/products`; `/about` sudah diganti `/studio`) masih memakai judul beraksen. Ikut dibereskan saat halaman itu dirombak.
