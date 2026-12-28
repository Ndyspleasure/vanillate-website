// Tes dua gateway: logika murni (logic.ts) dan model halaman CMS Pembayaran.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  payExpiryMin,
  dokuComponent, dokuDigest, dokuHeaders, dokuPaid, dokuReady, dokuSignature, dokuTimestamp, parseDokuNotification, verifyDokuNotification,
  midtransAuth, midtransFee, midtransPaid, parseCheckout, parseMidtransNotification, payTotal, pickCandidate,
  ipaymuReady, relayHeaders, verifyRelayHook, IPAYMU_HOOK_PATH,
  resolveRoutes, routeCandidates, sha512Hex, verifyMidtransNotification, type PayRoute,
} from '../supabase/functions/_shared/topup/logic.ts';
import { catatanBatasIpaymu, kolomTerkunci, parseBatasBayar, parseDokuCode, parseDuitkuCodes, parseIpaymuCode, parseSnapVa, tarifBasi } from '../src/lib/topup/payment.ts';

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

test('Midtrans: signature_key SHA512(order_id+status_code+gross_amount+SignatureSecretKey), header Basic', async () => {
  const key = 'SB-Mid-server-abc';
  const body = { order_id: 'VT261215MT000001', status_code: '200', gross_amount: '50350.00', transaction_status: 'settlement', fraud_status: 'accept', transaction_id: 't1' };
  const sig = createHash('sha512').update(`${body.order_id}${body.status_code}${body.gross_amount}${key}`).digest('hex');
  assert.equal(await sha512Hex('abc'), createHash('sha512').update('abc').digest('hex'));
  const n = parseMidtransNotification(JSON.stringify({ ...body, signature_key: sig }))!;
  assert.ok(n);
  assert.equal(await verifyMidtransNotification(n, key), true);
  assert.equal(await verifyMidtransNotification({ ...n, gross_amount: '1.00' }, key), false, 'nominal diubah = ditolak');
  assert.equal(await verifyMidtransNotification(n, ''), false, 'tanpa Signature Secret Key = ditolak');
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

// ─── DOKU Checkout ───────────────────────────────────────────────────────────

const ALL = { duitku: true, midtrans: true, doku: true };

test('DOKU: Digest, timestamp, dan Signature sesuai Signature Component Non-SNAP', async () => {
  const body = JSON.stringify({ order: { amount: 20000, invoice_number: 'VT261216DK000001' }, payment: { payment_due_date: 60 } });
  assert.equal(await dokuDigest(body), createHash('sha256').update(body).digest('base64'));
  assert.equal(dokuTimestamp(new Date('2026-12-16T03:04:05.678Z')), '2026-12-16T03:04:05Z');
  const parts = { clientId: 'BRN-0001', requestId: 'req-1', timestamp: '2026-12-16T03:04:05Z', target: '/checkout/v1/payment', digest: await dokuDigest(body) };
  const comp = dokuComponent(parts);
  assert.equal(comp, `Client-Id:BRN-0001\nRequest-Id:req-1\nRequest-Timestamp:2026-12-16T03:04:05Z\nRequest-Target:/checkout/v1/payment\nDigest:${parts.digest}`);
  assert.equal(await dokuSignature('SK-rahasia', parts), `HMACSHA256=${createHmac('sha256', 'SK-rahasia').update(comp).digest('base64')}`);
  // GET (cek status): tanpa baris Digest.
  assert.equal(dokuComponent({ ...parts, target: '/orders/v1/status/VT1', digest: null }).includes('Digest'), false);
  const h = await dokuHeaders('BRN-0001', 'SK-rahasia', '/checkout/v1/payment', body, 'req-1', new Date('2026-12-16T03:04:05Z'));
  assert.deepEqual(Object.keys(h), ['Client-Id', 'Request-Id', 'Request-Timestamp', 'Signature']);
  assert.equal(h.Signature, await dokuSignature('SK-rahasia', parts));
});

test('DOKU: notifikasi diverifikasi dari header + body mentah, path URL notifikasi sebagai Request-Target', async () => {
  const raw = JSON.stringify({ order: { invoice_number: 'VT261216DK000001', amount: 20350 }, transaction: { status: 'SUCCESS', original_request_id: 'req-1' }, channel: { id: 'QRIS' } });
  const target = '/functions/v1/topup-webhook';
  const head = { clientId: 'BRN-0001', requestId: 'notif-9', timestamp: '2026-12-16T03:10:00Z' };
  const sig = await dokuSignature('SK-rahasia', { ...head, target, digest: await dokuDigest(raw) });
  const H = { ...head, signature: sig };
  assert.equal(await verifyDokuNotification(H, raw, ['/topup-webhook', target], 'BRN-0001', 'SK-rahasia'), true);
  assert.equal(await verifyDokuNotification(H, raw.replace('20350', '1'), [target], 'BRN-0001', 'SK-rahasia'), false, 'body diubah = ditolak');
  assert.equal(await verifyDokuNotification({ ...H, clientId: 'BRN-lain' }, raw, [target], 'BRN-0001', 'SK-rahasia'), false, 'Client-Id lain');
  assert.equal(await verifyDokuNotification(H, raw, ['/salah'], 'BRN-0001', 'SK-rahasia'), false, 'path lain');
  assert.equal(await verifyDokuNotification(H, raw, [target], 'BRN-0001', ''), false, 'tanpa Secret Key = ditolak');
  assert.deepEqual(parseDokuNotification(raw), { invoice: 'VT261216DK000001', amount: 20350, status: 'SUCCESS', channel: 'QRIS' });
  assert.equal(parseDokuNotification('{"order":{}}'), null);
  assert.equal(parseDokuNotification('merchantCode=D1'), null);
  assert.equal(dokuPaid('SUCCESS'), true);
  assert.equal(dokuPaid('FAILED'), false);
  assert.equal(dokuPaid('PENDING'), false);
});

test('DOKU: ikut pemilihan termurah, butuh tarif tercek, seri = Duitku lalu Midtrans', () => {
  const r = route('QRIS', { duitku_codes: ['SP'], midtrans_code: 'other_qris', mt_fee_pct: 0.7, mt_fee_checked_at: READY, doku_code: 'QRIS', doku_fee_pct: 0.5 });
  const dk = [{ code: 'SP', name: 'QRIS', image: null, fee: 660, min: 0 }];
  assert.equal(dokuReady(r), false);
  assert.deepEqual(routeCandidates(r, dk, 50000, ALL).map((c) => c.gateway), ['duitku', 'midtrans'], 'DOKU tanpa tarif tercek tidak dipakai');
  const ready = { ...r, doku_fee_checked_at: READY };
  const c = routeCandidates(ready, dk, 50000, ALL);
  assert.deepEqual(c.map((x) => [x.gateway, x.gatewayCode, x.fee]), [['duitku', 'SP', 660], ['midtrans', 'other_qris', 350], ['doku', 'QRIS', 250]]);
  assert.equal(pickCandidate(ready, c, 50000, true)!.gateway, 'doku');
  assert.equal(routeCandidates(ready, dk, 50000, { duitku: true, midtrans: true }).some((x) => x.gateway === 'doku'), false, 'secret DOKU kosong = tidak dipakai');
  const tie = c.map((x) => ({ ...x, fee: 300 }));
  assert.equal(pickCandidate(ready, tie, 50000, true)!.gateway, 'duitku');
  assert.equal(pickCandidate(ready, tie.filter((x) => x.gateway !== 'duitku'), 50000, true)!.gateway, 'midtrans');
  assert.equal(pickCandidate({ ...ready, mode: 'doku' }, c, 50000, true)!.gateway, 'doku');
  assert.equal(pickCandidate({ ...r, mode: 'doku' }, routeCandidates(r, dk, 50000, ALL), 50000, true), null, 'terkunci DOKU tanpa tarif = tidak tampil');
  const out = resolveRoutes([ready], dk, 50000, ALL, true);
  assert.equal(out.length, 1, 'tetap satu baris walau tiga gateway');
});

test('model CMS: kode DOKU', () => {
  assert.deepEqual(parseDokuCode(' virtual_account_bca '), { ok: true, code: 'VIRTUAL_ACCOUNT_BCA' });
  assert.deepEqual(parseDokuCode(''), { ok: true, code: null });
  assert.equal(parseDokuCode('QRIS;DROP').ok, false);
  assert.equal(parseDokuCode('1QRIS').ok, false);
});

test('parseSnapVa: channel dan partnerServiceId diisi berdua atau kosong berdua', () => {
  assert.deepEqual(parseSnapVa(' virtual_account_bri ', ' 13925 '), { ok: true, channel: 'VIRTUAL_ACCOUNT_BRI', psid: '13925' });
  assert.deepEqual(parseSnapVa('', ''), { ok: true, channel: null, psid: null });
  assert.equal(parseSnapVa('VIRTUAL_ACCOUNT_BRI', '').ok, false);
  assert.equal(parseSnapVa('QRIS', '13925').ok, false);
  assert.equal(parseSnapVa('VIRTUAL_ACCOUNT_BRI', '12 345').ok, false);
  assert.equal(parseSnapVa('VIRTUAL_ACCOUNT_BRI', '123456789').ok, false);
});

// ─── iPaymu ──────────────────────────────────────────────────────────────────

test('iPaymu: ikut pemilihan termurah, butuh tarif tercek dan sakelar', () => {
  const r = route('BRI_VA', { doku_code: 'VIRTUAL_ACCOUNT_BRI', doku_fee_flat: 4440, doku_fee_checked_at: READY, ip_code: 'va:bri', ip_fee_flat: 3500 });
  const on = { duitku: false, midtrans: false, doku: true, ipaymu: true };
  assert.equal(ipaymuReady(r), false);
  assert.deepEqual(routeCandidates(r, [], 50000, on).map((c) => c.gateway), ['doku']);
  const ready = { ...r, ip_fee_checked_at: READY };
  const c = routeCandidates(ready, [], 50000, on);
  assert.deepEqual(c.map((x) => [x.gateway, x.gatewayCode, x.fee]), [['doku', 'VIRTUAL_ACCOUNT_BRI', 4440], ['ipaymu', 'va:bri', 3500]]);
  assert.equal(pickCandidate(ready, c, 50000, true)!.gateway, 'ipaymu');
  assert.equal(pickCandidate(ready, routeCandidates({ ...ready, ip_fee_flat: 4440 }, [], 50000, on), 50000, true)!.gateway, 'doku', 'seri = gateway lama');
  assert.deepEqual(routeCandidates(ready, [], 50000, { ...on, ipaymu: false }).map((x) => x.gateway), ['doku']);
});

test('iPaymu: kabar dari relay butuh tanda tangan sah untuk path webhook', async () => {
  const S = 's'.repeat(40), body = '{"invoice":"VT261223IP000001"}', now = 1_900_000_000, nonce = 'n'.repeat(20);
  const pack = (h: Record<string, string>) => ({ ts: h['x-relay-ts'], nonce: h['x-relay-nonce'], sig: h['x-relay-sig'] });
  const h = pack(await relayHeaders(S, 'POST', IPAYMU_HOOK_PATH, body, now, nonce));
  assert.equal(await verifyRelayHook(S, h, body, now), true);
  assert.equal(await verifyRelayHook(S, h, body.replace('1"', '2"'), now), false);
  assert.equal(await verifyRelayHook(S, h, body, now + 301), false);
  assert.equal(await verifyRelayHook('', h, body, now), false);
  assert.equal(await verifyRelayHook(S, { ts: null, nonce: null, sig: null }, body, now), false);
  assert.equal(await verifyRelayHook(S, pack(await relayHeaders(S, 'POST', '/v1/order', body, now, nonce)), body, now), false, 'tanda tangan rute lain');
});

test('model CMS: kode iPaymu', () => {
  assert.deepEqual(parseIpaymuCode(' VA:BRI '), { ok: true, code: 'va:bri' });
  assert.deepEqual(parseIpaymuCode(''), { ok: true, code: null });
  assert.equal(parseIpaymuCode('bri').ok, false);
  assert.equal(parseIpaymuCode('cc:cc').ok, false);
});

test('iPaymu: nomor toko cadangan sama dengan nomor support di website', () => {
  const pick = (p: string, re: RegExp) => re.exec(readFileSync(new URL(p, import.meta.url), 'utf8'))?.[1];
  assert.equal(
    pick('../supabase/functions/_shared/topup/service.ts', /STORE_PHONE = '([0-9]+)'/),
    pick('../src/data/support.ts', /FALLBACK_WHATSAPP = '([0-9]+)'/),
  );
});

test('model CMS: kolom iPaymu yang belum ada dijelaskan, bukan dibuang diam-diam', () => {
  assert.match(kolomTerkunci({ code: 'QRIS' }, 'ip_code', 'iPaymu')!, /iPaymu belum bisa diisi.*topup\.sql/);
  assert.equal(kolomTerkunci({ code: 'QRIS', ip_code: null }, 'ip_code', 'iPaymu'), null, 'kolom ada walau kosong');
  const page = readFileSync(new URL('../src/pages/admin/topup/pembayaran.astro', import.meta.url), 'utf8');
  assert.match(page, /const kunci = kolomTerkunci\(r, t\.code, t\.label\);\s+if \(kunci\) return/, 'sel terkunci menampilkan penjelasan');
});

test('payExpiryMin: setelan metode, batas toko, dan batas iPaymu', () => {
  assert.equal(payExpiryMin(null, 'doku', 'QRIS', 60), 60);
  assert.equal(payExpiryMin(120, 'doku', 'QRIS', 60), 120);
  assert.equal(payExpiryMin(null, 'ipaymu', 'qris:mpm', 60), 5);
  assert.equal(payExpiryMin(30, 'ipaymu', 'qris:mpm', 60), 5);
  assert.equal(payExpiryMin(600, 'ipaymu', 'va:bri', 60), 120);
  assert.equal(payExpiryMin(600, 'ipaymu', 'va:bsi', 60), 180);
  assert.equal(payExpiryMin(600, 'ipaymu', 'va:bni', 60), 600);
  assert.equal(payExpiryMin(null, 'ipaymu', 'va:bca', 60), 60);
  for (const aneh of [0, 4, 1441, 7.5, undefined]) assert.equal(payExpiryMin(aneh, 'duitku', 'SP', 60), 60);
});

test('batas bayar CMS: kosong ikut toko, di luar 5 sampai 1440 ditolak, batas iPaymu dijelaskan', () => {
  assert.deepEqual(parseBatasBayar(' '), { ok: true, minutes: null });
  assert.deepEqual(parseBatasBayar('90'), { ok: true, minutes: 90 });
  for (const v of ['4', '1441', '7.5', 'x']) assert.equal(parseBatasBayar(v).ok, false);
  assert.match(catatanBatasIpaymu('qris:mpm')!, /5 menit/);
  assert.match(catatanBatasIpaymu('va:bri')!, /maksimal 2 jam/);
  assert.match(catatanBatasIpaymu('va:bca')!, /12 jam/);
  assert.equal(catatanBatasIpaymu('va:bni'), null);
  assert.equal(catatanBatasIpaymu(null), null);
});
