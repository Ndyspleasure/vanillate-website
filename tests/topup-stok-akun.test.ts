// Tes Stok Akun Eragim di CMS. Semua akun karangan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buatKunci, buka, tutup } from '../src/lib/topup/amplop.ts';
import { bacaTempelan, keadaanStok, labelSisa, periksaIsian, saring, type AkunStok, type StatusStok } from '../src/lib/topup/stok-akun.ts';

// Amplop yang dibuat eragim/amplop.js di repo bot dengan kunci karangan.
const BOT = {"jwk":{"kty":"EC","crv":"P-256","x":"Ql1arpR1QcUNHQF-tQu5RAT56ZKVXbAB7wQE3PqXMzM","y":"yGCiEWMbFHaF9mI6JUFKLJ4cfMhOXqoOOzC0GFMO_Jg","d":"lXnnQ2uAxaqH9fieb5kuAaAmLeTBsHk5I0hLuO8arZ0"},"publik":"BEJdWq6UdUHFDR0BfrULuUQE-emSlV2wAe8EBNz6lzMzyGCiEWMbFHaF9mI6JUFKLJ4cfMhOXqoOOzC0GFMO_Jg","bot":"BO8-RV3iiDBNqF_qFuq2omY2rngEEcOT9ApmGOHu4vQLOLxIA_Fj05hdv8WMpBp2BwGCB_-9uGLFRkk95gd8fgI","amplop":"-JE0oMcJPsyba3hV.yZGSEt_rWZivHCOKAYzVCzPhGNhNbzNIy0DZDSjdJpewvLMLyVCJKBQHtHcLB9nqhNYwmSFD6F6cqT2w"};

test('amplop dari bot terbuka, dan hanya untuk keperluan yang sama', async () => {
  const rahasia = await crypto.subtle.importKey('jwk', BOT.jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const aku = { rahasia, publik: BOT.publik };
  assert.deepEqual(await buka(aku, BOT.bot, 'isi:1', BOT.amplop), [{ nomor: 1, isi: 'contoh | sandi é 😊' }]);
  await assert.rejects(buka(aku, BOT.bot, 'isi:2', BOT.amplop));
  const a = await buatKunci(), b = await buatKunci(), isi = Array.from({ length: 200 }, (_, i) => `${i}`.repeat(300));
  const x = await tutup(a, b.publik, 'tambah:1', isi);
  assert.deepEqual(await buka(b, a.publik, 'tambah:1', x), isi);
  await assert.rejects(buka(await buatKunci(), a.publik, 'tambah:1', x));
});

test('tempelan: setiap nomor satu akun, tanpa nomor setiap baris satu akun', () => {
  assert.deepEqual(bacaTempelan('1. a | 1\n2. b | 2\n   catatan b\n\n3) c'), ['a | 1', 'b | 2\ncatatan b', 'c']);
  assert.deepEqual(bacaTempelan('a@contoh.id | 1\nb@contoh.id | 2'), ['a@contoh.id | 1', 'b@contoh.id | 2']);
  assert.deepEqual(bacaTempelan('1.\na\nsandi\n2.\nb'), ['a\nsandi', 'b']);
  assert.deepEqual(bacaTempelan('1.a\n2.b'), ['a', 'b']);
  assert.deepEqual(bacaTempelan('12.34.sandi\nlain'), ['12.34.sandi', 'lain']);
  assert.equal(bacaTempelan('Data 1:\n1. a\n2. b'), null);
  assert.deepEqual(bacaTempelan(' \n '), []);
});

test('isian: hanya boleh disimpan bila pasti', () => {
  const batas = { huruf: 10, tambah: 3, tersedia: 500, tipis: 3 };
  const p = (isi: string[] | null, x = {}) => periksaIsian(isi, { ada: new Set(['lama']), sisa: 500, batas, ...x });
  assert.deepEqual(p(['a', 'b']), { teks: 'Terbaca 2 akun.', boleh: true });
  for (const [isi, pola] of [[null, /nomor pertama/], [[], /Satu nomor/], [['a', ''], /ke 2 masih kosong/], [['x'.repeat(11)], /10 huruf/], [['a', 'a'], /sama persis/], [['lama'], /sudah ada/], [['a', 'b', 'c', 'd'], /paling banyak 3/]] as [string[] | null, RegExp][]) {
    const r = p(isi);
    assert.equal(r.boleh, false); assert.match(r.teks, pola);
  }
  assert.match(p(['a', 'b'], { sisa: 1 }).teks, /ditambah 1 lagi/);
  assert.equal(p(['a'], { sisa: 0, ubah: true }).boleh, true);
});

const status = (x: Partial<StatusStok> = {}): StatusStok => ({ aktif: true, mode: 'otomatis', hidupPada: 1000, selesai: 1, minSelesai: 1, kendala: null, kunci: '', data: [], belum: [], batas: { huruf: 1000, tambah: 200, tersedia: 500, tipis: 3 }, lihat: null, ...x });
test('keadaan ditulis jelas untuk setiap penyebab', () => {
  for (const [x, pola] of [[{ kendala: 'Isi dulu.' }, /^Isi dulu/], [{ aktif: false }, /mati/], [{ mode: 'mati' }, /masih Mati/], [{ hidupPada: null }, /15 menit/], [{ selesai: 0 }, /pertama menunggu/], [{ mode: 'setuju' }, /Setiap pesanan menunggu/], [{}, /langsung dikirim/]] as [Partial<StatusStok>, RegExp][]) {
    const t = keadaanStok(status(x), 2000);
    assert.match(t, pola); assert.doesNotMatch(t, /[—–]| - /);
  }
  const d = { id: 1, produk: 'A', tersedia: 3, terkunci: 0, terkirim: 0 };
  assert.deepEqual([labelSisa(d, 3).nada, labelSisa({ ...d, tersedia: 4 }, 3).nada, labelSisa({ ...d, tersedia: 0 }, 3).teks], ['tipis', 'cukup', 'Habis']);
});

test('daftar: terkunci di atas, terkirim terbaru dulu, dan bisa dicari', () => {
  const a = (nomor: number, status: AkunStok['status'], x = {}): AkunStok => ({ id: nomor, nomor, status, ref: null, pada: null, isi: `akun${nomor}`, berjalan: false, ...x });
  const semua = [a(1, 'terkirim', { ref: 'ERG/TR-1', pada: 1, isi: null }), a(2, 'terkirim', { ref: 'ERG/TR-2', pada: 9 }), a(3, 'tersedia'), a(4, 'terkunci', { ref: 'ERG/TR-4' })];
  assert.deepEqual(saring(semua, false).map((x) => x.nomor), [4, 3]);
  assert.deepEqual(saring(semua, true).map((x) => x.nomor), [2, 1]);
  assert.deepEqual(saring(semua, true, 'tr-1').map((x) => x.nomor), [1]);
  assert.deepEqual(saring(semua, false, 'AKUN3').map((x) => x.nomor), [3]);
});
