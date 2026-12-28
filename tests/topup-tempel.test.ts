import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingatEragim, kolomAkun, tebakGame, teksAkun, teksDariTautan, uraiEragim, waktuEragim } from '../src/lib/topup/tempel.ts';
import { barisAkun } from '../src/lib/topup/invoice.ts';

// Susunan asli halaman Rincian Penjualan (28 Des 2026), datanya karangan.
const HALAMAN = `Kategori
Toko
Kembali ke Penjualan
Rincian Penjualan
Dana Ditahan
Bisa dicairkan 11 Jan 2027
No. Pesanan
ERG/TR-20260000001
Waktu Pemesanan
28 Des 2026, 16:14
Waktu Pembayaran
28 Des 2026, 16:15
Waktu Pengiriman
28 Des 2026, 16:20
Nama Pembeli
Pembeli Contoh @contoh
Informasi Produk
90 Robux Roblox Top Up via Username
Top Up
1x
Rp13.500
Data Akun
Nick/Username
contoh_0
Catatan dari penjual:
Pesanan sudah terkirim
Informasi Pembayaran
Subtotal Produk
Rp13.500
Biaya Layanan
-Rp405
Penghasilan Akhir
Rp13.095
Pembayaran Pembeli
Metode Pembayaran
QRIS
Total Harga Item
Rp 13.500
Biaya Bank
Rp 635
Total Pembayaran
Rp 14.135`;
const urai = (t: string) => { const r = uraiEragim(t); assert.ok(r.ok, r.ok ? '' : r.error); return r.pesanan; };
const galat = (t: string) => { const r = uraiEragim(t); return r.ok ? '' : r.error; };

test('halaman rincian Eragim terbaca utuh tanpa nama pembeli', () => {
  const p = urai(HALAMAN);
  assert.deepEqual(p, {
    ref: 'ERG/TR-20260000001', produk: '90 Robux Roblox Top Up via Username', qty: 1, jual: 13500, fee: 405, bersih: 13095, akun: [['Nick/Username', 'contoh_0']],
    dipesan: '2026-12-28T16:14', dibayar: '2026-12-28T16:15', dikirim: '2026-12-28T16:20',
  });
  assert.ok(!JSON.stringify(p).includes('Pembeli Contoh'));
});

test('baris kosong, CRLF, dan Rp di baris terpisah tetap terbaca', () => {
  assert.deepEqual(urai(HALAMAN.replaceAll('\n', '\r\n\r\n')), urai(HALAMAN));
  assert.deepEqual(urai(HALAMAN.replaceAll('-Rp405', '-\nRp\n405').replaceAll('Rp13.', 'Rp\n13.')), urai(HALAMAN));
});

test('pesanan yang belum dikirim: tombol halaman bukan data akun', () => {
  const p = urai(HALAMAN.replace('Dana Ditahan\nBisa dicairkan 11 Jan 2027', 'Menunggu Dikirim\nMulai pengerjaan sebelum 04 Jan 2027, 21:08 untuk mempertahankan performa toko')
    .replace('Waktu Pengiriman\n28 Des 2026, 16:20\n', '').replace('Catatan dari penjual:\nPesanan sudah terkirim', 'Kirim pesanan\nBatalkan Pesanan'));
  assert.deepEqual(p.akun, [['Nick/Username', 'contoh_0']]);
  assert.equal(p.dikirim, null);
  assert.deepEqual(ingatEragim(p, null), []);
});

test('teks yang meragukan ditolak, bukan ditebak', () => {
  assert.match(galat(''), /bukan halaman rincian/);
  assert.match(galat('No. Pesanan\nERG/TR-20260000001'), /bukan halaman rincian/);
  assert.match(galat(`${HALAMAN}\nERG/TR-20260000002`), /lebih dari satu nomor/);
  assert.match(galat(HALAMAN.replace('Data Akun', 'Produk lain\n2x\nRp1.000\nData Akun')), /lebih dari satu produk/);
  assert.match(galat(HALAMAN.replace('\ncontoh_0', '')), /tidak terbaca pasti/);
  assert.match(galat(HALAMAN.replace('Subtotal Produk', 'Subtotal')), /Harga jual/);
});

test('belum dibayar, sudah terkirim, dan sudah tercatat diperingatkan', () => {
  const belum = urai(HALAMAN.replace('Waktu Pembayaran\n28 Des 2026, 16:15\nWaktu Pengiriman\n28 Des 2026, 16:20\n', ''));
  assert.equal(belum.dibayar, null);
  assert.match(ingatEragim(belum, null).join(), /sudah membayar/);
  assert.match(ingatEragim(urai(HALAMAN), null).join(), /Jangan dikirim lagi/);
  assert.match(ingatEragim(belum, 'Pesanan Luar')[0], /sudah tercatat di Pesanan Luar/);
  assert.match(ingatEragim(urai(HALAMAN.replace('Rp13.095', 'Rp12.095')), null).join(), /Rp12\.095.*diskon/);
  assert.deepEqual(ingatEragim({ ...belum, dibayar: '2026-12-28T16:15' }, null), []);
});

test('data akun masuk ke kolom yang benar', () => {
  assert.deepEqual(kolomAkun([['User ID', '123'], ['Server', '45']]), { target: '123', zone: '45' });
  assert.deepEqual(kolomAkun([['Server', '45'], ['User ID', '123']]), { target: '123', zone: '45' });
  assert.equal(kolomAkun([['Email', 'a'], ['Username', 'b']]), null);
  assert.equal(kolomAkun([]), null);
  assert.deepEqual(barisAkun(teksAkun([['Nick/Username', 'contoh_0']])), [['Username', 'contoh_0']]);
  assert.deepEqual(barisAkun(teksAkun([['User ID', '123'], ['Server', '45']])), [['User ID', '123'], ['Server', '45']]);
});

test('waktu dan nama game', () => {
  assert.equal(waktuEragim('1 Agt 2026, 9:05'), '2026-08-01T09:05');
  assert.equal(waktuEragim('1 Mei 2026, 00:00'), '2026-05-01T00:00');
  assert.equal(waktuEragim('1 Xyz 2026, 00:00'), null);
  assert.equal(waktuEragim(undefined), null);
  assert.equal(tebakGame('90 Robux via Username', []), 'Roblox');
  assert.equal(tebakGame('86 Diamond Mobile Legends', ['Mobile Legends', 'Roblox']), 'Mobile Legends');
  assert.equal(tebakGame('86 Diamond', ['Mobile Legends']), '');
});

test('tautan bot Eragim: teks ringkas terbaca sama seperti hasil salin', () => {
  // Bentuk teks dari `teksTempel` di repo bot (eragim/inti.js).
  const teks = 'No. Pesanan\nERG/TR-20261200001\nWaktu Pemesanan\n28 Des 2026, 21:07\nWaktu Pembayaran\n28 Des 2026, 21:08\nInformasi Produk\n10 Robux é\n1x\nData Akun\nNick/Username\ncontoh_0\nInformasi Pembayaran\nSubtotal Produk\nRp2.000\nBiaya Layanan\n-Rp60\nPenghasilan Akhir\nRp1.940';
  const hash = `#tempel=${Buffer.from(teks).toString('base64url')}`;
  assert.equal(teksDariTautan(hash), teks);
  const p = urai(teksDariTautan(hash)!);
  assert.deepEqual([p.ref, p.produk, p.qty, p.jual, p.fee, p.bersih, p.dibayar], ['ERG/TR-20261200001', '10 Robux é', 1, 2000, 60, 1940, '2026-12-28T21:08']);
  assert.deepEqual(p.akun, [['Nick/Username', 'contoh_0']]);
  assert.deepEqual(ingatEragim(p, null), []);
  for (const x of ['', '#tempel', '#tempel=', '#tempel=<b>', '#tempel=_w', '#lain']) assert.equal(teksDariTautan(x), null);
});
