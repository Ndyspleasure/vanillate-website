import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daftarId, hapusId, KUNCI_ID, tambahId } from '../src/lib/topup/id-akun.ts';

test('ID terbaru di depan, tanpa kembar, maksimal 3 per game', () => {
  let s: string | null = null;
  for (const t of ['1', '2', '3', '1', '4']) s = tambahId(s, 'ml', { t, z: '9' });
  assert.deepEqual(daftarId(s, 'ml').map((x) => x.t), ['4', '1', '3']);
  s = tambahId(s, 'ml', { t: '4', z: '8' });
  assert.equal(daftarId(s, 'ml').filter((x) => x.t === '4').length, 2, 'server lain = akun lain');
});

test('game dan region terpisah', () => {
  const s = tambahId(tambahId(null, 'ff', { t: '1' }), 'ff-brazil', { t: '2' });
  assert.deepEqual(daftarId(s, 'ff'), [{ t: '1', z: '', n: '' }]);
  assert.deepEqual(daftarId(s, 'ff-brazil'), [{ t: '2', z: '', n: '' }]);
  assert.deepEqual(daftarId(s, 'toString'), []);
});

test('nama akun lama dipertahankan bila tidak dicek lagi', () => {
  const s = tambahId(tambahId(null, 'ml', { t: '1', z: '2', n: 'Nama' }), 'ml', { t: '1', z: '2', n: null });
  assert.deepEqual(daftarId(s, 'ml'), [{ t: '1', z: '2', n: 'Nama' }]);
});

test('hapus hanya ID yang dipilih', () => {
  const s = tambahId(tambahId(null, 'ml', { t: '1' }), 'ml', { t: '2' });
  assert.deepEqual(daftarId(hapusId(s, 'ml', { t: '2', z: '', n: '' }), 'ml').map((x) => x.t), ['1']);
});

test('simpanan rusak dianggap kosong', () => {
  for (const s of [null, '', '{', '[]', '5', 'null', '{"ml":5}', '{"ml":[null,{"t":5},{"z":"1"}]}']) assert.deepEqual(daftarId(s, 'ml'), []);
  assert.equal(daftarId(tambahId('{rusak', 'ml', { t: '1' }), 'ml').length, 1);
});

test('tidak terbaca sebagai kunci invoice', () => assert.ok(!KUNCI_ID.startsWith('topup:')));
