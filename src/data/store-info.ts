// ─────────────────────────────────────────────────────────────────────────────
// Halaman informasi Vanillate Store: FAQ, Kebijakan Refund, Syarat dan
// Ketentuan, dan Kontak (docs/BERANDA-TOKO.md §4a).
//
// Satu sumber untuk:
//   • alamat keempat halaman (dipakai navigasi antarhalaman, footer, bantuan)
//   • isi FAQ toko per kelompok (dipakai halaman /topup/faq dan data
//     terstruktur FAQPage di halaman itu)
//
// Isi mengikuti alur toko di docs/TOPUP.md dan docs/TOPUP-SALDO.md. Perubahan
// alur pesanan wajib ikut memperbarui teks di sini.
//
// Aturan teks (dijaga tests/store-info.test.ts):
//   • tanpa tanda pisah sebagai penghubung kalimat (CLAUDE.md)
//   • nama payment gateway dan distributor tidak disebut (keputusan pemilik
//     2026-12-14, docs/BERANDA-TOKO.md §6)
//   • tanpa janji waktu atau angka yang tidak dijamin sistem
//
// Berkas murni tanpa alias impor supaya bisa dites dengan node --test.
// ─────────────────────────────────────────────────────────────────────────────

export type StoreLink = {
  key: 'faq' | 'refund' | 'ketentuan' | 'kontak';
  label: string;
  href: string;
  desc: string;
};

/** Empat halaman informasi toko, urutan tampil di navigasi antarhalaman. */
export const storeLinks: StoreLink[] = [
  { key: 'faq', label: 'FAQ', href: '/topup/faq', desc: 'Jawaban pertanyaan yang sering ditanyakan pembeli.' },
  { key: 'refund', label: 'Kebijakan Refund', href: '/topup/refund', desc: 'Kapan dana kembali, caranya, dan apa yang tidak bisa dikembalikan.' },
  { key: 'ketentuan', label: 'Syarat dan Ketentuan', href: '/topup/ketentuan', desc: 'Aturan pembelian, keluhan, dan data pembeli di Vanillate Store.' },
  { key: 'kontak', label: 'Kontak', href: '/topup/kontak', desc: 'WhatsApp, email, dan cara melaporkan pesanan.' },
];

export function storeLink(key: StoreLink['key']): StoreLink {
  const l = storeLinks.find((x) => x.key === key);
  if (!l) throw new Error(`storeLink tidak dikenal: ${key}`);
  return l;
}

export type StoreFaqItem = { q: string; a: string };
export type StoreFaqGroup = { id: string; title: string; items: StoreFaqItem[] };

/**
 * FAQ toko. Jawaban berupa teks biasa (tanpa HTML) karena juga masuk data
 * terstruktur FAQPage. Tautan ditambahkan halaman di bawah tiap kelompok.
 */
export const storeFaq: StoreFaqGroup[] = [
  {
    id: 'pemesanan',
    title: 'Pemesanan',
    items: [
      {
        q: 'Bagaimana cara top up di Vanillate Store?',
        a: 'Pilih game di beranda, pilih nominal, isi ID akun (dan server atau zona bila diminta), pilih metode pembayaran, isi email, lalu bayar. Setelah pembayaran diterima, pesanan dikirim otomatis ke akun game kamu.',
      },
      {
        q: 'Apakah saya harus membuat akun untuk membeli?',
        a: 'Tidak. Kamu bisa membeli tanpa masuk. Masuk dengan Google hanya diperlukan untuk melihat riwayat pembelian di satu tempat dan untuk memakai saldo.',
      },
      {
        q: 'Di mana saya menemukan ID akun game?',
        a: 'ID akun biasanya ada di halaman profil di dalam game. Beberapa game juga meminta server atau zona, yang tampil di dekat ID. Formulir pembelian menampilkan petunjuk sesuai game yang kamu pilih.',
      },
      {
        q: 'Kenapa nama akun muncul sebelum saya membayar?',
        a: 'Untuk sebagian game, kami menampilkan nama akun dari ID yang kamu isi supaya kamu bisa memastikan tujuannya benar. Bila nama yang muncul bukan akunmu, periksa lagi ID dan servernya sebelum membayar.',
      },
      {
        q: 'Kenapa email wajib diisi?',
        a: 'Email dipakai untuk mengirim bukti pesanan, mengecek pesanan, dan menyimpan saldo bila dana pesanan yang gagal dikembalikan. Pastikan email yang kamu isi aktif dan benar.',
      },
      {
        q: 'Apakah harga bisa berubah?',
        a: 'Bisa. Harga yang berlaku adalah harga yang tampil saat kamu membuat pesanan. Bila harga berubah ketika kamu sedang checkout, sistem menolak pesanan dan memintamu memeriksa harga baru, supaya kamu tidak membayar harga yang berbeda dari yang kamu lihat.',
      },
    ],
  },
  {
    id: 'pembayaran',
    title: 'Pembayaran',
    items: [
      {
        q: 'Metode pembayaran apa saja yang tersedia?',
        a: 'QRIS, virtual account bank, e-wallet, dan metode lain yang tampil di halaman pembelian. Daftar dan biaya setiap metode ditampilkan sebelum kamu membayar.',
      },
      {
        q: 'Apakah ada biaya tambahan?',
        a: 'Sebagian metode pembayaran mengenakan biaya layanan. Besarnya ditampilkan di samping metode itu dan sudah termasuk dalam total sebelum kamu membayar. Tidak ada biaya lain setelah itu.',
      },
      {
        q: 'Berapa lama batas waktu pembayaran?',
        a: 'Batas waktu tertera di halaman invoice setelah kamu membuat pesanan. Pesanan yang belum dibayar sampai batas itu otomatis kedaluwarsa.',
      },
      {
        q: 'Saya sudah membayar, tetapi status masih Menunggu pembayaran.',
        a: 'Konfirmasi dari penyedia pembayaran kadang butuh beberapa saat. Muat ulang halaman invoice. Bila status tidak berubah 10 menit setelah membayar, laporkan pesanan itu lewat halaman Kontak dengan nomor invoice dan bukti bayar.',
      },
      {
        q: 'Bagaimana kalau saya membayar setelah batas waktu lewat?',
        a: 'Sebaiknya buat pesanan baru. Bila pembayaranmu terlanjur kami terima, pesanan biasa tetap diproses dan dikirim. Pengecualiannya pesanan yang memakai saldo: pesanan itu tidak dikirim, saldo yang terpakai kembali, dan pembayaranmu dicatat sebagai saldo Vanillate Store pada email pesanan.',
      },
      {
        q: 'Apakah pembayaran di Vanillate Store aman?',
        a: 'Pembayaran diproses oleh penyedia layanan pembayaran berizin. Kami tidak menyimpan data kartu dan tidak pernah meminta PIN, kode OTP, atau kata sandi akun game.',
      },
    ],
  },
  {
    id: 'proses',
    title: 'Proses dan status pesanan',
    items: [
      {
        q: 'Berapa lama pesanan diproses?',
        a: 'Pesanan diproses otomatis setelah pembayaran diterima, umumnya dalam beberapa menit. Saat ramai atau saat ada gangguan dari pihak pengirim, prosesnya bisa lebih lama. Sistem mencoba mengirim ulang otomatis dan tim kami diberi tahu.',
      },
      {
        q: 'Bagaimana cara mengecek pesanan?',
        a: 'Buka halaman invoice dari tautan di email, atau buka menu Transaksi lalu masukkan nomor invoice dan email atau WhatsApp yang kamu pakai saat membeli. Bila kamu masuk dengan Google, semua pesananmu tampil di Transaksi.',
      },
      {
        q: 'Apa arti setiap status pesanan?',
        a: 'Menunggu pembayaran berarti pembayaran belum diterima. Pembayaran diterima dan Sedang diproses berarti item sedang dikirim ke akunmu. Berhasil berarti item sudah terkirim. Gagal berarti item tidak bisa dikirim dan dana kamu berhak dikembalikan. Kedaluwarsa berarti pesanan tidak dibayar sampai batas waktu. Dana dikembalikan berarti dana sudah masuk saldo atau sudah ditransfer.',
      },
      {
        q: 'Status Berhasil, tetapi item belum masuk ke akun.',
        a: 'Keluar lalu masuk lagi ke game, karena beberapa game baru menampilkan item setelah dimuat ulang. Bila tetap belum ada, laporkan lewat halaman Kontak dengan nomor invoice dan tangkapan layar akun.',
      },
      {
        q: 'Saya kehilangan tautan invoice.',
        a: 'Cari email dari Vanillate Store di kotak masuk atau folder spam. Bisa juga lewat menu Transaksi dengan nomor invoice dan email pesanan, atau masuk dengan Google bila email itu akun Google kamu.',
      },
    ],
  },
  {
    id: 'refund',
    title: 'Pesanan gagal dan refund',
    items: [
      {
        q: 'Bagaimana kalau pesanan saya gagal?',
        a: 'Bila pesanan berstatus Gagal setelah kamu membayar, dana kamu dikembalikan penuh. Di halaman invoice kamu memilih jadikan saldo (seketika) atau transfer (dikirim paling lambat 2 x 24 jam kerja setelah data rekening kami terima, jam kerja Senin sampai Jumat di luar hari libur nasional). Rincian lengkap ada di halaman Kebijakan Refund.',
      },
      {
        q: 'Apakah pesanan yang Berhasil bisa dibatalkan atau dikembalikan?',
        a: 'Tidak. Item yang sudah terkirim ke akun game tidak bisa ditarik kembali, termasuk bila ID yang diisi ternyata salah. Pastikan ID dan server benar sebelum membayar.',
      },
      {
        q: 'Kalau saya salah mengisi ID akun?',
        a: 'Bila belum membayar, buat pesanan baru dengan ID yang benar dan biarkan pesanan lama kedaluwarsa. Bila sudah membayar dan item terkirim ke ID yang salah, top up tidak bisa ditarik kembali.',
      },
      {
        q: 'Bisakah saya membatalkan pesanan yang belum dibayar?',
        a: 'Tidak perlu. Pesanan yang belum dibayar tidak ditagih dan akan kedaluwarsa sendiri saat batas waktunya lewat.',
      },
    ],
  },
  {
    id: 'saldo',
    title: 'Saldo Vanillate Store',
    items: [
      {
        q: 'Apa itu saldo Vanillate Store?',
        a: 'Saldo adalah dana pengembalian dari pesanan yang gagal, atau dari pembayaran terlambat untuk pesanan yang memakai saldo. Saldo tercatat pada email pesanan dan bisa dipakai untuk pembelian berikutnya.',
      },
      {
        q: 'Bagaimana cara memakai saldo?',
        a: 'Masuk dengan akun Google yang memakai email yang sama dengan email pesanan, lalu centang Pakai saldo saat membeli. Bila saldo tidak cukup, sisanya dibayar dengan metode pembayaran biasa.',
      },
      {
        q: 'Apakah saldo punya masa berlaku?',
        a: 'Tidak. Saldo tidak kedaluwarsa.',
      },
      {
        q: 'Bisakah saldo diisi sendiri, ditarik, atau dipindahkan?',
        a: 'Tidak. Saldo hanya berasal dari pengembalian dana, tidak bisa ditarik menjadi uang, dan tidak bisa dipindahkan ke email lain.',
      },
    ],
  },
];

/** Semua pertanyaan dalam satu daftar (untuk data terstruktur FAQPage). */
export function allStoreFaq(): StoreFaqItem[] {
  return storeFaq.flatMap((g) => g.items);
}
