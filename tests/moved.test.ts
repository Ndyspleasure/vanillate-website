// Alamat yang pindah ke /discord dan /studio (src/data/moved.ts, docs/KATEGORI-SITUS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { canonicalPath, canonicalSiteUrl, inSitemap, MOVED } from '../src/data/moved.ts';

test('alamat lama menjadi alamat baru, query dan anchor ikut', () => {
  const kasus: Record<string, string> = {
    '/dashboard': '/discord/dashboard/',
    '/dashboard/server/?id=1#game-hub': '/discord/dashboard/server/?id=1#game-hub',
    '/products/vanillateID': '/discord/fitur/',
    '/faq/vanillate-id/apa-itu': '/discord/panduan/apa-itu/',
    '/changelog/': '/discord/pembaruan/',
    '/terms#wallet': '/discord/ketentuan/#wallet',
    '/terms-matchmaking': '/discord/ketentuan-matchmaking/',
    '/products': '/studio/produk/',
    '/products/science': '/studio/produk/science/',
    '/products/vanillatehandsigncamera/': '/studio/produk/hand-sign-camera/',
    '/faq?q=boost': '/studio/panduan/?q=boost',
    '/faq/umum/apa-itu': '/studio/panduan/umum/apa-itu/',
    '/team/': '/studio/pengurus/',
    '/founder/andi-kurniawan': '/studio/',
    '/studio/founder/': '/studio/',
    '/partnership/masuk/': '/studio/kerja-sama/masuk/',
  };
  for (const [dari, ke] of Object.entries(kasus)) {
    assert.equal(canonicalPath(dari), ke);
    assert.equal(canonicalPath(ke), ke, 'alamat baru tidak berubah lagi');
  }
});

test('garis miring penutup hanya untuk halaman', () => {
  assert.equal(canonicalPath('/'), '/');
  assert.equal(canonicalPath('/#katalog'), '/#katalog');
  assert.equal(canonicalPath('/blog'), '/blog/');
  assert.equal(canonicalPath('/support?invoice=A#lapor-pesanan'), '/support/?invoice=A#lapor-pesanan');
  for (const p of ['/og-store.png', '/founder/andi-kurniawan.png', '/logos/horizontal/light/header-48px@2x.png', '/blog/rss.xml', '/admin', '/admin/faq/bot', '/termsx/']) assert.equal(canonicalPath(p), p);
});

test('alamat yang tidak boleh pindah tetap', () => {
  for (const p of ['/topup/ketentuan/', '/topup/refund/', '/topup/faq/', '/topup/kontak/', '/topup/invoice/', '/topup/beli/', '/support/', '/privacy/', '/chat/', '/blog/']) assert.equal(canonicalPath(p), p);
});

test('setiap alamat lama masih punya halaman pengalihan', () => {
  for (const lama of Object.keys(MOVED)) {
    if (/^\/(products|faq)\/(vanillate|sambung-kata)/i.test(lama)) continue; // dibangun dari rute dinamis atau data
    const f = [`src/pages${lama}.astro`, `src/pages${lama}/index.astro`].find((x) => existsSync(x));
    assert.ok(f, lama);
    assert.match(readFileSync(f!, 'utf8'), /<RedirectStub to="\/(discord|studio)\//, lama);
  }
  assert.match(readFileSync('src/pages/dashboard/server.astro', 'utf8'), /\/discord\/dashboard\/server\//);
  const stub = readFileSync('src/components/RedirectStub.astro', 'utf8');
  assert.match(stub, /location\.search/);
  assert.match(stub, /<noscript><meta http-equiv="refresh"/);
  assert.doesNotMatch(stub, /name="robots"/);
});

test('sitemap: hanya halaman publik yang bukan pengalihan', () => {
  // Artikel ini pernah hilang dari sitemap karena slug-nya diawali "dashboard".
  for (const p of ['/', '/blog/', '/blog/dashboard-sambung-kata-cara-memanfaatkan-fitur/', '/blog/admin-discord/', '/discord/fitur/', '/discord/panduan/apa-itu/', '/topup/ketentuan/', '/studio/kerja-sama/', '/studio/produk/science/', '/studio/panduan/']) assert.equal(inSitemap(p), true, p);
  for (const p of ['/chat/', '/blog/masuk/', '/blog/dashboard/', '/blog/tag/ai/', '/dashboard/', '/discord/dashboard/server/', '/terms/', '/team/', '/studio/founder/', '/products/', '/partnership/', '/studio/kerja-sama/masuk/', '/studio/kerja-sama/dashboard/', '/faq/vanillate-id/apa-itu/', '/topup/', '/topup/invoice/', '/admin/faq/']) assert.equal(inSitemap(p), false, p);
});

test('tautan lengkap ke situs sendiri dirapikan, situs lain tidak', () => {
  assert.equal(canonicalSiteUrl('https://vanillate.id/dashboard'), 'https://vanillate.id/discord/dashboard/');
  assert.equal(canonicalSiteUrl('https://vanillate.id'), 'https://vanillate.id/');
  for (const u of ['https://vanillate.id.contoh.com/dashboard', 'https://discord.com/terms', 'mailto:a@b.id']) assert.equal(canonicalSiteUrl(u), u);
});
