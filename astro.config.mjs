import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';
import sitemap from '@astrojs/sitemap';
import { blogSitemapInfo } from './src/lib/blog/sanity.ts';
import { inSitemap } from './src/data/moved.ts';

// Custom domain aktif: vanillate.id
// Jika suatu saat kembali ke GitHub Pages tanpa domain,
// ganti SITE_URL ke 'https://ndyspleasure.github.io'
// dan aktifkan lagi base: '/vanillate-website'
const SITE_URL = 'https://vanillate.id';

// Info artikel blog untuk sitemap: lastmod per artikel (dari Sanity) dan
// halaman yang tidak boleh masuk sitemap (redirect slug lama, artikel noindex).
// Gagal memuat = sitemap tanpa lastmod; build halaman blog yang melapor error.
const blogInfo = await blogSitemapInfo();
const pathOf = (page) => new URL(page).pathname.replace(/\/$/, '') || '/';

export default defineConfig({
  site: SITE_URL,
  // base tidak dipakai saat custom domain (site di root):
  // base: '/vanillate-website',
  integrations: [
    tailwind({ applyBaseStyles: false }),
    // Area login, halaman noindex, dan pengalihan tidak masuk sitemap
    // (daftarnya di src/data/moved.ts), begitu juga slug lama artikel dan
    // artikel yang ditandai noindex di CMS.
    sitemap({
      filter: (page) => inSitemap(pathOf(page)) && !blogInfo.exclude.has(pathOf(page)),
      serialize(item) {
        const lastmod = blogInfo.lastmod.get(pathOf(item.url));
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
  ],
  build: {
    inlineStylesheets: 'auto',
  },
  compressHTML: true,
});
