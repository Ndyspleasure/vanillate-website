// Tes alur layanan Top Up (supabase/functions/_shared/topup/service.ts) dengan io palsu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkout, dispatch, inquiryErrorMessage, handlePaid, refresh, syncGame, type IO } from '../supabase/functions/_shared/topup/service.ts';

type Call = { kind: string; name: string; args?: any };

function fakeIO(o: {
  rpc?: Record<string, (args: any) => any>;
  relay?: (method: string, path: string, body?: any) => { status: number; data: any };
  duitku?: (path: string, body: any) => any;
  select?: (q: string) => any[];
}) {
  const calls: Call[] = [];
  const io: IO = {
    env: {
      supabaseUrl: 'https://x.supabase.co', serviceKey: 'svc', relayUrl: 'https://relay', relaySecret: 's'.repeat(40),
      duitkuMerchant: 'D0001', duitkuKey: 'KEY', duitkuSandbox: true, siteUrl: 'https://vanillate.id',
      callbackUrl: 'https://cb', discordWebhook: 'https://discord', resendKey: '', mailFrom: '',
    },
    async rpc(name, args) { calls.push({ kind: 'rpc', name, args }); return o.rpc?.[name]?.(args) ?? null; },
    async select(q) { calls.push({ kind: 'select', name: q }); return o.select?.(q) ?? []; },
    async relay(method, path, body) { calls.push({ kind: 'relay', name: `${method} ${path}`, args: body }); return o.relay?.(method, path, body) ?? { status: 504, data: {} }; },
    async duitku(path, body) { calls.push({ kind: 'duitku', name: path, args: body }); return o.duitku?.(path, body) ?? {}; },
    async discord(p) { calls.push({ kind: 'discord', name: 'post', args: p }); },
    async email(to) { calls.push({ kind: 'email', name: to }); },
  };
  return { io, calls };
}

const INPUT = { product_id: 3312, target: '123', zone: '22', email: 'a@b.id', wa: null, method: 'SP', voucher: null, nickname: null };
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
  const r = await checkout(io, { invoice: 'VT261213AAAAAAAA', lookupKey: 'k', userId: null, input: { ...INPUT, method: 'BC' } });
  assert.equal(r.ok, false);
  assert.match((r as any).error, /minimal Rp10\.000/);
  assert.ok(!calls.some((c) => c.name === '/v2/inquiry'));
});
