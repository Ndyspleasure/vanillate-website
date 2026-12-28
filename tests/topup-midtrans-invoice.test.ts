import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gopayMidtrans, kodeBayar } from '../src/lib/topup/midtrans.ts';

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
