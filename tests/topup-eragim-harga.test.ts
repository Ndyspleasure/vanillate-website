import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bisaDiputus, gabungHarga, keadaanHarga, labelUsulan, urutProduk, urutUsulan, type StatusHarga, type Usulan } from '../src/lib/topup/eragim-harga.ts';

const s = (isi: Partial<StatusHarga> = {}): StatusHarga => ({ mode: 'setuju', siap: true, kurang: [], hidupPada: 1e12, biaya: 0.03, selesai: 0, minSelesai: 1, henti: null, pindaiGagal: null, pindaiPada: 1, total: 400, kembar: [], tidakAda: [], riwayat: [], tunggu: [], produk: [], ...isi });
const u = (isi: Partial<Usulan> = {}): Usulan => ({ nama: 'A', target: 2300, harga: 2000, modalLama: 1575, modal: 1775, rugi: false, alasan: '', perlu: true, sejak: 1, keputusan: null, gagal: false, ...isi });

test('keadaan harga: yang menghalangi selalu dijelaskan', () => {
  assert.deepEqual(keadaanHarga(s(), 1e12), { teks: '0 dari 400 produk toko dijaga harganya.', siap: true });
  for (const [isi, teks, siap] of [
    [{ siap: false }, /Restart bot Eragim/, false], [{ kurang: ['RIERBUX_API_KEY'] }, /RIERBUX_API_KEY/, false], [{ henti: 'Harga salah.' }, /berhenti\. Harga salah\./, true],
    [{ hidupPada: 1 }, /15 menit/, true], [{ mode: 'mati' }, /mati/, true], [{ pindaiGagal: 'Timeout' }, /Timeout/, true], [{ pindaiPada: null }, /mencatat/, true],
  ] as [Partial<StatusHarga>, RegExp, boolean][]) { const k = keadaanHarga(s(isi), 1e12); assert.match(k.teks, teks); assert.equal(k.siap, siap); }
});

test('usulan: hanya yang menunggu owner yang bisa diputus', () => {
  assert.deepEqual([u(), u({ perlu: false }), u({ keputusan: 'tolak' }), u({ keputusan: 'setuju' }), u({ gagal: true })].map(bisaDiputus), [true, false, false, false, false]);
  assert.match(labelUsulan(u({ rugi: true })), /rugi/); assert.match(labelUsulan(u({ perlu: false })), /giliran/); assert.match(labelUsulan(u({ gagal: true })), /Gagal/);
  assert.deepEqual(urutUsulan([u({ nama: 'C', perlu: false }), u({ nama: 'B' }), u({ nama: 'Z', rugi: true })]).map((x) => x.nama), ['Z', 'B', 'C']);
});

test('produk diurutkan dari untung terkecil, dan jawaban ringkas memakai daftar lama', () => {
  const p = [{ nama: 'A', harga: 1, modal: null, untung: null }, { nama: 'B', harga: 1, modal: 1, untung: 5 }, { nama: 'C', harga: 1, modal: 1, untung: -2 }];
  assert.deepEqual(urutProduk(p).map((x) => x.nama), ['C', 'B', 'A']);
  const { produk: _, ...ringkas } = s({ mode: 'otomatis' });
  assert.deepEqual([gabungHarga(s({ produk: p }), ringkas).produk.length, gabungHarga(null, ringkas).produk.length], [3, 0]);
});
