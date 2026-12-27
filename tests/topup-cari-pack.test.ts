import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaRegion, cocokGrup, kesimpulan, saringSancay, susunPack, uraiGame, uraiNominal, urutPack, type GamePack, type HasilCari } from '../src/lib/topup/cari-pack.ts';
import { parseManual } from '../supabase/functions/_shared/topup/logic.ts';

test('nama game: singkatan dan ejaan region', () => {
  const u = uraiGame('ML indonesia');
  assert.equal(u.q, 'mobile legends');
  for (const n of ['Mobile Legends (ID)', 'MOBILE LEGENDS (Indonesia)', 'Mobile Legends Indonesia']) assert.ok(cocokGrup(n, u.grup), n);
  for (const n of ['Mobile Legends (PH)', 'Mobile Legends', 'Free Fire (ID)']) assert.ok(!cocokGrup(n, u.grup), n);
  assert.ok(cocokGrup('Mobile Legends (PH)', uraiGame('mobile legend').grup));
  assert.equal(uraiGame('8 ball pool').q, '8 ball pool');
});

test('nominal: angka, satuan, pemisah ribuan, dan teks', () => {
  assert.deepEqual(uraiNominal('8'), { num: 8, kata: [] });
  assert.deepEqual(uraiNominal('8 Diamonds'), { num: 8, kata: [' diamond'] });
  assert.deepEqual(uraiNominal('1.000 UC'), { num: 1000, kata: [' uc'] });
  assert.deepEqual(uraiNominal('100.000'), { num: 100000, kata: [] });
  assert.deepEqual(uraiNominal('1,000,000'), { num: 1000000, kata: [] });
  assert.deepEqual(uraiNominal('weekly pass'), { num: null, kata: [' weekly', ' pass'] });
  assert.deepEqual(uraiNominal(' '), { num: null, kata: [] });
});

test('region: kode pendek hanya dalam kurung', () => {
  assert.ok(adaRegion('Free Fire (ID)') && adaRegion('Free Fire Brazil') && adaRegion('Free Fire (MY/SG)'));
  assert.ok(!adaRegion('Among Us') && !adaRegion('Mobile Legends'));
});

test('daftar Sancay: pack baru ikut, pack 10 dan kode lisensi tidak', () => {
  const g = (slug: string, name: string, pack: string | null, category = 'Game') => ({ slug, name, pack, category });
  const rows = [
    g('a', 'Mobile Legends (Indonesia)', '25'), g('b', 'Mobile Legends', '26'), g('c', 'Mobile Legends (PH)', '1'),
    g('d', 'Mobile Legends Indonesia', '10'), g('e', 'Mobile Legends Indonesia', '4', 'Game Keys'),
    g('f', 'Free Fire (ID)', '1'), g('a', 'Mobile Legends (Indonesia)', '25'), g('Buruk/..', 'Mobile Legends (ID)', '1'),
  ];
  assert.deepEqual(saringSancay(rows, 'ml id').map((x) => x.slug), ['a', 'b']);
  assert.deepEqual(saringSancay(rows, 'ml').map((x) => x.slug), ['a', 'b', 'c']);
});

test('kesimpulan: "tidak dijual" hanya bila semua yang cocok berhasil dicek', () => {
  const hasil = { games: [{ pack: '16' }, { pack: '2' }, { pack: '2' }], exact: [], near: [], combos: [] } as unknown as HasilCari;
  assert.deepEqual(urutPack(hasil.games), ['2', '16']);
  assert.match(kesimpulan({ nominal: '8', hasil, langsung: null }), /data tersimpan dari 2 pack \(2, 16\)/);
  assert.match(kesimpulan({ nominal: '8', hasil, langsung: { gagal: [], berhenti: false } }), /tidak dijual Sancay/);
  for (const langsung of [{ gagal: ['x'], berhenti: false }, { gagal: [], berhenti: true }]) assert.match(kesimpulan({ nominal: '8', hasil, langsung }), /belum lengkap/);
});

test('tanpa nominal: daftar per pack, yang kosong tidak tampil', () => {
  const g = (name: string, pack: string | null, n: number, n_stock = n) => ({ slug: name, name, pack, n, n_stock }) as GamePack;
  const games = [g('XL Reguler', '9', 13), g('XL', '13', 20), g('XL Blue', '4', 2, 0), g('XL Data', '4', 5), g('XL Kosong', '12', 0), g('XL Lama', null, 1)];
  assert.deepEqual(susunPack(games).map((x) => [x.pack, x.games.map((y) => y.name)]),
    [['4', ['XL Data', 'XL Blue']], ['9', ['XL Reguler']], ['13', ['XL']], [null, ['XL Lama']]]);
  const hasil = (x: GamePack[]) => ({ games: x, exact: [], near: [], combos: [] }) as HasilCari;
  assert.match(kesimpulan({ nominal: '', hasil: hasil(games), langsung: null }), /^5 produk ditemukan di 4 pack \(4, 9, 13, tanpa nomor\)/);
  assert.match(kesimpulan({ nominal: '', hasil: hasil([games[4]]), langsung: null }), /belum ada nominal/);
  assert.match(kesimpulan({ nominal: '', hasil: hasil(games), langsung: { gagal: ['x'], berhenti: false } }), /belum lengkap/);
  assert.match(kesimpulan({ nominal: '', hasil: hasil([]), langsung: { gagal: ['x'], berhenti: false } }), /^Belum ditemukan/);
  assert.match(kesimpulan({ nominal: '', hasil: hasil([]), langsung: { gagal: [], berhenti: false } }), /tidak ditemukan di Sancay/);
});

test('parseManual: game tersembunyi hanya bila diminta jelas', () => {
  const b = { product_id: 1, target: '1', received: 0, expect_cost: 1, request_id: '11111111-2222-4333-8444-555555555555' };
  const baca = (x: object) => { const r = parseManual({ ...b, ...x }); assert.ok(r.ok); return r.input.allow_hidden; };
  assert.deepEqual([baca({}), baca({ allow_hidden: 'true' }), baca({ allow_hidden: true })], [false, false, true]);
});
