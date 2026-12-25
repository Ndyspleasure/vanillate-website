import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kotakQr, qrisIpaymu, sisaBayar } from '../src/lib/topup/qris.ts';

const QR = '00020101021226530012COM.CONTOH.WWW5204541153033605802ID5911Toko Contoh6007Jakarta6304ABCD';

test('QR hanya tampil untuk tagihan iPaymu', () => {
  assert.equal(qrisIpaymu({ qr_string: QR, pay_url: 'https://my.ipaymu.com/qr/1' }), QR);
  assert.equal(qrisIpaymu({ qr_string: QR, pay_url: 'https://sandbox.ipaymu.com/qr/1' }), QR);
  for (const pay_url of ['https://sandbox.duitku.com/x', 'https://ipaymu.com.jahat.id/x', 'https://palsuipaymu.com/x', 'http://my.ipaymu.com/x', 'bukan url', null]) {
    assert.equal(qrisIpaymu({ qr_string: QR, pay_url }), null);
  }
  assert.equal(qrisIpaymu({ qr_string: null, pay_url: 'https://my.ipaymu.com/x' }), null);
  assert.equal(qrisIpaymu({ qr_string: 'https://my.ipaymu.com/x', pay_url: 'https://my.ipaymu.com/x' }), null);
});

test('kotak QR persegi dengan tepi putih 4 kotak', () => {
  const k = kotakQr(QR);
  assert.ok(k.every((b) => b.length === k.length));
  assert.ok(k.slice(0, 4).every((b) => b.every((x) => !x)));
  assert.equal(k[4][4], true);
});

test('sisa waktu bayar', () => {
  const kini = Date.parse('2026-12-25T07:00:00Z');
  assert.equal(sisaBayar('2026-12-25T07:04:32Z', kini), '04:32');
  assert.equal(sisaBayar('2026-12-25T09:00:05Z', kini), '2:00:05');
  assert.equal(sisaBayar('2026-12-25T07:00:00Z', kini), null);
  assert.equal(sisaBayar('ngawur', kini), null);
  assert.equal(sisaBayar(null, kini), '');
});
