// ─────────────────────────────────────────────────────────────────────────────
// TIGA KATEGORI SITUS (keputusan pemilik 2026-12-24, docs/KATEGORI-SITUS.md)
//
//   store    Vanillate Store   → / dan /topup/*
//   discord  Vanillate.ID      → /discord dan halaman bot
//   studio   Vanillate Studio  → /studio dan semua halaman lain
//
// Satu sumber untuk header, footer, judul SEO, dan gambar pratinjau tautan.
// Kategori ditentukan dari alamat halaman, jadi halaman tidak perlu menulisnya.
// Halaman baru yang tidak terdaftar otomatis masuk Studio.
//
// Berkas murni tanpa alias impor supaya bisa dites (tests/sections.test.ts).
// ─────────────────────────────────────────────────────────────────────────────

export type SectionId = 'store' | 'discord' | 'studio';
export type SectionLink = { label: string; href: string };

export type Section = {
  id: SectionId;
  /** Nama yang tampil di judul tab, footer, dan hak cipta. */
  name: string;
  /** Halaman depan kategori (tujuan logo). */
  home: string;
  /** Kalimat pendek untuk daftar kategori di footer. */
  summary: string;
  description: string;
  tagline: string;
  ogImage: string;
  ogImageAlt: string;
  nav: SectionLink[];
  /** Tombol utama di header. `external` = dibuka di tab baru. */
  cta: SectionLink & { external?: boolean };
  footerLinks: SectionLink[];
};

const BOT_PAGE = '/products/vanillateID';
const BOT_FAQ = '/faq/vanillate-id';

export const sections: Record<SectionId, Section> = {
  store: {
    id: 'store',
    name: 'Vanillate Store',
    home: '/',
    summary: 'Top up game',
    // Deskripsi dan tagline toko dikelola dari CMS (/admin/halaman tab Global);
    // nilai di sini hanya cadangan bila tab itu kosong.
    description:
      'Vanillate Store adalah tempat top up diamond, koin, dan voucher game di Indonesia. Bayar pakai QRIS, virtual account, atau e-wallet, pesanan diproses otomatis.',
    tagline: 'Top up game, dari Indonesia.',
    ogImage: '/og-store.png',
    ogImageAlt: 'Vanillate Store, top up game',
    nav: [
      { label: 'Top Up', href: '/' },
      { label: 'Cek Pesanan', href: '/topup/riwayat' },
      { label: 'Ketentuan', href: '/topup/ketentuan' },
      { label: 'Bantuan', href: '/support' },
    ],
    cta: { label: 'Top Up Sekarang', href: '/#katalog' },
    footerLinks: [
      { label: 'Top Up Game', href: '/' },
      { label: 'Cek Pesanan', href: '/topup/riwayat' },
      { label: 'FAQ', href: '/topup/faq' },
      { label: 'Kebijakan Refund', href: '/topup/refund' },
      { label: 'Syarat dan Ketentuan', href: '/topup/ketentuan' },
      { label: 'Kontak', href: '/topup/kontak' },
      { label: 'Bantuan', href: '/support' },
    ],
  },
  discord: {
    id: 'discord',
    name: 'Vanillate.ID',
    home: '/discord',
    summary: 'Bot dan komunitas Discord',
    description:
      'Vanillate.ID adalah bot Discord berbahasa Indonesia untuk game, kegiatan sosial, dan pengelolaan server. Gratis dan diatur dari Dashboard di website.',
    tagline: 'Bot Discord dari Vanillate Studio.',
    ogImage: '/og-discord.png',
    ogImageAlt: 'Vanillate.ID, bot Discord dari Vanillate Studio',
    nav: [
      { label: 'Discord', href: '/discord' },
      { label: 'Fitur Bot', href: BOT_PAGE },
      { label: 'Panduan', href: BOT_FAQ },
      { label: 'Pembaruan', href: '/changelog' },
      { label: 'Top Up', href: '/' },
    ],
    cta: { label: 'Buka Dashboard', href: '/dashboard' },
    footerLinks: [
      { label: 'Fitur Bot', href: BOT_PAGE },
      { label: 'Dashboard Server', href: '/dashboard' },
      { label: 'Panduan', href: BOT_FAQ },
      { label: 'Catatan Pembaruan', href: '/changelog' },
      { label: 'Ketentuan Bot', href: '/terms' },
      { label: 'Ketentuan Main Lintas Server', href: '/terms-matchmaking' },
      { label: 'Bantuan', href: '/support#lainnya' },
    ],
  },
  studio: {
    id: 'studio',
    name: 'Vanillate Studio',
    home: '/studio',
    summary: 'Tentang kami',
    description:
      'Vanillate Studio adalah tim dari Bekasi di balik Vanillate Store, bot Discord Vanillate.ID, dan aplikasi web Vanillate.',
    tagline: 'Dibuat di Bekasi, Indonesia.',
    ogImage: '/og-image.png',
    ogImageAlt: 'Vanillate Studio',
    nav: [
      { label: 'Tentang', href: '/studio' },
      { label: 'Produk', href: '/products' },
      { label: 'Pengurus', href: '/team' },
      { label: 'Blog', href: '/blog' },
      { label: 'Kerja Sama', href: '/partnership' },
    ],
    cta: { label: 'Top Up Game', href: '/' },
    footerLinks: [
      { label: 'Tentang Kami', href: '/studio' },
      { label: 'Produk', href: '/products' },
      { label: 'Pengurus', href: '/team' },
      { label: 'Blog', href: '/blog' },
      { label: 'Kerja Sama', href: '/partnership' },
      { label: 'Panduan Produk', href: '/faq' },
    ],
  },
};

export const sectionList: Section[] = [sections.store, sections.discord, sections.studio];

/** Awalan alamat per kategori. Yang tidak cocok = studio. */
const PREFIX: Record<'store' | 'discord', string[]> = {
  store: ['/topup', '/support'],
  discord: ['/discord', BOT_PAGE, BOT_FAQ, '/dashboard', '/changelog', '/terms', '/terms-matchmaking'],
};

/** Rapikan alamat: tanpa garis miring penutup, beranda = "/". */
export function normalizePath(pathname: string, base = ''): string {
  const b = base.replace(/\/$/, '');
  const p = pathname.replace(/\/+$/, '') || '/';
  return b && (p === b || p.startsWith(`${b}/`)) ? p.slice(b.length) || '/' : p;
}

/** Cocok per ruas, jadi /topup tidak ikut mencakup /topupan. */
const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export function sectionFor(pathname: string, base = ''): Section {
  const path = normalizePath(pathname, base);
  if (path === '/' || PREFIX.store.some((p) => under(path, p))) return sections.store;
  if (PREFIX.discord.some((p) => under(path, p))) return sections.discord;
  return sections.studio;
}

/** Menu aktif: beranda hanya cocok persis, lainnya termasuk halaman di bawahnya. */
export function isActiveLink(pathname: string, href: string, base = ''): boolean {
  const path = normalizePath(pathname, base);
  return href === '/' ? path === '/' : under(path, href);
}
