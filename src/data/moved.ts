// ─────────────────────────────────────────────────────────────────────────────
// ALAMAT YANG PINDAH (keputusan pemilik 2026-12-24, docs/KATEGORI-SITUS.md)
//
// Satu sumber untuk alamat lama → alamat baru. Dipakai dua tempat:
//   • url() (src/utils/url.ts): tautan internal, termasuk yang ditulis di CMS
//     dan artikel blog, langsung menuju alamat baru tanpa lewat pengalihan.
//   • halaman pengalihan di alamat lama (RedirectStub), untuk tautan yang
//     sudah tersebar di pesan bot, Google, dan tempat lain.
//
// Berkas murni tanpa alias impor supaya bisa dites (tests/moved.test.ts).
// ─────────────────────────────────────────────────────────────────────────────

/** Produk dan kategori panduan yang punya halaman sendiri di /discord. */
export const BOT_PRODUCT_SLUG = 'vanillateID';
export const BOT_FAQ_CATEGORY = 'vanillate-id';

/** Awalan lama → awalan baru. Halaman di bawahnya ikut pindah. */
export const MOVED: Record<string, string> = {
  '/dashboard': '/discord/dashboard',
  [`/products/${BOT_PRODUCT_SLUG}`]: '/discord/fitur',
  [`/faq/${BOT_FAQ_CATEGORY}`]: '/discord/panduan',
  // Nama produk dan kategori panduan sebelum menjadi Vanillate.ID.
  '/products/sambung-kata': '/discord/fitur',
  '/faq/sambung-kata': '/discord/panduan',
  '/changelog': '/discord/pembaruan',
  '/terms': '/discord/ketentuan',
  '/terms-matchmaking': '/discord/ketentuan-matchmaking',
  // Halaman Studio (2026-12-24). Yang khusus harus di atas awalan umumnya.
  '/products/vanillatehandsigncamera': '/studio/produk/hand-sign-camera',
  '/products': '/studio/produk',
  '/faq': '/studio/panduan',
  '/team': '/studio/pengurus',
  // Profil founder dihapus (keputusan pemilik 2026-12-26).
  '/founder/andi-kurniawan': '/studio',
  '/studio/founder': '/studio',
  '/partnership': '/studio/kerja-sama',
};

/**
 * Bentuk akhir sebuah alamat internal: alamat lama diganti yang baru, dan
 * halaman diberi garis miring penutup. GitHub Pages menyajikan halaman sebagai
 * <alamat>/index.html, jadi tautan tanpa garis miring selalu kena redirect 301
 * dan Google melihat dua alamat untuk satu halaman. Berkas (.png, .xml) dan
 * area admin tidak disentuh. Query dan anchor dipertahankan.
 */
export function canonicalPath(path: string): string {
  const [, asli = '', sisa = ''] = path.match(/^([^?#]*)(.*)$/s) ?? [];
  let p = asli.replace(/\/+$/, '');
  if (!p) return `/${sisa}`;
  if (p === '/admin' || p.startsWith('/admin/')) return path;
  if (/\.[a-z0-9]+$/i.test(p)) return p + sisa; // berkas (gambar, rss) tidak ikut pindah
  for (const [lama, baru] of Object.entries(MOVED)) {
    if (p === lama || p.startsWith(`${lama}/`)) {
      p = baru + p.slice(lama.length);
      break;
    }
  }
  return `${p}/${sisa}`;
}

const SITUS = /^https:\/\/vanillate\.id(?=[/?#]|$)/i;

/** Tautan lengkap ke situs sendiri (sering ditulis di artikel) ikut dirapikan; situs lain tidak disentuh. */
export function canonicalSiteUrl(href: string): string {
  return SITUS.test(href) ? `https://vanillate.id${canonicalPath(href.replace(SITUS, '') || '/')}` : href;
}

/** Halaman yang tidak masuk sitemap: area login, noindex, dan pengalihan. Dicocokkan per ruas alamat. */
const TANPA_SITEMAP = [
  '/admin', '/oauth', '/izin', '/discord/dashboard', '/studio/kerja-sama/masuk', '/studio/kerja-sama/dashboard',
  '/blog/masuk', '/blog/dashboard', '/blog/tag', '/chat',
  '/topup/beli', '/topup/invoice', '/topup/riwayat',
  '/about', '/bots', '/docs',
];

export function inSitemap(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '');
  if (p === '/topup') return false; // pengalihan ke beranda
  if (TANPA_SITEMAP.some((x) => p === x || p.startsWith(`${x}/`))) return false;
  return !p || canonicalPath(p) === `${p}/`;
}
