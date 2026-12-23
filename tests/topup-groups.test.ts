// Tes grup game katalog (src/lib/topup/groups.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kelompokkan, urutVarian, saringKartu, saranLabel, susunGrup, pindahVarian, tabKategori, type GameKatalog, type GameAdmin } from '../src/lib/topup/groups.ts';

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
  assert.equal(ff.image, 'https://x/id.png'); // gambar varian yang dibuka
  assert.deepEqual(ff.kategori, ['Mobile', 'Global']);
});

test('kelompokkan: kartu membuka varian pertama yang masih ada stoknya', () => {
  assert.equal(kelompokkan(KATALOG)[1].slug, 'ff-id');
  const habis = kelompokkan([g({ slug: 'a', group: 'X', from_price: null }), g({ slug: 'b', group: 'X', from_price: null })]);
  assert.equal(habis[0].slug, 'a');
  assert.equal(habis[0].from_price, null);
});

test('region Indonesia dibuka dan tampil lebih dulu bila ada stok', () => {
  const br = g({ slug: 'br', group: 'X', variant: 'Brasil' });
  assert.equal(kelompokkan([br, g({ slug: 'id', group: 'X', variant: 'Indonesia' })])[0].slug, 'id');
  assert.equal(kelompokkan([br, g({ slug: 'id', group: 'X', variant: 'Indonesia', from_price: null })])[0].slug, 'br');
  assert.deepEqual(urutVarian(['Brasil', 'Global', 'Indonesia', 'Malaysia'].map((label) => ({ label }))).map((v) => v.label),
    ['Indonesia', 'Brasil', 'Global', 'Malaysia']);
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

test('saranLabel: kode region di kurung jadi nama negara', () => {
  assert.equal(saranLabel('Garena Free Fire (ID)'), 'Indonesia');
  assert.equal(saranLabel('Garena Free Fire (BR)'), 'Brazil');
  assert.equal(saranLabel('Garena Free Fire (PH)'), 'Filipina');
  assert.equal(saranLabel('Game X (Server Asia)'), 'Server Asia');
  assert.equal(saranLabel('Free Fire Malaysia', 'Free Fire'), 'Malaysia');
  assert.equal(saranLabel('Free Fire MY', 'free fire'), 'Malaysia');
  assert.equal(saranLabel('Mobile Legends', 'Free Fire'), '');
  assert.equal(saranLabel('Free Fire', 'Free Fire'), '');
});

const a = (x: Partial<GameAdmin> & { slug: string }): GameAdmin =>
  ({ name: x.slug, active: true, sort: 0, group_name: null, variant_label: null, ...x });

test('susunGrup: grup tanpa beda huruf, varian urut Urutan lalu nama', () => {
  const { grup, lepas } = susunGrup([
    a({ slug: 'ff-ph', name: 'FF (PH)', group_name: 'Free Fire', sort: 2, active: false }),
    a({ slug: 'ml', name: 'Mobile Legends' }),
    a({ slug: 'ff-id', name: 'FF (ID)', group_name: ' free fire ', sort: 1 }),
    a({ slug: 'ff-br', name: 'FF (BR)', group_name: 'FREE FIRE', sort: 1 }),
  ]);
  assert.equal(grup.length, 1);
  assert.deepEqual(grup[0].varian.map((v) => v.slug), ['ff-br', 'ff-id', 'ff-ph']);
  assert.equal(grup[0].aktif, 2);
  assert.deepEqual(lepas.map((v) => v.slug), ['ml']);
});

test('pindahVarian: mulai dari Urutan terkecil, hanya yang berubah', () => {
  const v = [a({ slug: 'x', sort: 5 }), a({ slug: 'y', sort: 5 }), a({ slug: 'z', sort: 5 })];
  assert.deepEqual(pindahVarian(v, 'z', -1), [{ slug: 'z', sort: 6 }, { slug: 'y', sort: 7 }]);
  assert.deepEqual(pindahVarian(v, 'x', -1), []);
  assert.deepEqual(pindahVarian(v, 'z', 1), []);
  const w = [a({ slug: 'p', sort: 0 }), a({ slug: 'q', sort: 1 })];
  assert.deepEqual(pindahVarian(w, 'p', 1), [{ slug: 'q', sort: 0 }, { slug: 'p', sort: 1 }]);
});

test('kategori toko: tag dari katalog, tebakan dari nama bila kosong, tab berurutan', () => {
  const k = kelompokkan([
    g({ slug: 'ml', name: 'Mobile Legends', popular: true, tags: ['mobile'] }),
    g({ slug: 'steam', name: 'Steam Wallet IDR', category: 'Layanan Lainnya', tags: [] }),
    g({ slug: 'gi', name: 'Genshin Impact', tags: ['mobile', 'rpg', 'asing'] }),
  ]);
  assert.deepEqual(k.map((x) => x.tags), [['mobile'], ['voucher'], ['mobile', 'rpg']]);
  assert.deepEqual(tabKategori(k).map((t) => t.key), ['populer', 'mobile', 'rpg', 'voucher']);
  assert.ok(tabKategori(k).every((t) => !/[—–]| - /.test(t.label)));
  assert.deepEqual(saringKartu(k, 'populer', '').map((x) => x.slug), ['ml']);
  assert.deepEqual(saringKartu(k, 'rpg', '').map((x) => x.slug), ['gi']);
  assert.deepEqual(saringKartu(k, 'voucher', '').map((x) => x.slug), ['steam']);
});

test('cari: singkatan, urutan kata bebas, tanpa tanda baca, tidak asal cocok', () => {
  const k = kelompokkan([
    g({ slug: 'ml', name: 'Mobile Legends: Bang Bang' }),
    g({ slug: 'ff', name: 'Garena Free Fire (ID)' }),
    g({ slug: 'hsr', name: 'Honkai: Star Rail' }),
    g({ slug: 'pb', name: 'Point Blank Zepetto' }),
  ]);
  const s = (q: string) => saringKartu(k, '', q).map((x) => x.slug);
  assert.deepEqual(s('ml'), ['ml']);
  assert.deepEqual(s('MLBB'), ['ml']);
  assert.deepEqual(s('ff'), ['ff']);
  assert.deepEqual(s('legends mobile'), ['ml']);
  assert.deepEqual(s('honkai star rail'), ['hsr']);
  assert.deepEqual(s('hsr'), ['hsr']);
  assert.deepEqual(s('free-fire'), ['ff']);
  assert.deepEqual(s('zzzzz'), []);
  assert.deepEqual(s(''), ['ml', 'ff', 'hsr', 'pb']);
});
