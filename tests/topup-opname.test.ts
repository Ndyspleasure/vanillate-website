import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FILTER_TABS,
  formatSignedRp,
  ledgerKindLabel,
  linkPesananInvoice,
  mismatchLabel,
  normalizeFilter,
  orderStatusLabel,
  pesanOpnameRpc,
  ringkasHasilOpname,
  type OpnameResult,
} from '../src/lib/topup/opname.ts';

test('FILTER_TABS memuat keempat saringan utama', () => {
  assert.deepEqual(FILTER_TABS.map((t) => t.id), ['all', 'credit', 'verified', 'need_refund']);
});

test('normalizeFilter mengembalikan nilai aman dan default all', () => {
  assert.equal(normalizeFilter('credit'), 'credit');
  assert.equal(normalizeFilter('verified'), 'verified');
  assert.equal(normalizeFilter('need_refund'), 'need_refund');
  assert.equal(normalizeFilter('all'), 'all');
  assert.equal(normalizeFilter('sembarang'), 'all');
  assert.equal(normalizeFilter(null), 'all');
});

test('label jenis ledger, status pesanan, dan kode selisih', () => {
  assert.equal(ledgerKindLabel('refund'), 'Refund ke saldo');
  assert.equal(ledgerKindLabel('spend'), 'Dipakai belanja');
  assert.equal(ledgerKindLabel('return'), 'Saldo kembali');
  assert.equal(ledgerKindLabel('late'), 'Bayar terlambat');
  assert.equal(ledgerKindLabel('lain'), 'lain');

  assert.equal(orderStatusLabel('success'), 'Berhasil');
  assert.equal(orderStatusLabel('refunded'), 'Dikembalikan');
  assert.equal(orderStatusLabel('unknown'), 'unknown');

  assert.equal(mismatchLabel('negative_balance'), 'Saldo negatif');
  assert.equal(mismatchLabel('missing_spend'), 'Selisih pemakaian saldo');
  assert.equal(mismatchLabel('missing_return'), 'Saldo belum kembali');
  assert.equal(mismatchLabel('missing_refund_credit'), 'Selisih refund ke saldo');
  assert.equal(mismatchLabel('email_mismatch'), 'Email ledger berbeda');
});

test('formatSignedRp memformat positif, negatif, dan nol', () => {
  assert.equal(formatSignedRp(25000), '+Rp25.000');
  assert.equal(formatSignedRp(-15000), '−Rp15.000');
  assert.equal(formatSignedRp(0), 'Rp0');
});

test('pesanOpnameRpc mengenali migrasi belum terpasang dan penolakan peran', () => {
  assert.match(pesanOpnameRpc({ code: 'PGRST202' }, 'gagal'), /topup-opname\.sql/);
  assert.match(pesanOpnameRpc({ code: '42883' }, 'gagal'), /topup-opname\.sql/);
  assert.equal(pesanOpnameRpc({ code: '42501' }, 'gagal'), 'Halaman ini khusus owner.');
  assert.equal(pesanOpnameRpc({ message: 'gangguan' }, 'gagal'), 'gangguan');
  assert.equal(pesanOpnameRpc(null, 'fallback'), 'fallback');
});

test('ringkasHasilOpname membedakan cocok dan selisih', () => {
  const base: OpnameResult = {
    ok: true,
    checked_at: '2027-01-02T10:00:00Z',
    totals: {
      buyers: 12,
      verified_buyers: 5,
      credit_holders: 3,
      credit_outstanding: 45000,
      credit_in: 60000,
      credit_out: 15000,
      ledger_entries: 8,
      need_refund_count: 0,
      need_refund_amount: 0,
    },
    mismatch_count: 0,
    mismatches: [],
  };
  assert.match(ringkasHasilOpname(base), /Semua catatan cocok/);
  assert.match(ringkasHasilOpname(base), /12 member pembeli/);

  const bad: OpnameResult = { ...base, ok: false, mismatch_count: 2 };
  assert.match(ringkasHasilOpname(bad), /Ditemukan 2 selisih/);
});

test('linkPesananInvoice menyandikan nomor invoice dengan aman', () => {
  assert.equal(linkPesananInvoice('VN-2027/01'), '/admin/topup?q=VN-2027%2F01');
});
