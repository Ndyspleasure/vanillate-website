import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bacaBatas, infoBatas, kalimatKurang } from '../src/lib/topup/batas.ts';
import { bisaDiputus, infoHarga, infoKurs, labelUsulan, keadaan, labelStatus, labelTahap, saranRobux, usd, type StatusGm } from '../src/lib/topup/gamemarket.ts';

const s = (isi: Partial<StatusGm> = {}): StatusGm => ({ mode: 'mati', kurs: 16000, potongan: 4.99, listing: 1, hidupPada: 1e12, rierbuxHenti: null, beli: { kurang: [], batasHarian: 1, batasPesanan: 1 }, terpakai: 0, selesai: 0, minSelesai: 1, pesanan: [], ...isi });

test('keadaan bot: yang menghalangi pembelian selalu dijelaskan', () => {
  assert.deepEqual(keadaan(s(), 1e12), { teks: 'Bot GameMarket berjalan.', siap: true });
  for (const [isi, teks, siap] of [
    [{ beli: null }, /belum berjalan/, false], [{ kurs: null }, /kurs/, false],
    [{ beli: { kurang: ['GAMEMARKET_BATAS_HARIAN'], batasHarian: 0, batasPesanan: 0 } }, /halaman Batas Belanja/, false],
    [{ hidupPada: 0 }, /15 menit/, true], [{ rierbuxHenti: 'Login gagal.' }, /Login gagal/, true], [{ listing: 0 }, /belum ada listing/, true],
  ] as [Partial<StatusGm>, RegExp, boolean][]) {
    const k = keadaan(s(isi), 1e12);
    assert.match(k.teks, teks); assert.equal(k.siap, siap);
  }
});

test('label dan saran Robux dari judul', () => {
  for (const t of ['nama', 'yakin', 'menunggu', 'setuju', 'mulai', 'memesan', 'belumbayar', 'membayar', 'diproses', 'bukti', 'selesai', 'ditolak', 'lepas', 'henti']) assert.notEqual(labelTahap(t), t);
  assert.equal(labelStatus('low_stock'), 'Stok menipis');
  assert.equal(usd(1.5), '$1.50');
  assert.deepEqual(['100 Robux via username', '1,000 robux', '10.000 Robux', 'Robux murah', '100 Robux + 50 Robux'].map(saranRobux), [100, 1000, 10000, null, null]);
});

test('batas belanja: titik dan Rp boleh ditulis, angka yang tidak masuk akal dijelaskan', () => {
  assert.deepEqual(bacaBatas('500.000', 'Rp200.000'), { harian: 500_000, pesanan: 200_000 });
  assert.deepEqual(bacaBatas('500000', '200000'), { harian: 500_000, pesanan: 200_000 });
  for (const [h, p, pesan] of [['', '1000', /Isi kedua/], ['100000000000', '500000', /antara/], ['5000', '10', /antara/], ['100.000', '200.000', /tidak boleh lebih besar/]] as [string, string, RegExp][]) assert.match(String(bacaBatas(h, p)), pesan);
  const beli = { kurang: [], batasHarian: 1, batasPesanan: 1, batasCms: true };
  for (const [b, pesan] of [[null, /belum berjalan/], [{ ...beli, batasCms: false }, /Update & Restart/], [{ ...beli, kurang: ['RIERBUX_BATAS_HARIAN'] }, /belum lengkap/], [beli, /hari ini Rp5\.000/]] as const) assert.match(infoBatas({ mode: 'mati', terpakai: 5000, beli: b as typeof beli | null }, 'Bot Eragim'), pesan);
  assert.match(kalimatKurang(['RIERBUX_API_KEY', 'RIERBUX_BATAS_HARIAN']), /RIERBUX_API_KEY/);
});

test('kurs otomatis: angka yang dipakai bot dan penghalangnya selalu dijelaskan', () => {
  const d = { kurs: 18_130, kursOtomatis: true, bisaOtomatis: true, aman: 2, pasar: { nilai: 18_501, tanggal: '2026-12-30' }, potongan: 5, satuan: null, listing: [] };
  assert.match(infoKurs(d), /Rp18\.501 \(30\/12\/2026\)\. Yang dipakai bot Rp18\.130/);
  assert.match(infoKurs({ ...d, kurs: null }), /lebih dari 7 hari/);
  assert.match(infoKurs({ ...d, pasar: null }), /belum terbaca/);
  assert.match(infoKurs({ ...d, bisaOtomatis: undefined }), /Update & Restart/);
  assert.doesNotMatch(infoKurs({ ...d, kursOtomatis: false }), /dipakai bot/);
});

test('harga otomatis: keadaan dan usulannya dijelaskan', () => {
  const o = { mode: 'setuju', siap: true, selesai: 0, minSelesai: 1, henti: null, riwayat: [] } as const;
  const x = { code: 'A', judul: '100 Robux', market: 'roblox', status: 'active', harga: 1.5, stok: 1, robux: 100, berubah: false, terima: 1, untung: 1 };
  const d = { kurs: 18_000, potongan: 5, satuan: 1, listing: [x, { ...x, diskon: true }, { ...x, robux: null }], otomatis: { ...o, riwayat: [] } };
  assert.deepEqual(infoHarga(d), { teks: '1 listing dijaga harganya, dicek tiap 10 menit.', siap: true });
  assert.match(infoHarga({ ...d, listing: [] }).teks, /Belum ada listing/);
  assert.deepEqual([{ ...d, otomatis: undefined }, { ...d, kurs: null }].map((y) => infoHarga(y).siap), [false, false]);
  assert.match(infoHarga({ ...d, otomatis: { ...d.otomatis, henti: 'Harga salah.' } }).teks, /Harga salah/);
  const u = { target: 1.6, rugi: true, alasan: '', keputusan: null, gagal: false };
  assert.deepEqual([bisaDiputus(u), bisaDiputus({ ...u, keputusan: 'setuju' }), bisaDiputus({ ...u, gagal: true })], [true, false, false]);
  assert.match(labelUsulan(u), /rugi/); assert.match(labelUsulan({ ...u, gagal: true }), /Gagal/);
});
