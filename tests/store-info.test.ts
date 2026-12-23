// Tes teks halaman informasi Vanillate Store (src/data/store-info.ts dan
// keempat halaman /topup/faq, /topup/refund, /topup/ketentuan, /topup/kontak).
// Acuan: docs/BERANDA-TOKO.md §4a dan §6, aturan teks di CLAUDE.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { allStoreFaq, storeFaq, storeLink, storeLinks } from '../src/data/store-info.ts';

const PAGES = ['faq', 'refund', 'ketentuan', 'kontak'].map((k) => `src/pages/topup/${k}/index.astro`);
const PROVIDER = /duitku|midtrans|doku|ipaymu|sancay|resend|supabase/i;
const DASH = /—|–| - /;

test('empat tautan toko, masing-masing punya halaman', () => {
  assert.deepEqual(storeLinks.map((l) => l.key), ['faq', 'refund', 'ketentuan', 'kontak']);
  for (const l of storeLinks) {
    assert.match(l.href, /^\/topup\/[a-z]+$/);
    assert.ok(existsSync(`src/pages${l.href}/index.astro`), l.href);
  }
  assert.equal(storeLink('refund').href, '/topup/refund');
  assert.throws(() => storeLink('x' as never));
});

test('FAQ: kelompok unik, tidak kosong, pertanyaan tidak dobel', () => {
  const ids = storeFaq.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const g of storeFaq) assert.ok(g.items.length > 0, g.id);
  const qs = allStoreFaq().map((f) => f.q);
  assert.equal(new Set(qs).size, qs.length);
});

test('teks FAQ tanpa tanda pisah, tanpa HTML, tanpa nama penyedia', () => {
  for (const g of storeFaq) assert.doesNotMatch(g.title, DASH);
  for (const f of allStoreFaq()) {
    for (const t of [f.q, f.a]) {
      assert.doesNotMatch(t, DASH, t);
      assert.doesNotMatch(t, /[<>]/, t);
      assert.doesNotMatch(t, PROVIDER, t);
    }
  }
});

test('halaman toko tidak menyebut nama penyedia dan tanpa tanda pisah di teks', () => {
  for (const p of PAGES) {
    const src = readFileSync(p, 'utf8');
    // Bagian HTML saja (setelah frontmatter), komentar kode boleh menyebut apa pun.
    const html = src.slice(src.indexOf('---', 3) + 3).replace(/<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(html, PROVIDER, p);
    assert.doesNotMatch(html, /—|–/, p);
    const data = src.slice(3, src.indexOf('---', 3)).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(data, PROVIDER, p);
    assert.doesNotMatch(data, /—|–/, p);
  }
});
