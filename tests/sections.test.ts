// Kategori situs (src/data/sections.ts, docs/KATEGORI-SITUS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isActiveLink, normalizePath, sectionFor, sectionList } from '../src/data/sections.ts';

test('setiap alamat masuk kategori yang benar', () => {
  const kasus: Record<string, string[]> = {
    store: ['/', '/topup/ketentuan/', '/topup/refund', '/topup/faq/', '/topup/kontak/', '/topup/beli/', '/topup/invoice/', '/support/'],
    discord: ['/discord/', '/products/vanillateID/', '/faq/vanillate-id/', '/faq/vanillate-id/apa-itu/', '/dashboard/', '/dashboard/server/', '/changelog/', '/terms', '/terms-matchmaking/'],
    studio: ['/studio/', '/products/', '/products/science/', '/faq/', '/faq/umum/', '/team/', '/founder/andi-kurniawan/', '/blog/', '/blog/apa-saja/', '/partnership/campaign/', '/privacy/', '/404.html', '/discordan', '/topupan'],
  };
  for (const [id, daftar] of Object.entries(kasus)) for (const p of daftar) assert.equal(sectionFor(p).id, id, p);
});

test('awalan base dilepas', () => {
  assert.equal(normalizePath('/situs/topup/faq/', '/situs/'), '/topup/faq');
  assert.equal(sectionFor('/situs/', '/situs/').id, 'store');
  assert.equal(sectionFor('/situsku', '/situs').id, 'studio');
});

test('menu aktif: beranda hanya cocok persis', () => {
  assert.equal(isActiveLink('/', '/'), true);
  assert.equal(isActiveLink('/topup/faq/', '/'), false);
  assert.equal(isActiveLink('/blog/kategori/x/', '/blog'), true);
  assert.equal(isActiveLink('/terms-matchmaking/', '/terms'), false);
});

test('tautan menu dan footer menuju halaman yang ada, teks tanpa tanda pisah', () => {
  const dinamis = /^\/(products|faq)\/[^/]+$/;
  for (const s of sectionList) {
    assert.ok(existsSync(`public${s.ogImage}`), s.ogImage);
    assert.equal(sectionFor(s.home).id, s.id);
    for (const t of [s.name, s.summary, s.description, s.tagline]) assert.doesNotMatch(t, /—|–| - /);
    for (const l of [...s.nav, ...s.footerLinks, s.cta]) {
      const p = l.href.replace(/#.*$/, '').replace(/\/$/, '');
      if (dinamis.test(p)) continue;
      assert.ok(existsSync(`src/pages${p}/index.astro`) || existsSync(`src/pages${p}.astro`), l.href);
    }
  }
});

// Alamat ini dipakai verifikasi payment gateway, email invoice, dan bot.
test('alamat yang tidak boleh hilang masih ada dan bukan pengalihan', () => {
  for (const p of ['topup/ketentuan/index', 'topup/refund/index', 'topup/faq/index', 'topup/kontak/index', 'topup/invoice/index', 'topup/beli/index', 'dashboard/index', 'terms', 'privacy', 'terms-matchmaking', 'chat']) {
    const src = readFileSync(`src/pages/${p}.astro`, 'utf8');
    assert.doesNotMatch(src, /RedirectStub/, p);
  }
  assert.match(readFileSync('src/pages/privacy.astro', 'utf8'), /id="wallet-data"/);
  assert.match(readFileSync('src/pages/terms.astro', 'utf8'), /id="wallet"/);
});
