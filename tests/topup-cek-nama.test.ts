import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasilNama } from '../src/lib/topup/cek-nama-hasil.ts';
import { cocokkan, perKode, uraiNama, type GameNama, type KodeNama } from '../src/lib/topup/cek-nama.ts';

const T = [{ name: 'target' }], TZ = [{ name: 'target' }, { name: 'zone' }];
const g = (name: string, fields: any = T, x: Partial<GameNama> = {}): GameNama => ({ slug: name.toLowerCase().replace(/\W+/g, '-'), name, fields, ...x });
const k = (code: string, label: string, zone_required = false, type = 'game'): KodeNama => ({ code, label, zone_required, type });

test('uraiNama memisahkan region dari nama', () => {
  const kasus: [string, string, string | null][] = [
    ['Magic Chess: Go Go (ID)', 'magic chess', 'ID'], ['Magic Chess Go Go (Global)', 'magic chess', 'GLOBAL'],
    ['Mobile Legends: Bang Bang', 'mobile legends', null], ['Mobile legends Russia', 'mobile legends', 'RU'],
    ['Free Fire - Direct Topup Vietnam', 'free fire', 'VN'], ['Garena Free Fire (MY/SG)', 'free fire', 'MY'],
    ['Free Fire LATAM', 'free fire', 'LATAM'], ['Free Fire BR', 'free fire', 'BR'], ['Free Fire Max', 'free fire max', null],
    ['League of Legends: Wild Rift (MY )', 'wild rift', 'MY'], ['Honkai Impact 3rd (TH)', 'honkai impact 3', 'TH'],
    ['EAFC Mobile (ID)', 'fc mobile', 'ID'], ['TFT Mobile (MY)', 'teamfight tactics', 'MY'], ['Call of Duty®: Mobile (IN)', 'call of duty mobile', 'IN'],
  ];
  for (const [n, kunci, region] of kasus) assert.deepEqual(uraiNama(n), { kunci, region }, n);
});

test('nama dan region sama atau kode umum: yakin', () => {
  const r = cocokkan([g('Magic Chess: Go Go (ID)', TZ), g('Mobile Legends (ID)', TZ), g('Garena Free Fire (BR)')],
    [k('magic-chess-go-go', 'Magic Chess Go Go', true), k('mobile-legends', 'Mobile Legends', true), k('free-fire', 'Free Fire'), k('free-fire-br', 'Free Fire')]);
  assert.deepEqual(r.usulan.map((u) => [u.code, u.yakin]), [['magic-chess-go-go', true], ['mobile-legends', true], ['free-fire-br', true]]);
});

test('satu kode umum berlaku untuk semua region', () => {
  const game = [g('Free Fire (Taiwan)'), g('Free Fire Brazil'), g('Free Fire (ID)'), g('Free Fire Global')];
  for (const kode of [k('free-fire', 'Free Fire'), k('free-fire-global', 'Free Fire Global')]) {
    assert.deepEqual(cocokkan(game, [kode]).usulan.map((u) => [u.code, u.yakin]), game.map(() => [kode.code, true]));
  }
});

test('ragu tidak dicentang, region lain tidak pernah diusulkan', () => {
  const r = cocokkan([g('Free Fire (Taiwan)'), g('Free Fire (ID)')], [k('free-fire', 'Free Fire'), k('free-fire-br', 'Free Fire Brazil')]);
  assert.deepEqual(r.usulan.map((u) => [u.code, u.yakin]), [['free-fire', false], ['free-fire', false]]);
  assert.equal(r.usulan[0].yakin, false);
  assert.match(r.usulan[0].alasan, /region/);
  const lain = cocokkan([g('Free Fire (Taiwan)')], [k('free-fire-br', 'Free Fire Brazil')]);
  assert.deepEqual([lain.usulan.length, lain.tanpa[0].alasan], [0, 'hanya ada kode untuk region lain']);
  assert.equal(cocokkan([g('Free Fire (ID)')], [k('ff-a', 'Free Fire'), k('ff-b', 'Garena Free Fire')]).usulan[0].yakin, false);
  assert.equal(cocokkan([g('Genshin Impact (Global)', TZ)], [k('genshin-impact', 'Genshin Impact', false)]).usulan[0].yakin, false);
});

test('nama yang hanya mirip, e-wallet, zone kurang, dan yang sudah diatur dilewati', () => {
  const kode = [k('free-fire', 'Free Fire'), k('league-of-legends', 'League of Legends'), k('dana', 'DANA', false, 'ewallet'), k('mobile-legends', 'Mobile Legends', true), k('kode_salah', 'Hago')];
  const r = cocokkan([g('Free Fire Max'), g('League of Legends: Wild Rift (ID)'), g('DANA'), g('Mobile Legends (ID)', T), g('Hago (ID)'),
    g('Free Fire (ID)', T, { nickname_code: 'lama' }), g('Gift Card', [])], kode);
  assert.equal(r.usulan.length, 0);
  assert.equal(r.tanpa.length, 5);
  assert.equal(r.sudah, 1);
});

test('nama grup dan label varian ikut dipakai; satu update per kode', () => {
  const r = cocokkan([{ slug: 'a', name: 'FREE FIRE', group_name: 'Free Fire', variant_label: 'Indonesia', fields: T }, { slug: 'b', name: 'Undawn (JP)', group_name: 'Garena Undawn', variant_label: 'Jepang', fields: TZ }],
    [k('free-fire', 'Garena Free Fire'), k('undawn-jp', 'Undawn', true)]);
  assert.deepEqual(r.usulan.map((u) => [u.slug, u.code, u.yakin]), [['a', 'free-fire', true], ['b', 'undawn-jp', true]]);
  assert.deepEqual(perKode([{ slug: 'a', code: 'x' }, { slug: 'b', code: 'x' }, { slug: 'c', code: 'y' }]), [['x', ['a', 'b']], ['y', ['c']]]);
});

test('hasilNama membedakan ID salah dengan layanan yang mati', () => {
  // Teks asli dari Edge Function: bila diubah di sana, tes ini mengingatkan.
  const fn = readFileSync(new URL('../supabase/functions/topup/index.ts', import.meta.url), 'utf8');
  const MATI = 'Cek nama akun sedang tidak tersedia. Kamu tetap bisa lanjut.', SALAH = 'Akun tidak ditemukan. Periksa ID dan server.';
  assert.ok(fn.includes(MATI) && fn.includes(SALAH));
  assert.deepEqual([hasilNama({ found: true, nickname: 'A' }).nada, hasilNama({ found: false, message: SALAH }).nada, hasilNama({ found: false, message: MATI }).nada,
    hasilNama(undefined, 'Terlalu sering.').nada, hasilNama({}).nada], ['ada', 'tidak', 'info', 'info', 'info']);
  assert.equal(hasilNama({ found: true, nickname: 'A' }).judul, 'A');
});
