import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelNominal, panduanId, saringNominal, susunNominal, tabNominal } from '../src/lib/topup/nominal.ts';
import { kelompokkan, rapikanNama } from '../src/lib/topup/groups.ts';

const ML = 'Mobile Legends (ID)';
const judul = (t: string, g = ML) => labelNominal(t, g).judul;
const p = (id: number, name: string, price: number, extra = {}) => ({ id, name, denom_label: null, price, ...extra });

test('labelNominal: nama game, region sendiri, dan rincian bonus dirapikan', () => {
  assert.equal(judul('MOBILE LEGENDS 11 Diamond'), '11 Diamond');
  assert.equal(judul('5 Diamonds'), '5 Diamond');
  assert.deepEqual(labelNominal('71 Diamond ( 64 + 7 Bonus )', ML), { judul: '71 Diamond', rincian: '64 + 7 bonus' });
  assert.equal(judul('Mobile Legends First Top Up 250+Bonus Diamonds (Indonesia)'), 'First Top Up 250+Bonus Diamonds');
  assert.equal(judul('Garena Free Fire (ID) - Member Mingguan', 'FREE FIRE'), 'Member Mingguan');
  assert.equal(judul('MEMBERSHIP MINGGUAN', 'FREE FIRE'), 'Membership Mingguan');
  assert.equal(judul('MOBILE LEGENDS Weekly Diamond Pass 5x'), 'Weekly Diamond Pass x5');
});

test('labelNominal: syarat dan region lain tidak pernah hilang', () => {
  assert.match(judul('55 Diamonds (First Top-Up Bonus)'), /First Top-Up Bonus/);
  assert.match(judul('55 Diamonds (Brazil)'), /Brazil/);
  assert.equal(judul('60 UC', 'PUBG Mobile'), '60 UC');
  assert.equal(judul(''), '');
});

const banyak = [
  ...Array.from({ length: 12 }, (_, i) => p(i + 1, `${(i + 1) * 43} Diamonds`, (i + 1) * 13_000)),
  p(50, 'Weekly Diamond Pass', 28_000), p(51, 'First Top Up 50 + 50 Diamonds', 16_000), p(52, '860 Diamonds', 260_000, { flash: {} }),
];

test('susunNominal: paket terpisah, flash sale di depan, tidak ada yang hilang', () => {
  const l = susunNominal(banyak, ML);
  assert.equal(l.length, banyak.length);
  assert.equal(l[0].p.id, 52);
  assert.deepEqual(l.filter((n) => n.jenis === 'paket').map((n) => n.p.id), [50, 51]);
  assert.deepEqual(tabNominal(l).map((t) => t.label), ['Semua', 'Diamond', 'Paket dan pass']);
  assert.deepEqual(tabNominal(l.slice(0, 5)), []);
});

test('gift card tidak dipecah menjadi paket', () => {
  const l = susunNominal(Array.from({ length: 14 }, (_, i) => p(i, i % 2 ? `${i}0000 IDR` : `Google Play - Rp ${i}0,000 Gift Card Code`, 1000)), 'Google Play Gift Card (ID)');
  assert.deepEqual(tabNominal(l), []);
});

test('saringNominal: angka persis lebih dulu, rentang harga, teks', () => {
  const l = susunNominal(banyak, ML);
  const id = (f: object) => saringNominal(l, { jenis: '', rentang: '', q: '', ...f }).map((n) => n.p.id);
  assert.deepEqual(id({ q: '86' }), [2, 52]);
  assert.deepEqual(id({ q: 'weekly' }), [50]);
  assert.deepEqual(id({ q: 'tidak ada' }), []);
  assert.deepEqual(id({ rentang: 'd' }), []);
  assert.equal(id({}).length, banyak.length);
  // Setiap harga masuk ke salah satu rentang.
  for (const harga of [1, 50_000, 50_001, 200_000, 1_000_000, 1_000_001]) {
    const s = susunNominal([p(1, 'X', harga)], ML);
    assert.ok(['a', 'b', 'c', 'd'].some((rentang) => saringNominal(s, { jenis: '', rentang, q: '' }).length === 1), String(harga));
  }
});

test('panduanId: tanpa isian = kosong, teks tanpa tanda pisah', () => {
  assert.equal(panduanId('Google Play', false), '');
  assert.match(panduanId('Mobile Legends', true), /Zone ID/);
  assert.match(panduanId('League of Legends', true), /Riot ID/);
  assert.match(panduanId('Roblox via Username', true), /Username Roblox/);
  assert.doesNotMatch(panduanId('Roblox Gift Card (ID)', true), /Username Roblox/);
  for (const g of ['Mobile Legends', 'Free Fire', 'PUBG Mobile', 'Honkai : Star Rail', 'Roblox via Username', 'X']) assert.doesNotMatch(panduanId(g, true), /[—–]| - /);
});

test('kartu: nama dirapikan dan gambar varian yang dibuka didahulukan', () => {
  assert.equal(rapikanNama('Honkai : Star Rail'), 'Honkai: Star Rail');
  assert.equal(rapikanNama('King of Avalon (ID )'), 'King of Avalon (ID)');
  const g = { category: null, popular: false, from_price: 1, group: 'G' };
  const [k] = kelompokkan([{ ...g, slug: 'my', name: 'G (MY)', variant: 'Malaysia', image: 'my.png' }, { ...g, slug: 'id', name: 'G (ID)', variant: 'Indonesia', image: 'id.png' }]);
  assert.deepEqual([k.slug, k.image], ['id', 'id.png']);
});
