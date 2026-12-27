import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseManual, publicOrder } from '../supabase/functions/_shared/topup/logic.ts';
import { cancelManual, manualOrder, type IO } from '../supabase/functions/_shared/topup/service.ts';
import { finalMail } from '../supabase/functions/_shared/topup/mail.ts';
import { cocokCari } from '../src/lib/topup/groups.ts';
import { feePlatform, hargaToko, jualMinimal, peringatan, saranHarga, saringPesanan, susunPilihan, teksSalin } from '../src/lib/topup/manual.ts';

const RID = '11111111-2222-4333-8444-555555555555';
const BODY = { product_id: 3312, target: '123', zone: '22', received: 23000, expect_cost: 21500, request_id: RID };
const INV = 'VT261224AAAAAAAA';

function palsu(o: { rpc?: Record<string, (a: any) => any>; relay?: (m: string, p: string) => { status: number; data: any }; row?: any; synced?: string }) {
  const calls: string[] = [];
  const args: Record<string, any> = {};
  const io = {
    env: { siteUrl: 'https://s' },
    async rpc(n: string, a: any) { calls.push(n); args[n] = a; return o.rpc?.[n]?.(a) ?? null; },
    async select(q: string) {
      if (q.startsWith('topup_products')) return [{ game_slug: 'ml', synced_at: o.synced ?? new Date().toISOString() }];
      return o.row ? [o.row] : [];
    },
    async relay(m: string, p: string) { calls.push(`${m} ${p}`); return o.relay?.(m, p) ?? { status: 504, data: {} }; },
    async discord() {}, async email() { return true; },
  } as unknown as IO;
  return { io, calls, args };
}
const input = () => { const r = parseManual(BODY); assert.ok(r.ok); return r.input; };
const buat = (io: IO) => manualOrder(io, { invoice: INV, lookupKey: 'k', actor: 'u1', actorName: 'Owner', input: input() });
const saldo = { status: 200, data: { balance: 100000 } };

test('parseManual: email opsional, uang 0 sah, kosong dan minus ditolak', () => {
  const r = parseManual({ ...BODY, received: 0 });
  assert.ok(r.ok);
  assert.equal(r.input.received, 0);
  assert.equal(r.input.email, null);
  assert.equal(r.input.confirm_duplicate, false);
  for (const received of ['', null, undefined, -1, 1.5, 'abc', 100_000_001]) assert.equal(parseManual({ ...BODY, received }).ok, false, String(received));
  assert.equal(parseManual({ ...BODY, target: 'a b' }).ok, false);
  assert.equal(parseManual({ ...BODY, email: 'bukan-email' }).ok, false);
  assert.equal(parseManual({ ...BODY, request_id: 'x' }).ok, false);
});

test('fee platform: rugi setelah fee diperingatkan', () => {
  assert.match(peringatan({ cost: 3000, received: 2944, cekNama: 'cocok', fee: 156 }).join(' '), /setelah fee di bawah modal.*rugi/);
});

test('saran harga: rugi atau laba di bawah laba toko', () => {
  const platform = { fee_pct: 5, fee_flat: 0 };
  // Harga toko 21.000, modal 20.000: laba yang dikejar 1.000 setelah fee.
  const s = saranHarga({ cost: 20000, toko: 21000, jual: 21000, fee: 1050, platform });
  assert.deepEqual(s, { harga: 22200, laba: 1090 });
  assert.equal(saranHarga({ cost: 20000, toko: 21000, jual: 22200, fee: 1110, platform }), null);
  assert.deepEqual(saranHarga({ cost: 20000, toko: 21000, jual: 21000, fee: 2000, platform }), { harga: 23000, laba: 1000 });
  assert.deepEqual(saranHarga({ cost: 20000, toko: 20950, jual: 19000, fee: 0 }), { harga: 21000, laba: 1000 });
  assert.equal(saranHarga({ cost: 20000, toko: 21000, jual: 0, fee: 0, platform }), null);
});

test('cari pesanan: invoice, ID akun, atau sebagian catatan', () => {
  assert.equal(saringPesanan('  '), null);
  assert.equal(saringPesanan(' od123 '), 'invoice.eq."OD123",target.eq."od123",manual_note.ilike."*od123*"');
  // Koma, kurung, dan kutip tetap di dalam nilai, tidak menambah saringan baru.
  assert.equal(saringPesanan('a",status.eq.paid'), 'invoice.eq."A\\",STATUS.EQ.PAID",target.eq."a\\",status.eq.paid",manual_note.ilike."*a\\",status.eq.paid*"');
  assert.match(saringPesanan('5%_*')!, /ilike\."\*5\\\\%\\\\__\*"$/);
});

test('fee platform: hitungan, harga jual minimal, dan validasi', () => {
  const p = { fee_pct: 5, fee_flat: 500 };
  assert.equal(feePlatform(20000, p), 1500);
  assert.equal(feePlatform(300, p), 300);
  assert.equal(feePlatform(20000, { fee_pct: 0, fee_flat: 0 }), 0);
  for (const cost of [1, 999, 21500, 1_234_567]) for (const f of [p, { fee_pct: 0, fee_flat: 0 }, { fee_pct: 12.5, fee_flat: 0 }, { fee_pct: 90, fee_flat: 1000 }]) {
    const j = jualMinimal(cost, f);
    assert.ok(j - feePlatform(j, f) >= cost && (j === cost || j - 1 - feePlatform(j - 1, f) < cost), `${cost} ${f.fee_pct}`);
  }
  const baca = (x: object) => parseManual({ ...BODY, ...x });
  const lama = baca({ fee: 900 });
  assert.ok(lama.ok && lama.input.platform_id === null && lama.input.fee === 0);
  const vc = baca({ platform_id: 2, fee: 1150 });
  assert.ok(vc.ok && vc.input.platform_id === 2 && vc.input.fee === 1150);
  for (const x of [{ platform_id: 2 }, { platform_id: 2, fee: -1 }, { platform_id: 2, fee: 23001 }, { platform_id: 'x', fee: 1 }, { platform_id: 0, fee: 1 }]) assert.equal(baca(x).ok, false, JSON.stringify(x));
});

test('order manual: dibuat lalu langsung dikirim ke Sancay', async () => {
  const { io, calls, args } = palsu({
    rpc: {
      topup_order_create_manual: () => ({ ok: true, repeat: false, invoice: INV, game_name: 'ML', product_name: '86' }),
      topup_order_claim_dispatch: () => ({ invoice: INV, product_id: 3312, target: '123', zone: '22', cost: 21500, status: 'paid', dispatch_attempts: 1 }),
      topup_order_apply: () => ({ order: {}, became_final: false }),
    },
    relay: (m) => (m === 'GET' ? saldo : { status: 200, data: { status: true, state: 'processing' } }),
  });
  assert.deepEqual(await buat(io), { ok: true, invoice: INV, repeat: false });
  assert.equal(calls.filter((c) => c === 'POST /order').length, 1);
  assert.equal(args.topup_order_create_manual.p.vault_balance, 100000);
});

test('order manual: ulangan formulir yang sama tidak dikirim lagi', async () => {
  const { io, calls } = palsu({ rpc: { topup_order_create_manual: () => ({ ok: true, repeat: true, invoice: 'VT261224BBBBBBBB' }) }, relay: () => saldo });
  assert.deepEqual(await buat(io), { ok: true, invoice: 'VT261224BBBBBBBB', repeat: true });
  assert.equal(calls.includes('POST /order'), false);
});

test('order manual: saldo Vault atau harga tidak bisa dicek berarti order tidak dibuat', async () => {
  const mati = palsu({});
  assert.equal((await buat(mati.io)).ok, false);
  const lama = palsu({ synced: '2020-01-01T00:00:00Z', relay: (_m, p) => (p === '/balance' ? saldo : { status: 504, data: { error: 'relay_unreachable' } }) });
  assert.equal((await buat(lama.io)).ok, false);
  for (const x of [mati, lama]) assert.equal(x.calls.includes('topup_order_create_manual'), false);
});

test('order manual: kembar diteruskan ke CMS tanpa dikirim', async () => {
  const { io, calls } = palsu({ rpc: { topup_order_create_manual: () => ({ ok: false, error: 'kembar', duplicate: INV }) }, relay: () => saldo });
  assert.deepEqual(await buat(io), { ok: false, error: 'kembar', duplicate: INV });
  assert.equal(calls.includes('POST /order'), false);
});

const ROW = { status: 'paid', manual: true, last_dispatch_at: '2026-12-24T00:00:00.123456+00:00' };
const NANTI = Date.parse('2026-12-24T00:05:00Z');

test('batalkan: hanya bila Sancay sendiri menjawab pesanan tidak ada', async () => {
  const a = palsu({ row: ROW, rpc: { topup_order_cancel_manual: () => true }, relay: () => ({ status: 404, data: { status: false, message: 'Order not found.' } }) });
  assert.deepEqual(await cancelManual(a.io, INV, 'u1', NANTI), { ok: true });
  assert.equal(a.args.topup_order_cancel_manual.p_last_dispatch, ROW.last_dispatch_at);
  for (const jawab of [{ status: 504, data: { error: 'upstream_unreachable' } }, { status: 404, data: {} }, { status: 401, data: { status: false } }, { status: 200, data: { status: true, state: 'processing' } }]) {
    const b = palsu({ row: ROW, relay: () => jawab });
    assert.equal((await cancelManual(b.io, INV, 'u1', NANTI)).ok, false, String(jawab.status));
    assert.equal(b.calls.includes('topup_order_cancel_manual'), false);
  }
});

test('batalkan: pesanan toko, sudah diproses, atau baru dicoba kirim ditolak', async () => {
  for (const row of [{ ...ROW, manual: false }, { ...ROW, status: 'processing' }]) assert.equal((await cancelManual(palsu({ row }).io, INV, 'u1', NANTI)).ok, false);
  const baru = palsu({ row: ROW });
  assert.equal((await cancelManual(baru.io, INV, 'u1', Date.parse('2026-12-24T00:00:30Z'))).ok, false);
  assert.deepEqual(baru.calls, []);
});

test('pembeli tidak ditawari pilihan pengembalian dan tidak melihat catatan owner', () => {
  const o = { invoice: INV, status: 'failed', paid_at: 'x', total: 100, manual: true, manual_note: 'rahasia', manual_by_name: 'Owner', public_message: 'Hubungi admin.' };
  assert.equal(publicOrder(o).can_choose_refund, false);
  assert.equal(publicOrder({ ...o, manual: false }).can_choose_refund, true);
  assert.doesNotMatch(JSON.stringify(publicOrder(o)), /rahasia|Owner/);
  const m = finalMail(o, 'https://s', 'x');
  assert.match(m.text, /Hubungi admin/);
  assert.doesNotMatch(m.text + m.html, /jadikan saldo/);
});

test('harga toko dan peringatan ringkasan', () => {
  assert.equal(hargaToko({ cost: 100, price: 120, price_override: null }), 120);
  assert.equal(hargaToko({ cost: 100, price: 120, price_override: 90 }), 100);
  assert.deepEqual(peringatan({ cost: 100, received: 100, cekNama: 'cocok' }), []);
  assert.match(peringatan({ cost: 5000, received: 0, cekNama: 'tidak_ada' }).join(' '), /tidak mendukung cek nama.*rugi/);
});

test('pilihan game: region digabung per grup, Indonesia di depan, game lepas tetap satu', () => {
  const p = susunPilihan([
    { slug: 'ff-br', name: 'Free Fire Brazil', group_name: 'Free Fire', variant_label: 'Brasil' },
    { slug: 'ff', name: 'FREE FIRE', group_name: 'free fire ', variant_label: 'Indonesia' },
    { slug: 'aov', name: 'Arena of Valor (EU)', group_name: null, variant_label: null },
  ]);
  assert.deepEqual(p.map((g) => [g.nama, g.region.map((r) => [r.slug, r.label])]), [
    ['Arena of Valor (EU)', [['aov', 'Arena of Valor (EU)']]],
    ['Free Fire', [['ff', 'Indonesia'], ['ff-br', 'Brasil']]],
  ]);
  assert.ok(cocokCari(p[1].cari, 'ff indonesia'));
});

test('teksSalin: region lalu nominal, tanpa harga modal', () => {
  assert.equal(teksSalin({ label: 'Asia Tenggara', name: 'Haikyu!! Fly High (SEA)' }, 'Recruit Ticket x1'), 'Asia Tenggara (Haikyu!! Fly High (SEA))\n\nRecruit Ticket x1');
  assert.equal(teksSalin({ label: 'Free Fire', name: 'Free Fire' }, '5 Diamond'), 'Free Fire\n\n5 Diamond');
});
