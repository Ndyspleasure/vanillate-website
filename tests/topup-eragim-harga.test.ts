import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bisaDiputus, gabungHarga, halanganSancay, keadaanHarga, ketProduk, labelPack, pilihCadangan, selisihPersen, labelUsulan, urutProduk, urutUsulan, type StatusHarga, type Usulan } from '../src/lib/topup/eragim-harga.ts';

const s = (isi: Partial<StatusHarga> = {}): StatusHarga => ({ mode: 'setuju', siap: true, kurang: [], hidupPada: 1e12, biaya: 0.03, selesai: 0, minSelesai: 1, henti: null, pindaiGagal: null, pindaiPada: 1, total: 400, kembar: [], tidakAda: [], riwayat: [], tunggu: [], produk: [], ...isi });
const u = (isi: Partial<Usulan> = {}): Usulan => ({ nama: 'A', target: 2300, harga: 2000, modalLama: 1575, modal: 1775, rugi: false, alasan: '', perlu: true, sejak: 1, keputusan: null, gagal: false, ...isi });

test('keadaan harga: yang menghalangi selalu dijelaskan', () => {
  assert.deepEqual(keadaanHarga(s(), 1e12), { teks: '0 dari 400 produk toko dijaga harganya.', siap: true });
  for (const [isi, teks, siap] of [
    [{ siap: false }, /Restart bot Eragim/, false], [{ kurang: ['RIERBUX_API_KEY'] }, /RIERBUX_API_KEY/, false], [{ henti: 'Harga salah.' }, /berhenti\. Harga salah\./, true],
    [{ hidupPada: 1 }, /15 menit/, true], [{ mode: 'mati' }, /mati/, true], [{ pindaiGagal: 'Timeout' }, /Timeout/, true], [{ pindaiPada: null }, /mencatat/, true],
  ] as [Partial<StatusHarga>, RegExp, boolean][]) { const k = keadaanHarga(s(isi), 1e12); assert.match(k.teks, teks); assert.equal(k.siap, siap); }
});

test('usulan: hanya yang menunggu owner yang bisa diputus', () => {
  assert.deepEqual([u(), u({ perlu: false }), u({ keputusan: 'tolak' }), u({ keputusan: 'setuju' }), u({ gagal: true })].map(bisaDiputus), [true, false, false, false, false]);
  assert.match(labelUsulan(u({ rugi: true })), /rugi/); assert.match(labelUsulan(u({ perlu: false })), /giliran/); assert.match(labelUsulan(u({ gagal: true })), /Gagal/);
  assert.deepEqual(urutUsulan([u({ nama: 'C', perlu: false }), u({ nama: 'B' }), u({ nama: 'Z', rugi: true })]).map((x) => x.nama), ['Z', 'B', 'C']);
});

test('produk diurutkan dari untung terkecil, dan jawaban ringkas memakai daftar lama', () => {
  const p = [{ nama: 'A', harga: 1, modal: null, untung: null }, { nama: 'B', harga: 1, modal: 1, untung: 5 }, { nama: 'C', harga: 1, modal: 1, untung: -2 }];
  assert.deepEqual(urutProduk(p).map((x) => x.nama), ['C', 'B', 'A']);
  const { produk: _, ...ringkas } = s({ mode: 'otomatis' });
  assert.deepEqual([gabungHarga(s({ produk: p }), ringkas).produk.length, gabungHarga(null, ringkas).produk.length], [3, 0]);
});

test('Sancay: jawaban ringkas mengubah satu sambungan saja, dan halangannya dijelaskan', () => {
  const b = [{ id: 5, slug: 'ml', item: '86 Diamonds', game: 'ML', harga: null, keadaan: null }];
  const lama = s({ belum: ['A', 'B'], sancay: { kurang: [], produk: [{ nama: 'C', barang: b }] } });
  const { produk: _, ...ringkas } = s();
  const x = gabungHarga(lama, { ...ringkas, sancay: { kurang: [], diubah: { nama: 'A', barang: b } } });
  assert.deepEqual([x.sancay!.produk!.map((p) => p.nama), x.belum, x.sancay!.diubah], [['A', 'C'], ['B'], undefined]);
  assert.deepEqual(gabungHarga(x, { ...ringkas, sancay: { kurang: [], diubah: { nama: 'C', barang: null } } }).sancay!.produk!.map((p) => p.nama), ['A']);
  assert.equal(gabungHarga(x, { ...ringkas, sancay: { kurang: [] } }).sancay!.produk!.length, 2);
  assert.equal(gabungHarga(null, ringkas).sancay, undefined);
  assert.equal(halanganSancay({ kurang: [] }), ''); assert.match(halanganSancay({ kurang: null }), /Restart bot Eragim/); assert.match(halanganSancay({ kurang: ['TOPUP_RELAY_SECRET'] }), /TOPUP_RELAY_SECRET/);
});

test('cadangan pack: nominal sama, termurah dulu, tanpa yang sudah tersambung atau tidak yakin', () => {
  const t = (id: number, game_slug: string, cost: number, isi = {}) => ({ id, game_slug, name: `Nama ${id}`, denom_label: '86  Diamonds', cost, match_key: '86dm', match_ok: true, ...isi });
  const b = [{ id: 1, slug: 'p1', item: '86 Diamonds', game: 'ML' }];
  const semua = [t(1, 'p1', 80), t(2, 'p7', 90), t(3, 'p16', 85), t(4, 'p2', 1, { match_ok: false }), t(5, 'p3', 1, { match_key: '172dm' })];
  assert.deepEqual(pilihCadangan(b, [semua[0]], semua, { p16: 'ML, pack 16' }).map((x) => [x.id, x.item, x.game]), [[3, '86 Diamonds', 'ML, pack 16'], [2, '86 Diamonds', 'p7']]);
  assert.deepEqual([selisihPersen(53_374, [50_112]), selisihPersen(100, [100, 120]), selisihPersen(100, [])], [7, 0, 0]);
  assert.deepEqual(pilihCadangan(b, [t(1, 'p1', 80, { match_ok: false })], semua, {}), []);
});

test('keadaan pack dan produk dijelaskan dengan kata', () => {
  const p = { id: 1, slug: 'a', item: 'x', game: 'G', harga: 1 };
  for (const k of ['dipakai', 'cadangan', 'habis', 'hilang', null] as const) assert.ok(labelPack({ ...p, keadaan: k }).length > 5);
  const rp = (n: number) => `Rp${n}`, h = { nama: 'A', harga: 1, modal: 5, untung: -2 };
  assert.equal(ketProduk(h, rp), 'Modal Rp5. Rugi Rp2'); assert.match(ketProduk({ ...h, kosong: true }, rp), /semua pack/);
  assert.equal(ketProduk({ ...h, modal: 51_519, untung: 700, rute: 50_112 }, rp), 'Modal sekarang Rp50112, untung Rp2107. Patokan pack termahal Rp51519, untung Rp700');
  assert.match(ketProduk({ ...h, hilang: true }, rp), /tidak ditemukan/); assert.match(ketProduk({ ...h, modal: null, untung: null }, rp), /belum terbaca/);
});
