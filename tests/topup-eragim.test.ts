import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gabungStatus, judulPesanan, keadaan, keadaanAi, keadaanGift, labelTahap, potong, type GiftBot, type StatusBot } from '../src/lib/topup/eragim.ts';

const s = (isi: Partial<StatusBot> = {}): StatusBot => ({ mode: 'mati', hidupPada: 1e12, rierbuxHenti: null, beli: { kurang: [], batasHarian: 1, batasPesanan: 1 }, terpakai: 0, selesai: 0, minSelesai: 3, pesanan: [], ...isi });

test('keadaan bot: yang menghalangi pembelian selalu dijelaskan', () => {
  assert.deepEqual(keadaan(s(), 1e12), { teks: 'Bot Eragim berjalan.', siap: true });
  assert.equal(keadaan(s({ beli: null }), 1e12).siap, false);
  const k = keadaan(s({ beli: { kurang: ['RIERBUX_API_KEY'], batasHarian: 0, batasPesanan: 0 } }), 1e12);
  assert.equal(k.siap, false); assert.match(k.teks, /RIERBUX_API_KEY/);
  assert.match(keadaan(s({ rierbuxHenti: 'Login RierBux gagal.' }), 1e12).teks, /Login RierBux gagal\. Setelah diperbaiki/);
  assert.match(keadaan(s(), 1e12 + 16 * 60_000).teks, /15 menit/);
  assert.equal(labelTahap('henti'), 'Perlu kamu tangani');
});

test('gift: keadaannya dijelaskan, tahapnya berlabel, dan bot versi lama tetap tampil', () => {
  const g = (isi: Partial<GiftBot> = {}): GiftBot => ({ aktif: true, caraServer: 'teman', selesai: 1, minSelesai: 1, produk: [{ nama: 'A', id: 1, slug: 'a', item: 'A', variasi: '', game: 'G' }], belum: [], ...isi });
  assert.match(keadaanGift(g({ aktif: false })), /mati/);
  assert.match(keadaanGift(g({ produk: [] })), /belum ada produk/);
  assert.match(keadaanGift(g({ selesai: 0 })), /menunggu persetujuanmu/);
  assert.match(keadaanGift(g()), /mengikuti mode/);
  for (const t of ['cek', 'nama', 'yakin', 'tahan', 'koreksi', 'periksa', 'pastikan', 'minta', 'refund', 'siapkan', 'teman', 'buka', 'masuk', 'lapor', 'gift']) assert.notEqual(labelTahap(t), t);
  assert.equal(judulPesanan({ robux: 1000 }), '1.000 Robux');
  assert.equal(judulPesanan({ judul: 'VIP Rojek', robux: 0 }), 'VIP Rojek');
});

test('AI: yang menghalangi dijelaskan, mematikan selalu bisa', () => {
  for (const [ai, teks, bisa] of [
    [undefined, /restart bot Eragim/, false], [{ aktif: false, kurang: null }, /restart bot Eragim/, false],
    [{ aktif: false, kurang: ['SOCIAL_AI_CF_API_TOKEN'] }, /SOCIAL_AI_CF_API_TOKEN/, false], [{ aktif: true, kurang: ['X'] }, /belum bisa/, true],
    [{ aktif: false, kurang: [] }, /AI mati/, true], [{ aktif: true, kurang: [] }, /AI menyala/, true],
  ] as [GiftBot['ai'], RegExp, boolean][]) {
    const k = keadaanAi(ai);
    assert.match(k.teks, teks); assert.equal(k.bisa, bisa);
  }
});

test('daftar: pencarian semua kata, halaman dirapatkan ke batas', () => {
  const semua = Array.from({ length: 101 }, (_, i) => `Luck ${i + 1} ${i % 2 ? 'Fish It' : 'Rojek'}`);
  const p = (o: Parameters<typeof potong>[2]) => potong(semua, (x) => x, o);
  assert.deepEqual([p({}).isi.length, p({}).jumlahHal, p({}).info], [10, 11, '1 sampai 10 dari 101']);
  assert.deepEqual([p({ hal: 99, per: 100 }).hal, p({ hal: 99, per: 100 }).isi], [2, ['Luck 101 Rojek']]);
  assert.deepEqual(p({ q: ' FISH  100 ' }).isi, ['Luck 100 Fish It']);
  assert.deepEqual([p({ q: 'tidak ada', hal: 3 }).isi, p({ q: 'tidak ada' }).hal, p({ q: 'tidak ada' }).info], [[], 1, 'Tidak ada yang cocok']);
});

test('jawaban ringkas digabung dengan daftar yang sudah ada, bot lama tetap jalan', () => {
  const x = (nama: string, id = 1) => ({ nama, id, slug: 'a', item: 'A', variasi: '', game: 'G' });
  const g: GiftBot = { aktif: true, caraServer: 'teman', selesai: 1, minSelesai: 1, produk: [x('A'), x('B')], belum: [] };
  const { produk: _, ...ringkas } = g;
  const nama = (diubah?: { nama: string; barang: Omit<GiftBot['produk'][number], 'nama'> | null }) => gabungStatus(s({ gift: g }), { ...s(), gift: { ...ringkas, diubah } }).gift!.produk.map((p) => `${p.nama}${p.id}`);
  const { nama: __, ...barang } = x('', 9);
  assert.deepEqual(nama(), ['A1', 'B1']);
  assert.deepEqual(nama({ nama: 'A', barang }), ['A9', 'B1']);
  assert.deepEqual(nama({ nama: 'C', barang }), ['A1', 'B1', 'C9']);
  assert.deepEqual(nama({ nama: 'A', barang: null }), ['B1']);
  assert.equal(gabungStatus(s({ gift: g }), s({ gift: { ...g, produk: [] } })).gift!.produk.length, 0);
  assert.equal(gabungStatus(null, s()).gift, undefined);
});
