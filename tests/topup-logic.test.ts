// Tes logika murni Top Up (supabase/functions/_shared/topup/logic.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { duitkuMethodMinimum,
  duitkuCallbackSignature, duitkuDatetime, duitkuInquirySignature, duitkuMethodsSignature, duitkuStatusSignature,
  categoryOf, gameRow, packOf, sameCategory, sancaySearchPath, searchGames, searchOptions, INVOICE_RE, md5, newInvoice, newLookupKey, normalizeWa, parseCheckout, parseDuitkuCallback,
  previewGame, productRows, publicOrder, relayHeaders, relaySigningString, sellPrice, verifyDuitkuCallback, voucherDiscount, voucherInfo,
  type Voucher,
} from '../supabase/functions/_shared/topup/logic.ts';

test('md5 sama dengan node:crypto (ASCII, UTF-8, panjang batas blok)', () => {
  for (const s of ['', 'a', 'abc', 'D0001VT261213ABCDEFGH21700kunci', 'é💳 top up', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000)]) {
    assert.equal(md5(s), createHash('md5').update(s, 'utf8').digest('hex'), JSON.stringify(s.slice(0, 10)));
  }
});

test('tanda tangan Duitku sesuai rumus dokumentasi (HMAC-SHA256)', async () => {
  const h = (s: string) => createHmac('sha256', 'KEY').update(s).digest('hex');
  assert.equal(await duitkuInquirySignature('D0001', 'VT261213AAAAAAAA', 21700, 'KEY'), h('D0001VT261213AAAAAAAA21700'));
  assert.equal(await duitkuCallbackSignature('D0001', '21700', 'VT261213AAAAAAAA', 'KEY'), h('D000121700VT261213AAAAAAAA'));
  assert.equal(await duitkuStatusSignature('D0001', 'VT261213AAAAAAAA', 'KEY'), h('D0001VT261213AAAAAAAA'));
  assert.equal(await duitkuMethodsSignature('D0001', 10000, '2026-12-13 10:00:00', 'KEY'), h('D0001100002026-12-13 10:00:00'));
  assert.equal(duitkuDatetime(new Date('2026-12-13T03:00:00Z')), '2026-12-13 10:00:00');
});

test('callback Duitku: HMAC V1, V2, dan MD5 lama diterima, dipalsukan ditolak', async () => {
  const base = { merchantCode: 'D0001', amount: '21700', merchantOrderId: 'VT261213AAAAAAAA', resultCode: '00', reference: 'DS1', paymentCode: 'NQ', publisherOrderId: 'PUB1' };
  const mk = (signature: string) => parseDuitkuCallback(new URLSearchParams({ ...base, signature }).toString())!;
  const hm = (s: string) => createHmac('sha256', 'KEY').update(s).digest('hex');
  const v1 = mk(hm('D000121700VT261213AAAAAAAA'));
  const v2 = mk(hm('D000121700VT261213AAAAAAAADS1NQ00PUB1'));
  const legacy = mk(createHash('md5').update('D000121700VT261213AAAAAAAAKEY').digest('hex'));
  for (const cb of [v1, v2, legacy]) assert.ok(await verifyDuitkuCallback(cb, 'D0001', 'KEY'));
  assert.ok(!await verifyDuitkuCallback({ ...v1, amount: '1' }, 'D0001', 'KEY'), 'nominal diubah');
  assert.ok(!await verifyDuitkuCallback({ ...v2, resultCode: '01' }, 'D0001', 'KEY'), 'V2: status diubah');
  assert.ok(!await verifyDuitkuCallback(v1, 'D0002', 'KEY'), 'merchant lain');
  assert.ok(!await verifyDuitkuCallback(v1, 'D0001', ''), 'tanpa kunci');
  assert.ok(!await verifyDuitkuCallback(v1, 'D0001', 'KUNCI_LAIN'), 'kunci lain');
  assert.equal(parseDuitkuCallback('merchantCode=D0001'), null);
});

test('tanda tangan relay cocok dengan rumus relay di repo bot (topup/relay/core.js)', async () => {
  const body = '{"ref_id":"VT261213AAAAAAAA"}';
  const n = 'abcdef0123456789abcdef01';
  assert.equal(relaySigningString(100, n, 'post', '/v1/order', body), `100\n${n}\nPOST\n/v1/order\n${body}`);
  const h = await relayHeaders('s'.repeat(40), 'POST', '/v1/order', body, 100, n);
  assert.equal(h['x-relay-ts'], '100');
  assert.equal(h['x-relay-nonce'], n);
  assert.equal(h['x-relay-sig'], createHmac('sha256', 's'.repeat(40)).update(`100\n${n}\nPOST\n/v1/order\n${body}`).digest('hex'));
  // Nonce bawaan acak dan lolos pola relay (/^[A-Za-z0-9_-]{16,64}$/).
  const a = await relayHeaders('s'.repeat(40), 'GET', '/v1/balance', '', 100);
  const b = await relayHeaders('s'.repeat(40), 'GET', '/v1/balance', '', 100);
  assert.match(a['x-relay-nonce'], /^[A-Za-z0-9_-]{16,64}$/);
  assert.notEqual(a['x-relay-sig'], b['x-relay-sig']);
});

test('harga jual: markup, pembulatan ke atas, tidak di bawah modal', () => {
  assert.equal(sellPrice(21500, { pct: 5, flat: 0, roundTo: 100 }), 22600);
  assert.equal(sellPrice(21500, { pct: 0, flat: 250, roundTo: 500 }), 22000);
  assert.equal(sellPrice(21500, { pct: 0, flat: 0, roundTo: 1000 }), 22000);
  assert.equal(sellPrice(999, { pct: -50, flat: -10, roundTo: 1 }), 999);
});

const V = (o: Partial<Voucher>): Voucher => ({ code: 'X', kind: 'percent', value: 10, max_discount: null, min_amount: 0, quota: null, used: 0, game_slug: null, active: true, starts_at: null, ends_at: null, ...o });

test('voucher: persen, batas, kuota, game, masa berlaku, tidak di bawah modal', () => {
  assert.deepEqual(voucherDiscount(V({}), 20000, 10000, 'ml'), { ok: true, discount: 2000 });
  assert.deepEqual(voucherDiscount(V({ max_discount: 500 }), 20000, 10000, 'ml'), { ok: true, discount: 500 });
  assert.deepEqual(voucherDiscount(V({ kind: 'flat', value: 5000 }), 20000, 18000, 'ml'), { ok: true, discount: 2000 });
  assert.equal(voucherDiscount(V({ quota: 1, used: 1 }), 20000, 10000, 'ml').ok, false);
  assert.equal(voucherDiscount(V({ game_slug: 'ff' }), 20000, 10000, 'ml').ok, false);
  assert.equal(voucherDiscount(V({ ends_at: '2020-01-01T00:00:00Z' }), 20000, 10000, 'ml').ok, false);
  assert.equal(voucherDiscount(V({ min_amount: 50000 }), 20000, 10000, 'ml').ok, false);
  assert.equal(voucherDiscount(V({}), 20000, 20000, 'ml').ok, false);
  assert.equal(voucherDiscount(null, 20000, 10000, 'ml').ok, false);
});

test('detail voucher: manfaat, syarat, deskripsi dipangkas, tanpa tanda pisah', () => {
  const a = voucherInfo(V({ max_discount: 5000, min_amount: 20000, game_slug: 'ml', per_user_limit: 1, ends_at: '2026-12-31T16:59:00Z', description: '  Promo akhir tahun.  ' }), 'Mobile Legends');
  assert.equal(a.benefit, 'Potongan 10%, maksimal Rp5.000');
  assert.equal(a.description, 'Promo akhir tahun.');
  assert.ok(a.terms.includes('Minimal pembelian Rp20.000.'));
  assert.ok(a.terms.includes('Hanya untuk Mobile Legends.'));
  assert.ok(a.terms.includes('Bisa dipakai 1 kali per pembeli.'));
  assert.ok(a.terms.some((t) => t.startsWith('Berlaku sampai') && t.includes('2026') && t.endsWith('WIB.')));
  const b = voucherInfo(V({ kind: 'flat', value: 2000, description: '' }));
  assert.equal(b.benefit, 'Potongan Rp2.000');
  // Voucher nominal dengan batas: yang tampil sama dengan yang dipotong checkout.
  assert.equal(voucherInfo(V({ kind: 'flat', value: 10000, max_discount: 2000 })).benefit, 'Potongan Rp2.000');
  assert.equal(b.description, null);
  assert.ok(b.terms.includes('Berlaku untuk semua game.'));
  assert.equal(voucherInfo(V({ description: 'x'.repeat(400) })).description!.length, 300);
  for (const t of [a.benefit, ...a.terms, b.benefit, ...b.terms]) assert.doesNotMatch(t, /—|–| - /);
});

test('invoice & kunci: format tetap, cocok dengan pola ref_id relay', () => {
  const inv = newInvoice(new Date('2026-12-13T20:00:00Z'));
  assert.match(inv, INVOICE_RE);
  assert.ok(inv.startsWith('VT261214'), 'tanggal WIB');
  assert.match(inv, /^VT[A-Z0-9-]{6,40}$/);
  assert.equal(newLookupKey().length, 24);
  assert.notEqual(newLookupKey(), newLookupKey());
});

test('validasi checkout', () => {
  const base = { product_id: 3312, target: '12345678', zone: '2201', email: 'Pembeli@Contoh.id', wa: '0812-3456-7890', method: 'sp' };
  const ok = parseCheckout(base);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.input.wa, '6281234567890');
    assert.equal(ok.input.method, 'SP');
    assert.equal(ok.input.email, 'pembeli@contoh.id');
    assert.equal(ok.input.expect_price, null);
  }
  const harga = parseCheckout({ ...base, expect_price: 22000 });
  assert.ok(harga.ok && harga.input.expect_price === 22000, 'harga yang dilihat pembeli diteruskan');
  for (const salah of ['abc', -1, 1.5, 1e12, null]) {
    const r = parseCheckout({ ...base, expect_price: salah });
    assert.ok(r.ok && r.input.expect_price === null, `expect_price tidak valid diabaikan: ${salah}`);
  }
  assert.equal(parseCheckout({ ...base, wa: '', email: '' }).ok, false, 'kontak wajib');
  assert.equal(parseCheckout({ ...base, email: '', wa: '081234567890' }).ok, false, 'email wajib walau WA diisi');
  assert.equal(parseCheckout({ ...base, method: '' }).ok, false, 'metode wajib tanpa saldo');
  const pakaiSaldo = parseCheckout({ ...base, method: '', use_credit: true });
  assert.ok(pakaiSaldo.ok && pakaiSaldo.input.use_credit, 'saldo boleh tanpa metode');
  assert.equal(parseCheckout({ ...base, use_credit: 'true' }).ok && (parseCheckout({ ...base, use_credit: 'true' }) as any).input.use_credit, false, 'use_credit hanya boolean true');
  assert.equal(parseCheckout({ ...base, target: '<script>' }).ok, false);
  assert.equal(parseCheckout({ ...base, product_id: 'x' }).ok, false);
  assert.equal(parseCheckout({ ...base, voucher: 'a b' }).ok, false);
  assert.equal(normalizeWa('+62 812 3456 789'), '628123456789');
  assert.equal(normalizeWa('12345'), null);
});

test('order publik tidak membocorkan modal, kunci, kontak, atau catatan internal', () => {
  const o = publicOrder({ invoice: 'VT261213AAAAAAAA', status: 'success', cost: 1, cost_actual: 1, lookup_key: 'k', contact_email: 'a@b.c', contact_wa: '62', message: 'internal', sn: 'SN1', pay_url: 'https://p', total: 5 });
  const s = JSON.stringify(o);
  for (const bocor of ['lookup_key', '"cost', 'contact_', 'internal']) assert.ok(!s.includes(bocor), bocor);
  assert.equal(o.sn, 'SN1');
  assert.equal(o.pay_url, null, 'tautan bayar disembunyikan setelah lunas');
  // Fee yang ditampilkan ke pembeli = bagian yang benar-benar ia bayar.
  assert.equal(publicOrder({ status: 'paid', price: 23000, discount: 1000, fee: 200, total: 22200 }).fee, 200);
  assert.equal(publicOrder({ status: 'paid', price: 23000, discount: 0, fee: 200, total: 23000 }).fee, 0);
  // Sebagian dibayar saldo: biaya tidak salah hitung.
  assert.equal(publicOrder({ status: 'paid', price: 23000, discount: 0, total: 13200, credit_used: 10000 }).fee, 200);
  const gagal = publicOrder({ status: 'failed', paid_at: '2026-12-14', total: 23000, contact_email: 'a@b.id', refund_choice: null });
  assert.equal(gagal.can_choose_refund, true);
  assert.equal(gagal.can_credit, true);
  assert.equal(publicOrder({ status: 'failed', paid_at: null, total: 23000 }).can_choose_refund, false, 'belum dibayar');
  assert.equal(publicOrder({ status: 'failed', paid_at: 'x', total: 23000, refund_choice: 'transfer' }).can_choose_refund, false, 'sudah memilih');
});

test('katalog Sancay → baris tabel', () => {
  const g = gameRow({ id: 12, slug: 'mobile-legends', name: 'Mobile Legends', image: 'http://x', fields: [{ name: 'target', label: 'User ID', required: true }, { name: 'evil', label: 'x' }] });
  assert.equal(g.image, null, 'hanya https');
  assert.equal(g.fields.length, 1);
  const rows = productRows('mobile-legends', [{ id: 1, name: 'A', price: 21500, stock_status: 'out' }, { id: 'x', price: 1 }], { pct: 5, flat: 0, roundTo: 100 });
  assert.deepEqual(rows.map((r) => [r.id, r.cost, r.price, r.in_stock]), [[1, 21500, 22600, false]]);
});

test('previewGame: nominal urut modal termurah, harga jual perkiraan, tanpa data lain', () => {
  const p = previewGame('free-fire', {
    game: { id: 9, name: 'Free Fire', category: 'Game', image: 'https://x/ff.png', pack: 7, secret: 'x', fields: [{ name: 'target', label: 'Player ID', required: true }] },
    products: [
      { id: 2, name: 'FF 140', denom_label: '140 Diamonds', price: 19000, stock_status: 'out', supplier: 'rahasia' },
      { id: 1, name: 'FF 70', price: 9500 },
      { id: 'x', price: 5 },
    ],
  }, { pct: 10, flat: 0, roundTo: 100 });
  assert.equal(p.game.slug, 'free-fire');
  assert.equal(p.game.pack, '7');
  assert.equal(p.game.fields[0].label, 'Player ID');
  assert.deepEqual(p.products.map((x) => [x.id, x.name, x.cost, x.price, x.in_stock]), [[1, 'FF 70', 9500, 10500, true], [2, '140 Diamonds', 19000, 20900, false]]);
  assert.ok(!JSON.stringify(p).includes('rahasia') && !JSON.stringify(p).includes('secret'));
  assert.deepEqual(previewGame('kosong', {}, { pct: 0, flat: 0, roundTo: 1 }).products, []);
});

test('packOf: hanya angka pack 1 sampai 3 digit', () => {
  assert.equal(packOf('11'), '11');
  assert.equal(packOf(null, 'Pack 1'), '1');
  assert.equal(packOf('007'), '7');
  assert.equal(packOf('all'), null);
  assert.equal(packOf('1; drop'), null);
  assert.equal(packOf(undefined, '', 'abc'), null);
  assert.equal(gameRow({ slug: 'ml', name: 'ML', pack_id: 11 }).sancay_pack, '11');
  assert.equal(gameRow({ slug: 'ml', name: 'ML' }).sancay_pack, null);
});

test('duitkuMethodMinimum: VA minimal Rp10.000, QRIS tidak dibatasi', () => {
  assert.equal(duitkuMethodMinimum('BC'), 10_000);
  assert.equal(duitkuMethodMinimum('XX', 'Bank Baru VA'), 10_000);
  assert.equal(duitkuMethodMinimum('NQ', 'Nobu QRIS'), 0);
  assert.equal(duitkuMethodMinimum('SP', 'ShopeePay QRIS'), 0);
});

test('categoryOf: teks kategori pendek tanpa simbol berbahaya', () => {
  assert.equal(categoryOf('  Mobile   Game '), 'Mobile Game');
  assert.equal(categoryOf('Voucher & Gift Card'), 'Voucher & Gift Card');
  assert.equal(categoryOf('PC/Console'), 'PC/Console');
  assert.equal(categoryOf(''), null);
  assert.equal(categoryOf('x'.repeat(41)), null);
  assert.equal(categoryOf('game"><script>'), null);
  assert.equal(categoryOf('a;drop'), null);
  assert.ok(sameCategory('Mobile  Game', 'mobile game'));
  assert.ok(!sameCategory('', ''));
  assert.ok(!sameCategory('Mobile', 'PC'));
});

test('searchOptions + sancaySearchPath: q, page, pack, kategori', () => {
  const o = searchOptions({ q: ' mobile legends ', page: 3, pack: 'Pack 11', category: 'Mobile Game' });
  assert.deepEqual(o, { q: 'mobile legends', page: 3, pack: '11', category: 'Mobile Game', localCategory: false, allPacks: false });
  assert.equal(sancaySearchPath(o), '/products?q=mobile+legends&page=3&pack=11&category=Mobile+Game');
  assert.equal(sancaySearchPath(o, false), '/products?q=mobile+legends&page=3&pack=11');
  const local = searchOptions({ category: 'Mobile Game', category_mode: 'local' });
  assert.equal(local.localCategory, true);
  assert.equal(sancaySearchPath(local), '/products');
  assert.equal(sancaySearchPath(searchOptions({})), '/products');
  assert.equal(searchOptions({ page: 1.5 }).page, 1);
  assert.equal(searchOptions({ page: -2 }).page, 1);
  assert.equal(searchOptions({ category: 'x<y' }).category, null);
  assert.equal(searchOptions({ q: 'x'.repeat(80) }).q.length, 60);
});

test('searchGames: hanya kolom ringkas, pack dari respons atau saringan', () => {
  const games = searchGames({ games: [
    { slug: 'ml', name: 'ML', category: 'Mobile', image: 'i', from_price: 1000, denom_count: 5, pack_id: 11, secret: 'x' },
    { slug: 'ff', name: 'FF' },
  ] }, '3');
  assert.equal(games[0].pack, '11');
  assert.equal(games[1].pack, '3');
  assert.ok(!('secret' in games[0]));
  assert.deepEqual(searchGames(null, null), []);
});

test('searchOptions pack all: pencarian lintas semua pack Sancay', () => {
  assert.equal(sancaySearchPath(searchOptions({ q: 'ml', pack: 'all' })), '/products?q=ml&pack=all');
  assert.equal(sancaySearchPath(searchOptions({ q: 'ml', pack: '7' })), '/products?q=ml&pack=7');
  assert.equal(sancaySearchPath(searchOptions({ q: 'ml', pack: 'semua' })), '/products?q=ml');
});

test('productRows memakai nama produk bila denom_label Sancay kosong', () => {
  const [r] = productRows('dana-gede', [{ id: 9, name: 'SALDO DANA DENOM GEDE 1.500.000', denom_label: '', price: 1500000 }],
    { pct: 0, flat: 0, roundTo: 100 }, 'DANA DENOM GEDE');
  assert.notEqual(r.match_key, 'text:');
  assert.equal(r.match_ok, true);
  assert.equal(r.denom_label, null);
});

test('publicOrder: batas persetujuan orang tua hanya untuk pesanan berhasil yang ditandai menunggu', () => {
  const pesan = 'Terkirim lewat RierBux, menunggu persetujuan orang tua sampai 2027-01-09T08:15:00.000Z';
  assert.equal(publicOrder({ status: 'success', message: pesan }).parent_approval_until, '2027-01-09T08:15:00.000Z');
  assert.equal(publicOrder({ status: 'success', message: 'Terkirim otomatis lewat RierBux.' }).parent_approval_until, null);
  assert.equal(publicOrder({ status: 'failed', message: pesan }).parent_approval_until, null);
});

test('publicOrder: nama dan kode supplier tidak pernah sampai ke pembeli', () => {
  for (const nama of ['RierBux', 'RierCoins', 'Sancay', 'Eragim', 'GameMarket', 'VCGamers']) {
    const o = publicOrder({ status: 'failed', public_message: `Ditolak ${nama}: stok habis` });
    assert.doesNotMatch(String(o.message), new RegExp(nama, 'i'));
    assert.match(String(o.message), /gagal diproses/i);
  }
  assert.equal(publicOrder({ status: 'failed', public_message: 'ID akun salah.' }).message, 'ID akun salah.');
  assert.equal(publicOrder({ status: 'success', sn: 'RB-AUTO1' }).sn, null);
  assert.equal(publicOrder({ status: 'success', sn: 'SN123' }).sn, 'SN123');
});
