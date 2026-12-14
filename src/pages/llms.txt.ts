// /llms.txt — ringkasan situs dalam Markdown untuk mesin AI (standar llms.txt).
// Dibangun saat build dari data Sanity yang sama dengan /blog (getBlog), jadi
// tidak menambah permintaan terpisah dan perilaku gagal-build tetap sama.
import type { APIRoute } from 'astro';
import { getBlog } from '@/lib/blog/sanity';
import { canonicalUrl, postPath } from '@/lib/blog/model';
import { site } from '@data/site';

/** Satu baris: spasi dan baris baru dipadatkan, kurung siku diloloskan. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const linkText = (s: string) => oneLine(s).replace(/[[\]]/g, '\\$&');

export const GET: APIRoute = async () => {
  const blog = await getBlog();
  const abs = (p: string) => canonicalUrl(site.url, p);

  const artikel = blog.posts
    .filter((p) => !p.seo.noindex)
    .map((p) => {
      const ringkas = oneLine(p.excerpt);
      return `- [${linkText(p.title)}](${abs(postPath(p.slug))})${ringkas ? `: ${ringkas}` : ''}`;
    });

  const body = [
    '# Vanillate Store (vanillate.id)',
    '',
    `> ${site.description} Selain toko top up, situs ini juga memuat bot Discord Vanillate.ID beserta Vanillate Dashboard, serta blog panduan berbahasa Indonesia.`,
    '',
    '## Halaman Utama',
    '',
    `- [Top Up Game](${abs('/')}): ${oneLine(site.tagline)}`,
    `- [Ketentuan dan Kebijakan Refund](${abs('/topup/ketentuan/')}): Proses pesanan, pembayaran, pesanan gagal, dan pengembalian dana.`,
    `- [Bot Discord Vanillate.ID](${abs('/products/vanillateID/')}): Bot Discord untuk game dan fitur server.`,
    `- [Blog](${abs('/blog')}): Tips, panduan, dan cerita di balik produk ${site.name}.`,
    '',
    '## Panduan & Artikel Blog',
    '',
    ...(artikel.length ? artikel : ['- Belum ada artikel yang terbit.']),
    '',
  ].join('\n');

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
