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
/** Satu kolom footer: judul dan tautan yang sejenis. */
export type LinkGroup = { title: string; links: SectionLink[] };

export type Section = {
  id: SectionId;
  /** Nama yang tampil di judul tab, footer, dan hak cipta. */
  name: string;
  /** Halaman depan kategori (tujuan logo). */
  home: string;
  /** Kalimat pendek untuk daftar kategori di menu ponsel. */
  summary: string;
  /** Halaman bantuan kategori ini. */
  help: string;
  /** Nama pendek untuk baris pindah kategori di footer. */
  short: string;
  description: string;
  tagline: string;
  ogImage: string;
  ogImageAlt: string;
  nav: SectionLink[];
  /** Tombol utama di header. Tombol Discord diganti tautan undangan bot (Header.astro). */
  cta: SectionLink;
  /** Kolom footer, tepat tiga: isi kategori, bantuan, lalu ketentuan atau kerja sama. */
  footer: LinkGroup[];
};

const BOT_PAGE = '/discord/fitur';
const BOT_FAQ = '/discord/panduan';

export const sections: Record<SectionId, Section> = {
  store: {
    id: 'store',
    name: 'Vanillate Store',
    home: '/',
    summary: 'Top up game',
    short: 'Store',
    help: '/support',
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
    footer: [
      {
        title: 'Top Up',
        links: [
          { label: 'Top Up Game', href: '/' },
          { label: 'Cek Pesanan', href: '/topup/riwayat' },
        ],
      },
      {
        title: 'Bantuan',
        links: [
          { label: 'FAQ', href: '/topup/faq' },
          { label: 'Lapor Pesanan', href: '/support#lapor-pesanan' },
          { label: 'Kontak', href: '/topup/kontak' },
        ],
      },
      {
        title: 'Ketentuan',
        links: [
          { label: 'Syarat dan Ketentuan', href: '/topup/ketentuan' },
          { label: 'Kebijakan Refund', href: '/topup/refund' },
          { label: 'Kebijakan Privasi', href: '/privacy' },
        ],
      },
    ],
  },
  discord: {
    id: 'discord',
    name: 'Vanillate.ID',
    home: '/discord',
    summary: 'Bot dan komunitas Discord',
    short: 'Discord',
    help: '/discord/bantuan',
    description:
      'Vanillate.ID adalah bot Discord berbahasa Indonesia untuk game, kegiatan sosial, dan pengelolaan server. Gratis dan diatur dari Dashboard di website.',
    tagline: 'Bot Discord dari Vanillate Studio.',
    ogImage: '/og-discord.png',
    ogImageAlt: 'Vanillate.ID, bot Discord dari Vanillate Studio',
    nav: [
      { label: 'Discord', href: '/discord' },
      { label: 'Fitur Bot', href: BOT_PAGE },
      { label: 'Panduan', href: BOT_FAQ },
      { label: 'Pembaruan', href: '/discord/pembaruan' },
      { label: 'Dashboard', href: '/discord/dashboard' },
    ],
    cta: { label: 'Undang Bot', href: '/discord' },
    footer: [
      {
        title: 'Bot Discord',
        links: [
          { label: 'Fitur Bot', href: BOT_PAGE },
          { label: 'Dashboard Server', href: '/discord/dashboard' },
          { label: 'Catatan Pembaruan', href: '/discord/pembaruan' },
        ],
      },
      {
        title: 'Bantuan',
        links: [
          { label: 'Panduan', href: BOT_FAQ },
          { label: 'Hubungi Kami', href: '/discord/bantuan' },
        ],
      },
      {
        title: 'Ketentuan',
        links: [
          { label: 'Ketentuan Bot', href: '/discord/ketentuan' },
          { label: 'Main Lintas Server', href: '/discord/ketentuan-matchmaking' },
          { label: 'Kebijakan Privasi', href: '/privacy' },
        ],
      },
    ],
  },
  studio: {
    id: 'studio',
    name: 'Vanillate Studio',
    home: '/studio',
    summary: 'Tentang kami',
    short: 'Studio',
    help: '/studio/bantuan',
    description:
      'Vanillate Studio adalah tim dari Bekasi di balik Vanillate Store, bot Discord Vanillate.ID, dan aplikasi web Vanillate.',
    tagline: 'Dibuat di Bekasi, Indonesia.',
    ogImage: '/og-image.png',
    ogImageAlt: 'Vanillate Studio',
    nav: [
      { label: 'Tentang', href: '/studio' },
      { label: 'Produk', href: '/studio/produk' },
      { label: 'Pengurus', href: '/studio/pengurus' },
      { label: 'Blog', href: '/blog' },
      { label: 'Kerja Sama', href: '/studio/kerja-sama' },
    ],
    cta: { label: 'Hubungi Kami', href: '/studio/bantuan' },
    footer: [
      {
        title: 'Studio',
        links: [
          { label: 'Tentang Kami', href: '/studio' },
          { label: 'Produk', href: '/studio/produk' },
          { label: 'Pengurus', href: '/studio/pengurus' },
          { label: 'Blog', href: '/blog' },
        ],
      },
      {
        title: 'Kerja Sama',
        links: [
          { label: 'Semua Kerja Sama', href: '/studio/kerja-sama' },
          { label: 'Campaign Discord', href: '/studio/kerja-sama/campaign' },
          { label: 'Hosting dan Bot', href: '/studio/kerja-sama/jasa' },
        ],
      },
      {
        title: 'Bantuan',
        links: [
          { label: 'Panduan Produk', href: '/studio/panduan' },
          { label: 'Hubungi Kami', href: '/studio/bantuan' },
          { label: 'Kebijakan Privasi', href: '/privacy' },
        ],
      },
    ],
  },
};

export const sectionList: Section[] = [sections.store, sections.discord, sections.studio];

/** Awalan alamat per kategori. Yang tidak cocok = studio. */
const PREFIX: Record<'store' | 'discord', string[]> = {
  store: ['/topup', '/support'],
  discord: ['/discord'],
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

/** Menu aktif: beranda, /discord, dan /studio hanya cocok persis (menu lain ada di bawahnya), sisanya termasuk halaman di bawahnya. */
export function isActiveLink(pathname: string, href: string, base = ''): boolean {
  const path = normalizePath(pathname, base);
  return href === '/' || href === '/discord' || href === '/studio' ? path === href : under(path, href);
}
