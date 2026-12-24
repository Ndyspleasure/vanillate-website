// Konfigurasi global situs. Ubah nilai di sini untuk update satu tempat.

export const site = {
  // Nama toko. Dipakai halaman toko, invoice, dan ketentuan pembelian.
  name: 'Vanillate Store',
  // Nama perusahaan/tim. Dipakai Studio, blog, dan data Organization.
  studioName: 'Vanillate Studio',
  // Nama situs untuk Google (satu nama per domain) dan og:site_name.
  shortName: 'Vanillate',
  tagline: 'Top up game cepat, aman, dan otomatis.',
  description:
    'Vanillate Store adalah tempat top up diamond, koin, dan voucher game di Indonesia. Bayar pakai QRIS, virtual account, atau e-wallet, pesanan diproses otomatis.',
  url: 'https://vanillate.id',
  locale: 'id-ID',

  // Google Search Console verification
  googleSiteVerification: 'U25-rJMHaxtxI6CT73HN72IctS63oFj1X_bl-iHc_to',

  // Tautan eksternal.
  // Repository GitHub sengaja tidak ditautkan di situs publik.
  // Kanal WhatsApp & email support dikelola di src/data/support.ts.
  links: {
    discordSupport: 'https://discord.gg/A7n88d6uRW',
  },

  // Halaman legal
  legal: {
    termsUrl: '/discord/ketentuan/',
    privacyUrl: '/privacy',
  },
} as const;

// Menu header dan footer per kategori ada di src/data/sections.ts.

// Langkah mulai main. Sengaja netral platform: tiap game atau bot punya cara
// pasang sendiri (undang ke server, unduh aplikasi, buka di web), dan detail
// teknisnya dijelaskan di halaman masing-masing.
export const inviteSteps = [
  {
    title: 'Kenali yang tersedia',
    desc: 'Lihat game dan bot yang bisa dipakai, lengkap dengan fitur dan panduannya. Pilih yang paling cocok untuk servermu.',
  },
  {
    title: 'Ajak ke servermu',
    desc: 'Satu klik dari halaman game atau bot: undang ke server, unduh aplikasinya, atau langsung buka di web. Tanpa setup rumit.',
  },
  {
    title: 'Main bareng',
    desc: 'Ajak teman-temanmu ikut. Progres tersimpan otomatis, jadi serunya berlanjut di mana pun kamu bermain.',
  },
] as const;

// Alasan betah di komunitas ini. Dipakai di /studio/produk.
export const whyVanillate = [
  {
    title: 'Bikin server jadi ramai',
    desc: 'Server yang mulai sepi bisa hidup lagi. Game dan bot kami mengajak anggota kembali ngobrol dan bercanda bareng.',
  },
  {
    title: 'Dirawat, bukan ditinggal',
    desc: 'Pembaruan rutin dan perbaikan cepat. Setiap catatan pembaruan menunjukkan apa yang berubah.',
  },
  {
    title: 'Bahasa dan budaya kita',
    desc: 'Dari kamus lebih dari 24.000 kata sampai candaan lokal, semuanya dibuat untuk pemain Indonesia, bukan sekadar hasil terjemahan.',
  },
  {
    title: 'Gratis untuk semua',
    desc: 'Semua inti permainan bisa dinikmati tanpa bayar. Tidak ada fitur penting yang dikunci di balik langganan wajib.',
  },
] as const;
