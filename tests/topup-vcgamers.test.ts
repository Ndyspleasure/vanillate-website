import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keadaanBaca, keadaanVcg, sebabLogin, titik, type StatusVcg } from '../src/lib/topup/vcgamers.ts';
import { labelTahap, tokoPesanan } from '../src/lib/topup/eragim.ts';

const s = (isi: Partial<StatusVcg> = {}): StatusVcg => ({ aktif: true, mode: 'setuju', dimuat: true, henti: null, hidupPada: 1e12, selesai: 0, minSelesai: 1, produk: [{ nama: 'A', q: 'q', region: 'id', id: '1', item: 'A', kategori: 'K' }], belum: [], baca: null, ...isi });

test('keadaan VCGamers: yang menghalangi selalu dijelaskan', () => {
  const t = (isi: Partial<StatusVcg>, kini = 1e12) => keadaanVcg(s(isi), kini).teks;
  assert.equal(keadaanVcg(s({ dimuat: false }), 1e12).siap, false);
  assert.match(t({}, 1e12 + 16 * 60_000), /15 menit/);
  assert.match(t({ henti: 'Sesi VCGamers habis.' }), /Sesi VCGamers habis\. Setelah/);
  assert.match(t({ aktif: false }), /^VCGamers mati/); assert.match(t({ mode: 'mati' }), /Bot Eragim sedang mati/);
  assert.match(t({ produk: [] }), /belum ada produk/); assert.match(t({}), /pertama selalu menunggu/); assert.match(t({ selesai: 1 }), /mengikuti mode/);
});

test('layar login: titik klik dan sebab gagal tersambung', () => {
  assert.deepEqual(titik(110, 70, { left: 10, top: 20, width: 500, height: 380 }, { lebar: 1000, tinggi: 760 }), { x: 200, y: 100 });
  const l = (keadaan: any, pesan: string | null = null) => sebabLogin(s({ login: { pada: 5, keadaan, pesan } }), 5);
  assert.match(sebabLogin(null, 5), /belum membuka/); assert.match(sebabLogin(s({ login: { pada: 4, keadaan: 'berhasil', pesan: null } }), 5), /belum membuka/);
  assert.match(l('dibuka'), /Cloudflare Tunnel/); assert.equal(l('gagal', 'Port dipakai'), 'Port dipakai'); assert.match(l('habis'), /habis/);
  assert.doesNotMatch(keadaanVcg(s({ henti: 'Sesi VCGamers habis. Login lagi di CMS, Login Browser.' }), 1e12).teks, /restart/);
});

test('pembacaan daftar', () => {
  const b = (isi = {}) => keadaanBaca({ q: 'q', region: 'id', menunggu: false, galat: null, kategori: 'Mobile Legends', jumlah: 644, ...isi });
  assert.equal(keadaanBaca(null), ''); assert.match(b({ menunggu: true }), /sedang membaca/); assert.match(b({ galat: 'Timeout' }), /Timeout/);
  assert.equal(b(), 'Mobile Legends, 644 variasi.'); assert.match(b({ kategori: null }), /Baca lagi/);
});

test('pesanan VCGamers di halaman Bot Eragim tidak menyebut RierBux', () => {
  assert.equal(labelTahap('memesan', 'VCGamers'), 'Memesan di VCGamers'); assert.equal(labelTahap('memesan'), 'Memesan di RierBux');
  assert.match(tokoPesanan({ toko: 'VCGamers', rb: 'X' }).tautan, /^https:\/\/mitra\.vcgamers\.com/);
  assert.equal(tokoPesanan({ rb: 'RB-1' }).tautan, 'https://rierbux.com/orders/RB-1');
});
