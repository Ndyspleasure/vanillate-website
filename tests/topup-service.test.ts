// Tes alur layanan Top Up (supabase/functions/_shared/topup/service.ts) dengan io palsu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkout, dispatch, dokuError, dokuPhone, parseVaultBalance, inquiryErrorMessage, handlePaid, refresh, resolvePayment, previewSancayGame, syncGame, type IO } from '../supabase/functions/_shared/topup/service.ts';
import type { PayRoute } from '../supabase/functions/_shared/topup/logic.ts';

type Call = { kind: string; name: string; args?: any };

const route = (code: string, name: string, duitku_codes: string[], extra: Partial<PayRoute> = {}): PayRoute => ({
  code, name, kind: 'other', sort: 10, mode: 'auto', duitku_codes, midtrans_code: null,
  mt_fee_pct: 0, mt_fee_flat: 0, mt_min: 0, mt_fee_checked_at: null, ...extra,
});
const ROUTES: PayRoute[] = [route('QRIS', 'QRIS', ['SP']), route('BCA_VA', 'BCA Virtual Account', ['BC'])];

function fakeIO(o: {
  rpc?: Record<string, (args: any) => any>;
  relay?: (method: string, path: string, body?: any) => { status: number; data: any };
  duitku?: (path: string, body: any) => any;
  midtrans?: (method: string, path: string, body?: any) => { status: number; data: any };
  doku?: (method: string, path: string, body?: any) => { status: number; data: any };
  dokuKey?: string;
  select?: (q: string) => any[];
  routes?: PayRoute[];
  gateway?: string;
  midtransKey?: string;
}) {
  const calls: Call[] = [];
  const io: IO = {
    env: {
      supabaseUrl: 'https://x.supabase.co', serviceKey: 'svc', relayUrl: 'https://relay', relaySecret: 's'.repeat(40),
      duitkuMerchant: 'D0001', duitkuKey: 'KEY', duitkuSandbox: true, midtransServerKey: o.midtransKey ?? '', midtransSandbox: true,
      dokuClientId: o.dokuKey ? 'BRN-0001' : '', dokuSecretKey: o.dokuKey ?? '', dokuSandbox: true,
      siteUrl: 'https://vanillate.id',
      callbackUrl: 'https://cb', discordWebhook: 'https://discord', resendKey: '', mailFrom: '',
    },
    async rpc(name, args) { calls.push({ kind: 'rpc', name, args }); return o.rpc?.[name]?.(args) ?? null; },
    async select(q) {
      calls.push({ kind: 'select', name: q });
      if (q.startsWith('topup_pay_methods')) return o.routes ?? ROUTES;
      if (q.startsWith('topup_orders') && q.includes('select=pay_gateway')) return [{ pay_gateway: o.gateway ?? 'duitku' }];
      return o.select?.(q) ?? [];
    },
    async relay(method, path, body) { calls.push({ kind: 'relay', name: `${method} ${path}`, args: body }); return o.relay?.(method, path, body) ?? { status: 504, data: {} }; },
    async duitku(path, body) { calls.push({ kind: 'duitku', name: path, args: body }); return o.duitku?.(path, body) ?? {}; },
    async midtrans(method, path, body) { calls.push({ kind: 'midtrans', name: `${method} ${path}`, args: body }); return o.midtrans?.(method, path, body) ?? { status: 500, data: {} }; },
    async doku(method, path, body) { calls.push({ kind: 'doku', name: `${method} ${path}`, args: body }); return o.doku?.(method, path, body) ?? { status: 500, data: {} }; },
    async discord(p) { calls.push({ kind: 'discord', name: 'post', args: p }); },
    async email(to) { calls.push({ kind: 'email', name: to }); },
  };
  return { io, calls };
}

const INPUT = { product_id: 3312, target: '123', zone: '22', email: 'a@b.id', wa: null, method: 'QRIS', voucher: null, nickname: null };
const ORDER = { invoice: 'VT261213AAAAAAAA', product_id: 3312, target: '123', zone: '22', cost: 21500, status: 'paid', dispatch_attempts: 1, total: 23200, game_name: 'ML', product_name: '86', contact_email: 'a@b.id', lookup_key: 'k' };

test('checkout: biaya ditanggung pembeli, tagihan Duitku dengan tanda tangan, tagihan disimpan', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 23000, fee_by_buyer: true, expiry_min: 60, game_name: 'ML', product_name: '86' }) },
    duitku: (path) => path.includes('getpaymentmethod')
      ? { paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '200' }] }
      : { statusCode: '00', reference: 'DS1', paymentUrl: 'https://pay', qrString: 'qr' },
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.deepEqual(r, { ok: true, invoice: 'VT261213AAAAAAAA', key: 'k', total: 23200, payUrl: 'https://pay' });
  const inq = calls.find((c) => c.name === '/v2/inquiry')!.args;
  assert.equal(inq.paymentAmount, 23200);
  assert.match(inq.returnUrl, /invoice\/\?id=VT261213AAAAAAAA&k=k$/);
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.equal(set.p_fee, 200);
  assert.equal(set.p_total, 23200);
});

test('checkout: saldo menutup semua → lunas tanpa tagihan, langsung dikirim', async () => {
  const { io, calls } = fakeIO({
    rpc: {
      topup_order_create: () => ({ ok: true, paid: true, credit_used: 23000, subtotal: 0, game_name: 'ML', product_name: '86' }),
      topup_order_claim_dispatch: () => ({ ...ORDER, total: 0 }),
      topup_order_apply: () => ({ order: { ...ORDER, status: 'processing' }, became_final: false }),
    },
    relay: () => ({ status: 200, data: { status: true, state: 'processing', ref: 'S1' } }),
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: 'u1', creditEmail: 'a@b.id', input: { ...INPUT, method: '', use_credit: true } });
  assert.deepEqual(r, { ok: true, invoice: 'VT261213AAAAAAAA', key: 'k', total: 0, payUrl: null });
  assert.equal(calls.some((c) => c.kind === 'duitku'), false, 'tanpa tagihan pembayaran');
  assert.ok(calls.some((c) => c.name === 'POST /order'), 'langsung dikirim ke distributor');
  const p = calls.find((c) => c.name === 'topup_order_create')!.args.p;
  assert.equal(p.use_credit, true);
  assert.equal(p.credit_email, 'a@b.id');
});

test('checkout: use_credit tanpa email akun tidak memakai saldo', async () => {
  const { io, calls } = fakeIO({ rpc: { topup_order_create: () => ({ ok: false, error: 'Pilih metode pembayaran.' }) } });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: { ...INPUT, method: '', use_credit: true } });
  assert.equal(r.ok, false);
  const p = calls.find((c) => c.name === 'topup_order_create')!.args.p;
  assert.equal(p.use_credit, false);
  assert.equal(p.credit_email, null);
  assert.equal('expect_price' in p, false, 'tanpa harga dari pembeli, tidak ada pemeriksaan harga');
});

test('checkout: harga yang dilihat pembeli diteruskan ke database', async () => {
  const { io, calls } = fakeIO({ rpc: { topup_order_create: () => ({ ok: false, error: 'Harga nominal ini baru saja berubah.', price_changed: true }) } });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: { ...INPUT, expect_price: 22000 } });
  assert.deepEqual(r, { ok: false, error: 'Harga nominal ini baru saja berubah.' });
  assert.equal(calls.find((c) => c.name === 'topup_order_create')!.args.p.expect_price, 22000);
  assert.equal(calls.some((c) => c.kind === 'duitku'), false, 'tidak membuat tagihan');
});

test('checkout: biaya ditanggung toko tetap dicatat sebagai fee, tidak ditambahkan ke total', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 23000, fee_by_buyer: false, expiry_min: 60, game_name: 'ML', product_name: '86' }) },
    duitku: (path) => path.includes('getpaymentmethod')
      ? { paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '200' }] }
      : { statusCode: '00', reference: 'DS1', paymentUrl: 'https://pay', qrString: 'qr' },
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, true);
  assert.equal(calls.find((c) => c.name === '/v2/inquiry')!.args.paymentAmount, 23000);
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.equal(set.p_fee, 200);
  assert.equal(set.p_total, 23000);
});

test('checkout: tagihan gagal → pesanan dibatalkan (voucher kembali), pembeli dapat pesan jelas', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 23000, fee_by_buyer: false, expiry_min: 60 }) },
    duitku: (path) => path.includes('getpaymentmethod') ? { paymentFee: [{ paymentMethod: 'SP', totalFee: 200 }] } : { statusCode: '01' },
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, false);
  assert.ok(calls.some((c) => c.name === 'topup_order_cancel'));
});

test('checkout: metode tidak tersedia ditolak sebelum membuat tagihan', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 23000, fee_by_buyer: true }) },
    duitku: () => ({ paymentFee: [{ paymentMethod: 'BC', totalFee: 4000 }] }),
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, false);
  assert.ok(!calls.some((c) => c.name === '/v2/inquiry'));
});

test('dispatch: max_price = modal saat checkout, sukses → final + notifikasi', async () => {
  const { io, calls } = fakeIO({
    rpc: {
      topup_order_claim_dispatch: () => ORDER,
      topup_order_apply: (a) => ({ order: { ...ORDER, status: a.p_status, sn: a.p_sn }, became_final: a.p_status === 'success' }),
      topup_order_claim_notify: () => true,
    },
    relay: () => ({ status: 200, data: { status: true, ref: 'VSK1', state: 'success', sn: 'SN1', price: 21500 } }),
  });
  await dispatch(io, ORDER.invoice);
  const sent = calls.find((c) => c.kind === 'relay')!.args;
  assert.deepEqual(sent, { ref_id: ORDER.invoice, product_id: 3312, target: '123', max_price: 21500, zone: '22' });
  const ap = calls.find((c) => c.name === 'topup_order_apply')!.args;
  assert.equal(ap.p_status, 'success');
  assert.equal(ap.p_cost_actual, 21500);
  assert.ok(calls.some((c) => c.kind === 'email'), 'email pembeli');
  assert.ok(calls.some((c) => c.kind === 'discord'));
});

test('dispatch: ID salah (422) → gagal dengan pesan publik', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_claim_dispatch: () => ORDER, topup_order_apply: (a) => ({ order: { ...ORDER, status: a.p_status }, became_final: true }), topup_order_claim_notify: () => true },
    relay: () => ({ status: 422, data: { status: false, error_code: 'INVALID_TARGET', message: 'x' } }),
  });
  await dispatch(io, ORDER.invoice);
  const ap = calls.find((c) => c.name === 'topup_order_apply')!.args;
  assert.equal(ap.p_status, 'failed');
  assert.match(ap.p_public, /ID akun tidak ditemukan/);
});

test('dispatch: saldo Vault kurang → tetap lunas (dicoba ulang) dan admin diberi tahu', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_claim_dispatch: () => ({ ...ORDER, dispatch_attempts: 3 }), topup_order_apply: () => ({ became_final: false }) },
    relay: () => ({ status: 422, data: { status: false, error_code: 'INSUFFICIENT_BALANCE' } }),
  });
  await dispatch(io, ORDER.invoice);
  assert.equal(calls.find((c) => c.name === 'topup_order_apply')!.args.p_status, 'paid');
  assert.match(JSON.stringify(calls.find((c) => c.kind === 'discord')!.args), /Isi saldo Vault/);
});

test('dispatch: relay tidak terjangkau → tetap lunas, tidak final', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_claim_dispatch: () => ORDER, topup_order_apply: () => ({ became_final: false }) },
  });
  await dispatch(io, ORDER.invoice);
  assert.equal(calls.find((c) => c.name === 'topup_order_apply')!.args.p_status, 'paid');
});

test('dispatch: terkunci (sudah dikirim < 30 dtk) → tidak memanggil relay', async () => {
  const { io, calls } = fakeIO({ rpc: { topup_order_claim_dispatch: () => null } });
  await dispatch(io, ORDER.invoice);
  assert.ok(!calls.some((c) => c.kind === 'relay'));
});

test('handlePaid: callback tidak dipercaya; status dicek ke Duitku dulu', async () => {
  const belum = fakeIO({ duitku: () => ({ statusCode: '01' }) });
  assert.equal(await handlePaid(belum.io, ORDER.invoice), 'not_paid');
  assert.ok(!belum.calls.some((c) => c.name === 'topup_order_mark_paid'));

  const lunas = fakeIO({
    duitku: () => ({ statusCode: '00', amount: '23200', reference: 'DS1' }),
    rpc: { topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null },
  });
  assert.equal(await handlePaid(lunas.io, ORDER.invoice), 'paid');
  assert.equal(lunas.calls.find((c) => c.name === 'topup_order_mark_paid')!.args.p_amount, 23200);

  const ulang = fakeIO({ duitku: () => ({ statusCode: '00', amount: '23200' }), rpc: { topup_order_mark_paid: () => null } });
  assert.equal(await handlePaid(ulang.io, ORDER.invoice), 'ignored');
});

test('refresh: dibatasi 30 dtk; order belum ada di Sancay (404) → dikirim', async () => {
  const dibatasi = fakeIO({ rpc: { topup_order_claim_check: () => false } });
  await refresh(dibatasi.io, ORDER.invoice);
  assert.ok(!dibatasi.calls.some((c) => c.kind === 'relay'));

  const hilang = fakeIO({ rpc: { topup_order_claim_check: () => true, topup_order_claim_dispatch: () => null }, relay: () => ({ status: 404, data: {} }) });
  await refresh(hilang.io, ORDER.invoice);
  assert.ok(hilang.calls.some((c) => c.name === 'topup_order_claim_dispatch'));
});

test('syncGame: markup game menimpa markup bawaan', async () => {
  const { io, calls } = fakeIO({
    relay: () => ({ status: 200, data: { game: { id: 12, slug: 'mobile-legends', name: 'ML', fields: [] }, products: [{ id: 1, name: '86', price: 20000 }] } }),
    select: (q) => q.startsWith('topup_settings') ? [{ markup_pct: 5, markup_flat: 0, round_to: 100 }] : [{ markup_pct: 10, markup_flat: null }],
    rpc: { topup_sync_apply: () => ({ products: 1 }) },
  });
  const r = await syncGame(io, 'mobile-legends');
  assert.ok(r.ok);
  assert.equal(calls.find((c) => c.name === 'topup_sync_apply')!.args.p_products[0].price, 22000);
});

test('syncGame: pack dari pencarian CMS disimpan bila Sancay tidak menyebutkannya', async () => {
  const mk = (game: Record<string, unknown>) => fakeIO({
    relay: () => ({ status: 200, data: { game: { id: 12, slug: 'mobile-legends', name: 'ML', fields: [], ...game }, products: [] } }),
    select: () => [],
    rpc: { topup_sync_apply: () => ({ products: 0 }) },
  });
  const a = mk({});
  await syncGame(a.io, 'mobile-legends', '11');
  assert.equal(a.calls.find((c) => c.name === 'topup_sync_apply')!.args.p_game.sancay_pack, '11');
  const b = mk({ pack: 1 });
  await syncGame(b.io, 'mobile-legends', '11');
  assert.equal(b.calls.find((c) => c.name === 'topup_sync_apply')!.args.p_game.sancay_pack, '1', 'data Sancay menang');
});

test('previewSancayGame: nominal dari Sancay tanpa menulis apa pun', async () => {
  const { io, calls } = fakeIO({
    relay: () => ({ status: 200, data: { game: { id: 3, slug: 'free-fire', name: 'Free Fire', fields: [] }, products: [{ id: 1, name: '70', price: 9500 }] } }),
    select: (q) => q.startsWith('topup_settings') ? [{ markup_pct: 10, markup_flat: 0, round_to: 100 }] : [],
  });
  const r = await previewSancayGame(io, 'free-fire');
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.preview.products.map((p) => [p.cost, p.price]), [[9500, 10500]]);
  assert.deepEqual(calls.filter((c) => c.kind === 'relay').map((c) => c.name), ['GET /products/free-fire']);
  assert.ok(!calls.some((c) => c.kind === 'rpc'), 'tidak ada RPC tulis');
  const gagal = await previewSancayGame(fakeIO({ relay: () => ({ status: 404, data: { message: 'Game tidak ditemukan' } }) }).io, 'x');
  assert.deepEqual(gagal, { ok: false, error: 'Game tidak ditemukan' });
});

test('checkout: batas minimal Duitku disebut ke pembeli', async () => {
  const { io } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 1800, fee_by_buyer: false, expiry_min: 60, game_name: 'ML', product_name: '5' }) },
    duitku: (path) => {
      if (path.includes('getpaymentmethod')) return { paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '0' }] };
      throw new Error('duitku /v2/inquiry → 400 Minimum Payment 10000 IDR');
    },
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, false);
  assert.equal((r as any).error, 'Metode pembayaran ini minimal Rp10.000. Pilih nominal yang lebih besar atau metode lain.');
  assert.match(inquiryErrorMessage('Maximum Payment 5000000 IDR'), /maksimal Rp5\.000\.000/);
  assert.equal(inquiryErrorMessage('lain'), 'Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.');
});

test('checkout: metode VA di bawah Rp10.000 ditolak sebelum tagihan Duitku dibuat', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 1800, fee_by_buyer: false, expiry_min: 60, game_name: 'ML', product_name: '5' }) },
    duitku: () => ({ paymentFee: [{ paymentMethod: 'BC', paymentName: 'BCA VA', totalFee: '4000' }] }),
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: { ...INPUT, method: 'BCA_VA' } });
  assert.equal(r.ok, false);
  assert.match((r as any).error, /minimal Rp10\.000/);
  assert.ok(!calls.some((c) => c.name === '/v2/inquiry'));
});

// ─── Dua gateway (docs/TOPUP-PEMBAYARAN.md) ─────────────────────────────────

const CREATED = { ok: true, subtotal: 50000, fee_by_buyer: true, expiry_min: 60, game_name: 'Mobile Legends', product_name: '257 Diamonds' };
const QRIS_BOTH = [route('QRIS', 'QRIS', ['SP', 'NQ'], { midtrans_code: 'other_qris', mt_fee_pct: 0.7, mt_fee_checked_at: '2026-12-01T00:00:00Z' })];

test('checkout: metode tampil sekali, gateway termurah dipakai (Midtrans lebih murah → Snap)', async () => {
  const { io, calls } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: QRIS_BOTH,
    rpc: { topup_order_create: () => CREATED },
    // Duitku 0,7% + Rp310 (dua kode QRIS, yang termurah dipakai untuk pembanding).
    duitku: () => ({ paymentFee: [{ paymentMethod: 'SP', totalFee: '660' }, { paymentMethod: 'NQ', totalFee: '700' }] }),
    midtrans: () => ({ status: 201, data: { token: 'tok-1', redirect_url: 'https://app.sandbox.midtrans.com/snap/v3/redirection/tok-1' } }),
  });
  const r = await checkout(io, { invoice: 'VT261215MT000001', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, true);
  assert.equal((r as any).total, 50350, 'Midtrans 0,7% dari 50.000 = 350, lebih murah dari Duitku 660');
  const gw = calls.find((c) => c.name === 'topup_order_set_gateway')!;
  assert.equal(gw.args.p_gateway, 'midtrans');
  const iGw = calls.indexOf(gw);
  const snap = calls.find((c) => c.name === 'POST /snap')!;
  assert.ok(iGw < calls.indexOf(snap), 'gateway dicatat SEBELUM tagihan dibuat');
  assert.deepEqual(snap.args.enabled_payments, ['other_qris'], 'Snap langsung ke satu metode');
  assert.equal(snap.args.transaction_details.gross_amount, 50350);
  assert.equal(snap.args.item_details[0].price, 50350, 'jumlah item sama dengan gross_amount');
  assert.ok(snap.args.item_details[0].name.length <= 50);
  assert.equal(calls.some((c) => c.name === '/v2/inquiry'), false, 'tidak ada tagihan Duitku');
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.equal(set.p_fee, 350);
  assert.equal(set.p_ref, 'tok-1');
  assert.equal(set.p_pay_name, 'QRIS');
});

test('checkout: Duitku lebih murah → tagihan Duitku dengan kode Duitku termurah', async () => {
  const { io, calls } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: QRIS_BOTH,
    rpc: { topup_order_create: () => ({ ...CREATED, subtotal: 200000 }) },
    duitku: (path) => path.includes('getpaymentmethod')
      ? { paymentFee: [{ paymentMethod: 'SP', totalFee: '1500' }, { paymentMethod: 'NQ', totalFee: '1200' }] }
      : { statusCode: '00', reference: 'DS9', paymentUrl: 'https://pay' },
  });
  const r = await checkout(io, { invoice: 'VT261215MT000002', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal((r as any).total, 201200, 'Midtrans 0,7% = 1.400 kalah dari Duitku NQ 1.200');
  assert.equal(calls.find((c) => c.name === 'topup_order_set_gateway')!.args.p_gateway, 'duitku');
  assert.equal(calls.find((c) => c.name === '/v2/inquiry')!.args.paymentMethod, 'NQ');
  assert.equal(calls.some((c) => c.kind === 'midtrans'), false);
});

test('checkout: Midtrans tidak dipakai sebelum tarifnya diisi admin (tanpa menebak)', async () => {
  const { io, calls } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: [route('QRIS', 'QRIS', ['SP'], { midtrans_code: 'other_qris' })],
    rpc: { topup_order_create: () => CREATED },
    duitku: (path) => path.includes('getpaymentmethod') ? { paymentFee: [{ paymentMethod: 'SP', totalFee: '5000' }] } : { statusCode: '00', reference: 'DS2' },
  });
  await checkout(io, { invoice: 'VT261215MT000003', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(calls.find((c) => c.name === 'topup_order_set_gateway')!.args.p_gateway, 'duitku');
});

test('checkout: Midtrans menolak membuat tagihan → pesanan dibatalkan dengan pesan jelas', async () => {
  const { io, calls } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: [route('QRIS', 'QRIS', [], { midtrans_code: 'other_qris', mt_fee_pct: 0.7, mt_fee_checked_at: '2026-12-01T00:00:00Z' })],
    rpc: { topup_order_create: () => CREATED },
    midtrans: () => ({ status: 400, data: { error_messages: ['enabled_payments tidak aktif'] } }),
  });
  const r = await checkout(io, { invoice: 'VT261215MT000004', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, false);
  const cancel = calls.find((c) => c.name === 'topup_order_cancel')!.args;
  assert.match(cancel.p_note, /midtrans: enabled_payments tidak aktif/);
  assert.equal(calls.some((c) => c.name === 'topup_order_set_payment'), false);
});

test('resolvePayment: Duitku tidak menjawab → toko tetap jalan lewat Midtrans', async () => {
  const { io } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: [...QRIS_BOTH, route('BCA_VA', 'BCA VA', ['BC'])],
    duitku: () => { throw new Error('duitku → 503'); },
  });
  const list = await resolvePayment(io, 50000, true);
  assert.deepEqual(list.map((x) => [x.option.code, x.pick.gateway]), [['QRIS', 'midtrans']], 'BCA VA (hanya Duitku) tidak tampil');
});

test('handlePaid: kabar lunas dari gateway lain diabaikan (tidak ada pesanan lunas dua kali)', async () => {
  const { io, calls } = fakeIO({ gateway: 'duitku', midtransKey: 'x' });
  assert.equal(await handlePaid(io, ORDER.invoice, 'midtrans'), 'wrong_gateway');
  assert.equal(calls.some((c) => c.kind === 'midtrans' || c.name === 'topup_order_mark_paid'), false);
});

test('handlePaid Midtrans: notifikasi tidak dipercaya; status dicek ke Midtrans dulu', async () => {
  const pending = fakeIO({ gateway: 'midtrans', midtransKey: 'x', midtrans: () => ({ status: 200, data: { order_id: ORDER.invoice, transaction_status: 'pending', gross_amount: '23200.00' } }) });
  assert.equal(await handlePaid(pending.io, ORDER.invoice, 'midtrans'), 'not_paid');
  assert.equal(pending.calls.find((c) => c.kind === 'midtrans')!.name, `GET /v2/${ORDER.invoice}/status`);

  const lunas = fakeIO({
    gateway: 'midtrans', midtransKey: 'x',
    midtrans: () => ({ status: 200, data: { order_id: ORDER.invoice, transaction_status: 'settlement', gross_amount: '23200.00', transaction_id: 'mt-1' } }),
    rpc: { topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null },
  });
  assert.equal(await handlePaid(lunas.io, ORDER.invoice, 'midtrans'), 'paid');
  const mark = lunas.calls.find((c) => c.name === 'topup_order_mark_paid')!.args;
  assert.equal(mark.p_amount, 23200);
  assert.equal(mark.p_ref, 'mt-1');

  const lain = fakeIO({ gateway: 'midtrans', midtransKey: 'x', midtrans: () => ({ status: 200, data: { order_id: 'VT000000XXXXXXXX', transaction_status: 'settlement', gross_amount: '23200.00' } }) });
  assert.equal(await handlePaid(lain.io, ORDER.invoice, 'midtrans'), 'not_paid', 'jawaban untuk order lain tidak dipakai');
});

// ─── DOKU ────────────────────────────────────────────────────────────────────

const QRIS_DOKU = [route('QRIS', 'QRIS', ['SP'], { doku_code: 'QRIS', doku_fee_pct: 0.5, doku_fee_checked_at: '2026-12-01T00:00:00Z' })];

test('checkout DOKU: termurah → POST /checkout/v1/payment satu metode, notifikasi per pesanan ke webhook', async () => {
  const { io, calls } = fakeIO({
    dokuKey: 'SK-x', routes: QRIS_DOKU,
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 50000, fee_by_buyer: true, expiry_min: 30, game_name: 'ML', product_name: '86' }) },
    duitku: () => ({ paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '660' }] }),
    doku: () => ({ status: 200, data: { message: ['SUCCESS'], response: { payment: { token_id: 'tok-dk', url: 'https://sandbox.doku.com/checkout-link-v2/tok-dk' } } } }),
  });
  const r = await checkout(io, { invoice: 'VT261216DK000001', lookupKey: 'k', userId: null, input: { ...INPUT, wa: '6281234567890' } });
  assert.deepEqual(r, { ok: true, invoice: 'VT261216DK000001', key: 'k', total: 50250, payUrl: 'https://sandbox.doku.com/checkout-link-v2/tok-dk' });
  const gw = calls.find((c) => c.name === 'topup_order_set_gateway')!;
  assert.equal(gw.args.p_gateway, 'doku');
  assert.ok(calls.indexOf(gw) < calls.findIndex((c) => c.kind === 'doku'), 'gateway dicatat sebelum tagihan dibuat');
  const req = calls.find((c) => c.kind === 'doku')!;
  assert.equal(req.name, 'POST /checkout/v1/payment');
  assert.equal(req.args.order.amount, 50250);
  assert.equal(req.args.order.invoice_number, 'VT261216DK000001');
  assert.deepEqual(req.args.payment, { payment_due_date: 30, payment_method_types: ['QRIS'] });
  assert.equal(req.args.order.line_items[0].price, 50250);
  assert.equal(req.args.customer.phone, '6281234567890');
  assert.equal(req.args.additional_info.override_notification_url, 'https://cb');
  assert.match(req.args.order.callback_url, /invoice\/\?id=VT261216DK000001&k=k$/);
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.equal(set.p_ref, 'tok-dk');
  assert.equal(set.p_fee, 250);
  assert.equal(calls.some((c) => c.name === '/v2/inquiry'), false);
});

test('checkout DOKU: ditolak → pesanan dibatalkan, catatan admin berisi pesan DOKU', async () => {
  const { io, calls } = fakeIO({
    dokuKey: 'SK-x', routes: [route('QRIS', 'QRIS', [], { doku_code: 'QRIS', doku_fee_pct: 0.5, doku_fee_checked_at: '2026-12-01T00:00:00Z' })],
    rpc: { topup_order_create: () => ({ ok: true, subtotal: 50000, fee_by_buyer: true, expiry_min: 30, game_name: 'ML', product_name: '86' }) },
    doku: () => ({ status: 400, data: { error_messages: ['payment.payment_method_types tidak aktif'] } }),
  });
  const r = await checkout(io, { invoice: 'VT261216DK000002', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, false);
  assert.match(calls.find((c) => c.name === 'topup_order_cancel')!.args.p_note, /doku: HTTP 400 payment\.payment_method_types tidak aktif/);
});

test('handlePaid DOKU: status dicek ke DOKU, hanya SUCCESS untuk invoice yang sama', async () => {
  const pending = fakeIO({ gateway: 'doku', dokuKey: 'x', doku: () => ({ status: 200, data: { order: { invoice_number: ORDER.invoice, amount: 23200 }, transaction: { status: 'PENDING' } } }) });
  assert.equal(await handlePaid(pending.io, ORDER.invoice, 'doku'), 'not_paid');
  assert.equal(pending.calls.find((c) => c.kind === 'doku')!.name, `GET /orders/v1/status/${ORDER.invoice}`);
  const lunas = fakeIO({
    gateway: 'doku', dokuKey: 'x',
    doku: () => ({ status: 200, data: { order: { invoice_number: ORDER.invoice, amount: '23200' }, transaction: { status: 'SUCCESS', original_request_id: 'req-1' } } }),
    rpc: { topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null },
  });
  assert.equal(await handlePaid(lunas.io, ORDER.invoice, 'doku'), 'paid');
  assert.deepEqual(lunas.calls.find((c) => c.name === 'topup_order_mark_paid')!.args, { p_invoice: ORDER.invoice, p_amount: 23200, p_ref: 'req-1' });
  const lain = fakeIO({ gateway: 'doku', dokuKey: 'x', doku: () => ({ status: 200, data: { order: { invoice_number: 'VT000000XXXXXXXX', amount: 23200 }, transaction: { status: 'SUCCESS' } } }) });
  assert.equal(await handlePaid(lain.io, ORDER.invoice, 'doku'), 'not_paid');
  const salah = fakeIO({ gateway: 'duitku', dokuKey: 'x' });
  assert.equal(await handlePaid(salah.io, ORDER.invoice, 'doku'), 'wrong_gateway');
  assert.equal(salah.calls.some((c) => c.kind === 'doku'), false);
});

test('saldo Vault: angka dan teks angka dikenali, selain itu null', () => {
  assert.equal(parseVaultBalance({ balance: 125000 }), 125000);
  assert.equal(parseVaultBalance({ balance: '90000' }), 90000);
  assert.equal(parseVaultBalance({ data: { balance: 5 } }), 5);
  assert.equal(parseVaultBalance({ balance: -1 }), null);
  assert.equal(parseVaultBalance({ balance: 1.5 }), null);
  assert.equal(parseVaultBalance({ balance: 'Rp1.000' }), null);
  assert.equal(parseVaultBalance({}), null);
  assert.equal(parseVaultBalance(null), null);
});

test('checkout: saldo Vault dibaca dulu lalu diteruskan ke database', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: false, error: 'x' }) },
    relay: (m, path) => (path === '/balance' ? { status: 200, data: { balance: 80000 } } : { status: 504, data: {} }),
  });
  await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  const iBal = calls.findIndex((c) => c.name === 'GET /balance');
  const iCreate = calls.findIndex((c) => c.name === 'topup_order_create');
  assert.ok(iBal >= 0 && iBal < iCreate, 'saldo dibaca sebelum pesanan dibuat');
  assert.equal(calls[iCreate].args.p.vault_balance, 80000);
});

test('checkout: saldo Vault kurang → ditolak tanpa tagihan, Discord diberi tahu', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_order_create: () => ({ ok: false, vault_short: true, error: 'Nominal ini sedang tidak tersedia. Pilih nominal lain atau coba lagi nanti.' }) },
    relay: () => ({ status: 200, data: { balance: 1000 } }),
  });
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.deepEqual(r, { ok: false, error: 'Nominal ini sedang tidak tersedia. Pilih nominal lain atau coba lagi nanti.' });
  assert.equal(calls.some((c) => c.kind === 'duitku' || c.kind === 'doku' || c.kind === 'midtrans'), false, 'tidak membuat tagihan');
  assert.match(calls.find((c) => c.kind === 'discord')!.args.content, /Saldo Vault Rp1\.000/);
});

test('checkout: relay tidak terjangkau → pesanan tetap dibuat tanpa angka saldo', async () => {
  const { io, calls } = fakeIO({ rpc: { topup_order_create: () => ({ ok: false, error: 'x' }) } });
  await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal('vault_balance' in calls.find((c) => c.name === 'topup_order_create')!.args.p, false);
});

test('DOKU: nomor WA dirapikan ke format kode negara, alasan penolakan tercatat', () => {
  assert.equal(dokuPhone('0812-3456-7890'), '6281234567890');
  assert.equal(dokuPhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(dokuPhone('81234567890'), '6281234567890');
  assert.equal(dokuPhone('12'), null);
  assert.equal(dokuPhone(null), null);
  assert.equal(dokuError({ error_messages: ['a', 'b'] }), 'a; b');
  assert.equal(dokuError({ message: ['INVALID'] }), 'INVALID');
  assert.equal(dokuError({ error: { code: 'X1', message: 'bad' } }), 'X1 bad');
  assert.equal(dokuError({ foo: 1 }), '{"foo":1}');
});
