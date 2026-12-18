// Tes fungsi murni DOKU Direct API SNAP (supabase/functions/_shared/topup/doku-snap.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createVerify, generateKeyPairSync } from 'node:crypto';
import {
  importSnapPrivateKey, importSnapPublicKey, parseSnapNotification, parseSnapRef, snapAsymmetricSignature, snapCheckNotifyToken,
  snapCreateVaBody, snapCustomerNo, snapExternalId, snapIssueNotifyToken, snapNotifyReply, snapPartnerServiceId, snapRef,
  snapStatusPaid, snapSymmetricSignature, snapTimestamp, snapVaNumber, snapVerifyAsymmetric, snapVerifySymmetric,
} from '../supabase/functions/_shared/topup/doku-snap.ts';

const NOW = new Date('2026-12-18T07:39:01.123Z');

test('X-TIMESTAMP dalam WIB dengan offset, X-EXTERNAL-ID angka', () => {
  assert.equal(snapTimestamp(NOW), '2026-12-18T14:39:01+07:00');
  assert.match(snapExternalId(NOW, () => 0.5), /^[0-9]{19}$/);
});

test('partnerServiceId rata kanan 8 karakter, customerNo membuat VA 16 digit', () => {
  assert.equal(snapPartnerServiceId('13925'), '   13925');
  assert.equal(snapPartnerServiceId(' 88899412 '), '88899412');
  assert.equal(snapPartnerServiceId('12a'), null);
  assert.equal(snapPartnerServiceId('123456789'), null);
  const c = snapCustomerNo('   13925', NOW, () => 0.123);
  assert.match(c, /^[0-9]{11}$/);
  assert.equal(snapCustomerNo('88899412', NOW).length, 8);
  assert.notEqual(snapCustomerNo('   13925', NOW, () => 0.1), snapCustomerNo('   13925', NOW, () => 0.2));
});

test('tanda tangan simetris = HMAC-SHA512 base64 atas METHOD:path:token:sha256hex(body):timestamp', async () => {
  const body = JSON.stringify({ a: 'x y', b: 1 });
  const want = createHmac('sha512', 'SK-rahasia')
    .update(`POST:/orders/v1.0/transfer-va/status:tok:${createHash('sha256').update(body).digest('hex')}:2026-12-18T14:39:01+07:00`)
    .digest('base64');
  assert.equal(await snapSymmetricSignature('SK-rahasia', 'post', '/orders/v1.0/transfer-va/status', 'tok', body, '2026-12-18T14:39:01+07:00'), want);
  // Verifikasi menerima body yang dikirim ber-spasi selama minified-nya cocok.
  const spaced = JSON.stringify({ a: 'x y', b: 1 }, null, 2);
  assert.equal(await snapVerifySymmetric('SK-rahasia', 'POST', ['/x', '/orders/v1.0/transfer-va/status'], 'tok', spaced, '2026-12-18T14:39:01+07:00', want), true);
  assert.equal(await snapVerifySymmetric('SK-lain', 'POST', ['/orders/v1.0/transfer-va/status'], 'tok', body, '2026-12-18T14:39:01+07:00', want), false);
});

test('tanda tangan asimetris token B2B: PKCS#8 dan PKCS#1, cocok dengan SHA256withRSA Node', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  for (const type of ['pkcs8', 'pkcs1'] as const) {
    const pem = privateKey.export({ type, format: 'pem' }) as string;
    const key = await importSnapPrivateKey(pem);
    assert.ok(key, `kunci ${type} terbaca`);
    const sig = await snapAsymmetricSignature(key!, 'BRN-0001', '2026-12-18T14:39:01+07:00');
    assert.equal(createVerify('RSA-SHA256').update('BRN-0001|2026-12-18T14:39:01+07:00').verify(publicKey, sig, 'base64'), true);
    const pub = await importSnapPublicKey(publicKey.export({ type: 'spki', format: 'pem' }) as string);
    assert.equal(await snapVerifyAsymmetric(pub!, 'BRN-0001', '2026-12-18T14:39:01+07:00', sig), true);
    assert.equal(await snapVerifyAsymmetric(pub!, 'BRN-0002', '2026-12-18T14:39:01+07:00', sig), false);
  }
  // PEM dengan "\n" literal (sering terjadi saat disalin ke secret) tetap terbaca.
  const oneLine = (privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).replace(/\n/g, '\\n');
  assert.ok(await importSnapPrivateKey(oneLine));
  assert.equal(await importSnapPrivateKey('bukan kunci'), null);
});

test('token notifikasi: sah 900 detik, ditolak setelah kedaluwarsa atau dengan secret lain', async () => {
  const t = await snapIssueNotifyToken('SK-x', NOW);
  assert.equal(await snapCheckNotifyToken('SK-x', t, NOW), true);
  assert.equal(await snapCheckNotifyToken('SK-y', t, NOW), false);
  assert.equal(await snapCheckNotifyToken('SK-x', t, new Date(NOW.getTime() + 901_000)), false);
  assert.equal(await snapCheckNotifyToken('SK-x', 'ngawur', NOW), false);
});

test('body create-va: closed amount, sekali pakai, nominal dua desimal, nama tanpa karakter aneh', () => {
  const b: any = snapCreateVaBody({ psid: '   13925', customerNo: '12345678901', channel: 'VIRTUAL_ACCOUNT_BRI', invoice: 'VT261218SN000001', amount: 54440, name: 'Vanillate Top Up!', email: 'a@b.id', phone: '6281', expiryMin: 60, now: NOW });
  assert.equal(b.virtualAccountNo, '   1392512345678901');
  assert.equal(b.virtualAccountName, 'Vanillate Top Up');
  assert.deepEqual(b.totalAmount, { value: '54440.00', currency: 'IDR' });
  assert.equal(b.virtualAccountTrxType, 'C');
  assert.equal(b.expiredDate, '2026-12-18T15:39:01+07:00');
  assert.deepEqual(b.additionalInfo, { channel: 'VIRTUAL_ACCOUNT_BRI', virtualAccountConfig: { reusableStatus: false } });
});

test('nomor VA dari jawaban create-va dan pay_ref SNAP', () => {
  assert.equal(snapVaNumber({ responseCode: '2002700', virtualAccountData: { virtualAccountNo: '   1392512345678901' } }), '1392512345678901');
  assert.equal(snapVaNumber({ responseCode: '4002701', virtualAccountData: { virtualAccountNo: '   1392512345678901' } }), null);
  assert.equal(snapVaNumber({ responseCode: '2002700', virtualAccountData: {} }), null);
  assert.equal(snapRef('   13925', '12345678901'), 'snapva:13925:12345678901');
  assert.deepEqual(parseSnapRef('snapva:13925:12345678901'), { psid: '   13925', customerNo: '12345678901' });
  assert.equal(parseSnapRef('tok-checkout'), null);
});

test('cek status SNAP: lunas hanya 2002600 dengan jumlah cukup dan bukan Pending', () => {
  const v = (amount: string, english: string) => ({ responseCode: '2002600', virtualAccountData: { paidAmount: { value: amount }, paymentRequestId: 'p1', paymentFlagReason: { english, indonesia: '' } } });
  assert.equal(snapStatusPaid(v('54440.00', 'Success'), 54440).paid, true);
  assert.equal(snapStatusPaid(v('54440.00', 'Pending'), 54440).paid, false);
  assert.equal(snapStatusPaid(v('50000.00', 'Success'), 54440).paid, false);
  assert.equal(snapStatusPaid({ ...v('54440.00', 'Success'), responseCode: '4042601' }, 54440).paid, false);
  assert.equal(snapStatusPaid({ responseCode: '2002600', virtualAccountData: { paymentFlagReason: { english: 'Success' } } }, 54440).paid, false);
});

test('notifikasi SNAP: trxId dibaca, jawaban menggemakan data VA', () => {
  const raw = JSON.stringify({ partnerServiceId: '   13925', customerNo: '1', virtualAccountNo: '   139251', trxId: 'VT261218SN000001', paymentRequestId: 'p1', paidAmount: { value: '1.00', currency: 'IDR' } });
  const n = parseSnapNotification(raw)!;
  assert.equal(n.invoice, 'VT261218SN000001');
  assert.equal(parseSnapNotification('{"order":{}}'), null);
  const r: any = snapNotifyReply('2002500', 'Successful', n.body);
  assert.equal(r.responseCode, '2002500');
  assert.equal(r.virtualAccountData.virtualAccountNo, '   139251');
});
