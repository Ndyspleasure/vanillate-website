// Tes alur layanan Top Up (supabase/functions/_shared/topup/service.ts) dengan io palsu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HINT, STORE_PHONE, advance, checkout, createIO, ensureFreshPrice, fulfillSupplierOrder, priceHint, recheckUnpaidSnap, dispatch, dokuError, dokuPhone, parseVaultBalance, inquiryErrorMessage, handlePaid, refresh, resolvePayment, previewSancayGame, syncGame, type IO } from '../supabase/functions/_shared/topup/service.ts';
import { timing } from '../supabase/functions/_shared/topup/logic.ts';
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
  ipaymu?: boolean;
  snap?: (method: string, path: string, body?: any) => { status: number; data: any };
  privateKey?: string;
  orderRow?: Record<string, unknown>;
  select?: (q: string) => any[];
  routes?: PayRoute[];
  gateway?: string;
  midtransKey?: string;
  /** false = Sancay sudah mode asli. Bawaan tes: Sancay masih mode uji. */
  sancayUji?: boolean;
  env?: Partial<IO['env']>;
}) {
  const calls: Call[] = [];
  const io: IO = {
    env: {
      supabaseUrl: 'https://x.supabase.co', serviceKey: 'svc', relayUrl: 'https://relay', relaySecret: 's'.repeat(40),
      duitkuMerchant: 'D0001', duitkuKey: 'KEY', duitkuSandbox: true, midtransServerKey: o.midtransKey ?? '', midtransSignatureKey: o.midtransKey ?? '', midtransSandbox: true,
      dokuClientId: o.dokuKey ? 'BRN-0001' : '', dokuSecretKey: o.dokuKey ?? '', dokuSandbox: true,
      dokuPrivateKey: o.privateKey ?? '', ipaymuOn: Boolean(o.ipaymu),
      siteUrl: 'https://vanillate.id',
      callbackUrl: 'https://cb', discordWebhook: 'https://discord', resendKey: '', mailFrom: '', ...o.env,
    },
    async sancaySandbox() { calls.push({ kind: 'health', name: 'health' }); return o.sancayUji !== false; },
    async rpc(name, args) { calls.push({ kind: 'rpc', name, args }); return o.rpc?.[name]?.(args) ?? null; },
    async select(q) {
      calls.push({ kind: 'select', name: q });
      if (q.startsWith('topup_pay_methods')) return o.routes ?? ROUTES;
      if (q.startsWith('topup_orders') && q.includes('select=pay_gateway')) return [{ pay_gateway: o.gateway ?? 'duitku', ...(o.orderRow ?? {}) }];
      return o.select?.(q) ?? [];
    },
    async relay(method, path, body) { calls.push({ kind: 'relay', name: `${method} ${path}`, args: body }); return o.relay?.(method, path, body) ?? { status: 504, data: {} }; },
    async duitku(path, body) { calls.push({ kind: 'duitku', name: path, args: body }); return o.duitku?.(path, body) ?? {}; },
    async midtrans(method, path, body) { calls.push({ kind: 'midtrans', name: `${method} ${path}`, args: body }); return o.midtrans?.(method, path, body) ?? { status: 500, data: {} }; },
    async doku(method, path, body) { calls.push({ kind: 'doku', name: `${method} ${path}`, args: body }); return o.doku?.(method, path, body) ?? { status: 500, data: {} }; },
    ...(o.snap ? { async snap(method: 'POST', path: string, body: unknown) { calls.push({ kind: 'snap', name: `${method} ${path}`, args: body }); return o.snap!(method, path, body); } } : {}),
    async discord(p) { calls.push({ kind: 'discord', name: 'post', args: p }); },
    async email(to) { calls.push({ kind: 'email', name: to }); return true; },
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

test('checkout: metode tampil sekali, gateway termurah dipakai (Midtrans lebih murah)', async () => {
  const { io, calls } = fakeIO({
    midtransKey: 'SB-Mid-server-x',
    routes: QRIS_BOTH,
    rpc: { topup_order_create: () => CREATED },
    // Duitku 0,7% + Rp310 (dua kode QRIS, yang termurah dipakai untuk pembanding).
    duitku: () => ({ paymentFee: [{ paymentMethod: 'SP', totalFee: '660' }, { paymentMethod: 'NQ', totalFee: '700' }] }),
    midtrans: () => ({ status: 200, data: { status_code: '201', order_id: 'VT261215MT000001', transaction_id: 'tok-1', actions: [{ name: 'generate-qr-code', url: 'https://api.midtrans.com/v2/qris/tok-1/qr-code' }] } }),
  });
  const r = await checkout(io, { invoice: 'VT261215MT000001', lookupKey: 'k', userId: null, input: INPUT });
  assert.equal(r.ok, true);
  assert.equal((r as any).total, 50350, 'Midtrans 0,7% dari 50.000 = 350, lebih murah dari Duitku 660');
  const gw = calls.find((c) => c.name === 'topup_order_set_gateway')!;
  assert.equal(gw.args.p_gateway, 'midtrans');
  const iGw = calls.indexOf(gw);
  const tagihan = calls.find((c) => c.name === 'POST /v2/charge')!;
  assert.ok(iGw < calls.indexOf(tagihan), 'gateway dicatat SEBELUM tagihan dibuat');
  assert.equal(tagihan.args.payment_type, 'qris');
  assert.equal(tagihan.args.transaction_details.gross_amount, 50350);
  assert.equal(tagihan.args.item_details[0].price, 50350, 'jumlah item sama dengan gross_amount');
  assert.ok(tagihan.args.item_details[0].name.length <= 50);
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
  assert.match(cancel.p_note, /midtrans: 400 enabled_payments tidak aktif/);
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

// ─── Pagar pembayaran uji coba ───────────────────────────────────────────────

test('pagar uji coba: pembayaran sandbox tidak pernah lunas saat Sancay mode asli', async () => {
  const rpc = { topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => ORDER };
  const gerbang = {
    duitku: { duitku: () => ({ statusCode: '00', amount: '23200', reference: 'DS1' }) },
    midtrans: { midtransKey: 'x', midtrans: () => ({ status: 200, data: { order_id: ORDER.invoice, transaction_status: 'settlement', gross_amount: '23200.00' } }) },
    doku: { dokuKey: 'SK', doku: () => ({ status: 200, data: { order: { invoice_number: ORDER.invoice, amount: 23200 }, transaction: { status: 'SUCCESS' } } }) },
  } as const;
  for (const [gateway, o] of Object.entries(gerbang)) {
    const g = gateway as 'duitku' | 'midtrans' | 'doku';
    const blokir = fakeIO({ ...o, gateway, rpc, sancayUji: false });
    assert.equal(await handlePaid(blokir.io, ORDER.invoice, g), 'sandbox', gateway);
    assert.equal(blokir.calls.some((c) => c.name === 'topup_order_mark_paid' || c.name === 'POST /order'), false, `${gateway} tidak lunas dan tidak dikirim`);
    const asli = fakeIO({ ...o, gateway, rpc, sancayUji: false, env: { [`${gateway}Sandbox`]: false } });
    assert.equal(await handlePaid(asli.io, ORDER.invoice, g), 'paid', `${gateway} asli tetap jalan`);
    assert.equal(asli.calls.some((c) => c.kind === 'health'), false, 'gateway asli tanpa panggilan tambahan');
    const uji = fakeIO({ ...o, gateway, rpc });
    assert.equal(await handlePaid(uji.io, ORDER.invoice, g), 'paid', `${gateway} uji coba penuh tetap bisa`);
  }
});

test('pagar uji coba: gateway sandbox tidak tampil di toko, dan toko iPaymu tanpa panggilan tambahan', async () => {
  const duitku = () => ({ paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '1' }] });
  const blokir = fakeIO({ duitku, sancayUji: false });
  assert.deepEqual(await resolvePayment(blokir.io, 50000, true), []);
  assert.equal(blokir.calls.some((c) => c.kind === 'duitku'), false);
  const uji = fakeIO({ duitku });
  assert.deepEqual((await resolvePayment(uji.io, 50000, true)).map((x) => x.pick.gateway), ['duitku']);
  const ip = fakeIO({ ipaymu: true, sancayUji: false, routes: [route('QRIS', 'QRIS', ['SP'], { mode: 'ipaymu', ip_code: 'qris:mpm', ip_fee_pct: 1, ip_fee_checked_at: '2026-12-23' } as Partial<PayRoute>), route('OVO', 'OVO', ['OV'], { mode: 'off' })] });
  assert.deepEqual((await resolvePayment(ip.io, 50000, true)).map((x) => x.pick.gateway), ['ipaymu']);
  assert.equal(ip.calls.some((c) => c.kind === 'health'), false);
});

test('mode Sancay dibaca dari relay; tidak terbaca dianggap mode asli', async () => {
  const { io } = fakeIO({});
  const cek = (f: () => Promise<Response>) => createIO(io.env, (async (url: string) => { assert.equal(url, 'https://relay/health'); return f(); }) as unknown as typeof fetch).sancaySandbox();
  assert.equal(await cek(async () => Response.json({ ok: true, sandbox: true })), true);
  assert.equal(await cek(async () => Response.json({ ok: true, sandbox: false })), false);
  assert.equal(await cek(async () => Response.json({ sandbox: true }, { status: 503 })), false);
  assert.equal(await cek(async () => { throw new Error('putus'); }), false);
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

// ─── DOKU Direct API SNAP (VA langsung di invoice) ───────────────────────────

const PEM = '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----';
const BRI_SNAP = [route('BRI_VA', 'BRI Virtual Account', [], {
  kind: 'va', doku_code: 'VIRTUAL_ACCOUNT_BRI', doku_fee_flat: 4440, doku_fee_checked_at: '2026-12-01T00:00:00Z',
  doku_snap_channel: 'VIRTUAL_ACCOUNT_BRI', doku_snap_psid: '13925',
})];
const SNAP_CREATED = { ok: true, subtotal: 50000, fee_by_buyer: true, expiry_min: 60, game_name: 'ML', product_name: '86' };
const SNAP_INPUT = { ...INPUT, method: 'BRI_VA', wa: '081234567890' };

test('checkout DOKU SNAP: VA dibuat lewat create-va, nomor VA disimpan tanpa halaman DOKU', async () => {
  const { io, calls } = fakeIO({
    dokuKey: 'SK-x', privateKey: PEM, routes: BRI_SNAP,
    rpc: { topup_order_create: () => SNAP_CREATED },
    snap: (_m, _p, body: any) => ({ status: 200, data: { responseCode: '2002700', virtualAccountData: { partnerServiceId: body.partnerServiceId, customerNo: body.customerNo, virtualAccountNo: `   13925${body.customerNo}` } } }),
  });
  const r = await checkout(io, { invoice: 'VT261218SN000001', lookupKey: 'k', userId: null, input: SNAP_INPUT });
  assert.deepEqual(r, { ok: true, invoice: 'VT261218SN000001', key: 'k', total: 54440, payUrl: null });
  assert.equal(calls.some((c) => c.kind === 'doku'), false, 'tanpa DOKU Checkout');
  const req = calls.find((c) => c.kind === 'snap')!;
  assert.equal(req.name, 'POST /virtual-accounts/bi-snap-va/v1.1/transfer-va/create-va');
  assert.equal(req.args.partnerServiceId, '   13925');
  assert.equal(req.args.trxId, 'VT261218SN000001');
  assert.deepEqual(req.args.totalAmount, { value: '54440.00', currency: 'IDR' });
  assert.equal(req.args.additionalInfo.channel, 'VIRTUAL_ACCOUNT_BRI');
  assert.equal(req.args.virtualAccountPhone, '6281234567890');
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.equal(set.p_url, null);
  assert.equal(set.p_code, `13925${req.args.customerNo}`);
  assert.equal(set.p_ref, `snapva:13925:${req.args.customerNo}`);
});

test('checkout DOKU SNAP: ditolak DOKU (4xx) → tetap DOKU Checkout, alasan ke Discord', async () => {
  const { io, calls } = fakeIO({
    dokuKey: 'SK-x', privateKey: PEM, routes: BRI_SNAP,
    rpc: { topup_order_create: () => SNAP_CREATED },
    snap: () => ({ status: 400, data: { responseCode: '4002702', responseMessage: 'Invalid Mandatory Field {partnerServiceId}' } }),
    doku: () => ({ status: 200, data: { response: { payment: { token_id: 't', url: 'https://checkout.doku.com/x' } } } }),
  });
  const r = await checkout(io, { invoice: 'VT261218SN000002', lookupKey: 'k', userId: null, input: SNAP_INPUT });
  assert.equal(r.ok, true);
  assert.equal((r as any).payUrl, 'https://checkout.doku.com/x');
  assert.match(calls.find((c) => c.kind === 'discord')!.args.content, /4002702 Invalid Mandatory Field/);
  assert.equal(calls.find((c) => c.kind === 'doku')!.args.payment.payment_method_types[0], 'VIRTUAL_ACCOUNT_BRI');
});

test('checkout DOKU SNAP: DOKU tidak terjangkau → pesanan gagal, tidak membuat tagihan kedua', async () => {
  const { io, calls } = fakeIO({
    dokuKey: 'SK-x', privateKey: PEM, routes: BRI_SNAP,
    rpc: { topup_order_create: () => SNAP_CREATED },
    snap: () => ({ status: 504, data: { responseMessage: 'doku_unreachable' } }),
  });
  const r = await checkout(io, { invoice: 'VT261218SN000003', lookupKey: 'k', userId: null, input: SNAP_INPUT });
  assert.equal(r.ok, false);
  assert.equal(calls.some((c) => c.kind === 'doku'), false);
  assert.match(calls.find((c) => c.name === 'topup_order_cancel')!.args.p_note, /doku snap: HTTP 504/);
});

test('checkout DOKU SNAP: tanpa private key atau tanpa partnerServiceId → DOKU Checkout', async () => {
  for (const o of [{ privateKey: '' }, { privateKey: PEM, routes: [{ ...BRI_SNAP[0], doku_snap_psid: null }] }]) {
    const { io, calls } = fakeIO({
      dokuKey: 'SK-x', routes: BRI_SNAP, ...o,
      rpc: { topup_order_create: () => SNAP_CREATED },
      snap: () => { throw new Error('tidak boleh dipanggil'); },
      doku: () => ({ status: 200, data: { response: { payment: { token_id: 't', url: 'https://checkout.doku.com/x' } } } }),
    });
    const r = await checkout(io, { invoice: 'VT261218SN000004', lookupKey: 'k', userId: null, input: SNAP_INPUT });
    assert.equal(r.ok, true);
    assert.equal(calls.some((c) => c.kind === 'snap'), false);
  }
});

const SNAP_PAID = { responseCode: '2002600', virtualAccountData: { paidAmount: { value: '54440.00', currency: 'IDR' }, paymentRequestId: 'pr-1', paymentFlagReason: { english: 'Success', indonesia: 'Sukses' } } };

test('handlePaid DOKU SNAP: status dicek lewat SNAP, lunas hanya bila jumlah cukup', async () => {
  const orderRow = { pay_ref: 'snapva:13925:12345678901', total: 54440 };
  const lunas = fakeIO({
    gateway: 'doku', dokuKey: 'x', orderRow, snap: () => ({ status: 200, data: SNAP_PAID }),
    rpc: { topup_order_mark_paid: (a: any) => ({ ...ORDER, total: a.p_amount }), topup_order_claim_dispatch: () => null },
  });
  assert.equal(await handlePaid(lunas.io, ORDER.invoice, 'doku'), 'paid');
  const st = lunas.calls.find((c) => c.kind === 'snap')!;
  assert.equal(st.name, 'POST /orders/v1.0/transfer-va/status');
  assert.deepEqual(st.args, { partnerServiceId: '   13925', customerNo: '12345678901', virtualAccountNo: '   1392512345678901', additionalInfo: {} });
  assert.equal(lunas.calls.find((c) => c.name === 'topup_order_mark_paid')!.args.p_ref, 'pr-1');

  const kurang = fakeIO({
    gateway: 'doku', dokuKey: 'x', orderRow,
    snap: () => ({ status: 200, data: { ...SNAP_PAID, virtualAccountData: { ...SNAP_PAID.virtualAccountData, paidAmount: { value: '1000.00' } } } }),
    doku: () => ({ status: 404, data: {} }),
  });
  assert.equal(await handlePaid(kurang.io, ORDER.invoice, 'doku'), 'not_paid');
  assert.ok(kurang.calls.some((c) => c.kind === 'doku'), 'cadangan: cek status Non-SNAP');
});

test('recheckUnpaidSnap: hanya pesanan SNAP belum lunas, paling sering sekali per 60 detik', async () => {
  const base = { invoice: ORDER.invoice, status: 'unpaid', pay_gateway: 'doku', pay_ref: 'snapva:13925:12345678901', last_check_at: null };
  const { io, calls } = fakeIO({ gateway: 'doku', dokuKey: 'x', orderRow: { pay_ref: base.pay_ref, total: 54440 }, snap: () => ({ status: 200, data: SNAP_PAID }),
    rpc: { topup_order_claim_check: () => true, topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null } });
  assert.equal(await recheckUnpaidSnap(io, base), true);
  assert.equal(await recheckUnpaidSnap(io, { ...base, last_check_at: new Date(Date.now() - 10_000).toISOString() }), false);
  assert.equal(await recheckUnpaidSnap(io, { ...base, pay_ref: 'tok-checkout' }), false);
  assert.equal(await recheckUnpaidSnap(io, { ...base, status: 'paid' }), false);
  assert.equal(calls.filter((c) => c.name === 'topup_order_claim_check').length, 1);
});

// ─── iPaymu (lewat relay VPS) ────────────────────────────────────────────────

const IP_READY = '2026-12-23T00:00:00Z';
const BRI_IP = [route('BRI_VA', 'BRI Virtual Account', [], { kind: 'va', ip_code: 'va:bri', ip_fee_flat: 3500, ip_fee_checked_at: IP_READY })];
const IP_CREATE = { topup_order_create: () => ({ ok: true, subtotal: 50000, fee_by_buyer: true, expiry_min: 60, game_name: 'ML', product_name: '86' }) };
const IP_INV = 'VT261223IP000001';
const ipRelay = (payment: any, status = 200) => (_m: string, path: string) => (path === '/ipaymu/payment' ? { status, data: payment } : { status: 504, data: {} });

test('checkout iPaymu: nomor VA tampil di invoice, ID transaksi disimpan untuk cek status', async () => {
  const { io, calls } = fakeIO({
    ipaymu: true, routes: BRI_IP, rpc: IP_CREATE,
    relay: ipRelay({ trx_id: '77', invoice: IP_INV, code: '8808123', url: null, qr: null }),
  });
  const r = await checkout(io, { invoice: IP_INV, lookupKey: 'k', userId: null, input: { ...INPUT, method: 'BRI_VA' } });
  assert.deepEqual(r, { ok: true, invoice: IP_INV, key: 'k', total: 53500, payUrl: null });
  const gw = calls.findIndex((c) => c.name === 'topup_order_set_gateway');
  const req = calls.findIndex((c) => c.name === 'POST /ipaymu/payment');
  assert.equal(calls[gw].args.p_gateway, 'ipaymu');
  assert.ok(gw < req, 'gateway dicatat sebelum tagihan dibuat');
  const b = calls[req].args;
  assert.deepEqual([b.invoice, b.amount, b.method, b.channel, b.expiry_min, b.phone], [IP_INV, 53500, 'va', 'bri', 60, STORE_PHONE]);
  const set = calls.find((c) => c.name === 'topup_order_set_payment')!.args;
  assert.deepEqual([set.p_ref, set.p_code, set.p_url, set.p_fee], ['77', '8808123', null, 3500]);
});

test('checkout: batas bayar per metode dipakai di pesanan dan tagihan, QRIS iPaymu 5 menit', async () => {
  const run = async (r: PayRoute) => {
    const f = fakeIO({ ipaymu: true, routes: [r], rpc: IP_CREATE, relay: ipRelay({ trx_id: '77', invoice: IP_INV, code: '1', url: 'https://my.ipaymu.com/x' }) });
    assert.equal((await checkout(f.io, { invoice: IP_INV, lookupKey: 'k', userId: null, input: { ...INPUT, method: r.code } })).ok, true);
    const set = f.calls.findIndex((c) => c.name === 'topup_order_set_expiry');
    const bill = f.calls.findIndex((c) => c.name === 'POST /ipaymu/payment');
    assert.ok(set < bill, 'batas bayar dicatat sebelum tagihan dibuat');
    return [set < 0 ? null : f.calls[set].args, f.calls[bill].args.expiry_min];
  };
  const qris = route('QRIS', 'QRIS', [], { kind: 'qris', ip_code: 'qris:mpm', ip_fee_checked_at: IP_READY });
  assert.deepEqual(await run(qris), [{ p_invoice: IP_INV, p_minutes: 5 }, 5]);
  assert.deepEqual(await run({ ...BRI_IP[0], expiry_min: 90 }), [{ p_invoice: IP_INV, p_minutes: 90 }, 90]);
  assert.deepEqual(await run(BRI_IP[0]), [null, 60], 'sama dengan batas toko: tanpa RPC tambahan');
});

test('checkout iPaymu: ditolak, invoice lain, atau tanpa kode bayar → pesanan dibatalkan', async () => {
  for (const [data, status] of [
    [{ error: 'ipaymu_rejected', message: 'Invalid IP' }, 422],
    [{ trx_id: '77', invoice: 'VT261223ZZZZZZZZ', code: '1' }, 200],
    [{ trx_id: '77', invoice: IP_INV, code: null, url: null }, 200],
    [{ trx_id: '', invoice: IP_INV, code: '1' }, 200],
  ] as const) {
    const { io, calls } = fakeIO({ ipaymu: true, routes: BRI_IP, rpc: IP_CREATE, relay: ipRelay(data, status) });
    const r = await checkout(io, { invoice: IP_INV, lookupKey: 'k', userId: null, input: { ...INPUT, method: 'BRI_VA' } });
    assert.equal(r.ok, false);
    assert.match(calls.find((c) => c.name === 'topup_order_cancel')!.args.p_note, /^ipaymu: HTTP/);
    assert.equal(calls.some((c) => c.name === 'topup_order_set_payment'), false);
  }
});

test('checkout iPaymu: sakelar IPAYMU_ENABLED mati = metode tidak tersedia', async () => {
  const { io, calls } = fakeIO({ routes: BRI_IP, rpc: IP_CREATE });
  assert.equal((await checkout(io, { invoice: IP_INV, lookupKey: 'k', userId: null, input: { ...INPUT, method: 'BRI_VA' } })).ok, false);
  assert.equal(calls.some((c) => c.name === 'POST /ipaymu/payment'), false);
});

test('handlePaid iPaymu: status dicek lewat ID transaksi, invoice harus sama', async () => {
  const run = async (data: any, orderRow: any = { pay_ref: '77', total: 23200 }) => {
    const f = fakeIO({
      gateway: 'ipaymu', ipaymu: true, orderRow, relay: () => ({ status: 200, data }),
      rpc: { topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null },
    });
    return { r: await handlePaid(f.io, ORDER.invoice, 'ipaymu'), calls: f.calls };
  };
  const ok = { trx_id: '77', invoice: ORDER.invoice, amount: 23200, paid: true };
  const lunas = await run(ok);
  assert.equal(lunas.r, 'paid');
  assert.deepEqual(lunas.calls.find((c) => c.name === 'POST /ipaymu/transaction')!.args, { trx_id: '77' });
  assert.deepEqual(lunas.calls.find((c) => c.name === 'topup_order_mark_paid')!.args, { p_invoice: ORDER.invoice, p_amount: 23200, p_ref: '77' });
  assert.equal((await run({ ...ok, paid: false })).r, 'not_paid');
  assert.equal((await run({ ...ok, invoice: 'VT000000XXXXXXXX' })).r, 'not_paid');
  assert.equal((await run({ ...ok, trx_id: '78' })).r, 'not_paid');
  assert.equal((await run(ok, { pay_ref: null, total: 23200 })).r, 'not_paid', 'tagihan belum tercatat');
  const salah = fakeIO({ gateway: 'doku', ipaymu: true });
  assert.equal(await handlePaid(salah.io, ORDER.invoice, 'ipaymu'), 'wrong_gateway');
});

test('recheckUnpaidSnap: pesanan iPaymu ikut dicek dari halaman invoice, dibatasi 60 detik', async () => {
  const o = { invoice: ORDER.invoice, status: 'unpaid', pay_gateway: 'ipaymu', pay_ref: '77', last_check_at: null };
  const mk = () => fakeIO({
    gateway: 'ipaymu', ipaymu: true, orderRow: { pay_ref: '77', total: 23200 },
    relay: () => ({ status: 200, data: { trx_id: '77', invoice: ORDER.invoice, amount: 23200, paid: true } }),
    rpc: { topup_order_claim_check: () => true, topup_order_mark_paid: () => ORDER, topup_order_claim_dispatch: () => null },
  });
  assert.equal(await recheckUnpaidSnap(mk().io, o), true);
  const baru = mk();
  assert.equal(await recheckUnpaidSnap(baru.io, { ...o, last_check_at: new Date().toISOString() }), false);
  assert.equal(baru.calls.length, 0);
  assert.equal(await recheckUnpaidSnap(mk().io, { ...o, pay_ref: null }), false);
});

// ─── Harga terbaru sebelum tagihan dan petunjuk harga Sancay (docs/TOPUP.md §3e) ───

const lama = (ms: number) => new Date(Date.now() - ms).toISOString();
const SANCAY_GAME = { status: 200, data: { game: { id: 1, name: 'ML' }, products: [{ id: 3312, name: '86', price: 22500, stock_status: 'available' }] } };
const hargaSelect = (synced_at: string) => (q: string) =>
  q.startsWith('topup_products') ? [{ game_slug: 'ml-id', synced_at }] : [];
const ARGS = { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: { ...INPUT, expect_price: 23000 } };

test('checkout: harga lama disinkronkan ke Sancay SEBELUM pesanan dibuat', async () => {
  const { io, calls } = fakeIO({
    select: hargaSelect(lama(8 * 86400_000)),
    relay: (_m, p) => p === '/products/ml-id' ? SANCAY_GAME : { status: 200, data: { balance: 500000 } },
    rpc: {
      topup_sync_apply: () => ({ products: 1, cost_changed: 1 }),
      topup_order_create: () => ({ ok: false, error: 'Harga nominal ini baru saja berubah. Periksa harga terbaru lalu coba lagi.', price_changed: true }),
    },
  });
  const r = await checkout(io, ARGS);
  assert.equal(r.ok, false);
  const sync = calls.findIndex((c) => c.name === 'topup_sync_apply');
  const buat = calls.findIndex((c) => c.name === 'topup_order_create');
  assert.ok(sync >= 0 && sync < buat, 'sinkron selesai sebelum pesanan dibuat');
  assert.equal(calls[sync].args.p_products[0].cost, 22500);
  assert.equal(calls.some((c) => c.kind === 'duitku'), false, 'tidak ada tagihan');
});

test('checkout: harga yang baru disinkronkan tidak ditarik lagi', async () => {
  const { io, calls } = fakeIO({ select: hargaSelect(lama(20_000)), rpc: { topup_order_create: () => ({ ok: false, error: 'x' }) } });
  await checkout(io, ARGS);
  assert.equal(calls.some((c) => c.name.startsWith('GET /products')), false);
  assert.ok(calls.some((c) => c.name === 'topup_order_create'));
});

test('checkout: Sancay tidak terjangkau, harga basi ditolak sebelum ditagih, harga < 10 menit tetap jalan', async () => {
  const basi = fakeIO({ select: hargaSelect(lama(11 * 60_000)) });
  const r = await checkout(basi.io, ARGS);
  assert.ok(!r.ok && /Harga terbaru sedang tidak bisa dicek/.test(r.error));
  assert.equal(basi.calls.some((c) => c.name === 'topup_order_create'), false);
  const baru = fakeIO({ select: hargaSelect(lama(5 * 60_000)), rpc: { topup_order_create: () => ({ ok: false, error: 'x' }) } });
  await checkout(baru.io, ARGS);
  assert.ok(baru.calls.some((c) => c.name === 'topup_order_create'));
});

test('checkout: nominal hilang atau habis setelah sinkron menyuruh halaman memuat ulang harga', async () => {
  const { io } = fakeIO({
    select: hargaSelect(lama(3600_000)), relay: () => SANCAY_GAME,
    rpc: { topup_sync_apply: () => ({}), topup_order_create: () => ({ ok: false, error: 'Nominal ini tidak tersedia.' }) },
  });
  const r = await checkout(io, ARGS);
  assert.ok(!r.ok && r.error.includes('Periksa harga terbaru'), 'penanda yang dibaca halaman beli');
});

const petunjuk = (games: any[], recent = 0) => fakeIO({
  select: (q) => q.includes('synced_at=gte.') ? Array.from({ length: recent }, (_, i) => ({ slug: `r${i}` })) : q.includes('slug=in.') ? games : [],
  relay: () => SANCAY_GAME, rpc: { topup_sync_apply: () => ({}) },
});
const ditarik = (calls: Call[]) => calls.filter((c) => c.name.startsWith('GET /products/')).map((c) => c.name.slice(14));

test('petunjuk harga: jeda dihitung per game, bukan seluruh toko', async () => {
  const { io, calls } = petunjuk([{ slug: 'baru', synced_at: lama(30_000) }, { slug: 'lama', synced_at: lama(5 * 60_000) }]);
  const r = await priceHint(io, [{ game_slug: 'baru' }, { game_slug: 'lama' }, { game_slug: 'lama' }]);
  assert.deepEqual(ditarik(calls), ['lama']);
  assert.equal(r.synced, 1);
});

test('petunjuk harga: lebih dari 5 game ikut, dibatasi per kabar dan jatah 10 menit', async () => {
  const games = Array.from({ length: 40 }, (_, i) => ({ slug: `g${i}`, synced_at: lama(3600_000) }));
  const ch = games.map((g) => ({ game_slug: g.slug }));
  const a = petunjuk(games);
  await priceHint(a.io, ch);
  assert.equal(ditarik(a.calls).length, HINT.perCall);
  const b = petunjuk(games, HINT.budget - 3);
  await priceHint(b.io, ch);
  assert.equal(ditarik(b.calls).length, 3, 'sisa jatah');
  const c = petunjuk(games, HINT.budget);
  await priceHint(c.io, ch);
  assert.equal(ditarik(c.calls).length, 0, 'kabar palsu beruntun tidak membanjiri relay');
});

test('petunjuk harga: isi yang tidak dikenali tidak menyentuh database', async () => {
  const { io, calls } = petunjuk([]);
  for (const x of [null, 'x', [null], [{ game_slug: 'a),or=(1' }]]) await priceHint(io, x);
  assert.equal(calls.length, 0);
});

test('checkout: Sancay membatasi laju, harga dicek ulang sebentar lagi', async () => {
  const asli = timing.pause;
  timing.pause = async () => {};
  try {
    let n = 0;
    const { io, calls } = fakeIO({
      select: hargaSelect(lama(3600_000)),
      relay: (_m, p) => !p.startsWith('/products') ? { status: 200, data: {} } : ++n < 3 ? { status: 429, data: { message: 'temporarily busy. Retry after 10 seconds.' } } : SANCAY_GAME,
      rpc: { topup_sync_apply: () => ({}), topup_order_create: () => ({ ok: false, error: 'x' }) },
    });
    await checkout(io, ARGS);
    assert.equal(ditarik(calls).length, 3);
    assert.ok(calls.some((c) => c.name === 'topup_order_create'));
  } finally { timing.pause = asli; }
});

// ─── Midtrans Core API (bayar langsung di invoice) ───────────────────────────

const mtRoute = (code: string, midtrans_code: string) => [route(code, code, [], { mode: 'midtrans', midtrans_code, mt_fee_flat: 4440, mt_fee_checked_at: '2026-12-28T00:00:00Z' })];
const INV = 'VT261228MT000001';
const mtCheckout = async (code: string, mt: string, midtrans: (path: string) => { status: number; data: any }) => {
  const f = fakeIO({ midtransKey: 'x', routes: mtRoute(code, mt), rpc: { topup_order_create: () => CREATED }, midtrans: (_m, path) => midtrans(path) });
  const r = await checkout(f.io, { invoice: INV, lookupKey: 'k', userId: null, input: { ...INPUT, method: code } });
  return { r, calls: f.calls, set: f.calls.find((c) => c.name === 'topup_order_set_payment')?.args, snap: f.calls.some((c) => c.name === 'POST /snap') };
};
const charged = (d: any) => ({ status: 200, data: { status_code: '201', order_id: INV, transaction_id: 'trx-1', transaction_status: 'pending', ...d } });

test('checkout Midtrans: GoPay, QRIS, VA, dan Mandiri ditagih langsung tanpa halaman Midtrans', async () => {
  const gopay = await mtCheckout('GOPAY', 'gopay', () => charged({ actions: [
    { name: 'generate-qr-code', url: 'https://api.midtrans.com/v2/gopay/trx-1/qr-code' }, { name: 'deeplink-redirect', url: 'https://gopay.co.id/app/x' }] }));
  assert.equal(gopay.r.ok, true);
  assert.equal(gopay.snap, false);
  assert.deepEqual([gopay.set.p_ref, gopay.set.p_url, gopay.set.p_qr, gopay.set.p_code], ['trx-1', 'https://gopay.co.id/app/x', 'https://api.midtrans.com/v2/gopay/trx-1/qr-code', null]);
  const body = gopay.calls.find((c) => c.name === 'POST /v2/charge')!.args;
  assert.equal(body.payment_type, 'gopay');
  assert.equal(body.item_details[0].price, body.transaction_details.gross_amount);
  assert.equal(body.custom_expiry.unit, 'minute');

  const gbr = 'https://api.midtrans.com/v2/qris/trx-1/qr-code';
  const qris = await mtCheckout('QRIS', 'other_qris', () => charged({ actions: [{ name: 'generate-qr-code', url: gbr }] }));
  assert.equal(qris.snap, false);
  assert.deepEqual([qris.set.p_ref, qris.set.p_url, qris.set.p_qr, qris.set.p_code], ['trx-1', gbr, gbr, null]);
  const qb = qris.calls.find((c) => c.name === 'POST /v2/charge')!.args;
  assert.deepEqual([qb.payment_type, qb.qris], ['qris', { acquirer: 'gopay' }]);
  const isi = await mtCheckout('QRIS', 'other_qris', () => charged({ qr_string: '000201010212', actions: [{ name: 'generate-qr-code', url: gbr }] }));
  assert.deepEqual([isi.set.p_url, isi.set.p_qr], [gbr, '000201010212']);
  const kosong = await mtCheckout('QRIS', 'other_qris', () => charged({ actions: [] }));
  assert.equal(kosong.r.ok, false);

  const bni = await mtCheckout('BNI_VA', 'bni_va', () => charged({ va_numbers: [{ bank: 'bni', va_number: '9888500212345678' }] }));
  assert.deepEqual([bni.set.p_code, bni.set.p_url], ['9888500212345678', null]);
  const permata = await mtCheckout('PERMATA_VA', 'permata_va', () => charged({ permata_va_number: '850003072869607' }));
  assert.equal(permata.set.p_code, '850003072869607');
  const mandiri = await mtCheckout('MANDIRI_VA', 'echannel', () => charged({ biller_code: '70012', bill_key: '778347787706' }));
  assert.equal(mandiri.set.p_code, '70012-778347787706');
});

test('checkout Midtrans: charge ditolak membatalkan pesanan, halaman Midtrans tidak pernah dipakai', async () => {
  for (const tolak of [{ status: 401, data: { status_code: '401', status_message: 'akses ditolak' } }, { status: 200, data: { status_code: '402', status_message: 'channel belum aktif' } }]) {
    const x = await mtCheckout('GOPAY', 'gopay', () => tolak);
    assert.equal(x.r.ok, false);
    assert.equal(x.snap, false);
    assert.match(x.calls.find((c) => c.name === 'topup_order_cancel')!.args.p_note, /midtrans: 40[12] (akses|channel)/);
  }
});

test('checkout Midtrans: ShopeePay memberi tautan aplikasi, gerai memberi kode bayar', async () => {
  const app = 'https://wsa.wallet.airpay.co.id/universal-link/wallet/pay?x=1';
  const sp = await mtCheckout('SHOPEEPAY', 'shopeepay', () => charged({ actions: [{ name: 'deeplink-redirect', url: app }] }));
  assert.deepEqual([sp.set.p_url, sp.set.p_qr, sp.set.p_code], [app, null, null]);
  for (const [code, mt, kode] of [['ALFAMART', 'alfamart', '010811223344'], ['INDOMARET', 'indomaret', '25709650945026']]) {
    const g = await mtCheckout(code, mt, () => charged({ payment_code: kode }));
    assert.deepEqual([g.set.p_url, g.set.p_code], [null, kode]);
    const b = g.calls.find((c) => c.name === 'POST /v2/charge')!.args;
    assert.equal(b.payment_type, 'cstore');
    assert.equal(b.cstore.store, mt);
    assert.ok((b.cstore.message ?? '').length <= 20);
  }
});

test('metode yang hanya punya halaman Midtrans tidak ditawarkan', async () => {
  for (const mt of ['dana', 'bsi_va', 'danamon_va']) {
    const { io } = fakeIO({ midtransKey: 'x', routes: mtRoute('X', mt) });
    assert.deepEqual(await resolvePayment(io, 50000, true), []);
  }
});

test('checkout Midtrans: jawaban charge tidak pasti membatalkan pesanan, tidak membuat tagihan kedua', async () => {
  const kasus: (() => { status: number; data: any })[] = [
    () => { throw new Error('timeout'); },
    () => ({ status: 500, data: {} }),
    () => charged({ va_numbers: [] }),
    () => ({ ...charged({ va_numbers: [{ va_number: '12345678' }] }), data: { ...charged({ va_numbers: [{ va_number: '12345678' }] }).data, order_id: 'LAIN' } }),
  ];
  for (const k of kasus) {
    const x = await mtCheckout('BNI_VA', 'bni_va', () => k());
    assert.equal(x.r.ok, false);
    assert.equal(x.snap, false);
    assert.ok(x.calls.some((c) => c.name === 'topup_order_cancel'));
  }
});

test('recheckUnpaidSnap: pesanan Midtrans ikut dicek dari halaman invoice', async () => {
  const mk = (transaction_status: string) => fakeIO({
    gateway: 'midtrans', midtransKey: 'x', rpc: { topup_order_claim_check: () => true, topup_order_mark_paid: () => ORDER },
    midtrans: () => ({ status: 200, data: { order_id: ORDER.invoice, transaction_status, gross_amount: '23200.00', transaction_id: 't' } }),
  });
  const o = { ...ORDER, status: 'unpaid', pay_gateway: 'midtrans', pay_ref: 't', last_check_at: null };
  assert.equal(await recheckUnpaidSnap(mk('settlement').io, o), true);
  assert.equal(await recheckUnpaidSnap(mk('pending').io, o), false);
  assert.equal(await recheckUnpaidSnap(mk('settlement').io, { ...o, last_check_at: new Date().toISOString() }), false);
});

test('supplier luar (RierBux): checkout, lunas, dan advance tidak pernah menyentuh Sancay', async () => {
  const selectRierbux = (q: string) => {
    if (q.startsWith('topup_products')) return [{ game_slug: 'roblox-via-username', synced_at: '2026-01-01T00:00:00Z' }];
    if (q.startsWith('topup_games')) return [{ supplier_id: 1 }];
    if (q.startsWith('topup_orders') && q.includes('select=supplier_id')) return [{ supplier_id: 1 }];
    return [];
  };
  const f = fakeIO({
    select: selectRierbux,
    relay: () => { throw new Error('Sancay relay tidak boleh dipanggil untuk supplier RierBux'); },
    duitku: (path) => (path === '/paymentmethod/getpaymentmethod'
      ? { paymentFee: [{ paymentMethod: 'SP', paymentName: 'QRIS', totalFee: '200' }] }
      : path === '/v2/inquiry'
        ? { statusCode: '00', reference: 'DK-RB1', paymentUrl: 'https://pay.example/rb1' }
        : { statusCode: '00', amount: '23200', reference: 'DK-RB1' }),
    rpc: {
      topup_order_create: (args) => {
        assert.equal(args.p.vault_balance, undefined);
        return { ...CREATED, game_name: 'Roblox via Username', product_name: '25 Robux', supplier_id: 1 };
      },
      topup_order_mark_paid: () => ({ ...ORDER, game_slug: 'roblox-via-username', game_name: 'Roblox via Username', product_name: '25 Robux', supplier_id: 1 }),
    },
  });
  assert.equal(await ensureFreshPrice(f.io, 1000000001), 'fresh');
  const res = await checkout(f.io, { invoice: 'VT261231RB000001', lookupKey: 'k', userId: null, input: { ...INPUT, product_id: 1000000001 } });
  assert.equal(res.ok, true);
  assert.equal(f.calls.some((c) => c.kind === 'relay'), false);

  const paid = await handlePaid(f.io, ORDER.invoice, 'duitku');
  assert.equal(paid, 'paid');
  assert.equal(f.calls.some((c) => c.kind === 'relay'), false);
  const dc = f.calls.find((c) => c.kind === 'discord')?.args?.content ?? '';
  assert.match(dc, /supplier luar/);
  assert.doesNotMatch(dc, /Mengirim ke Sancay/);

  await advance(f.io, { ...ORDER, status: 'paid', supplier_id: 1 });
  assert.equal(await dispatch(f.io, ORDER.invoice), null);
  assert.equal(await refresh(f.io, ORDER.invoice), null);
  assert.equal(f.calls.some((c) => c.kind === 'relay'), false);
});

test('fulfillSupplierOrder: memperbarui status supplier luar dan mengirim kabar final', async () => {
  const f = fakeIO({
    rpc: {
      topup_order_fulfill: () => ({
        ok: true,
        became_final: true,
        order: { ...ORDER, status: 'success', game_name: 'Roblox via Username', product_name: '25 Robux', supplier_id: 1, contact_email: 'buyer@example.com' },
      }),
      topup_order_claim_notify: () => true,
    },
  });
  const r = await fulfillSupplierOrder(f.io, {
    invoice: ORDER.invoice, status: 'success', ref: 'RB-12345', coins: 3475, actor: 'owner-1',
  });
  assert.equal(r.ok, true);
  assert.equal(f.calls.some((c) => c.kind === 'discord'), true);
  assert.equal(f.calls.some((c) => c.kind === 'email'), true);
});

test('RierBux otomatis: lunas langsung dikirim ke relay /rierbux/order lalu potong buku dan kirim kabar', async () => {
  const rbOrder = {
    ...ORDER,
    invoice: 'VT270102CBVSFGRV',
    product_id: 1000000000,
    supplier_id: 1,
    game_name: 'Roblox via Username',
    product_name: '10 Robux',
    target: 'ndyspleasure',
    cost: 1390,
    total: 1511,
    status: 'paid',
  };
  const f = fakeIO({
    select: (q) => {
      if (q.startsWith('topup_orders?invoice=eq.VT270102CBVSFGRV')) return [{ supplier_id: 1, product_id: 1000000000, sancay_ref: 'RB-AUTO1' }];
      if (q.startsWith('topup_suppliers?id=eq.1')) return [{ name: 'RierBux', active: true }];
      if (q.startsWith('topup_products?id=eq.1000000000')) return [{ code: 'robux:10' }];
      return [];
    },
    rpc: {
      topup_order_claim_dispatch: () => rbOrder,
      topup_order_fulfill: (args) => ({
        ok: true,
        became_final: args.p_status === 'success' || args.p_status === 'failed',
        order: { ...rbOrder, status: args.p_status, sancay_ref: args.p_ref },
      }),
      topup_order_claim_notify: () => true,
    },
    relay: (method, path) => {
      if (method === 'POST' && path === '/rierbux/order') {
        return { status: 200, data: { ok: true, ref: 'RB-AUTO1', total: 1390, state: 'delivered' } };
      }
      return { status: 504, data: {} };
    },
  });
  const ord = await dispatch(f.io, rbOrder.invoice);
  assert.equal(ord?.status, 'success');
  const relayCall = f.calls.find((c) => c.name === 'POST /rierbux/order');
  assert.deepEqual(relayCall?.args, { ref_id: 'VT270102CBVSFGRV', quantity: 10, username: 'ndyspleasure', max_price: 1390 });
  const fulfillCall = f.calls.find((c) => c.name === 'topup_order_fulfill');
  assert.equal(fulfillCall?.args.p_status, 'success');
  assert.equal(fulfillCall?.args.p_ref, 'RB-AUTO1');
  assert.equal(fulfillCall?.args.p_coins, 1390);
  assert.equal(f.calls.some((c) => c.kind === 'email'), true);
});

test('RierBux otomatis: cek status processing lewat GET /rierbux/order/:id dan tolak pasti jadi failed', async () => {
  const rbOrder = { ...ORDER, invoice: 'VT270102RBCHECK1', product_id: 1000000000, supplier_id: 1, target: 'ndyspleasure', cost: 1390, status: 'processing' };
  const f = fakeIO({
    select: (q) => {
      if (q.startsWith('topup_orders?invoice=eq.VT270102RBCHECK1')) return [{ supplier_id: 1, product_id: 1000000000, sancay_ref: 'RB-PEND9' }];
      if (q.startsWith('topup_suppliers?id=eq.1')) return [{ name: 'RierBux', active: true }];
      if (q.startsWith('topup_products?id=eq.1000000000')) return [{ code: 'robux:10' }];
      return [];
    },
    rpc: {
      topup_order_claim_check: () => true,
      topup_order_claim_dispatch: () => ({ ...rbOrder, status: 'paid' }),
      topup_order_fulfill: (args) => ({ ok: true, became_final: true, order: { ...rbOrder, status: args.p_status } }),
      topup_order_claim_notify: () => true,
      topup_order_apply: (args) => ({ became_final: true, order: { ...rbOrder, status: args.p_status } }),
    },
    relay: (method, path) => {
      if (method === 'GET' && path === '/rierbux/order/RB-PEND9') {
        return { status: 200, data: { ok: true, ref: 'RB-PEND9', total: 1390, state: 'delivered' } };
      }
      if (method === 'POST' && path === '/rierbux/order') {
        return { status: 409, data: { ok: false, retryable: false, error_code: 'PRICE_CHANGED', message: 'Harga naik' } };
      }
      return { status: 504, data: {} };
    },
  });
  const updated = await refresh(f.io, rbOrder.invoice);
  assert.equal(updated?.status, 'success');
  assert.equal(f.calls.some((c) => c.name === 'GET /rierbux/order/RB-PEND9'), true);

  const failed = await dispatch(f.io, rbOrder.invoice);
  assert.equal(failed?.status, 'failed');
});



test('RierBux: terkirim yang menunggu izin orang tua langsung berhasil dan batas waktunya tercatat', async () => {
  const rbOrder = { ...ORDER, invoice: 'VT270102RBORTU01', product_id: 1000000000, supplier_id: 1, target: 'contoh_1', cost: 1390, status: 'paid' };
  const f = fakeIO({
    select: (q) => {
      if (q.startsWith('topup_orders?invoice=eq.VT270102RBORTU01')) return [{ supplier_id: 1, product_id: 1000000000 }];
      if (q.startsWith('topup_suppliers?id=eq.1')) return [{ name: 'RierBux', active: true }];
      if (q.startsWith('topup_products?id=eq.1000000000')) return [{ code: 'robux:10' }];
      return [];
    },
    rpc: {
      topup_order_claim_dispatch: () => rbOrder,
      topup_order_claim_notify: () => false,
      topup_order_fulfill: (args) => ({ ok: true, became_final: true, order: { ...rbOrder, status: args.p_status } }),
    },
    relay: () => ({ status: 200, data: { ok: true, ref: 'RB-ORTU1', total: 1390, state: 'pending', parent_approval_deadline: '2027-01-09T08:15:00.000Z' } }),
  });
  const ord = await dispatch(f.io, rbOrder.invoice);
  assert.equal(ord?.status, 'success');
  const call = f.calls.find((c) => c.name === 'topup_order_fulfill');
  assert.match(String(call?.args.p_message), /persetujuan orang tua sampai 2027-01-09T08:15:00\.000Z/);
});

test('RierBux gagal: pembeli mendapat pesan umum, alasan asli hanya di catatan admin', async () => {
  const rbOrder = { ...ORDER, invoice: 'VT270102RBGAGAL1', product_id: 1000000000, supplier_id: 1, target: 'contoh_1', cost: 1390, status: 'paid' };
  for (const relay of [
    { status: 200, data: { ok: true, ref: 'RB-GAGAL1', state: 'canceled', failure_reason: 'RierCoins dikembalikan, stok kami habis' } },
    { status: 409, data: { ok: false, retryable: false, error_code: 'PARENT_APPROVAL_REQUIRED', message: 'Kirim parentApprovalAcknowledged' } },
  ]) {
    const f = fakeIO({
      select: (q) => {
        if (q.startsWith('topup_orders?invoice=eq.VT270102RBGAGAL1')) return [{ supplier_id: 1, product_id: 1000000000 }];
        if (q.startsWith('topup_suppliers?id=eq.1')) return [{ name: 'RierBux', active: true }];
        if (q.startsWith('topup_products?id=eq.1000000000')) return [{ code: 'robux:10' }];
        return [];
      },
      rpc: {
        topup_order_claim_dispatch: () => rbOrder,
        topup_order_claim_notify: () => false,
        topup_order_apply: (args) => ({ became_final: true, order: { ...rbOrder, status: args.p_status } }),
      },
      relay: () => relay,
    });
    const ord = await dispatch(f.io, rbOrder.invoice);
    assert.equal(ord?.status, 'failed');
    const call = f.calls.find((c) => c.name === 'topup_order_apply');
    assert.doesNotMatch(String(call?.args.p_public), /rierbux|riercoin|parentApproval|stok kami/i);
    assert.match(String(call?.args.p_message), /RierCoins|PARENT_APPROVAL_REQUIRED/);
    assert.equal(f.calls.some((c) => c.name === 'topup_order_fulfill'), false);
  }
});
