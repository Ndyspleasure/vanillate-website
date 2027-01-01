import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasilPush, keadaanPush, tulisJam, uraiJam, type RiwayatPush, type StatusPush } from '../src/lib/topup/eragim-push.ts';

const KINI = Date.parse('2027-01-10T11:05:00+07:00');
const s = (isi: Partial<StatusPush> = {}): StatusPush => ({ mode: 'otomatis', siap: true, hidupPada: KINI, henti: null, pindaiGagal: null, pindaiPada: 1, total: 1029, jam: [], maksJam: 24, kecuali: [], kuota: 4, kuotaPada: KINI, selesai: 0, calon: [], riwayat: [], ...isi });
const r = (isi: Partial<RiwayatPush> = {}): RiwayatPush => ({ nama: 'A', game: '', alasan: '', pada: 1, pasti: true, naik: null, ...isi });

test('keadaan push: yang menghalangi selalu dijelaskan', () => {
  assert.deepEqual(keadaanPush(s(), KINI), { teks: 'Push otomatis menyala, memilih dari 1029 produk toko. Sisa kuota hari ini 4.', siap: true });
  for (const [isi, teks, siap] of [
    [{ siap: false }, /Restart bot Eragim/, false], [{ henti: 'Jendela asing.' }, /berhenti\. Jendela asing\./, true], [{ hidupPada: 1 }, /15 menit/, true],
    [{ mode: 'mati' }, /mati/, true], [{ pindaiPada: null }, /sedang membaca/, true], [{ pindaiPada: null, pindaiGagal: 'Timeout' }, /Timeout/, true],
  ] as [Partial<StatusPush>, RegExp, boolean][]) { const k = keadaanPush(s(isi), KINI); assert.match(k.teks, teks); assert.equal(k.siap, siap); }
  assert.doesNotMatch(keadaanPush(s({ kuota: 0, kuotaPada: KINI - 12 * 3600_000 }), KINI).teks, /kuota/, 'kuota kemarin tidak ditampilkan');
});

test('jam: titik atau titik dua, diurutkan, dan yang salah ditolak', () => {
  assert.deepEqual(uraiJam('21.30, 9:00 18:00;18.00', 24), ['09:00', '18:00', '21:30']);
  for (const x of ['', ' , ', '25.00', '18', 'malam', '18.5']) assert.equal(uraiJam(x, 24), null, x);
  assert.equal(uraiJam('10.00, 11.00', 1), null);
  assert.equal(tulisJam(['09:00', '21:30']), '09.00, 21.30');
});

test('hasil push: tidak mengaku berhasil bila belum pasti', () => {
  assert.match(hasilPush(r({ pasti: false, naik: 5 })), /Belum pasti/); assert.match(hasilPush(r()), /sehari/);
  assert.match(hasilPush(r({ naik: 12 })), /naik 12/); assert.match(hasilPush(r({ naik: 0 })), /belum naik/);
});
