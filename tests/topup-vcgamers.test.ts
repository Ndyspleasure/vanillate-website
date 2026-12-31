import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keadaanBaca, keadaanLokal, keadaanVcg, rapikanKode, type StatusVcg } from '../src/lib/topup/vcgamers.ts';
import { labelTahap, tokoPesanan } from '../src/lib/topup/eragim.ts';

const s = (isi: Partial<StatusVcg> = {}): StatusVcg => ({ aktif: true, mode: 'setuju', dimuat: true, henti: null, hidupPada: 1e12, selesai: 0, minSelesai: 1, lokal: { siap: true, sidik: 'AB12CD34', dipasang: 1, terhubung: true, sejak: 1, masuk: true, galat: null }, produk: [{ nama: 'A', q: 'q', region: 'id', id: '1', item: 'A', kategori: 'K' }], belum: [], baca: null, ...isi });

test('keadaan VCGamers: yang menghalangi selalu dijelaskan', () => {
  const t = (isi: Partial<StatusVcg>, kini = 1e12) => keadaanVcg(s(isi), kini).teks;
  assert.equal(keadaanVcg(s({ dimuat: false }), 1e12).siap, false);
  assert.match(t({}, 1e12 + 16 * 60_000), /15 menit/);
  assert.match(t({ henti: 'Sesi VCGamers habis.' }), /Sesi VCGamers habis\. Setelah/);
  assert.match(t({ aktif: false }), /^VCGamers mati/); assert.match(t({ mode: 'mati' }), /Bot Eragim sedang mati/);
  assert.match(t({ lokal: { ...s().lokal!, terhubung: false } }), /tidak tersambung/); assert.match(t({ lokal: undefined }), /tidak tersambung/);
  assert.match(t({ produk: [] }), /belum ada produk/); assert.match(t({}), /pertama selalu menunggu/); assert.match(t({ selesai: 1 }), /mengikuti mode/);
});

test('komputer owner: keadaan dan kode', () => {
  const l = (isi: any) => keadaanLokal(s({ lokal: { ...s().lokal!, ...isi } }));
  assert.match(keadaanLokal(s({ lokal: undefined })), /Perbarui bot/); assert.match(l({ sidik: null, terhubung: false }), /Belum ada/);
  assert.match(l({ terhubung: false }), /AB12CD34 tidak tersambung/); assert.match(l({ masuk: false }), /belum login/); assert.match(l({ masuk: null }), /sedang diperiksa/);
  assert.match(l({}), /Siap memesan/); assert.equal(l({ galat: 'Port dipakai' }), 'Port dipakai');
  const kode = `${'A'.repeat(87)}=`;
  assert.equal(rapikanKode(` ${kode.slice(0, 40)}\n${kode.slice(40)} `), kode); assert.equal(rapikanKode(kode.slice(1)), ''); assert.equal(rapikanKode(''), '');
  assert.doesNotMatch(keadaanVcg(s({ henti: 'Sesi VCGamers habis. Login lagi di jendela VCGamers Lokal di komputermu.' }), 1e12).teks, /restart/);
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
