import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angka, dariWib, gabungLaporan, invoiceLuar, jumlahBarang, kaliJumlah, keWib, labelJumlah, modalKoin, pesananLuar, rapikanAngka, saringLuar, selisih } from '../src/lib/topup/supplier.ts';
import { barisAkun, bisaBukti, bisaCetak, buktiHtml, durasi, invoiceHtml, pembelianHtml } from '../src/lib/topup/invoice.ts';

test('angka gaya Indonesia dibaca benar, isian lain ditolak', () => {
  assert.equal(angka('151.057'), 151057);
  assert.equal(angka('Rp 151.057'), 151057);
  assert.equal(angka('1.151.057'), 1151057);
  assert.equal(angka('151057'), 151057);
  assert.equal(angka('0'), 0);
  assert.equal(angka('27.800,50', 2), 27800.5);
  assert.equal(angka('27800,5', 2), 27800.5);
  assert.equal(angka('27.800,50'), null);
  // Titik yang bukan pemisah ribuan ambigu, jadi ditolak daripada salah baca.
  assert.equal(angka('27800.50', 2), null);
  assert.equal(angka('1.5'), null);
  assert.equal(angka('-5'), null);
  assert.equal(angka(''), null);
  assert.equal(angka('abc'), null);
});

test('modal koin sama dengan hitungan database', () => {
  assert.equal(modalKoin({ coins: 151050, value: 151057 }, 27800), 27801);
  assert.equal(modalKoin({ coins: 123350, value: 123256 }, 27800), 27779);
  assert.equal(modalKoin({ coins: 100, value: 99 }, 100), 99);
  assert.equal(modalKoin({ coins: -50, value: 9, auto: true }, 200), 200); // Sancay: 1 saldo = Rp1
  assert.equal(modalKoin({ coins: 0, value: 0, direct: true }, 20500), 20500); // bayar langsung
  assert.equal(modalKoin({ coins: 100, value: 99 }, 101), null);
  assert.equal(modalKoin({ coins: 0, value: 0 }, 1), null);
});

test('selisih kalibrasi', () => {
  assert.deepEqual(selisih(123250, 123350), { arah: 'lebih', koin: 100 });
  assert.deepEqual(selisih(123350, 123250), { arah: 'kurang', koin: 100 });
  assert.deepEqual(selisih(0.3, 0.1 + 0.2), { arah: 'cocok', koin: 0 });
});

test('laporan gabungan menjumlahkan tanggal dan game yang sama', () => {
  const sancay = {
    totals: { orders: 3, success: 2, failed: 1, need_refund: 0, credit_outstanding: 500 },
    money: { revenue: 50000, fee: 1000, cost: 40000, profit: 9000, credit_used: 0 },
    by_day: [{ d: '2026-12-26', orders: 1, revenue: 20000, profit: 4000 }, { d: '2026-12-27', orders: 1, revenue: 30000, profit: 5000 }],
    by_game: [{ game: 'Roblox', orders: 1, revenue: 30000, profit: 5000 }, { game: 'Mobile Legends', orders: 1, revenue: 20000, profit: 4000 }],
  };
  const luar = {
    totals: { orders: 2, success: 1, cancelled: 1 },
    money: { revenue: 32000, fee: 960, cost: 27801, profit: 3239 },
    adjust: { payout_diff: -3000, topup_diff: -700, correction_loss: 100, cancel_loss: 50 },
    by_day: [{ d: '2026-12-27', orders: 1, revenue: 32000, profit: 3239 }],
    by_game: [{ game: 'roblox ', orders: 1, revenue: 32000, profit: 3239 }],
    by_supplier: [{ name: 'Sancay' }], by_platform: [{ name: 'Eragim' }],
  };
  const g = gabungLaporan(sancay, luar);
  assert.deepEqual(g.by_day, [{ d: '2026-12-26', orders: 1, revenue: 20000, profit: 4000 }, { d: '2026-12-27', orders: 2, revenue: 62000, profit: 8239 }]);
  assert.deepEqual(g.by_game[0], { game: 'Roblox', orders: 2, revenue: 62000, profit: 8239 });
  assert.equal(g.totals.orders, 5);
  assert.equal(g.totals.success, 3);
  assert.equal(g.totals.failed, 2);
  assert.equal(g.totals.credit_outstanding, 500);
  assert.deepEqual([g.money.revenue, g.money.fee, g.money.cost, g.money.profit], [82000, 1960, 67801, 12239]);
  assert.equal(g.laba_akhir, 9000 + 3239 - 3000 - 700 - 100 - 50);
  assert.deepEqual(g.by_supplier, luar.by_supplier);
  assert.equal(sancay.by_day[1].orders, 1); // masukan tidak diubah
});

test('laporan luar belum tersedia: angka Sancay tetap utuh', () => {
  const g = gabungLaporan({ totals: { orders: 1, success: 1, failed: 0 }, money: { revenue: 10, fee: 0, cost: 5, profit: 5 }, by_day: [], by_game: [] }, null);
  assert.equal(g.laba_akhir, 5);
  assert.deepEqual(g.by_supplier, []);
});

test('waktu formulir selalu WIB, apa pun zona waktu perangkat', () => {
  assert.equal(keWib(new Date('2026-12-26T17:30:00Z')), '2026-12-27T00:30');
  assert.equal(dariWib('2026-12-27T00:30'), '2026-12-27T00:30:00+07:00');
  assert.equal(new Date(dariWib('2026-12-27T00:30')!).toISOString(), '2026-12-26T17:30:00.000Z');
  assert.equal(dariWib(''), null);
});

test('saringan cari Pesanan Luar aman dari tanda khusus', () => {
  assert.equal(saringLuar('  '), null);
  assert.equal(saringLuar('ERG_1'), ['platform_ref', 'supplier_ref', 'game', 'product', 'note', 'platform_name', 'target', 'nickname'].map((k) => `${k}.ilike."*ERG\\\\_1*"`).join(','));
  assert.ok(!saringLuar('a"),id.gt.0')!.includes('*a")'));
});

test('kolom angka hanya menyisakan angka dan memberi titik ribuan', () => {
  assert.equal(rapikanAngka('EW', 2), '');
  assert.equal(rapikanAngka('151050 RC', 2), '151.050');
  assert.equal(rapikanAngka('Rp 151.057', 0), '151.057');
  assert.equal(rapikanAngka('1.2345', 0), '12.345'); // mengetik angka berikutnya
  assert.equal(rapikanAngka('1.23', 2), '123'); // menghapus satu angka dari 1.234
  assert.equal(rapikanAngka('007', 0), '7');
  assert.equal(rapikanAngka('0', 0), '0');
  assert.equal(rapikanAngka('27800,', 2), '27.800,');
  assert.equal(rapikanAngka('27800,505', 2), '27.800,50');
  assert.equal(rapikanAngka('151,050', 2), '151.050'); // koma ribuan, bukan desimal
  assert.equal(rapikanAngka('27800,5', 0), '278.005');
});

test('angka yang ditempel dengan gaya lain tidak berubah nilainya', () => {
  assert.equal(rapikanAngka('27800.50', 2, true), '27.800,50');
  assert.equal(rapikanAngka('151,050.25 RC', 2, true), '151.050,25');
  assert.equal(rapikanAngka('Rp32.000,00', 0, true), '32.000');
  assert.equal(rapikanAngka('32000.00', 0, true), '32.000');
  assert.equal(rapikanAngka('1.151.057', 0, true), '1.151.057');
  for (const v of ['151.050', '27.800,50', '0']) assert.equal(rapikanAngka(rapikanAngka(v, 2, true), 2), v);
});

const LUAR = { id: 7, supplier_id: 1, supplier_ref: 'RB-1', platform_name: 'Eragim', platform_ref: 'ERG/TR-1', game: 'Roblox', product: '200 Robux', qty: 1,
  sale: 32000, fee: 960, coins: 27800, cost: 27801, status: 'success', coins_returned: null, note: null, occurred_at: '2026-12-26T18:30:00Z',
  target: null, nickname: null, buyer_paid_at: null, supplier_paid_at: null, done_at: null };

test('invoice pesanan luar tetap, memakai tanggal WIB, dan bisa dicari', () => {
  assert.equal(invoiceLuar(LUAR), 'VT261227L0007');
  assert.equal(invoiceLuar({ ...LUAR, id: 12345 }), 'VT261227L12345');
  assert.ok(saringLuar(' vt261227l0007 ')!.endsWith(',id.eq.7'));
  assert.ok(!saringLuar('VT261226RSQAVQ54')!.includes('id.eq'));
});

test('dokumen pesanan luar benar dan tidak membocorkan supplier, modal, atau toko', () => {
  const o = pesananLuar(LUAR);
  const inv = invoiceHtml({ ...o, target: 'budi<b>' }, { name: 'Toko', site: 'toko.id', address: '-', phone: '-', email: '-', logo: '' });
  assert.match(inv, /VT261227L0007/);
  assert.match(inv, /Rp32\.000/);
  assert.match(inv, /Dibayar dengan Eragim/);
  assert.match(inv, /budi&lt;b&gt;/);
  assert.ok(!inv.includes('/topup/riwayat')); // pesanan ini tidak ada di halaman riwayat pembeli
  const bukti = buktiHtml({ ...o, target: '' });
  assert.ok(!bukti.includes('Data akun') && !bukti.includes('Nama pengguna') && !bukti.includes('Durasi'));
  for (const h of [inv, bukti]) for (const x of ['RierBux', 'RB-1', '27.801', '27.800', '960']) assert.ok(!h.includes(x), x);
  assert.ok(!/vanillate|Rp|Eragim/i.test(bukti));
  const batal = pesananLuar({ ...LUAR, status: 'cancelled', coins_returned: true });
  assert.equal(bisaCetak(batal), false);
  assert.equal(bisaBukti(batal), false);
});

test('data akun, nama pengguna, waktu terkirim, dan durasi tampil di bukti dan invoice', () => {
  const o = pesananLuar({ ...LUAR, target: '#2615347 <b>', nickname: 'Budi S', done_at: '2026-12-26T19:35:00Z' });
  const inv = invoiceHtml(o, { name: 'Toko', site: 'toko.id', address: '-', phone: '-', email: '-', logo: '' });
  for (const h of [inv, buktiHtml(o)]) {
    for (const x of ['Data akun', '#2615347 &lt;b&gt;', 'Nama pengguna', 'Budi S', 'ERG/TR-1', '27 Desember 2026 pukul 02.35 WIB', 'Durasi pesanan', '1 jam 5 menit']) assert.ok(h.includes(x), x);
    for (const x of ['#2615347 <b>', 'ID akun', 'Nama akun', 'zone']) assert.ok(!h.includes(x), x);
  }
  assert.ok(!/vanillate|Rp|Eragim|RierBux/i.test(buktiHtml(o)));
});

test('waktu dibayar mengikuti pembeli, dan tidak dikarang bila belum diisi', () => {
  const toko = { name: 'T', site: 't', address: '-', phone: '-', email: '-', logo: '' };
  const isi = pesananLuar({ ...LUAR, buyer_paid_at: '2026-12-26T18:31:00Z' });
  assert.match(invoiceHtml(isi, toko), /<dt>Dibayar<\/dt><dd>27 Desember 2026 pukul 01\.31 WIB/);
  assert.match(buktiHtml(isi), /Waktu dibayar<\/th><td>27 Desember 2026 pukul 01\.31 WIB/);
  const kosong = pesananLuar(LUAR);
  assert.equal(bisaCetak(kosong), true);
  assert.ok(!invoiceHtml(kosong, toko).includes('<dt>Dibayar</dt>'));
  assert.ok(!buktiHtml(kosong).includes('Waktu dibayar'));
});

test('bukti pembelian supplier hanya memuat transaksi owner ke supplier', () => {
  const o = pesananLuar({ ...LUAR, target: 'username budi<b>', nickname: 'Budi S', supplier_paid_at: '2026-12-26T18:37:00Z', buyer_paid_at: '2026-12-26T18:31:00Z' });
  const h = pembelianHtml(o, { supplier: 'Rier<i>', nomor: 'RB-1', dibayar: '27.800 RC', pada: '2026-12-26T18:37:00Z', toko: 'Toko' });
  for (const x of ['Bukti pembelian ke supplier', 'Rier&lt;i&gt;', 'RB-1', '27.800 RC', '27 Desember 2026 pukul 01.37 WIB', 'Dipesan oleh', 'Toko', 'budi&lt;b&gt;', 'Budi S', 'bukan dokumen yang diterbitkan']) assert.ok(h.includes(x), x);
  // Harga jual, marketplace, dan jam pembeli adalah transaksi lain.
  for (const x of ['32.000', 'Eragim', 'ERG/TR-1', '01.31', '960', 'budi<b>', 'Rier<i>']) assert.ok(!h.includes(x), x);
  const kosong = pembelianHtml(pesananLuar(LUAR), { supplier: 'A', nomor: null, dibayar: 'Rp1', pada: null, toko: 'T' });
  assert.ok(!kosong.includes('Waktu dibayar') && !kosong.includes('Nomor pesanan supplier'));
  // Dokumen untuk pembeli dan marketplace tetap tidak memuat jam bayar ke supplier.
  for (const x of [buktiHtml(o), invoiceHtml(o, { name: 'T', site: 't', address: '-', phone: '-', email: '-', logo: '' })]) assert.ok(!x.includes('01.37'));
});

test('pembelian kelipatan: isian per barang menjadi total, dokumen menulis jumlahnya', () => {
  assert.equal(jumlahBarang('2'), 2);
  for (const x of ['', '0', '1,5', '1.000', 'abc']) assert.equal(jumlahBarang(x), null, x);
  assert.equal(kaliJumlah(2000, 2), 4000);
  assert.equal(kaliJumlah(1390.1, 3), 4170.3);
  assert.equal(kaliJumlah(null, 2), null);
  assert.equal(labelJumlah(1), '');
  assert.equal(labelJumlah(2), ' (2x)');
  const o = pesananLuar({ ...LUAR, product: '10 Robux', qty: 2, sale: 4000, fee: 120 });
  const toko = { name: 'T', site: 't', address: '-', phone: '-', email: '-', logo: '' };
  const inv = invoiceHtml(o, toko);
  assert.ok(inv.includes('<td>2</td><td>Rp2.000</td>'));
  assert.match(inv, /Subtotal<\/th><td>Rp4\.000/);
  for (const h of [buktiHtml(o), pembelianHtml(o, { supplier: 'A', nomor: null, dibayar: 'Rp1', pada: null, toko: 'T' })]) assert.ok(h.includes('Jumlah</th><td>2<'));
  assert.ok(invoiceHtml(pesananLuar(LUAR), toko).includes('<td>1</td><td>Rp32.000</td>'));
});

test('durasi dihitung dari menit yang tampil di dokumen', () => {
  const a = '2026-12-26T18:30:50Z';
  assert.equal(durasi(a, '2026-12-26T18:30:59Z'), 'kurang dari 1 menit');
  assert.equal(durasi(a, '2026-12-26T18:36:01Z'), '6 menit');
  assert.equal(durasi(a, '2026-12-26T19:30:00Z'), '1 jam');
  assert.equal(durasi(a, '2026-12-28T21:31:00Z'), '2 hari 3 jam');
  assert.equal(durasi(a, '2026-12-26T18:00:00Z'), null);
  assert.equal(durasi(a, null), null);
});

test('data akun berlabel dipecah menjadi baris sendiri', () => {
  assert.deepEqual(barisAkun('server 1234, zone 5678'), [['Server', '1234'], ['Zone', '5678']]);
  assert.deepEqual(barisAkun('ID 99; Server ID: 12, tag #ABC'), [['ID', '99'], ['Server ID', '12'], ['Tag', '#ABC']]);
  assert.deepEqual(barisAkun('username budi_01, kode teman: 77 88'), [['Username', 'budi_01'], ['Kode teman', '77 88']]);
  assert.deepEqual(barisAkun('#2615347, server Asia'), [['Data akun', '#2615347'], ['Server', 'Asia']]);
  // Tanpa label yang dikenal, isinya tampil utuh.
  for (const x of ['#2615347', 'Budi Santoso', 'Budi, Jr', 'zone', 'https://contoh.id/u/1', 'zonerider 7']) assert.deepEqual(barisAkun(x), [['Data akun', x]], x);
  assert.deepEqual(barisAkun('  '), []);
  assert.deepEqual(barisAkun(null), []);
  const o = pesananLuar({ ...LUAR, target: 'server 1234, <i>: zone 5678' });
  for (const h of [buktiHtml(o), invoiceHtml(o, { name: 'T', site: 't', address: '-', phone: '-', email: '-', logo: '' })]) {
    assert.match(h, />Server<\/(th|dt)><(td|dd)>1234</);
    assert.ok(!h.includes('<i>'));
  }
});
