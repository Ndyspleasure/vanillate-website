import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDecision, decisionSummary, sanctionLabel, BATAS, type DecisionForm } from '../src/lib/kata-report.ts';

const base: DecisionForm = {
  entryId: 12, decision: 'tindak', note: ' jaga kata-kata ', kirim: true, kirimDays: '7',
  pelindung: false, pelindungAmount: '1', pelindungDays: '14', ban: false, notify: true,
};

test('checkDecision: payload memakai nama field yang sama dengan bot (decisionOf)', () => {
  const r = checkDecision(base);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(Object.keys(r.payload).sort(), [
    'ban', 'decision', 'entryId', 'kirim', 'kirimDays', 'note', 'notify', 'pelindung', 'pelindungAmount', 'pelindungDays',
  ]);
  assert.equal(r.payload.note, 'jaga kata-kata');
  assert.equal(r.payload.kirimDays, 7);
  assert.equal(r.payload.pelindung, false);
});

test('checkDecision: tolak mengabaikan semua tindakan', () => {
  const r = checkDecision({ ...base, decision: 'tolak', ban: true, kirimDays: 'x' });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.payload.kirim, false);
  assert.equal(r.payload.ban, false);
  assert.equal(r.payload.notify, false);
  assert.match(decisionSummary(r.payload), /Tolak/);
});

test('checkDecision: batas sama dengan bot', () => {
  assert.equal(checkDecision({ ...base, decision: '' }).ok, false);
  assert.equal(checkDecision({ ...base, entryId: 0 }).ok, false);
  assert.equal(checkDecision({ ...base, kirimDays: String(BATAS.maxDays + 1) }).ok, false);
  assert.equal(checkDecision({ ...base, kirimDays: '0' }).ok, true, '0 = permanen');
  assert.equal(checkDecision({ ...base, pelindung: true, pelindungAmount: '3' }).ok, false);
  assert.equal(checkDecision({ ...base, note: 'a'.repeat(BATAS.noteMax + 1) }).ok, false);
  const kosong = checkDecision({ ...base, kirim: false, notify: false });
  assert.equal(kosong.ok, false, 'tindak tanpa tindakan ditolak');
  assert.equal(checkDecision({ ...base, kirim: false, notify: true }).ok, true, 'peringatan saja boleh');
});

test('decisionSummary & sanctionLabel tanpa tanda pisah', () => {
  const r = checkDecision({ ...base, pelindung: true, pelindungAmount: '2', pelindungDays: '0', ban: true });
  assert.ok(r.ok);
  if (!r.ok) return;
  const teks = decisionSummary(r.payload);
  assert.match(teks, /permanen/);
  assert.doesNotMatch(teks, /[—–]| - /);
  const now = 1_000_000;
  assert.equal(sanctionLabel({ kind: 'kirim', until: null }, now), '🚫 Tulisan tidak dibagikan, permanen');
  assert.equal(sanctionLabel({ kind: 'pelindung', amount: 1, until: now + 2.5 * 86_400_000 }, now), '🛡️ Jatah pelindung dikurangi 1/minggu, sisa 3 hari');
});
