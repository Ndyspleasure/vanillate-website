// /llms.txt — ringkasan situs dalam Markdown untuk mesin AI (standar llms.txt).
// Dibangun saat build dari data Sanity yang sama dengan /blog (getBlog), jadi
// tidak menambah permintaan terpisah dan perilaku gagal-build tetap sama.
import type { APIRoute } from 'astro';
import { getBlog } from '@/lib/blog/sanity';
import { canonicalUrl, postPath } from '@/lib/blog/model';
import { site } from '@data/site';
import { sectionList } from '@data/sections';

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
    '# Vanillate (vanillate.id)',
    '',
    `> Vanillate adalah nama situs milik ${site.studioName}, tim dari Bekasi, Indonesia. Situs ini punya tiga bagian: ${sectionList.map((s) => `${s.name} (${s.summary})`).join(', ')}.`,
    '',
    '## Bagian Situs',
    '',
    ...sectionList.map((s) => `- [${s.name}](${abs(s.home)}): ${oneLine(s.description)}`),
    '',
    '## Halaman Penting',
    '',
    `- [Syarat dan Ketentuan Top Up](${abs('/topup/ketentuan/')}): Proses pesanan, pembayaran, keluhan, dan data pembeli.`,
    `- [Kebijakan Refund](${abs('/topup/refund/')}): Kapan dana kembali dan caranya.`,
    `- [Kontak Toko](${abs('/topup/kontak/')}): WhatsApp, email, dan lokasi usaha.`,
    `- [Fitur Bot Vanillate.ID](${abs('/products/vanillateID/')}): Bot Discord untuk game dan fitur server.`,
    `- [Blog](${abs('/blog')}): Tips, panduan, dan cerita di balik produk ${site.studioName}.`,
    `- [Kebijakan Privasi](${abs('/privacy/')}): Data yang diproses di semua layanan Vanillate.`,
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
