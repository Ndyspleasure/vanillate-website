import { test } from 'node:test';
import assert from 'node:assert/strict';
import { akunDanSn, bisaBukti, bisaCetak, buktiHtml, invoiceHtml, jejak, rincian, samarkanEmail } from '../src/lib/topup/invoice.ts';

const SELLER = { name: 'Toko', site: 'toko.id', address: 'Jalan 1', phone: '+62 800', email: 'cs@toko.id', logo: 'https://toko.id/l.png' };
const O: any = {
  invoice: 'VT261223ABCDEFGH', status: 'success', game_name: 'Game', product_name: '5 Diamonds', target: '123', zone: '45',
  nickname: null, sn: 'IGN: Nama Uji', price: 1900, discount: 0, total: 57, credit_used: 1845, fee: 2, cost: 1737, cost_actual: 1737,
  sancay_ref: 'REF999', pay_gateway: 'ipaymu', message: 'Order completed successfully.', pay_name: 'QRIS', contact_email: 'pembeli@contoh.id',
  created_at: '2026-12-23T13:21:29Z', paid_at: '2026-12-23T13:22:03Z', done_at: '2026-12-23T13:22:12Z',
};

test('nama akun dipisah dari nomor seri', () => {
  assert.deepEqual(akunDanSn(O), { nama: 'Nama Uji', sn: null, dariKirim: true });
  assert.deepEqual(akunDanSn({ nickname: 'Dicek', sn: 'IGN: Lain' }), { nama: 'Dicek', sn: null, dariKirim: false });
  assert.deepEqual(akunDanSn({ sn: 'ABC-123' }), { nama: null, sn: 'ABC-123', dariKirim: false });
  assert.deepEqual(akunDanSn({}), { nama: null, sn: null, dariKirim: false });
});

test('rincian: harga + biaya = total = saldo + sisa', () => {
  assert.deepEqual(rincian(O), { harga: 1900, diskon: 0, biaya: 2, total: 1902, saldo: 1845, sisa: 57 });
  // Biaya ditanggung toko tidak muncul sebagai biaya pembeli.
  assert.equal(rincian({ price: 10000, discount: 1000, total: 9000 }).biaya, 0);
  // Pesanan lama tanpa kolom price.
  assert.deepEqual(rincian({ price: null, discount: 500, total: 9500 }), { harga: 10000, diskon: 500, biaya: 0, total: 9500, saldo: 0, sisa: 9500 });
});

test('dokumen mitra: lengkap, tanpa data internal', () => {
  const h = invoiceHtml(O, SELLER);
  for (const s of ['VT261223ABCDEFGH', 'Lunas dan terkirim', 'Nama Uji', 'Rp1.900', 'Rp1.902', 'Rp1.845', 'Rp57', 'QRIS', '20.22 WIB', 'pe***@contoh.id']) assert.ok(h.includes(s), s);
  for (const s of ['1.737', 'REF999', 'ancay', 'paymu', 'IGN', 'pembeli@contoh.id', 'Order completed']) assert.ok(!h.includes(s), s);
});

test('dokumen mitra: isi dari luar di-escape', () => {
  const h = invoiceHtml({ ...O, sn: 'IGN: <img src=x onerror=alert(1)>', product_name: '<script>x</script>' }, SELLER);
  assert.ok(!h.includes('<img src=x') && !h.includes('<script>'));
});

test('bisaCetak, samarkanEmail, jejak', () => {
  assert.equal(bisaCetak({ paid_at: null }), false);
  assert.equal(samarkanEmail(null), null);
  assert.deepEqual(jejak('created', { flash: null, price: 1900, credit: 1845, product: 1, discount: 0 }), { judul: 'Pesanan dibuat', isi: 'harga Rp1.900, memakai saldo Rp1.845' });
  assert.deepEqual(jejak('success', { ref: 'R1', error: null }), { judul: 'Top up berhasil', isi: 'ref R1' });
  assert.deepEqual(jejak('hal_baru', { actor: 'x', a_b: 1 }), { judul: 'hal baru', isi: 'a b: 1' });
  assert.doesNotThrow(() => jejak('paid', null));
});

test('bukti kirim: hanya data pesanan dan status, tanpa identitas toko', () => {
  const h = buktiHtml({ ...O, pay_name: 'QRIS' });
  for (const s of ['VT261223ABCDEFGH', 'Berhasil terkirim', 'Game', '5 Diamonds', '123', 'Nama Uji', '20.22 WIB']) assert.ok(h.includes(s), s);
  assert.doesNotMatch(h, /vanillate|https?:|<img|<a |Rp\d|QRIS|saldo|contoh\.id|sancay|paymu|REF999/i);
  assert.doesNotMatch(h, /IGN/);
  assert.ok(!buktiHtml({ ...O, sn: '<script>x</script>' }).includes('<script>'));
  assert.equal(bisaBukti({ status: 'success' }), true);
  for (const status of ['paid', 'processing', 'failed', 'refunded']) assert.equal(bisaBukti({ status }), false);
});

test('dokumen cetak tidak memberi ruang untuk alamat halaman dari browser', () => {
  for (const h of [buktiHtml(O), invoiceHtml(O, SELLER)]) assert.match(h, /@page\{size:A4;margin:0\}/);
});
