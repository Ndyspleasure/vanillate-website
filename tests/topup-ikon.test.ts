import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import daftar from '../src/data/topup-ikon.json' with { type: 'json' };
import { ikon } from '../src/lib/topup/ikon.ts';
import { kunciIkon } from '../src/lib/topup/ikon-kunci.mjs';

test('kunciIkon hanya menerima pola yang aman untuk nama berkas', () => {
  assert.equal(kunciIkon('https://x.com/api/vault-img/1034'), '1034');
  assert.equal(kunciIkon('https://x.com/catalog-logos/petit-planet.png'), 'logo-petit-planet');
  assert.equal(kunciIkon(`https://x.com/storage/manual-catalog-images/${'a1'.repeat(32)}.png`), 'manual-a1a1a1a1a1a1a1a1');
  for (const u of [null, '', 'https://x.com/api/vault-img/../1', 'https://x.com/api/vault-img/1?x=1', 'http://x.com/api/vault-img/1']) assert.equal(kunciIkon(u), null);
});

test('ikon memakai salinan bila ada, selain itu gambar asli', () => {
  assert.equal(ikon(`https://x.com/api/vault-img/${daftar.find((k) => /^\d+$/.test(k))}`), `/topup-ikon/${daftar.find((k) => /^\d+$/.test(k))}.webp`);
  assert.equal(ikon('https://x.com/api/vault-img/999999999999'), 'https://x.com/api/vault-img/999999999999');
  assert.equal(ikon(null), null);
});

test('daftar ikon sama dengan berkas yang ada', () => {
  const berkas = readdirSync(new URL('../public/topup-ikon/', import.meta.url)).map((f) => f.replace(/\.webp$/, '')).sort();
  assert.deepEqual([...daftar].sort(), berkas);
});
