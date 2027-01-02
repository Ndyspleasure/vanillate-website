import test from 'node:test';
import assert from 'node:assert/strict';
import { finalMail, finalMailKey, sendTopupMail } from '../supabase/functions/_shared/topup/mail.ts';
import { createIO, notify } from '../supabase/functions/_shared/topup/service.ts';

const o = { invoice: 'VT261213AAAAAAAA', status: 'success', game_name: 'A & B', product_name: '<86>', target: '123', zone: '22', sn: 'SN1', lookup_key: 'k', total: 23200, contact_email: 'a@b.id' };
const mail = finalMail(o, 'https://s', 'Coba lagi');
const env = { resendKey: 'r', mailFrom: 'T <t@v.id>', mailKey: 'vm_x' };

function jaringan(...jawab: (Response | Error)[]) {
  const calls: { url: string; key: string | null; body: any }[] = [];
  const f = (async (url: string, i: RequestInit) => {
    calls.push({ url: String(url), key: new Headers(i.headers).get('Idempotency-Key'), body: i.body ? JSON.parse(String(i.body)) : null });
    const r = jawab.shift();
    if (r instanceof Error) throw r;
    return r ?? Response.json({});
  }) as unknown as typeof fetch;
  return { f, calls };
}
const terima = () => Response.json({ status: 'accepted', mode: 'live' }, { status: 202 });

test('isi email tiap hasil memuat tautan pesanan, versi teks, dan aman dari HTML', () => {
  const link = 'https://s/topup/invoice/?id=VT261213AAAAAAAA&k=k';
  const gagal = finalMail({ ...o, status: 'failed' }, 'https://s', 'Coba lagi');
  const saldo = finalMail({ ...o, status: 'refunded', refund_choice: 'credit', credit_used: 5000 }, 'https://s', 'x');
  for (const m of [mail, gagal, saldo]) {
    assert.ok(m.text.includes(link));
    assert.ok(m.html.includes('id=VT261213AAAAAAAA&#38;k=k'));
    assert.doesNotMatch(m.html, /<86>/);
    assert.doesNotMatch(m.text, /undefined|null/);
  }
  assert.match(mail.text, /A & B <86>\nID: 123 \(22\)[\s\S]*SN: SN1/);
  assert.match(gagal.text, /Coba lagi[\s\S]*transfer/);
  assert.match(saldo.text, /Rp5\.000/);
});

test('gangguan sementara diulang sekali dengan kunci dan isi yang sama', async () => {
  const { f, calls } = jaringan(new Error('putus'), terima());
  assert.equal(await sendTopupMail(env, 'a@b.id', mail, finalMailKey(o.invoice), f), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, 'topup-hasil-VT261213AAAAAAAA');
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].body.from.email, 'topup@notify.vanillate.id');
});

test('penolakan tetap tidak diulang dan tidak pindah ke Resend', async () => {
  const { f, calls } = jaringan(Response.json({ error: { code: 'unauthorized' } }, { status: 401 }));
  assert.equal(await sendTopupMail(env, 'a@b.id', mail, 'kunci-uji', f), false);
  assert.equal(calls.length, 1);
});

test('tanpa key memakai Resend, dan tanpa keduanya email dilewati', async () => {
  const a = jaringan();
  assert.equal(await sendTopupMail({ ...env, mailKey: '' }, 'a@b.id', mail, 'kunci-uji', a.f), true);
  assert.equal(a.calls[0].url, 'https://api.resend.com/emails');
  const b = jaringan();
  assert.equal(await sendTopupMail({ resendKey: '', mailFrom: '' }, 'a@b.id', mail, 'kunci-uji', b.f), true);
  assert.equal(b.calls.length, 0);
});

test('notify: email gagal dikabarkan ke staff tanpa alamat pembeli, dan tidak menggagalkan pesanan', async () => {
  const discord: string[] = [];
  const { f, calls } = jaringan(Response.json({ error: { code: 'unauthorized' } }, { status: 401 }));
  const io = { ...createIO({ ...env, supabaseUrl: 'https://sb', serviceKey: 's', siteUrl: 'https://s' } as any, f), async rpc() { return true; }, async discord(p: any) { discord.push(p.content); } };
  await notify(io as any, o);
  assert.equal(calls.length, 1);
  assert.equal(discord.length, 2);
  assert.match(discord[1], /VT261213AAAAAAAA/);
  assert.doesNotMatch(discord.join(), /a@b\.id/);
});

test('email berhasil menyebut persetujuan orang tua bila masih ditunggu', () => {
  const o = { invoice: 'VT270102AAAAAAAA', status: 'success', game_name: 'Roblox via Username', product_name: '10 Robux', target: 'contoh_1', lookup_key: 'k' };
  const menunggu = finalMail({ ...o, message: 'Terkirim lewat RierBux, menunggu persetujuan orang tua sampai 2027-01-09T08:15:00.000Z' } as any, 'https://vanillate.id');
  assert.match(menunggu.text, /orang tua/);
  assert.match(menunggu.html, /orang tua/);
  assert.doesNotMatch(menunggu.text, /RierBux/);
  assert.doesNotMatch(finalMail(o as any, 'https://vanillate.id').text, /orang tua/);
});

test('email tidak menyebut nama atau kode supplier', () => {
  const o = { invoice: 'VT270102AAAAAAAA', game_name: 'Roblox via Username', product_name: '10 Robux', target: 'contoh_1', lookup_key: 'k' };
  const gagal = finalMail({ ...o, status: 'failed', public_message: 'Ditolak RierBux (X): y' } as any, 'https://vanillate.id', 'Pesanan gagal.');
  assert.doesNotMatch(gagal.text + gagal.html, /rierbux/i);
  const ok = finalMail({ ...o, status: 'success', sn: 'RB-AUTO1' } as any, 'https://vanillate.id', 'x');
  assert.doesNotMatch(ok.text + ok.html, /RB-AUTO1/);
});
