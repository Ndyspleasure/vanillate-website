import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keadaan, labelTahap, type StatusBot } from '../src/lib/topup/eragim.ts';

const s = (isi: Partial<StatusBot> = {}): StatusBot => ({ mode: 'mati', hidupPada: 1e12, rierbuxHenti: null, beli: { kurang: [], batasHarian: 1, batasPesanan: 1 }, terpakai: 0, selesai: 0, minSelesai: 3, pesanan: [], ...isi });

test('keadaan bot: yang menghalangi pembelian selalu dijelaskan', () => {
  assert.deepEqual(keadaan(s(), 1e12), { teks: 'Bot Eragim berjalan.', siap: true });
  assert.equal(keadaan(s({ beli: null }), 1e12).siap, false);
  const k = keadaan(s({ beli: { kurang: ['RIERBUX_API_KEY'], batasHarian: 0, batasPesanan: 0 } }), 1e12);
  assert.equal(k.siap, false); assert.match(k.teks, /RIERBUX_API_KEY/);
  assert.match(keadaan(s({ rierbuxHenti: 'Login RierBux gagal.' }), 1e12).teks, /Login RierBux gagal\. Setelah diperbaiki/);
  assert.match(keadaan(s(), 1e12 + 16 * 60_000).teks, /15 menit/);
  assert.equal(labelTahap('henti'), 'Perlu kamu tangani');
});
