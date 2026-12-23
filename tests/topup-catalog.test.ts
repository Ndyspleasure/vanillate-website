// Tes logika katalog besar (supabase/functions/_shared/topup/catalog.ts):
// pencocokan nominal, keluarga pack (Gabung Pack), kategori toko, peringkat
// populer, dan pemilihan sumber nominal (stok lalu modal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchKey, familyKey, sameFields, storeTags, popularRank, planFamilies, pickSources,
  type GameLite, type SourceItem,
} from '../supabase/functions/_shared/topup/catalog.ts';
import { productRows } from '../supabase/functions/_shared/topup/logic.ts';

const key = (label: string, game = '') => matchKey(label, game).key;

test('matchKey: nominal sama dari pack berbeda menghasilkan kunci sama', () => {
  const a = key('MOBILE LEGENDS 56 Diamond', 'Mobile Legends (ID)');
  const b = key('Mobile Legends (Indonesia) - 51 + 5 Diamonds', 'Mobile Legends (Indonesia)');
  const c = key('51+5 Diamonds');
  assert.equal(a, 'diamond:56');
  assert.equal(b, a);
  assert.equal(c, a);
});

test('matchKey: pemisah ribuan dan spasi dibaca sama', () => {
  for (const l of ['1.000 Diamonds', '1,000 Diamonds', '1000 Diamond', '1 000 Diamonds']) {
    assert.equal(key(l), 'diamond:1000', l);
  }
  assert.equal(key('20 000 UC'), 'uc:20000');
});

test('matchKey: produk berbeda tidak pernah dianggap sama', () => {
  // Bonus top up pertama berbeda dengan 55 Diamonds biasa.
  assert.notEqual(key('50 + 5 Diamonds (First Top-Up Bonus)'), key('55 Diamonds'));
  // Pass satuan berbeda dengan paket dua kali.
  assert.notEqual(key('Weekly Diamond Pass'), key('Weekly Diamond Pass x2'));
  // Satuan berbeda.
  assert.notEqual(key('100 Diamonds'), key('100 UC'));
  // Jumlah berbeda.
  assert.notEqual(key('Steam Wallet IDR 60.000'), key('Steam Wallet IDR 120.000'));
  // Keterangan region di nominal tetap dipisah.
  assert.notEqual(key('100 Diamonds (Brazil)'), key('100 Diamonds'));
});

test('matchKey: nama tanpa angka dicocokkan utuh dan tetap yakin', () => {
  const m = matchKey('Blessing of the Welkin Moon', 'Genshin Impact');
  assert.equal(m.key, 'text:blessing of the welkin moon');
  assert.equal(m.confident, true);
  assert.equal(key('Twilight Pass'), key('TWILIGHT PASS'));
});

test('matchKey: nama dengan angka yang tidak terbaca ditandai perlu ditinjau', () => {
  const m = matchKey('Recruit Ticket * 5 ?? x', '');
  if (m.key.startsWith('text:')) assert.equal(m.confident, false);
});

test('familyKey: region singkat dan panjang disamakan, kode pack diabaikan', () => {
  assert.equal(familyKey('Mobile Legends (ID)'), 'mobile legends (indonesia)');
  assert.equal(familyKey('Mobile Legends (Indonesia)'), 'mobile legends (indonesia)');
  assert.equal(familyKey('MOBILE LEGENDS pack 16'), 'mobile legends');
  assert.notEqual(familyKey('Mobile Legends (Q)'), familyKey('Mobile Legends'));
  assert.notEqual(familyKey('Mobile Legends (PH)'), familyKey('Mobile Legends (ID)'));
});

test('sameFields: tanda wajib target dan zone harus sama', () => {
  const tz = [{ name: 'target', required: true }, { name: 'zone', required: true }];
  const t = [{ name: 'target', required: true }];
  assert.equal(sameFields(tz, [...tz].reverse()), true);
  assert.equal(sameFields(tz, t), false);
  assert.equal(sameFields(t, [{ name: 'target', required: false }]), false);
});

test('storeTags dan popularRank', () => {
  assert.deepEqual(storeTags('Steam Wallet IDR', 'Layanan Lainnya', 10), ['voucher']);
  assert.deepEqual(storeTags('PlayStation Network', 'Layanan Lainnya', 10), ['konsol']);
  assert.ok(storeTags('Genshin Impact', 'Game', 10).includes('rpg'));
  assert.ok(storeTags('Valorant', 'Game', 10).includes('pc'));
  assert.equal(popularRank('Mobile Legends: Bang Bang'), 1);
  assert.equal(popularRank('Mobile Legends (Indonesia)'), 1);
  assert.equal(popularRank('Garena Free Fire (ID)'), 2);
  // Judul lain yang kebetulan berawalan sama tidak ikut populer.
  assert.equal(popularRank('Mobile Legends: Adventure'), null);
});

const FIELDS = [{ name: 'target', required: true }, { name: 'zone', required: true }];
const gl = (x: Partial<GameLite> & { slug: string; name: string }): GameLite => ({ fields: FIELDS, active: false, product_count: 0, ...x });

test('planFamilies: induk dipilih tetap, anggota sah digabung, sisanya dijelaskan', () => {
  const plans = planFamilies([
    gl({ slug: 'mobile-legends-pack16', name: 'Mobile Legends (ID)', product_count: 422 }),
    gl({ slug: 'mobile-legends-id-1', name: 'Mobile Legends (Indonesia)', product_count: 30 }),
    gl({ slug: 'mobile-legends-id-7', name: 'MOBILE LEGENDS (ID)', product_count: 40, fields: [{ name: 'target', required: true }] }),
    gl({ slug: 'mobile-legends-ph', name: 'Mobile Legends (PH)', product_count: 24 }),
    gl({ slug: 'genshin', name: 'Genshin Impact' }),
  ]);
  assert.equal(plans.length, 1);
  const p = plans[0];
  assert.equal(p.root, 'mobile-legends-pack16');
  assert.deepEqual(p.members, ['mobile-legends-id-1']);
  assert.deepEqual(p.skipped, [{ slug: 'mobile-legends-id-7', reason: 'isian akun berbeda' }]);
});

test('planFamilies: induk lama dipertahankan dan Grup Game tidak disentuh', () => {
  const plans = planFamilies([
    gl({ slug: 'a', name: 'Free Fire (ID)', product_count: 5 }),
    gl({ slug: 'b', name: 'Free Fire (Indonesia)', product_count: 99, active: true, merge_into: 'a' }),
    gl({ slug: 'c', name: 'FREE FIRE (ID)', product_count: 1 }),
    gl({ slug: 'd', name: 'Free Fire (ID)', group_name: 'Free Fire' }),
  ]);
  assert.equal(plans[0].root, 'a');
  assert.deepEqual(plans[0].members.sort(), ['b', 'c']);
  assert.deepEqual(plans[0].skipped, [{ slug: 'd', reason: 'masuk Grup Game' }]);
  // Hasil sama setiap dijalankan.
  assert.deepEqual(planFamilies([
    gl({ slug: 'a', name: 'Free Fire (ID)', product_count: 5 }),
    gl({ slug: 'b', name: 'Free Fire (Indonesia)', product_count: 99, active: true, merge_into: 'a' }),
    gl({ slug: 'c', name: 'FREE FIRE (ID)', product_count: 1 }),
    gl({ slug: 'd', name: 'Free Fire (ID)', group_name: 'Free Fire' }),
  ]), plans);
});

const si = (x: Partial<SourceItem> & { id: number }): SourceItem =>
  ({ key: 'diamond:56', active: true, gone: false, in_stock: true, cost: 1000, ...x });

test('pickSources: stok dulu, lalu modal termurah, lalu id terkecil', () => {
  // Termurah tetapi habis kalah dari yang ada stok.
  let r = pickSources([si({ id: 1, cost: 900, in_stock: false }), si({ id: 2, cost: 1000 }), si({ id: 3, cost: 1100 })]);
  assert.equal(r.get(1), 2);
  assert.equal(r.get(2), null);
  assert.equal(r.get(3), 2);
  // Modal sama: id terkecil.
  r = pickSources([si({ id: 9, cost: 1000 }), si({ id: 4, cost: 1000 })]);
  assert.equal(r.get(9), 4);
  assert.equal(r.get(4), null);
  // Semua habis: tetap pilih yang termurah supaya tampil sebagai "habis" sekali.
  r = pickSources([si({ id: 5, cost: 800, in_stock: false }), si({ id: 6, cost: 700, in_stock: false })]);
  assert.equal(r.get(5), 6);
});

test('pickSources: nominal mati atau hilang dari Sancay tidak ikut bersaing', () => {
  const r = pickSources([si({ id: 1, cost: 100, active: false }), si({ id: 2, cost: 200, gone: true }), si({ id: 3, cost: 300 })]);
  assert.equal(r.get(1), null);
  assert.equal(r.get(2), null);
  assert.equal(r.get(3), null);
});

test('pickSources: kunci berbeda tidak saling menggantikan', () => {
  const r = pickSources([si({ id: 1, key: 'diamond:56', cost: 500 }), si({ id: 2, key: 'diamond:55', cost: 100 })]);
  assert.equal(r.get(1), null);
  assert.equal(r.get(2), null);
});

test('productRows menyimpan kunci cocok dan tanda yakin, ID Sancay tetap', () => {
  const rows = productRows('mobile-legends-pack16', [
    { id: 7001, code: 'ML56', name: 'MOBILE LEGENDS 56 Diamond', price: 15000, in_stock: true },
  ], { pct: 5, flat: 0, roundTo: 100 }, 'Mobile Legends (ID)');
  assert.equal(rows[0].id, 7001);
  assert.equal(rows[0].match_key, 'diamond:56');
  assert.equal(rows[0].match_ok, true);
});

test('popularRank mengenali nama Higgs Dominos di katalog Sancay', () => {
  assert.equal(popularRank('Higgs Dominos'), 11);
});

test('matchKey tidak membuang syarat atau region lain yang ditulis sesudah nama game', () => {
  const bonus = matchKey('Mobile Legends (First Top-Up Bonus) - 55 Diamonds', 'Mobile Legends');
  assert.notEqual(bonus.key, matchKey('Mobile Legends - 55 Diamonds', 'Mobile Legends').key);
  assert.equal(bonus.confident, false);
  // Region yang sama dengan nama game tetap dibuang.
  assert.equal(matchKey('Mobile Legends (Philippines) - 5 Diamonds', 'Mobile Legends (PH)').key, 'diamond:5');
  // Region lain bukan milik game ini: tidak pernah dicocokkan sebagai nominal biasa.
  assert.notEqual(matchKey('Mobile Legends (Philippines) - 5 Diamonds', 'Mobile Legends (Indonesia)').key, 'diamond:5');
  assert.equal(matchKey('Steam Wallet (US) 10 USD', 'Steam Wallet').key, 'usd:10|us');
});

test('matchKey membuang nama game yang disingkat di depan tanda pisah', () => {
  assert.equal(key('Mobile Legends - 51 + 5 Diamonds', 'Mobile Legends Global'), 'diamond:56');
  assert.equal(key('Mobile Legends - 500 + 65 Diamonds (First Top-Up Bonus)', 'Mobile Legends Global'), 'diamond:565|first top-up bonus');
  // Awalan dengan region atau syarat dalam kurung tidak dibuang lewat jalur ini.
  assert.notEqual(key('Mobile Legends (Philippines) - 5 Diamonds', 'Mobile Legends Global'), 'diamond:5');
  // Kata awalan yang bukan bagian nama game tetap ikut.
  assert.notEqual(key('Weekly Pass - 5 Diamonds', 'Mobile Legends Global'), 'diamond:5');
});

test('matchKey mengenali dua satuan tanpa menjumlahkannya', () => {
  const a = matchKey('1.980 Crystals + 360 Diamonds', 'Love and Deepspace');
  assert.equal(a.confident, true);
  assert.equal(a.key, key('1980 Crystals+360 Diamonds', 'Love and Deepspace'));
  assert.notEqual(a.key, key('1980 Crystals + 300 Diamonds', 'Love and Deepspace'));
  // Kuota "2 GB + 1 GB" tidak disamakan dengan "3 GB".
  assert.notEqual(key('2 GB + 1 GB'), key('3 GB'));
  assert.equal(key('1.000 Goldstar + 60 Extra Goldstar'), key('1000 goldstar + 60 extra goldstar'));
});

// ─── Nominal kembar di toko (pemeriksaan katalog 2026-12-23) ─────────────────

const samaSemua = (...isi: [string, string][]) => {
  const kunci = isi.map(([label, game]) => matchKey(label, game));
  for (const k of kunci) {
    assert.equal(k.key, kunci[0].key, k.label);
    assert.equal(k.confident, true, k.label);
  }
  return kunci[0].key;
};

test('matchKey: rincian bonus dalam kurung tidak membuat nominal berbeda', () => {
  assert.equal(samaSemua(
    ['MOBILE LEGENDS 42 Diamond', 'Mobile Legends (ID)'],
    ['42 Diamond ( 39 + 3 Bonus )', 'Mobile Legends (ID)'],
    ['42 Diamond ( 38 + 4 Bonus )', 'Mobile Legends (ID)'],
  ), 'diamond:42');
  assert.equal(key('Magic Chess 14 (13+1) Diamonds (Malaysia)', 'Magic Chess (Malaysia)'), 'diamond:14');
  // Rincian yang tidak cocok dengan angka di depannya tetap dianggap berbeda.
  assert.notEqual(key('100 Diamonds (50 + 5 Bonus)'), 'diamond:100');
});

test('matchKey: nama game dan wilayah milik game sendiri dibuang', () => {
  assert.equal(samaSemua(
    ['475 VP', 'Valorant (MY)'],
    ['Valorant 475 VP (Malaysia)', 'Valorant (Malaysia)'],
    ['Valorant (Malaysia) - 475 VP (Instant)', 'Valorant (Malaysia)'],
  ), 'vp:475');
  assert.equal(key('GAME FREE FIRE 5 Diamonds', 'FREE FIRE'), key('Free Fire 5 Diamond', 'FREE FIRE'));
  assert.equal(key('PUBG Mobile Global 60 UC', 'PUBG MOBILE (Global)'), key('57 + 3 Extra UC', 'PUBG Mobile (GLOBAL)'));
  assert.equal(key('Mobile Legends 24 Diamonds (Turkey)', 'Mobile Legends Turkey'), 'diamond:24');
  // Wilayah lain tetap menjadi pembeda.
  assert.notEqual(key('475 VP (Malaysia)', 'Valorant (PH)'), 'vp:475');
});

test('matchKey: voucher dengan mata uang dan nilai sama disamakan', () => {
  assert.equal(samaSemua(
    ['5 USD', 'Razer Gold Gift Card (US)'],
    ['Razer Gold United States (USD) - Razer Gold PIN (US) - USD 5', 'Razer Gold United States (USD)'],
  ), 'usd:5');
  assert.equal(samaSemua(
    ['30 MYR', 'PlayStation Gift Card (MY)'],
    ['PlayStation Network Card (MY) - RM30 PSN Card', 'PlayStation Network Card (MY)'],
    ['PSN Card RM 30 MY', 'PlayStation Network Card (MY)'],
  ), 'myr:30');
  assert.equal(key('Xbox Live Gift Card (BR) - Xbox Live Gift Card (BR) - R$5', 'Xbox Live Gift Card (BR)'), 'brl:5');
  assert.equal(key('Razer Gold Global (USD) - Razer Gold PIN (USD) - (1)', 'Razer Gold Global (USD)'), 'usd:1');
  // Mata uang atau jenis berbeda, dan label negara lain, tidak disamakan.
  assert.notEqual(key('200 USD', 'PlayStation Gift Card (SA)'), key('200 SAR', 'PlayStation Gift Card (SA)'));
  assert.notEqual(key('Nintendo Hong Kong 100 HKD', 'Nintendo eShop Gift Card (MX)'), 'hkd:100');
  assert.notEqual(key('$25 Gift Card', 'Xbox Gift Card (CA)'), key('25 CAD', 'Xbox Gift Card (CA)'));
});

test('matchKey: bonus top up pertama memuat dasar dan bonusnya', () => {
  assert.equal(samaSemua(
    ['First Top Up 50 + 50 Diamonds', 'Mobile Legends (ID)'],
    ['First Recharge Double Bonus (50 + 50)', 'Mobile Legends (ID)'],
    ['First Recharge: 100 Diamonds (50+50)', 'Mobile Legends (PH)'],
    ['100 ( 50 + 50) Diamonds - First Top Up', 'Mobile Legends (SG)'],
    ['Magic Chess 100 (50+50) Diamonds First Recharge (Malaysia)', 'Magic Chess (Malaysia)'],
  ), 'first top-up:50+50');
  assert.equal(samaSemua(
    ['50 + 5 Diamonds (First Top-Up Bonus)', 'Mobile Legends Global'],
    ['Mobile Legends First Top Up 50+5 Diamonds (Global)', 'MOBILE LEGENDS (Global)'],
  ), 'diamond:55|first top-up bonus');
  assert.notEqual(key('First Top Up 50 + 50 Diamonds'), key('100 Diamonds'));
  // Jumlah bonus tidak tertulis, atau tidak jelas dasar atau total: jangan ditebak.
  assert.equal(matchKey('First Top Up 50+Bonus Diamonds', 'Mobile Legends').confident, false);
  assert.notEqual(key('500 + 500 Diamonds (First Recharge)'), key('First Recharge 1000 (500 + 500 Bonus)'));
});

test('matchKey: ejaan paket disamakan, jenis paket tetap berbeda', () => {
  assert.equal(key('425 Wild Cores', 'League of Legends: Wild Rift (PH)'), key('League of Legends: Wild Rift (PH) - 425 Cores', 'League of Legends: Wild Rift (PH)'));
  assert.equal(key('Monochrome x300 + 30'), key('300 + 30 Monochrome'));
  assert.equal(key('Weekly Diamond Pass x2'), key('MOBILE LEGENDS Weekly Diamond Pass 2x', 'Mobile Legends (ID)'));
  assert.equal(key('1 Week Tinder Plus', 'Tinder Gift Card (BR)'), key('Tinder Voucher (BR) - Tinder Plus 1 Week', 'Tinder Voucher (BR)'));
  const beda = ['1 Week Tinder Plus', '1 Week Tinder Gold', '1 Month Tinder Plus', '1 Week Tinder Platinum'].map((l) => key(l, 'Tinder Gift Card (BR)'));
  assert.equal(new Set(beda).size, 4);
  assert.notEqual(key('65 B-Chips'), key('65 Crystals'));
  assert.notEqual(key('60 Gold'), key('60 Ult Tokens'));
});
