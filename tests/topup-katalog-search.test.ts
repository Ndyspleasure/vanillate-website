// Tes saringan hasil pencarian katalog Sancay (src/lib/topup/katalog-search.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angkaHarga, daftarKategori, gabungHasil, saringHasil, URUTAN, type HasilGame, type Saringan } from '../src/lib/topup/katalog-search.ts';

const G: HasilGame[] = [
  { slug: 'ml', name: 'Mobile Legends', category: 'Mobile Game', from_price: 3000, denom_count: 40, pack: '1' },
  { slug: 'ml-11', name: 'Mobile Legends', category: 'Mobile Game', from_price: 3500, denom_count: 12, pack: '11' },
  { slug: 'ff', name: 'free fire', category: 'mobile game', from_price: 1000, denom_count: 25, pack: '1' },
  { slug: 'gi', name: 'Genshin Impact', category: 'PC', from_price: null, denom_count: 6, pack: '2' },
];
const dasar = (s: Partial<Saringan> = {}): Saringan => ({ diToko: new Map(), sembunyikanAda: false, urut: 'sancay', hargaMin: null, hargaMax: null, ...s });
const slugs = (l: HasilGame[]) => l.map((g) => g.slug);

test('gabungHasil: tanpa duplikat slug + pack, urutan lama dipertahankan', () => {
  const a = gabungHasil([], G.slice(0, 2));
  const b = gabungHasil(a, [G[1], { ...G[0], pack: '5' }, G[2]]);
  assert.deepEqual(b.map((g) => `${g.slug}|${g.pack}`), ['ml|1', 'ml-11|11', 'ml|5', 'ff|1']);
  assert.deepEqual(gabungHasil(a, [{ slug: '' } as HasilGame]).length, 2);
});

test('daftarKategori: unik tanpa beda huruf besar, terurut, kosong dibuang', () => {
  assert.deepEqual(daftarKategori(G.map((g) => g.category), [null, '', '  PC  ', 'Voucher']), ['Mobile Game', 'PC', 'Voucher']);
});

test('angkaHarga: kosong atau tidak valid berarti tanpa batas', () => {
  assert.equal(angkaHarga(''), null);
  assert.equal(angkaHarga('abc'), null);
  assert.equal(angkaHarga('-5'), null);
  assert.equal(angkaHarga('2500.4'), 2500);
});

test('saringHasil: sembunyikan yang sudah di toko', () => {
  const diToko = new Map<string, string | null>([['ml', '1']]);
  assert.deepEqual(slugs(saringHasil(G, dasar({ diToko }))), ['ml', 'ml-11', 'ff', 'gi']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ diToko, sembunyikanAda: true }))), ['ml-11', 'ff', 'gi']);
});

test('saringHasil: batas harga mulai, game tanpa harga ikut tersaring', () => {
  assert.deepEqual(slugs(saringHasil(G, dasar({ hargaMin: 2000 }))), ['ml', 'ml-11']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ hargaMax: 3000 }))), ['ml', 'ff']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ hargaMin: 1000, hargaMax: 3000 }))), ['ml', 'ff']);
});

test('saringHasil: urutan, game tanpa harga selalu di akhir', () => {
  assert.deepEqual(slugs(saringHasil(G, dasar({ urut: 'termurah' }))), ['ff', 'ml', 'ml-11', 'gi']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ urut: 'termahal' }))), ['ml-11', 'ml', 'ff', 'gi']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ urut: 'nominal' }))), ['ml', 'ff', 'ml-11', 'gi']);
  assert.deepEqual(slugs(saringHasil(G, dasar({ urut: 'nama' }))), ['ff', 'gi', 'ml', 'ml-11']);
  assert.deepEqual(slugs(G), ['ml', 'ml-11', 'ff', 'gi'], 'array asli tidak diubah');
});

test('URUTAN: label tanpa tanda pisah', () => {
  for (const u of URUTAN) assert.ok(!/[—–]| - /.test(u.label), u.label);
});
