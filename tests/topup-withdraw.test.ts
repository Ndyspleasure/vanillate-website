import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WITHDRAW_MIN_AMOUNT,
  WITHDRAW_PROVIDERS,
  canonicalAccount,
  parseNominalInput,
  pesanWithdrawRpc,
  providerLabel,
  validateWithdrawForm,
  withdrawStatusInfo,
} from '../src/lib/topup/withdraw.ts';

test('WITHDRAW_PROVIDERS memuat tepat 7 tujuan seperti Penarikan Saldo Vani', () => {
  assert.deepEqual(
    WITHDRAW_PROVIDERS.map((p) => p.id),
    ['bca', 'bri', 'bni', 'mandiri', 'seabank', 'dana', 'shopeepay'],
  );
  assert.equal(providerLabel('seabank'), 'SeaBank');
  assert.equal(providerLabel('shopeepay'), 'ShopeePay');
});

test('canonicalAccount mengikuti aturan bank, BRI 15 digit, dan e-wallet 628...', () => {
  assert.equal(canonicalAccount('bca', '1234 5678 90'), '1234567890');
  assert.equal(canonicalAccount('bca', '12345'), null);
  assert.equal(canonicalAccount('bri', '123456789012345'), '123456789012345');
  assert.equal(canonicalAccount('bri', '1234567890'), null);
  assert.equal(canonicalAccount('bni', '0123456789'), '0123456789');
  assert.equal(canonicalAccount('mandiri', '1230001234567'), '1230001234567');
  assert.equal(canonicalAccount('seabank', '901234567890'), '901234567890');
  assert.equal(canonicalAccount('dana', '0812-3456-7890'), '6281234567890');
  assert.equal(canonicalAccount('shopeepay', '+62 812 3456 7890'), '6281234567890');
  assert.equal(canonicalAccount('dana', '07123456789'), null);
  assert.equal(canonicalAccount('gopay', '081234567890'), null);
});

test('parseNominalInput mengambil angka murni', () => {
  assert.equal(parseNominalInput('25.000'), 25000);
  assert.equal(parseNominalInput('Rp 150.000'), 150000);
  assert.equal(parseNominalInput(''), 0);
});

test('validateWithdrawForm memvalidasi minimal, saldo, provider, rekening, dan nama', () => {
  const ok = validateWithdrawForm({
    amountRaw: '20.000',
    balance: 50000,
    provider: 'dana',
    accountNumber: '081234567890',
    accountName: 'Andi Kurniawan',
    note: '  cepat ya  ',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.amount, 20000);
  assert.equal(ok.provider, 'dana');
  assert.equal(ok.accountNumber, '6281234567890');
  assert.equal(ok.accountName, 'Andi Kurniawan');
  assert.equal(ok.note, 'cepat ya');

  const kurang = validateWithdrawForm({
    amountRaw: '5.000',
    balance: 50000,
    provider: 'bca',
    accountNumber: '1234567890',
    accountName: 'Andi',
  });
  assert.equal(kurang.ok, false);
  assert.match(kurang.error ?? '', new RegExp(WITHDRAW_MIN_AMOUNT.toLocaleString('id-ID')));

  const lebih = validateWithdrawForm({
    amountRaw: '60.000',
    balance: 50000,
    provider: 'bca',
    accountNumber: '1234567890',
    accountName: 'Andi',
  });
  assert.equal(lebih.ok, false);
  assert.match(lebih.error ?? '', /melebihi saldo/);

  const briSalah = validateWithdrawForm({
    amountRaw: '15.000',
    balance: 50000,
    provider: 'bri',
    accountNumber: '1234567890',
    accountName: 'Andi',
  });
  assert.equal(briSalah.ok, false);
  assert.match(briSalah.error ?? '', /15 digit/);
});

test('withdrawStatusInfo dan pesanWithdrawRpc', () => {
  assert.deepEqual(withdrawStatusInfo('completed'), { label: 'Berhasil', tone: 'ok' });
  assert.deepEqual(withdrawStatusInfo('rejected'), { label: 'Ditolak', tone: 'bad' });
  assert.match(pesanWithdrawRpc({ code: 'PGRST202' }, 'err'), /topup-withdraw\.sql/);
  assert.equal(pesanWithdrawRpc({ code: '42501' }, 'err'), 'Halaman ini khusus owner.');
});
