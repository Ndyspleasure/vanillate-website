// Kategori situs (src/data/sections.ts, docs/KATEGORI-SITUS.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isActiveLink, normalizePath, sectionFor, sectionList } from '../src/data/sections.ts';

test('setiap alamat masuk kategori yang benar', () => {
  const kasus: Record<string, string[]> = {
    store: ['/', '/topup/ketentuan/', '/topup/refund', '/topup/faq/', '/topup/kontak/', '/topup/beli/', '/topup/invoice/', '/support/'],
    discord: ['/discord/', '/discord/bantuan/', '/discord/fitur/', '/discord/panduan/', '/discord/panduan/apa-itu/', '/discord/dashboard/', '/discord/dashboard/server/', '/discord/pembaruan/', '/discord/ketentuan', '/discord/ketentuan-matchmaking/'],
    studio: ['/studio/', '/studio/bantuan/', '/studio/produk/science/', '/studio/panduan/umum/', '/studio/pengurus/', '/studio/founder/', '/blog/', '/blog/apa-saja/', '/studio/kerja-sama/campaign/', '/privacy/', '/404.html', '/discordan', '/topupan'],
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
  assert.equal(isActiveLink('/studio/produk/science/', '/studio'), false);
  assert.equal(isActiveLink('/studio/produk/science/', '/studio/produk'), true);
  assert.equal(isActiveLink('/discord/', '/discord'), true);
  assert.equal(isActiveLink('/discord/panduan/dungeon/', '/discord'), false);
  assert.equal(isActiveLink('/discord/panduan/dungeon/', '/discord/panduan'), true);
  assert.equal(isActiveLink('/discord/ketentuan-matchmaking/', '/discord/ketentuan'), false);
});

test('tautan menu dan footer menuju halaman yang ada, teks tanpa tanda pisah', () => {
  const dinamis = /^\/(products|faq)\/[^/]+$/;
  for (const s of sectionList) {
    assert.ok(existsSync(`public${s.ogImage}`), s.ogImage);
    assert.equal(sectionFor(s.home).id, s.id);
    for (const t of [s.name, s.summary, s.description, s.tagline]) assert.doesNotMatch(t, /—|–| - /);
    for (const l of [...s.nav, ...s.footer.flatMap((g) => g.links), s.cta]) {
      const p = l.href.replace(/#.*$/, '').replace(/\/$/, '');
      if (dinamis.test(p)) continue;
      assert.ok(existsSync(`src/pages${p}/index.astro`) || existsSync(`src/pages${p}.astro`), l.href);
    }
  }
});

// Keluhan pemilik 2026-12-24: footer bercampur dan halaman non-toko menaut ke top up.
test('footer terkelompok, tidak ada menu kategori lain yang tercampur', () => {
  for (const s of sectionList) {
    assert.equal(s.footer.length, 3, s.id);
    const tautan = s.footer.flatMap((g) => g.links.map((l) => l.href));
    assert.equal(new Set(tautan).size, tautan.length, `${s.id}: tautan ganda`);
    assert.ok(tautan.includes('/privacy'), s.id);
    assert.equal(sectionFor(s.help).id, s.id, `${s.id}: halaman bantuan`);
    if (s.id !== 'store') for (const h of [...tautan, ...s.nav.map((l) => l.href), s.cta.href]) assert.doesNotMatch(h, /^\/($|#|topup|support)/, `${s.id}: ${h}`);
  }
  const toko = sectionList[0]!.footer.flatMap((g) => g.links.map((l) => l.href));
  for (const h of ['/topup/ketentuan', '/topup/refund', '/topup/faq', '/topup/kontak']) assert.ok(toko.includes(h), h);
});

// Alamat ini dipakai verifikasi payment gateway, email invoice, dan bot.
test('alamat yang tidak boleh hilang masih ada dan bukan pengalihan', () => {
  for (const p of ['topup/ketentuan/index', 'topup/refund/index', 'topup/faq/index', 'topup/kontak/index', 'topup/invoice/index', 'topup/beli/index', 'support', 'privacy', 'chat']) {
    const src = readFileSync(`src/pages/${p}.astro`, 'utf8');
    assert.doesNotMatch(src, /RedirectStub/, p);
  }
  assert.match(readFileSync('src/pages/privacy.astro', 'utf8'), /id="wallet-data"/);
  assert.match(readFileSync('src/pages/discord/ketentuan.astro', 'utf8'), /id="wallet"/);
});
