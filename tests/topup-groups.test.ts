// Tes grup game katalog (src/lib/topup/groups.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kelompokkan, saringKartu, type GameKatalog } from '../src/lib/topup/groups.ts';

const g = (x: Partial<GameKatalog> & { slug: string }): GameKatalog =>
  ({ name: x.slug, category: 'Mobile', image: null, popular: false, from_price: 5000, ...x });

const KATALOG: GameKatalog[] = [
  g({ slug: 'ml', name: 'Mobile Legends', popular: true }),
  g({ slug: 'ff-br', name: 'Free Fire Brazil', group: 'Free Fire', variant: 'Brazil', from_price: null, image: 'https://x/br.png' }),
  g({ slug: 'ff-id', name: 'Free Fire Indonesia', group: ' free fire ', variant: 'Indonesia', from_price: 1200, image: 'https://x/id.png', popular: true }),
  g({ slug: 'ff-my', name: 'Free Fire Malaysia', group: 'FREE FIRE', from_price: 900, category: 'Global' }),
  g({ slug: 'gi', name: 'Genshin Impact', group: '', category: 'PC' }),
];

test('kelompokkan: satu kartu per grup, urutan kemunculan pertama', () => {
  const k = kelompokkan(KATALOG);
  assert.deepEqual(k.map((x) => x.key), ['s:ml', 'g:free fire', 's:gi']);
  const ff = k[1];
  assert.equal(ff.name, 'Free Fire');
  assert.equal(ff.varian, 3);
  assert.equal(ff.from_price, 900);
  assert.equal(ff.popular, true);
  assert.equal(ff.image, 'https://x/br.png');
  assert.deepEqual(ff.kategori, ['Mobile', 'Global']);
});

test('kelompokkan: kartu membuka varian pertama yang masih ada stoknya', () => {
  assert.equal(kelompokkan(KATALOG)[1].slug, 'ff-id');
  const habis = kelompokkan([g({ slug: 'a', group: 'X', from_price: null }), g({ slug: 'b', group: 'X', from_price: null })]);
  assert.equal(habis[0].slug, 'a');
  assert.equal(habis[0].from_price, null);
});

test('kelompokkan: game tanpa grup tetap kartu sendiri, data rusak dilewati', () => {
  const k = kelompokkan([g({ slug: 'solo', name: 'Solo' }), { slug: '' } as GameKatalog]);
  assert.equal(k.length, 1);
  assert.equal(k[0].name, 'Solo');
  assert.equal(k[0].varian, 1);
});

test('saringKartu: kata kunci cocok dengan nama varian dan label', () => {
  const k = kelompokkan(KATALOG);
  assert.deepEqual(saringKartu(k, '', 'brazil').map((x) => x.key), ['g:free fire']);
  assert.deepEqual(saringKartu(k, '', 'indonesia').map((x) => x.key), ['g:free fire']);
  assert.deepEqual(saringKartu(k, 'Global', '').map((x) => x.key), ['g:free fire']);
  assert.deepEqual(saringKartu(k, 'PC', 'genshin').map((x) => x.key), ['s:gi']);
  assert.equal(saringKartu(k, '', '').length, 3);
});
