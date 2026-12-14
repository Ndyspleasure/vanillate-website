// ─────────────────────────────────────────────────────────────────────────────
// KONTEN HALAMAN PUBLIK YANG DIKELOLA DARI CMS
//
// Tujuannya: teks di halaman publik bisa diubah dari /admin/halaman tanpa
// menyentuh source code. Polanya sama dengan Partnership (bagian 14 skema):
//
//   Supabase page_content  →  scripts/sync-content.mjs  →  synced/pages.json
//                                                        →  modul ini  →  halaman
//
// Dua hal yang membuat ini aman dipakai:
//   • DEFAULTS di bawah adalah teks yang sedang tayang. Field yang dikosongkan
//     di CMS otomatis kembali memakai default, jadi halaman TIDAK PERNAH kosong.
//   • SCHEMAS mendeskripsikan form di panel admin. Menambah field baru cukup
//     menambah satu entri di sini — panelnya ikut bertambah sendiri.
// ─────────────────────────────────────────────────────────────────────────────

import pagesData from './synced/pages.json';

export type FieldType = 'text' | 'textarea' | 'list' | 'pairs';

export type Field = {
  key: string;
  label: string;
  type: FieldType;
  help?: string;
};

export type PageSchema = {
  key: string;
  label: string;
  description: string;
  fields: Field[];
};

export type Pair = { title: string; desc: string };

// ─── Skema form di panel admin ───────────────────────────────────────────────
export const pageSchemas: PageSchema[] = [
  {
    key: 'home',
    label: 'Beranda (Vanillate Store)',
    description: 'Halaman depan toko top up: hero, katalog game, cara beli, metode bayar, banner bot, dan FAQ.',
    fields: [
      { key: 'heroEyebrow', label: 'Eyebrow hero', type: 'text' },
      { key: 'heroTitle', label: 'Judul hero (sebelum kata beraksen)', type: 'text' },
      { key: 'heroTitleAccent', label: 'Kata beraksen (miring, warna emas)', type: 'text' },
      { key: 'heroLead', label: 'Paragraf hero', type: 'textarea' },
      { key: 'catalogTitle', label: 'Judul section daftar game', type: 'text' },
      { key: 'stepsTitle', label: 'Judul section cara beli', type: 'text' },
      { key: 'steps', label: 'Langkah cara beli', type: 'pairs', help: 'Satu per baris: Judul | Deskripsi' },
      { key: 'payTitle', label: 'Judul section metode bayar', type: 'text' },
      { key: 'payDesc', label: 'Deskripsi metode bayar', type: 'textarea' },
      { key: 'payMethods', label: 'Daftar metode bayar', type: 'list', help: 'Satu per baris, tampil sebagai label' },
      { key: 'botTitle', label: 'Judul banner bot Discord', type: 'text' },
      { key: 'botText', label: 'Teks banner bot Discord', type: 'text' },
      { key: 'botCtaLabel', label: 'Label tombol banner bot', type: 'text' },
      { key: 'faqTitle', label: 'Judul section FAQ', type: 'text' },
      { key: 'faqs', label: 'Pertanyaan umum', type: 'pairs', help: 'Satu per baris: Pertanyaan | Jawaban' },
    ],
  },
  {
    key: 'products',
    label: 'Game & Bot',
    description: 'Hero, langkah mulai, alasan betah, dan CTA di halaman /products.',
    fields: [
      { key: 'heroEyebrow', label: 'Eyebrow hero', type: 'text' },
      { key: 'heroTitle', label: 'Judul hero (sebelum kata beraksen)', type: 'text' },
      { key: 'heroTitleAccent', label: 'Kata beraksen', type: 'text' },
      { key: 'heroTitleEnd', label: 'Judul hero (setelah kata beraksen)', type: 'text' },
      { key: 'heroLead', label: 'Paragraf hero', type: 'textarea' },
      { key: 'stepsEyebrow', label: 'Eyebrow section langkah', type: 'text' },
      { key: 'stepsTitle', label: 'Judul section langkah', type: 'text' },
      { key: 'stepsLead', label: 'Deskripsi section langkah', type: 'textarea' },
      { key: 'whyEyebrow', label: 'Eyebrow section alasan betah', type: 'text' },
      { key: 'whyTitle', label: 'Judul section alasan betah', type: 'text' },
      { key: 'whyLead', label: 'Deskripsi section alasan betah', type: 'textarea' },
      { key: 'faqEyebrow', label: 'Eyebrow section FAQ', type: 'text' },
      { key: 'faqTitle', label: 'Judul section FAQ', type: 'text' },
      { key: 'faqLead', label: 'Deskripsi section FAQ', type: 'textarea' },
      { key: 'ctaTitle', label: 'Judul CTA penutup', type: 'text' },
      { key: 'ctaText', label: 'Teks CTA penutup', type: 'textarea' },
    ],
  },
  {
    key: 'about',
    label: 'Tentang',
    description: 'Hero halaman Tentang.',
    fields: [
      { key: 'heroEyebrow', label: 'Eyebrow hero', type: 'text' },
      { key: 'heroTitle', label: 'Judul hero (sebelum kata beraksen)', type: 'text' },
      { key: 'heroTitleAccent', label: 'Kata beraksen', type: 'text' },
      { key: 'heroTitleEnd', label: 'Judul hero (setelah kata beraksen)', type: 'text' },
      { key: 'heroLead', label: 'Paragraf hero', type: 'textarea' },
    ],
  },
  {
    key: 'support',
    label: 'Bantuan',
    description: 'Pengantar halaman bantuan.',
    fields: [
      { key: 'heroLead', label: 'Paragraf pengantar', type: 'textarea' },
    ],
  },
  {
    key: 'global',
    label: 'Global',
    description: 'Teks yang dipakai lintas halaman: tagline, deskripsi SEO, dan footer.',
    fields: [
      { key: 'tagline', label: 'Tagline situs', type: 'text', help: 'Ikut tampil di judul SEO halaman depan.' },
      { key: 'description', label: 'Deskripsi SEO & footer', type: 'textarea' },
      { key: 'footerTagline', label: 'Teks kecil kanan bawah footer', type: 'text' },
    ],
  },
];

// ─── Teks bawaan (yang sedang tayang) ────────────────────────────────────────
export const pageDefaults: Record<string, Record<string, any>> = {
  home: {
    heroEyebrow: 'Vanillate Store',
    heroTitle: 'Top up game cepat,',
    heroTitleAccent: 'langsung masuk.',
    heroLead:
      'Pilih game, isi ID akun, lalu bayar pakai QRIS, virtual account, atau e-wallet. Pesanan diproses otomatis begitu pembayaran diterima.',
    catalogTitle: 'Pilih game',
    stepsTitle: 'Cara beli',
    steps: [
      { title: 'Pilih game dan nominal', desc: 'Cari game favoritmu, lalu pilih jumlah diamond, koin, atau voucher yang kamu mau.' },
      { title: 'Isi ID akun', desc: 'Masukkan ID akun game dengan benar. Untuk game tertentu, nama akunmu dicek dulu sebelum bayar.' },
      { title: 'Bayar dan selesai', desc: 'Bayar lewat metode pilihanmu. Pesanan dikirim otomatis dan kamu menerima tautan invoice untuk memantau statusnya.' },
    ],
    payTitle: 'Bayar dengan cara yang kamu suka',
    payDesc: 'Pembayaran diproses oleh penyedia layanan pembayaran berizin di Indonesia. Metode yang tersedia ditampilkan saat checkout beserta biayanya.',
    payMethods: ['QRIS', 'Virtual Account', 'E-wallet'],
    botTitle: 'Punya server Discord?',
    botText: 'Pasang Vanillate.ID, bot Discord kami untuk game dan fitur server. Gratis.',
    botCtaLabel: 'Lihat bot',
    faqTitle: 'Pertanyaan umum',
    faqs: [
      { title: 'Berapa lama pesanan diproses?', desc: 'Biasanya beberapa menit setelah pembayaran diterima. Status terbaru selalu bisa dilihat di halaman invoice.' },
      { title: 'Bagaimana cara mengecek pesanan?', desc: 'Buka Cek Pesanan, lalu masukkan nomor invoice dan email atau WhatsApp yang kamu pakai saat membeli.' },
      { title: 'Bagaimana kalau pesanan gagal?', desc: 'Pesanan yang gagal diproses akan kami bantu sampai dana dikembalikan. Hubungi bantuan dengan menyertakan nomor invoice.' },
      { title: 'Kalau saya salah mengisi ID akun?', desc: 'Periksa ID sebelum membayar. Top up yang sudah terkirim ke ID yang salah tidak bisa ditarik kembali.' },
    ],
  },
  products: {
    heroEyebrow: 'Game & Bot',
    heroTitle: 'Game dan bot untuk',
    heroTitleAccent: 'main',
    heroTitleEnd: 'bareng.',
    heroLead:
      'Semua yang ada di sini lahir dari komunitas Vanillate dan dirawat bersama anggotanya. Pasang di servermu, ajak teman, lalu main. Bingung mulai dari mana? Panduannya ada di FAQ.',
    stepsEyebrow: 'Cara Mulai',
    stepsTitle: 'Tiga langkah, langsung main.',
    stepsLead:
      'Tanpa setup rumit. Cara pasangnya menyesuaikan: undang ke server, unduh aplikasinya, atau buka langsung di web.',
    whyEyebrow: 'Kenapa Betah',
    whyTitle: 'Kenapa komunitas ini bertahan.',
    whyLead: 'Banyak game dan bot serupa di luar sana. Ini alasan anggota kami memilih tinggal.',
    faqEyebrow: 'FAQ',
    faqTitle: 'Pertanyaan yang sering muncul.',
    faqLead:
      'Mau detail? Semua panduan ada di FAQ, dikelompokkan per kategori. Belum ketemu jawabannya? Tanya saja di Discord, ada yang siap membantu.',
    ctaTitle: 'Masih bingung?',
    ctaText: 'Baca FAQ lengkapnya, atau tanya langsung di Discord kami.',
  },
  about: {
    heroEyebrow: 'Tentang Kita',
    heroTitle: 'Komunitas kecil,',
    heroTitleAccent: 'hangat',
    heroTitleEnd: 'dan terus tumbuh.',
    heroLead:
      'Vanillate Studio adalah komunitas Indonesia yang berkumpul untuk main, ngobrol, dan membuat hal seru bersama. Game dan bot kami lahir dari obrolan anggota, lalu dirawat supaya rumah ini tetap nyaman.',
  },
  support: {
    heroLead:
      'Ceritakan kendalamu lewat formulir singkat, lalu lanjutkan ke WhatsApp atau email dengan pesan yang sudah tersusun rapi. Atau langsung gabung ke Discord dan tanya ke pengurus serta anggota yang siap membantu.',
  },
  global: {
    tagline: 'Top up game cepat, aman, dan otomatis.',
    description:
      'Vanillate Store adalah tempat top up diamond, koin, dan voucher game di Indonesia. Bayar pakai QRIS, virtual account, atau e-wallet, pesanan diproses otomatis.',
    footerTagline: 'Top up game, dari Indonesia.',
  },
};

/** Nilai dianggap "diisi" bila bukan string kosong maupun array kosong. */
function terisi(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * Konten satu halaman: nilai dari CMS ditimpakan di atas default.
 *
 * Field yang dikosongkan admin sengaja jatuh kembali ke default, bukan menjadi
 * string kosong — supaya menghapus isi di panel tidak pernah menghasilkan
 * judul kosong atau section melayang di halaman publik.
 */
export function pageContent<T extends Record<string, any> = Record<string, any>>(key: string): T {
  const defaults = pageDefaults[key] ?? {};
  const cms = ((pagesData as Record<string, any>).pages?.[key] ?? {}) as Record<string, any>;
  const hasil: Record<string, any> = { ...defaults };
  for (const [k, v] of Object.entries(cms)) {
    if (terisi(v)) hasil[k] = v;
  }
  return hasil as T;
}
