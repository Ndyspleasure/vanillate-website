// Tes dua gateway: logika murni (logic.ts) dan model halaman CMS Pembayaran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  midtransAuth, midtransFee, midtransPaid, parseCheckout, parseMidtransNotification, payTotal, pickCandidate,
  resolveRoutes, routeCandidates, sha512Hex, verifyMidtransNotification, type PayRoute,
} from '../supabase/functions/_shared/topup/logic.ts';
import { parseDuitkuCodes, tarifBasi } from '../src/lib/topup/payment.ts';

const route = (code: string, extra: Partial<PayRoute> = {}): PayRoute => ({
  code, name: code, kind: 'other', sort: 10, mode: 'auto', duitku_codes: [], midtrans_code: null,
  mt_fee_pct: 0, mt_fee_flat: 0, mt_min: 0, mt_fee_checked_at: null, ...extra,
});
const READY = '2026-12-01T00:00:00Z';
const ON = { duitku: true, midtrans: true };

test('midtransFee: persen dibulatkan ke atas + biaya tetap', () => {
  assert.equal(midtransFee(50000, 0.7, 0), 350);
  assert.equal(midtransFee(10001, 0.7, 0), 71);
  assert.equal(midtransFee(10000, 0, 4000), 4000);
  assert.equal(midtransFee(100000, 2, 0), 2000);
});

test('pickCandidate: termurah, seri = Duitku, batas minimal didahulukan, mode terkunci dan mati', () => {
  const dk = { gateway: 'duitku' as const, gatewayCode: 'SP', fee: 500, min: 0, image: null };
  const mt = { gateway: 'midtrans' as const, gatewayCode: 'other_qris', fee: 350, min: 0, image: null };
  assert.equal(pickCandidate(route('QRIS'), [dk, mt], 50000, true)!.gateway, 'midtrans');
  assert.equal(pickCandidate(route('QRIS'), [dk, { ...mt, fee: 500 }], 50000, true)!.gateway, 'duitku');
  // VA Duitku lebih murah tapi minimal Rp10.000: untuk Rp5.000 pakai Midtrans.
  const vaDk = { gateway: 'duitku' as const, gatewayCode: 'BC', fee: 3000, min: 10000, image: null };
  const vaMt = { gateway: 'midtrans' as const, gatewayCode: 'bca_va', fee: 4000, min: 0, image: null };
  assert.equal(pickCandidate(route('BCA_VA'), [vaDk, vaMt], 5000, false)!.gateway, 'midtrans');
  assert.equal(pickCandidate(route('BCA_VA'), [vaDk, vaMt], 50000, false)!.gateway, 'duitku');
  assert.equal(pickCandidate(route('QRIS', { mode: 'duitku' }), [dk, mt], 50000, true)!.gateway, 'duitku');
  assert.equal(pickCandidate(route('QRIS', { mode: 'midtrans' }), [dk], 50000, true), null, 'terkunci tapi tidak tersedia = tidak tampil');
  assert.equal(pickCandidate(route('QRIS', { mode: 'off' }), [dk, mt], 50000, true), null);
});

test('resolveRoutes: QRIS dari dua gateway tampil SATU kali, biaya tetap vs persen berbalik sesuai nominal', () => {
  const routes = [
    route('QRIS', { sort: 1, duitku_codes: ['SP'], midtrans_code: 'other_qris', mt_fee_pct: 0.7, mt_fee_checked_at: READY }),
    route('BCA_VA', { sort: 2, duitku_codes: ['BC'], midtrans_code: 'bca_va', mt_fee_flat: 4000, mt_fee_checked_at: READY }),
    route('GOPAY', { sort: 3, midtrans_code: 'gopay', mt_fee_pct: 2, mt_fee_checked_at: READY }),
    route('OVO', { sort: 4, duitku_codes: ['OV'] }),
  ];
  // Duitku: QRIS 0,7% + Rp310 (dihitung Duitku), VA tetap Rp3.500, OVO 3%.
  const duitkuAt = (amt: number) => [
    { code: 'SP', name: 'QRIS', image: 'https://img/sp.png', fee: Math.round(amt * 0.007) + 310, min: 0 },
    { code: 'BC', name: 'BCA', image: null, fee: 3500, min: 10000 },
    { code: 'OV', name: 'OVO', image: null, fee: Math.round(amt * 0.03), min: 0 },
  ];
  const at = (amt: number) => resolveRoutes(routes, duitkuAt(amt), amt, ON, true);
  const r = at(50000);
  assert.deepEqual(r.map((x) => x.option.code), ['QRIS', 'BCA_VA', 'GOPAY', 'OVO'], 'satu baris per metode, urut sort');
  assert.equal(new Set(r.map((x) => x.option.code)).size, r.length);
  assert.equal(r[0].pick.gateway, 'midtrans');
  assert.equal(r[0].option.fee, 350);
  assert.equal(r[1].pick.gateway, 'duitku');
  assert.equal(r[2].pick.gateway, 'midtrans');
  assert.equal(r[3].pick.gateway, 'duitku');
  assert.equal(r[0].option.image, null, 'gambar mengikuti gateway terpilih');
  assert.equal(('gateway' in r[0].option), false, 'pembeli tidak melihat nama gateway');
  // Duitku mati: hanya metode yang bisa lewat Midtrans.
  const midOnly = resolveRoutes(routes, [], 50000, { duitku: false, midtrans: true }, true);
  assert.deepEqual(midOnly.map((x) => x.option.code), ['QRIS', 'BCA_VA', 'GOPAY']);
});

test('routeCandidates: kode Duitku termurah yang aktif di akun dipakai; Midtrans butuh tarif tercek', () => {
  const r = route('QRIS', { duitku_codes: ['SP', 'NQ'], midtrans_code: 'other_qris', mt_fee_pct: 0.7 });
  const dk = [{ code: 'NQ', name: 'Nobu', image: null, fee: 300, min: 0 }, { code: 'SP', name: 'Shopee', image: null, fee: 400, min: 0 }];
  const c = routeCandidates(r, dk, 50000, ON);
  assert.deepEqual(c.map((x) => [x.gateway, x.gatewayCode]), [['duitku', 'NQ']], 'Midtrans tanpa mt_fee_checked_at tidak dipakai');
  const c2 = routeCandidates({ ...r, mt_fee_checked_at: READY }, dk, 50000, ON);
  assert.deepEqual(c2.map((x) => x.gateway), ['duitku', 'midtrans']);
});

test('payTotal: biaya hanya ditambahkan bila ditanggung pembeli', () => {
  assert.equal(payTotal(50000, 350, true), 50350);
  assert.equal(payTotal(50000, 350, false), 50000);
});

test('Midtrans: signature_key SHA512(order_id+status_code+gross_amount+ServerKey), header Basic', async () => {
  const key = 'SB-Mid-server-abc';
  const body = { order_id: 'VT261215MT000001', status_code: '200', gross_amount: '50350.00', transaction_status: 'settlement', fraud_status: 'accept', transaction_id: 't1' };
  const sig = createHash('sha512').update(`${body.order_id}${body.status_code}${body.gross_amount}${key}`).digest('hex');
  assert.equal(await sha512Hex('abc'), createHash('sha512').update('abc').digest('hex'));
  const n = parseMidtransNotification(JSON.stringify({ ...body, signature_key: sig }))!;
  assert.ok(n);
  assert.equal(await verifyMidtransNotification(n, key), true);
  assert.equal(await verifyMidtransNotification({ ...n, gross_amount: '1.00' }, key), false, 'nominal diubah = ditolak');
  assert.equal(await verifyMidtransNotification(n, ''), false, 'tanpa Server Key = ditolak');
  assert.equal(parseMidtransNotification('merchantCode=D1&amount=1'), null, 'callback Duitku bukan notifikasi Midtrans');
  assert.equal(parseMidtransNotification('{"order_id":"x"}'), null);
  assert.equal(midtransAuth(key), `Basic ${Buffer.from(`${key}:`).toString('base64')}`);
});

test('midtransPaid: settlement atau capture yang tidak ditolak FDS', () => {
  assert.equal(midtransPaid('settlement', ''), true);
  assert.equal(midtransPaid('capture', 'accept'), true);
  assert.equal(midtransPaid('capture', 'challenge'), false);
  assert.equal(midtransPaid('pending', ''), false);
  assert.equal(midtransPaid('expire', ''), false);
});

test('parseCheckout: kode metode baru (QRIS, BCA_VA) dan kode lama tetap diterima', () => {
  const base = { product_id: 1, target: '123', email: 'a@b.id' };
  assert.equal((parseCheckout({ ...base, method: 'bca_va' }) as any).input.method, 'BCA_VA');
  assert.equal(parseCheckout({ ...base, method: 'QRIS' }).ok, true);
  assert.equal(parseCheckout({ ...base, method: 'SP' }).ok, true);
  assert.equal(parseCheckout({ ...base, method: '1X' }).ok, false);
  assert.equal(parseCheckout({ ...base, method: 'QRIS;DROP' }).ok, false);
});

test('model CMS: kode Duitku dan tarif basi', () => {
  assert.deepEqual(parseDuitkuCodes('sp, nq SP'), { ok: true, codes: ['SP', 'NQ'] });
  assert.deepEqual(parseDuitkuCodes(''), { ok: true, codes: [] });
  assert.equal(parseDuitkuCodes('SP,TOOLONG').ok, false);
  assert.equal(parseDuitkuCodes('A,B,C,D,E,F,G,H,I'.replace(/[A-I]/g, (c) => c + c)).ok, false);
  const now = Date.parse('2026-12-15T00:00:00Z');
  assert.equal(tarifBasi(null, now), false);
  assert.equal(tarifBasi('2026-12-01T00:00:00Z', now), false);
  assert.equal(tarifBasi('2026-08-01T00:00:00Z', now), true);
});
