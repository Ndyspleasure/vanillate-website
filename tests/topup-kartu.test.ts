import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bacaSimpanan, jsonAman, tabsHtml, tile } from '../src/lib/topup/kartu.ts';

const games = [
  { slug: 'mc-br', name: 'Magic Chess (Brazil)', group: 'Magic Chess', variant: 'Brasil', image: null, category: 'Game', popular: true, from_price: 1900 },
  { slug: 'mc-id', name: 'Magic Chess (ID)', group: 'Magic Chess', variant: 'Indonesia', image: null, category: 'Game', popular: false, from_price: 1700 },
  { slug: 'x', name: '<b>X</b>', image: null, category: 'Game', popular: false, from_price: null },
];

test('bacaSimpanan: kartu tanpa harga, region Indonesia, toko tutup atau rusak = kosong', () => {
  const s = bacaSimpanan(JSON.stringify({ enabled: true, games, banner: 2 }));
  assert.deepEqual(s.kartu.map((k) => [k.slug, k.from_price, k.varian]), [['mc-id', null, 2], ['x', null, 1]]);
  assert.equal(s.banner, 2);
  assert.equal(bacaSimpanan(JSON.stringify({ enabled: false, games })).kartu.length, 0);
  for (const t of [null, '', '{', 'null', '{"enabled":true}']) assert.deepEqual(bacaSimpanan(t), { kartu: [], banner: 0, bannerTeks: false });
});

test('tile: daftar tersimpan tidak menyebut harga atau stok, data terbaru menyebutnya', () => {
  const [mc, x] = bacaSimpanan(JSON.stringify({ enabled: true, games })).kartu;
  assert.doesNotMatch(tile(x, 0, false), /Habis|habis|Rp|grayscale/);
  assert.match(tile(x, 0, true), /Stok habis/);
  assert.match(tile({ ...mc, from_price: 1700 }, 0, true), /Mulai Rp1\.700/);
  assert.match(tile(x, 0, false), /&lt;b&gt;X/);
  assert.doesNotMatch(tile(x, 0, false), /<b>/);
});

test('tabsHtml menandai tab aktif, jsonAman tidak bisa menutup tag script', () => {
  assert.equal(tabsHtml([{ key: 'pc', label: 'PC' }], 'pc').match(/aria-selected="true"/g)?.length, 1);
  assert.doesNotMatch(jsonAman(['</script>']), /</);
  assert.deepEqual(JSON.parse(jsonAman(['</script>'])), ['</script>']);
});
