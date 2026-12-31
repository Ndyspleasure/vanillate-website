import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bacaBatas, infoBatas, kalimatKurang } from '../src/lib/topup/batas.ts';
import { infoBulk, infoGift, isiListing, judulPesanan, type DaftarListing, type PesananGm } from '../src/lib/topup/gamemarket.ts';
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
  for (const t of ['nama', 'yakin', 'menunggu', 'setuju', 'mulai', 'memesan', 'belumbayar', 'membayar', 'diproses', 'bukti', 'selesai', 'ditolak', 'lepas', 'henti',
    'siapkan', 'teman', 'buka', 'masuk', 'lapor', 'gift', 'koreksi', 'periksa', 'pastikan', 'minta', 'refund', 'ulang']) assert.notEqual(labelTahap(t), t);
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
  const o = { mode: 'setuju', siap: true, henti: null, riwayat: [] } as const;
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

test('gift: keadaan, isi listing, dan nama pesanan dijelaskan', () => {
  const x = { code: 'A', judul: 'Fuel', market: 'roblox', status: 'active', harga: 1.5, stok: 1, robux: null, gift: { id: 7, slug: 'rojek', item: 'Fuel Everywhere', variasi: '', game: 'Rojek' }, berubah: false, terima: 1, untung: 1 };
  const g = { aktif: true, caraServer: 'teman', siap: true, selesai: 0, minSelesai: 1 } as const;
  const d: DaftarListing = { kurs: 18_000, potongan: 5, satuan: 1, listing: [x], gift: g };
  assert.match(infoGift(d).teks, /pertama tetap menunggu/);
  assert.match(infoGift({ ...d, gift: { ...g, selesai: 1 } }).teks, /mengikuti mode/);
  assert.match(infoGift({ ...d, gift: { ...g, aktif: false } }).teks, /mati/);
  assert.match(infoGift({ ...d, listing: [] }).teks, /belum ada listing/);
  assert.deepEqual([infoGift({ ...d, gift: undefined }).siap, infoGift({ ...d, gift: { ...g, siap: false } }).siap], [false, false]);
  assert.deepEqual([isiListing(x), isiListing({ ...x, gift: null, robux: 1000 })], ['Terdaftar, gift Fuel Everywhere (Rojek).', 'Terdaftar, 1.000 Robux per barang.']);
  assert.match(isiListing({ ...x, berubah: true }), /berubah/); assert.match(isiListing({ ...x, gift: null }), /Belum terdaftar/);
  assert.match(infoHarga({ ...d, otomatis: { mode: 'setuju', siap: true, henti: null, riwayat: [] } }).teks, /1 listing dijaga/);
  assert.deepEqual([judulPesanan({ robux: 0, judul: 'Fuel Everywhere (Rojek)' } as PesananGm), judulPesanan({ robux: 1000 } as PesananGm)], ['Fuel Everywhere (Rojek)', '1.000 Robux']);
});

test('sambungan massal: yang tidak tersambung selalu dijelaskan', () => {
  const h = { simpan: false, cocok: 761, sudah: 14, lain: 2, belum: 1, ganda: 2, hilang: 1, gagal: 3, contoh: [] };
  const t = infoBulk(h);
  for (const x of [/761 listing siap/, /14 sudah terdaftar/, /1 barangnya/, /2 judulnya kembar/, /3 belum terperiksa/, /1 barang gift/]) assert.match(t, x);
  const kosong = { ...h, sudah: 0, lain: 0, belum: 0, ganda: 0, hilang: 0, gagal: 0 };
  assert.equal(infoBulk({ ...kosong, simpan: true }), '761 listing baru tersambung ke RierBux.');
  assert.match(infoBulk({ ...kosong, cocok: 0 }), /Tidak ada listing baru/);
});
