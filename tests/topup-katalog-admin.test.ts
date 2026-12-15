// Tampilan CMS katalog besar: ringkasan tugas antrean, rantai, status nominal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bisaUlang, kunciNominal, rangkumRantai, ringkasTugas, statusNominal, JOB_LABEL, type JobRow, type NominalKeluarga } from '../src/lib/topup/katalog-admin.ts';
import { JOB_TYPES } from '../supabase/functions/_shared/topup/jobs.ts';

const job = (o: Partial<JobRow>): JobRow => ({ id: 1, type: 'import', status: 'done', created_at: '2026-12-15T00:00:00Z', ...o });

test('setiap jenis tugas antrean punya label', () => {
  for (const t of JOB_TYPES) assert.ok(JOB_LABEL[t], t);
});

test('ringkasTugas menulis hasil impor, pindai, sinkron, gabung tanpa tanda pisah', () => {
  const s = [
    ringkasTugas(job({ result: { imported: 8, failed: [{ slug: 'x', error: 'e' }], left: 30 } })),
    ringkasTugas(job({ type: 'catalog_scan', result: { games: 400, next_page: 6 } })),
    ringkasTugas(job({ type: 'catalog_scan', result: { games: 2400, pages: 48, done: true } })),
    ringkasTugas(job({ type: 'sync_all', result: { synced: 10, cost_changed: 2, stock_changed: 1, new: 3 } })),
    ringkasTugas(job({ type: 'auto_merge', result: { merged: 4, families: 9, skipped: [{}] } })),
    ringkasTugas(job({ status: 'error', error: 'Relay tidak menjawab' })),
  ];
  assert.match(s[0], /8 game diimpor, 1 gagal, sisa 30/);
  assert.match(s[1], /lanjut halaman 6/);
  assert.match(s[2], /2400 game Sancay terbaca dari 48 halaman/);
  assert.match(s[3], /2 modal berubah/);
  assert.match(s[4], /4 game digabung dari 9 keluarga, 1 dilewati/);
  assert.equal(s[5], 'Relay tidak menjawab');
  for (const t of s) assert.doesNotMatch(t, /—|–| - /);
});

test('rangkumRantai menjumlah langkah, kegagalan, dan status rantai', () => {
  const root = job({ id: 10, type: 'catalog_scan', result: { games: 300, next_job: 11 } });
  const anak = [
    job({ id: 11, type: 'catalog_scan', parent_id: 10, root_id: 10, result: { games: 600, done: true, next_job: 12 } }),
    job({ id: 12, parent_id: 11, root_id: 10, result: { imported: 8, failed: [{ slug: 'a', error: 'kosong' }], next_job: 13 } }),
    job({ id: 13, parent_id: 12, root_id: 10, status: 'running' }),
    job({ id: 99, root_id: 50 }),
  ];
  const [c] = rangkumRantai([root], anak);
  assert.equal(c.langkah, 4);
  assert.equal(c.status, 'running');
  assert.equal(c.total.games, 600);
  assert.equal(c.total.imported, 8);
  assert.deepEqual(c.gagalList, [{ slug: 'a', error: 'kosong' }]);
  assert.equal(c.terakhir.id, 13);

  const selesaiTapiLanjut = rangkumRantai([job({ id: 1, result: { next_job: 2 } })], []);
  assert.equal(selesaiTapiLanjut[0].status, 'running');
  const batal = rangkumRantai([job({ id: 1, status: 'cancelled' })], [job({ id: 2, root_id: 1, status: 'done' })]);
  assert.equal(batal[0].status, 'cancelled');
});

test('bisaUlang hanya untuk gagal atau macet', () => {
  const now = Date.parse('2026-12-15T01:00:00Z');
  assert.equal(bisaUlang(job({ status: 'error' }), now), true);
  assert.equal(bisaUlang(job({ status: 'done' }), now), false);
  assert.equal(bisaUlang(job({ status: 'queued', created_at: '2026-12-15T00:59:30Z' }), now), false);
  assert.equal(bisaUlang(job({ status: 'queued', created_at: '2026-12-15T00:50:00Z' }), now), true);
  assert.equal(bisaUlang(job({ status: 'running', started_at: '2026-12-15T00:55:00Z' }), now), false);
  assert.equal(bisaUlang(job({ status: 'running', started_at: '2026-12-15T00:40:00Z' }), now), true);
});

test('statusNominal dan kunciNominal mengikuti urutan topup_dedupe', () => {
  const n = (o: Partial<NominalKeluarga>): NominalKeluarga => ({
    id: 1, game_slug: 'ml', name: '86 Diamonds', denom_label: '86 Diamonds', cost: 20000, in_stock: true, active: true, gone: false,
    dup_of: null, match_key: 'diamond:86', match_ok: true, match_override: null, ...o,
  });
  const menang = n({ id: 2, game_slug: 'ml-pack7' });
  const byId = new Map([[2, menang]]);
  assert.equal(statusNominal(n({ dup_of: 2 }), byId).label, 'Diganti #2 (ml-pack7)');
  assert.equal(statusNominal(n({ gone: true }), byId).label, 'Hilang dari Sancay');
  assert.equal(statusNominal(n({ match_ok: false }), byId).tone, 'warn');
  assert.equal(statusNominal(n({ match_ok: false, match_override: 'diamond:86' }), byId).tone, 'ok');
  assert.equal(statusNominal(n({ in_stock: false }), byId).tone, 'bad');
  assert.equal(kunciNominal(n({})), 'diamond:86');
  assert.equal(kunciNominal(n({ match_override: 'x' })), 'admin: x');
  assert.equal(kunciNominal(n({ match_ok: false, denom_label: '  Paket  Aneh ' })), 'nama: paket aneh');
});
