import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { failureTracker, HELP_NUDGE_AFTER, HELP_NUDGE_TEXT, HELP_WELCOME_TEXT, helpDetail } from '../src/lib/dashboard/help-nudge.ts';

test('gelembung muncul tepat sekali setelah kegagalan berbeda mencapai ambang', () => {
  const t = failureTracker();
  assert.equal(HELP_NUDGE_AFTER, 2);
  assert.equal(t.record('save-1'), false);
  assert.equal(t.record('save-1'), false, 'id sama tidak dihitung dua kali');
  assert.equal(t.record('bot-12'), true);
  assert.equal(t.record('bot-13'), false, 'tidak muncul berulang');
  assert.equal(t.count(), 3);
});

test('penolakan bot untuk revisi yang sama di setiap render tidak memicu gelembung', () => {
  const t = failureTracker();
  for (let i = 0; i < 10; i++) assert.equal(t.record('bot-7'), false);
});

test('teks gelembung tanpa tanda pisah', () => {
  for (const t of [HELP_NUDGE_TEXT, HELP_WELCOME_TEXT]) assert.doesNotMatch(t, /—|–| - /);
});

test('dua kesempatan: sapaan sekali per browser, kegagalan sekali per tab', () => {
  assert.equal(helpDetail('welcome').scope, 'local');
  assert.ok(helpDetail('welcome').autoHideSec > 0, 'sapaan hilang sendiri');
  assert.equal(helpDetail('failure').scope, 'session');
  assert.equal(helpDetail('failure').autoHideSec, 0, 'pesan kegagalan tetap sampai ditutup');
  assert.notEqual(helpDetail('welcome').reason, helpDetail('failure').reason);
});

test('sapaan baru dikirim setelah daftar server tampil, tidak pernah di layar login (MINOR-026)', () => {
  const src = readFileSync(new URL('../src/lib/dashboard/servers-page.ts', import.meta.url), 'utf8');
  const login = src.slice(src.indexOf('function renderLogin('), src.indexOf('function statusFor('));
  assert.ok(login.includes('Masuk dengan Discord'), 'potongan layar login ditemukan');
  assert.doesNotMatch(login, /showVaniHelp|greetOnce/, 'layar login tidak memicu gelembung');
  assert.equal((src.match(/showVaniHelp\('welcome'/g) ?? []).length, 1, 'satu titik kirim sapaan');
  const greet = src.indexOf('const greetOnce');
  const kirim = src.indexOf("showVaniHelp('welcome'");
  const daftar = src.indexOf('function renderServers(');
  assert.ok(greet > 0 && kirim > greet && daftar > kirim, 'sapaan hanya lewat greetOnce');
  assert.match(src.slice(daftar, daftar + 200), /greetOnce\(\)/, 'renderServers memanggil greetOnce');
});

test('gelembung sapaan hilang saat menggulir, gelembung kegagalan tetap sampai ditutup (MINOR-026)', () => {
  const src = readFileSync(new URL('../src/components/mascot/VaniContact.astro', import.meta.url), 'utf8');
  assert.match(src, /addEventListener\('scroll', onScroll, \{ passive: true \}\)/);
  const pasang = src.indexOf("addEventListener('scroll', onScroll");
  const syarat = src.lastIndexOf('autoHideSec > 0', pasang);
  assert.ok(syarat > 0 && pasang - syarat < 200, 'hanya untuk gelembung yang hilang sendiri');
  assert.match(src, /removeEventListener\('scroll', onScroll\)/);
});
