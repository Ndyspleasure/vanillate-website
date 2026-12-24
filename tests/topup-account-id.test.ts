import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTarget, riotError } from '../supabase/functions/_shared/topup/account-id.ts';
import { parseCheckout, parseManual } from '../supabase/functions/_shared/topup/logic.ts';

test('ID biasa tetap diterima apa adanya', () => {
  for (const id of ['12345678', '081234567890', 'a.b@c.id', '+62-8']) assert.equal(cleanTarget(` ${id} `), id);
});

test('Riot ID diterima dan dirapikan', () => {
  assert.equal(cleanTarget('Nama#1234'), 'Nama#1234');
  assert.equal(cleanTarget('Nama  Akun # ID1'), 'Nama Akun#ID1');
  assert.equal(cleanTarget('Nguyễn#VN2'), 'Nguyễn#VN2');
  assert.equal(cleanTarget('선수#KR1'), '선수#KR1');
});

test('selain itu tetap ditolak', () => {
  for (const id of ['', null, undefined, '#1234', 'Nama#', 'Nama#12', 'Nama#123456', 'A#B#123', 'dua kata', '<b>x</b>#123', 'a&b#123', 'Nama\u200b#123', 'x'.repeat(65)]) {
    assert.equal(cleanTarget(id), null, String(id));
  }
});

test('kolom Riot ID wajib memakai tagar, kolom lain tidak', () => {
  assert.match(riotError('Riot ID', 'Nama') ?? '', /tagar/);
  assert.equal(riotError('Riot ID', 'Nama#1234'), null);
  assert.equal(riotError('User ID', '12345'), null);
});

test('checkout dan order manual memakai aturan yang sama', () => {
  const c = parseCheckout({ product_id: 1, target: 'Nama #1234', email: 'a@b.id', method: 'QRIS' });
  assert.ok(c.ok && c.input.target === 'Nama#1234');
  const m = parseManual({ product_id: 1, target: 'Nama #1234', received: 0, expect_cost: 1, request_id: '11111111-2222-4333-8444-555555555555' });
  assert.ok(m.ok && m.input.target === 'Nama#1234');
});
