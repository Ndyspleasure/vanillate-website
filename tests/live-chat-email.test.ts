import test from 'node:test';
import assert from 'node:assert/strict';
import { closedKey, closedMail, plainAddress, replyKey, replyMail } from '../supabase/functions/live-chat-email/logic.ts';
import { sendViaVanillateMail } from '../supabase/functions/_shared/mail.ts';

const URL = 'https://vanillate.id/chat';
const id = '0f8b1c1e-1111-4222-8333-444455556666';

test('isi email memuat nama dan topik, aman dari HTML, dan punya versi teks', () => {
  for (const buat of [replyMail, closedMail]) {
    const m = buat({ customer_name: '<b>Budi</b>', subject: 'A & B' }, URL);
    assert.match(m.html, /&lt;b&gt;Budi&lt;\/b&gt;/);
    assert.doesNotMatch(m.html, /<b>Budi/);
    assert.match(m.html, /\(A &amp; B\)/);
    assert.match(m.text, /\(A & B\)/);
    assert.ok(m.text.includes(URL) && m.html.includes(URL));
    assert.doesNotMatch(m.subject + m.text, /[—–]| - /);
  }
  assert.match(replyMail({}, URL).text, /^Halo Customer,/);
});

test('kunci sama untuk kejadian yang sama dan berbeda untuk kejadian baru', () => {
  assert.equal(replyKey(id), replyKey(id));
  const t = { id, closed_at: '2026-12-22T06:00:00+00:00' };
  assert.equal(closedKey(t), closedKey({ id, closed_at: '2026-12-22T06:00:00.000Z' }));
  assert.notEqual(closedKey(t), closedKey({ id, closed_at: '2026-12-23T06:00:00Z' }));
  for (const k of [replyKey(id), closedKey(t), closedKey({ id })]) assert.ok(k.length >= 8 && k.length <= 200);
});

test('alamat balasan ikut dikirim hanya bila diisi', async () => {
  const kirim = async (replyTo?: string) => {
    let isi: Record<string, unknown> = {};
    await sendViaVanillateMail('k', { from: { email: 'support@notify.vanillate.id', name: 'Vanillate Support' }, to: 'a@b.id', ...replyMail({}, URL), idempotencyKey: replyKey(id), replyTo },
      (async (_u: string, i: RequestInit) => { isi = JSON.parse(String(i.body)); return Response.json({ status: 'accepted', mode: 'live' }); }) as unknown as typeof fetch);
    return isi;
  };
  assert.equal((await kirim('balas@vanillate.id')).reply_to, 'balas@vanillate.id');
  assert.equal('reply_to' in (await kirim()), false);
});

test('alamat balasan dirapikan menjadi alamat polos', () => {
  assert.equal(plainAddress('Tim <a@b.id>'), 'a@b.id');
  assert.equal(plainAddress(' a@b.id '), 'a@b.id');
  assert.equal(plainAddress(''), undefined);
  assert.equal(plainAddress('bukan alamat'), undefined);
});
