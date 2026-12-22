import test from 'node:test';
import assert from 'node:assert/strict';
import { MAIL_API, sendViaVanillateMail, type MailInput } from '../supabase/functions/_shared/mail.ts';
import { noticeKey, type NoticeRow } from '../supabase/functions/partner-reminders/logic.ts';

const mail: MailInput = { from: { email: 'partner@notify.vanillate.id', name: 'Vanillate Partner' }, to: 'a@b.id', subject: 'S', html: '<p>H</p>', text: 'T', idempotencyKey: 'partner-notice-7-h5', correlationId: 'partner-notice-7-h5' };
const jawab = (status: number, body: unknown) => (async () => Response.json(body, { status })) as unknown as typeof fetch;

test('permintaan membawa key, kunci anti ganda, dan isi yang benar', async () => {
  let url = '';
  let init: RequestInit = {};
  const r = await sendViaVanillateMail('vm_x', mail, (async (u: string, i: RequestInit) => { url = u; init = i; return Response.json({ status: 'accepted', mode: 'live' }, { status: 202 }); }) as unknown as typeof fetch);
  assert.deepEqual(r, { ok: true, error: '', retry: false });
  assert.equal(url, MAIL_API);
  const h = init.headers as Record<string, string>;
  assert.equal(h.Authorization, 'Bearer vm_x');
  assert.equal(h['Idempotency-Key'], 'partner-notice-7-h5');
  assert.deepEqual(JSON.parse(String(init.body)), { from: mail.from, to: 'a@b.id', subject: 'S', html: '<p>H</p>', text: 'T', priority: 'normal', metadata: { correlation_id: 'partner-notice-7-h5' } });
});

test('hasil lama yang sudah terkirim dianggap berhasil', async () => {
  for (const status of ['accepted', 'delivered', 'delivery_failed']) assert.equal((await sendViaVanillateMail('k', mail, jawab(200, { status, mode: 'live', replayed: true }))).ok, true);
});

test('hasil tidak pasti, simulasi, kuota habis, dan jaringan putus tidak dianggap terkirim dan boleh diulang', async () => {
  const kasus = [jawab(202, { status: 'unknown', mode: 'live' }), jawab(202, { status: 'accepted', mode: 'fake' }), jawab(503, { status: 'rejected', mode: 'live', retryable: true, error_code: 'quota_exhausted' }),
    jawab(429, { error: { code: 'rate_limited' } }), (async () => { throw new Error('putus'); }) as unknown as typeof fetch, (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch];
  for (const f of kasus) {
    const r = await sendViaVanillateMail('k', mail, f);
    assert.equal(r.ok, false);
    assert.equal(r.retry, true);
    assert.ok(r.error);
  }
});

test('penolakan tetap tidak diulang dan galat tidak memuat key atau alamat', async () => {
  for (const f of [jawab(401, { error: { code: 'unauthorized' } }), jawab(422, { status: 'rejected', mode: 'live', retryable: false, error_code: 'provider_rejected' }), jawab(409, { error: { code: 'idempotency_conflict' } })]) {
    const r = await sendViaVanillateMail('vm_rahasia', mail, f);
    assert.equal(r.ok, false);
    assert.equal(r.retry, false);
    assert.doesNotMatch(r.error, /vm_rahasia|a@b\.id/);
  }
});

test('kunci pemberitahuan tetap sama di setiap percobaan', () => {
  const n: NoticeRow = { id: 7, kind: 'h5', to_email: 'a@b.id', ends_on: '2026-11-17', attempts: 0, service: null };
  assert.equal(noticeKey(n), 'partner-notice-7-h5');
  assert.equal(noticeKey({ ...n, attempts: 2 }), noticeKey(n));
  assert.notEqual(noticeKey({ ...n, kind: 'habis' }), noticeKey(n));
});

test('subjek dengan baris baru dirapikan sebelum dikirim', async () => {
  let isi: { subject?: string } = {};
  await sendViaVanillateMail('k', { ...mail, subject: ' Judul\r\nbaris\tdua ' }, (async (_u: string, i: RequestInit) => { isi = JSON.parse(String(i.body)); return Response.json({ status: 'accepted', mode: 'live' }); }) as unknown as typeof fetch);
  assert.equal(isi.subject, 'Judul baris dua');
});
