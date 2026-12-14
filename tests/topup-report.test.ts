// Tes laporan pesanan Vanillate Store lewat WhatsApp (src/lib/topup/report.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReportMessage, invoiceDate, localInvoices, normalizeInvoice, REPORT_PROBLEMS, validateReport } from '../src/lib/topup/report.ts';

test('tanggal dibaca dari nomor invoice', () => {
  assert.equal(invoiceDate('VT261214A1B2C3D4'), '14 Des 2026');
  assert.equal(invoiceDate('VT260101AAAAAAAA'), '1 Jan 2026');
  assert.equal(invoiceDate('VT261314AAAAAAAA'), '');
  assert.equal(invoiceDate('bukan'), '');
});

test('invoice lokal: hanya kunci topup: yang valid, terbaru dulu, tanpa duplikat, dibatasi', () => {
  const keys = ['theme', 'topup:VT261201AAAAAAAA', 'topup:VT261214BBBBBBBB', 'topup:vt261214cccccccc', 'topup:VT261210CCCCCCCC', 'topup:VT261214BBBBBBBB', 'topup:'];
  assert.deepEqual(localInvoices(keys), ['VT261214BBBBBBBB', 'VT261210CCCCCCCC', 'VT261201AAAAAAAA']);
  assert.deepEqual(localInvoices(keys, 1), ['VT261214BBBBBBBB']);
});

test('normalisasi invoice ketikan pembeli', () => {
  assert.equal(normalizeInvoice(' vt261214 a1b2c3d4 '), 'VT261214A1B2C3D4');
});

test('validasi: invoice, masalah, dan catatan wajib', () => {
  assert.match(validateReport({ invoice: 'VT123', problemId: 'belum-masuk', note: '' })!, /invoice/);
  assert.match(validateReport({ invoice: 'VT261214A1B2C3D4', problemId: '', note: '' })!, /masalah/);
  assert.match(validateReport({ invoice: 'VT261214A1B2C3D4', problemId: 'salah-id', note: '' })!, /ID akun/);
  assert.match(validateReport({ invoice: 'VT261214A1B2C3D4', problemId: 'lainnya', note: ' ' })!, /catatan/);
  assert.equal(validateReport({ invoice: 'VT261214A1B2C3D4', problemId: 'belum-masuk', note: '' }), null);
  assert.match(validateReport({ invoice: 'VT261214A1B2C3D4', problemId: 'lainnya', note: 'x'.repeat(501) })!, /500/);
});

test('pesan WhatsApp berisi data pesanan dan tautan cek admin, tanpa kunci akses', () => {
  const msg = buildReportMessage({
    order: { invoice: 'VT261214A1B2C3D4', game_name: 'Mobile Legends', product_name: '86 Diamonds', target: '12345', zone: '6789', status_label: 'Sedang diproses', key: 'rahasia' } as any,
    problemId: 'belum-masuk', note: 'Sudah\n30 menit', createdText: '14 Desember 2026 10.21', totalText: 'Rp21.700', siteUrl: 'https://vanillate.id',
  });
  assert.match(msg, /Invoice: VT261214A1B2C3D4/);
  assert.match(msg, /ID akun: 12345 \(6789\)/);
  assert.match(msg, /Masalah: Pesanan belum masuk/);
  assert.match(msg, /Catatan: Sudah\n30 menit/);
  assert.match(msg, /Cek admin: https:\/\/vanillate\.id\/admin\/topup\/\?q=VT261214A1B2C3D4/);
  assert.doesNotMatch(msg, /rahasia/);
});

test('pesan tanpa detail pesanan melewati baris kosong', () => {
  const msg = buildReportMessage({ order: { invoice: 'VT261214A1B2C3D4' }, problemId: 'lainnya', note: 'Tolong cek' });
  assert.doesNotMatch(msg, /Game:|ID akun:|Total:|Cek admin/);
});

test('teks pilihan masalah tanpa tanda pisah', () => {
  for (const p of REPORT_PROBLEMS) assert.doesNotMatch(`${p.label} ${p.hint}`, /—|–| - /);
});
