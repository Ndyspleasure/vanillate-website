import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplikasiShopee, gopayMidtrans, kodeBayar, petunjukKode, qrisMidtrans } from '../src/lib/topup/midtrans.ts';

test('GoPay langsung hanya untuk QR dari Midtrans dan tautan aplikasi yang wajar', () => {
  const qr_string = 'https://api.midtrans.com/v2/gopay/x/qr-code';
  assert.deepEqual(gopayMidtrans({ qr_string, pay_url: 'gojek://gopay/x' }), { qr: qr_string, app: 'gojek://gopay/x' });
  assert.ok(gopayMidtrans({ qr_string: 'https://api.veritrans.co.id/x', pay_url: 'https://gopay.co.id/x' }));
  assert.equal(gopayMidtrans({ qr_string: 'https://midtrans.com.jahat.id/x', pay_url: 'https://gopay.co.id/x' }), null);
  assert.equal(gopayMidtrans({ qr_string, pay_url: 'javascript:alert(1)' }), null);
  assert.equal(gopayMidtrans({ qr_string: '000201010212', pay_url: 'https://my.ipaymu.com/x' }), null);
  assert.equal(gopayMidtrans({ qr_string: null, pay_url: 'https://app.midtrans.com/snap/x' }), null);
});

test('kode bayar: Mandiri dua bagian, lainnya satu', () => {
  assert.deepEqual(kodeBayar('70012-778347787706').map((k) => k.kode), ['70012', '778347787706']);
  assert.deepEqual(kodeBayar('9888500212345678'), [{ label: 'Nomor pembayaran', kode: '9888500212345678' }]);
  assert.deepEqual(kodeBayar(null), []);
});

test('QRIS Midtrans tampil langsung, halaman Snap dan GoPay tidak ikut', () => {
  const g = 'https://api.midtrans.com/v2/qris/x/qr-code';
  assert.deepEqual(qrisMidtrans({ qr_string: g, pay_url: g }), { isi: null, gambar: g });
  assert.deepEqual(qrisMidtrans({ qr_string: '000201010212', pay_url: g }), { isi: '000201010212', gambar: g });
  assert.equal(gopayMidtrans({ qr_string: g, pay_url: g }), null);
  assert.equal(gopayMidtrans({ qr_string: '000201010212', pay_url: g }), null);
  assert.equal(qrisMidtrans({ qr_string: 'https://api.midtrans.com/v2/gopay/x/qr-code', pay_url: 'https://gopay.co.id/x' }), null);
  assert.equal(qrisMidtrans({ qr_string: null, pay_url: 'https://app.midtrans.com/snap/x' }), null);
  assert.equal(qrisMidtrans({ qr_string: '000201010212', pay_url: 'https://my.ipaymu.com/x' }), null);
  const j = 'https://midtrans.com.jahat.id/x';
  assert.equal(qrisMidtrans({ qr_string: j, pay_url: j }), null);
});

test('ShopeePay membuka aplikasi hanya dari alamat Shopee', () => {
  const o = { pay_method: 'SHOPEEPAY', qr_string: null };
  const app = 'https://wsa.wallet.airpay.co.id/universal-link/x';
  assert.equal(aplikasiShopee({ ...o, pay_url: app }), app);
  assert.equal(aplikasiShopee({ ...o, pay_method: 'DANA', pay_url: app }), null);
  for (const pay_url of ['https://app.midtrans.com/snap/x', 'https://my.ipaymu.com/x', 'https://airpay.co.id.jahat.id/x', 'javascript:alert(1)', null]) assert.equal(aplikasiShopee({ ...o, pay_url }), null);
});

test('label dan petunjuk kode bayar mengikuti metode', () => {
  assert.equal(kodeBayar('123456789', 'BCA_VA')[0].label, 'Nomor Virtual Account');
  assert.equal(kodeBayar('123456789', 'ALFAMART')[0].label, 'Kode pembayaran');
  assert.match(petunjukKode('123456789', 'ALFAMART', 'Alfamart'), /kasir Alfamart/);
  assert.match(petunjukKode('70012-778347787706', 'MANDIRI_VA'), /Multipayment/);
});
