// Tes antrean tugas admin katalog (supabase/functions/_shared/topup/jobs.ts)
// dengan io palsu: pemindaian semua halaman, impor berpotongan, sinkron
// berantai, dan Gabung Pack otomatis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXCLUDED_CATEGORIES, EXCLUDED_PACKS, excludedCategory, LIMITS, MAX_STALLS, SCAN_PACKS, busyWait, runJob, scanRow, timing, type Job } from '../supabase/functions/_shared/topup/jobs.ts';
import type { IO } from '../supabase/functions/_shared/topup/service.ts';

type Call = { kind: string; name: string; args?: any };

function fakeIO(o: {
  rpc?: Record<string, (args: any) => any>;
  relay?: (method: string, path: string) => { status: number; data: any };
  select?: (q: string) => any[];
}) {
  const calls: Call[] = [];
  const io = {
    env: {} as any,
    async rpc(name: string, args: any) { calls.push({ kind: 'rpc', name, args }); return o.rpc?.[name]?.(args) ?? null; },
    async select(q: string) {
      calls.push({ kind: 'select', name: q });
      if (q.startsWith('topup_settings')) return [{ markup_pct: 5, markup_flat: 0, round_to: 100 }];
      return o.select?.(q) ?? [];
    },
    async relay(method: string, path: string) { calls.push({ kind: 'relay', name: `${method} ${path}` }); return o.relay?.(method, path) ?? { status: 504, data: {} }; },
    async duitku() { return {}; },
    async midtrans() { return { status: 500, data: {} }; },
    async doku() { return { status: 500, data: {} }; },
    async discord() {},
    async email() { return true; },
  } as unknown as IO;
  return { io, calls };
}

const job = (type: Job['type'], params: Record<string, unknown> = {}, id = 10): Job => ({ id, type, params, root_id: 1, parent_id: null });
const gamePage = (page: number, n = 2) => Array.from({ length: n }, (_, i) => ({ slug: `game-${page}-${i}`, name: `Game ${page}-${i}`, category: 'Game', pack: '1', denom_count: 5 }));
const sancayGame = (slug: string, name: string) => ({
  status: 200,
  data: {
    game: { slug, name, category: 'Game', fields: [{ name: 'target', label: 'ID', required: true }] },
    products: [
      { id: 1001, name: `${name} 56 Diamond`, price: 15000 },
      { id: 1002, name: `${name} 86 Diamond`, price: 22000, stock_status: 'out' },
    ],
  },
});

test('scanRow: ringkasan game Sancay lengkap dengan kunci keluarga dan kategori toko', () => {
  const r = scanRow({ slug: 'mobile-legends-pack16', name: 'Mobile Legends (ID)', category: 'Game', pack: 16, image: 'http://tidak-aman', denom_count: 422, locked: false });
  assert.equal(r.family_key, 'mobile legends (indonesia)');
  assert.equal(r.popular_rank, 1);
  assert.equal(r.pack, '16');
  assert.equal(r.image, null);
  assert.deepEqual(r.store_tags, ['mobile']);
});

test('catalog_scan: tidak berhenti di halaman pertama, lanjut berantai sampai halaman terakhir', async () => {
  const { io, calls } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    return { status: 200, data: { games: gamePage(page), page, last_page: 7 } };
  } });
  const a = await runJob(io, job('catalog_scan', { pack: '1' }));
  assert.equal(a.ok, true);
  assert.equal(calls.filter((c) => c.kind === 'relay').length, LIMITS.scanPages);
  assert.ok(calls.every((c) => c.kind !== 'relay' || c.name.includes('pack=1&')));
  assert.deepEqual(a.next, { type: 'catalog_scan', params: { pack: '1', page: 6, seen: 10, step: 1 } });
  const ups = calls.filter((c) => c.name === 'topup_sancay_catalog_upsert');
  assert.equal(ups.length, 5);
  assert.equal(ups[0].args.p_scan, 1);
  const b = await runJob(io, job('catalog_scan', { ...(a.next!.params), then_import: true }));
  assert.equal((b.result as any).done, true);
  assert.equal((b.result as any).games, 14);
  assert.equal(b.next?.type, 'import');
});

test('catalog_scan: tanpa last_page berhenti di halaman kosong', async () => {
  const { io } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    return { status: 200, data: { games: page < 3 ? gamePage(page) : [] } };
  } });
  const r = await runJob(io, job('catalog_scan', { pack: '1' }));
  assert.equal((r.result as any).done, true);
  assert.equal((r.result as any).games, 4);
  assert.equal(r.next, null);
});

test('catalog_scan: kegagalan relay dilaporkan, tidak dianggap katalog habis', async () => {
  const { io } = fakeIO({ relay: () => ({ status: 404, data: { message: 'Pack not found' } }) });
  const r = await runJob(io, job('catalog_scan', { pack: '1' }));
  assert.equal(r.ok, false);
  assert.match(r.error!, /Halaman 1/);
});

test('catalog_scan: relay kehabisan waktu dicoba lagi, menyerah setelah MAX_STALLS langkah', async () => {
  const { io } = fakeIO({ relay: () => ({ status: 504, data: { error: 'upstream_unreachable' } }) });
  let params: Record<string, unknown> = { pack: '1' };
  for (let n = 1; n <= MAX_STALLS; n++) {
    const r = await runJob(io, job('catalog_scan', params));
    assert.equal(r.ok, true);
    assert.equal((r.next!.params as any).stall, n);
    assert.equal((r.next!.params as any).page, 1);
    params = r.next!.params;
  }
  const end = await runJob(io, job('catalog_scan', params));
  assert.equal(end.ok, false);
  assert.match(end.error!, /tidak menjawab/);
  // Halaman berhasil menghapus hitungan macet.
  const ok = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    return { status: 200, data: { games: gamePage(page), page, last_page: 9 } };
  } });
  const r2 = await runJob(ok.io, job('catalog_scan', { pack: '1', page: 1, stall: 5 }));
  assert.equal((r2.next!.params as any).stall, undefined);
});

test('import: potongan kecil, kunci nominal ikut tersimpan, gagal dicatat, lalu berantai', async () => {
  const { io, calls } = fakeIO({
    rpc: { topup_import_next: () => ({ items: [{ slug: 'mobile-legends-pack16', pack: '16' }, { slug: 'rusak', pack: null }], left: 9 }) },
    relay: (_m, path) => (path === '/products/rusak' ? { status: 404, data: { message: 'tidak ada' } } : sancayGame('mobile-legends-pack16', 'MOBILE LEGENDS')),
  });
  const r = await runJob(io, job('import'));
  assert.equal(r.ok, true);
  const sync = calls.find((c) => c.name === 'topup_sync_apply')!;
  assert.equal(sync.args.p_game.sancay_pack, '16');
  assert.equal(sync.args.p_products[0].id, 1001);
  assert.equal(sync.args.p_products[0].match_key, 'diamond:56');
  assert.equal(sync.args.p_products[1].in_stock, false);
  const marks = calls.filter((c) => c.name === 'topup_import_mark');
  assert.deepEqual(marks.map((m) => [m.args.p_slug, m.args.p_error]), [['mobile-legends-pack16', null], ['rusak', 'tidak ada']]);
  const meta = calls.find((c) => c.name === 'topup_games_meta_apply')!;
  assert.equal(meta.args.p_items[0].slug, 'mobile-legends-pack16');
  assert.deepEqual((r.result as any).failed, [{ slug: 'rusak', error: 'tidak ada' }]);
  assert.equal(r.next?.type, 'import');
  // Game impor tidak pernah dinyalakan oleh antrean.
  assert.ok(!calls.some((c) => JSON.stringify(c.args ?? {}).includes('"active":true')));
});

test('import: habis = selesai lalu Gabung Pack otomatis (kecuali dimatikan)', async () => {
  const { io } = fakeIO({ rpc: { topup_import_next: () => ({ items: [], left: 0 }) } });
  const a = await runJob(io, job('import'));
  assert.equal((a.result as any).done, true);
  assert.equal(a.next?.type, 'auto_merge');
  const b = await runJob(io, job('import', { merge: false }));
  assert.equal(b.next, null);
});

test('import daftar slug: dipotong per LIMITS.importGames', async () => {
  const slugs = Array.from({ length: 11 }, (_, i) => `g-${i}`);
  const { io, calls } = fakeIO({ relay: (_m, path) => sancayGame(path.split('/').pop()!, 'Game') });
  const r = await runJob(io, job('import', { slugs }));
  assert.equal(calls.filter((c) => c.name === 'topup_sync_apply').length, LIMITS.importGames);
  assert.equal((r.next?.params as any).offset, LIMITS.importGames);
  assert.ok(!calls.some((c) => c.name === 'topup_import_next'));
});

test('sync_all: semua game (bukan hanya aktif) berantai per 10 dengan laporan perubahan', async () => {
  const { io } = fakeIO({
    select: (q) => (q.startsWith('topup_games?select=slug') ? Array.from({ length: LIMITS.syncGames }, (_, i) => ({ slug: `g-${i}` })) : []),
    relay: (_m, path) => sancayGame(path.split('/').pop()!, 'Game'),
    rpc: { topup_sync_apply: () => ({ products: 2, new: 0, cost_changed: 1, stock_changed: 1, gone: 0 }) },
  });
  const r = await runJob(io, job('sync_all'));
  assert.equal((r.result as any).synced, 10);
  assert.equal((r.result as any).cost_changed, 10);
  assert.deepEqual(r.next, { type: 'sync_all', params: { offset: 10, step: 1 } });
});

test('auto_merge: rencana keluarga dikirim ke topup_merge_apply, alasan dilewati dilaporkan', async () => {
  const F = [{ name: 'target', required: true }, { name: 'zone', required: true }];
  const { io, calls } = fakeIO({ rpc: {
    topup_family_candidates: () => [
      { slug: 'mobile-legends-pack16', name: 'Mobile Legends (ID)', fields: F, product_count: 422 },
      { slug: 'mobile-legends-id', name: 'Mobile Legends (Indonesia)', fields: F, product_count: 20 },
      { slug: 'ml-id-7', name: 'MOBILE LEGENDS (ID)', fields: [{ name: 'target', required: true }], product_count: 30 },
    ],
    topup_merge_apply: (a) => ({ ok: true, merged: a.p_members, skipped: [] }),
  } });
  const r = await runJob(io, job('auto_merge'));
  const m = calls.find((c) => c.name === 'topup_merge_apply')!;
  assert.equal(m.args.p_root, 'mobile-legends-pack16');
  assert.deepEqual(m.args.p_members, ['mobile-legends-id']);
  assert.equal((r.result as any).merged, 1);
  assert.deepEqual((r.result as any).skipped, [{ root: 'mobile-legends-pack16', slug: 'ml-id-7', reason: 'isian akun berbeda' }]);
});

test('search pack all, slug tidak valid, dan jenis tidak dikenal', async () => {
  const { io, calls } = fakeIO({
    relay: () => ({ status: 200, data: { games: [{ slug: 'genshin-impact', name: 'Genshin Impact' }], page: 1, last_page: 3 } }),
    select: () => [{ slug: 'genshin-impact', active: false, merge_into: null }],
  });
  const s = await runJob(io, job('search', { q: 'genshin', pack: 'all' }));
  assert.equal(calls[0].name, 'GET /products?q=genshin&pack=all');
  assert.equal((s.result as any).games[0].in_store, true);
  assert.equal((s.result as any).last_page, 3);
  assert.equal((await runJob(io, job('add_game', { slug: '../x' }))).ok, false);
  assert.equal((await runJob(io, job('refund' as any))).ok, false);
});

test('rantai berhenti di batas langkah', async () => {
  const { io } = fakeIO({ relay: () => ({ status: 200, data: { games: gamePage(1), last_page: 99 } }) });
  const r = await runJob(io, job('catalog_scan', { step: LIMITS.maxSteps }));
  assert.equal(r.next, null);
});

// Sancay membatasi laju katalog. Jeda diganti supaya tes tidak menunggu sungguhan.
const waits: number[] = [];
timing.pause = async (ms: number) => { waits.push(ms); };
const BUSY = { status: 429, data: { message: 'Catalogue processing is temporarily busy. Retry after 10 seconds.' } };

test('busyWait: pesan sibuk Sancay dikenali, galat biasa tidak', () => {
  assert.equal(busyWait(429, BUSY.data.message), 11);
  assert.equal(busyWait(503, 'Catalogue processing is temporarily busy. Retry after 90 seconds.'), 20);
  assert.equal(busyWait(null, 'Too Many Requests'), 10);
  assert.equal(busyWait(404, 'Game not found'), null);
  assert.equal(busyWait(null, 'HTTP 504'), 10);
  assert.equal(busyWait(500, 'internal'), 10);
  assert.equal(busyWait(null, 'internal'), 10);
  assert.equal(busyWait(null, 'Game not found'), null);
  assert.equal(busyWait(400, 'bad_path'), null);
});

test('catalog_scan: Sancay sibuk ditunggu lalu dicoba lagi, bukan gagal', async () => {
  waits.length = 0;
  let n = 0;
  const { io } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    if (page === 2 && n++ < 2) return BUSY;
    return { status: 200, data: { games: gamePage(page), page, last_page: 3 } };
  } });
  const r = await runJob(io, job('catalog_scan', { pack: '1' }));
  assert.equal(r.ok, true);
  assert.equal((r.result as any).done, true);
  assert.equal((r.result as any).games, 6);
  assert.equal(waits.filter((w) => w === 11_000).length, 2);
});

test('catalog_scan: tetap sibuk = lanjut di langkah berikut dari halaman yang sama', async () => {
  const { io } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    return page === 1 ? { status: 200, data: { games: gamePage(1), page: 1, last_page: 4 } } : BUSY;
  } });
  const r = await runJob(io, job('catalog_scan', { pack: '1' }));
  assert.equal(r.ok, true);
  assert.equal((r.result as any).busy, true);
  assert.deepEqual(r.next, { type: 'catalog_scan', params: { pack: '1', page: 2, seen: 2, stall: 1, step: 1 } });
});

test('import: game yang terkena batas laju tidak ditandai gagal dan diambil lagi', async () => {
  const marks: any[] = [];
  const { io } = fakeIO({
    rpc: {
      topup_import_next: () => ({ items: [{ slug: 'aaa', pack: '1' }, { slug: 'bbb', pack: '1' }], left: 5 }),
      topup_import_mark: (a: any) => { marks.push(a); return null; },
      topup_sync_apply: () => ({ products: 2 }),
    },
    relay: (_m, path) => (path === '/products/aaa' ? sancayGame('aaa', 'Aaa') : BUSY),
  });
  const r = await runJob(io, job('import', {}));
  assert.equal(r.ok, true);
  assert.equal((r.result as any).busy, true);
  assert.equal((r.result as any).imported, 1);
  assert.deepEqual(marks.map((m) => m.p_slug), ['aaa']);
  assert.equal(r.next?.type, 'import');
});

test('catalog_scan semua pack: pack satu per satu, pack 10 dilewati', async () => {
  assert.ok(!SCAN_PACKS.includes('10'));
  assert.deepEqual([...EXCLUDED_PACKS], ['10']);
  const { io, calls } = fakeIO({ relay: (_m, path) => {
    const q = new URLSearchParams(path.split('?')[1]);
    const page = Number(q.get('page'));
    // Baris pack 10 yang ikut terselip tetap tidak disimpan.
    const games = [...gamePage(page), { slug: `kode-pc-${page}`, name: 'Kunci Steam', category: 'Game Keys', pack: '10' }];
    return { status: 200, data: { games, page, last_page: 2 } };
  } });
  const a = await runJob(io, job('catalog_scan', { pack: 'all', then_import: true }));
  assert.equal(a.ok, true);
  assert.ok(calls.filter((c) => c.kind === 'relay').every((c) => c.name.includes('pack=1&')));
  const ups = calls.filter((c) => c.name === 'topup_sancay_catalog_upsert');
  assert.ok(ups.every((u) => u.args.p_rows.every((r: any) => r.pack !== '10')));
  assert.equal((a.result as any).games, 4);
  assert.equal(a.next?.type, 'catalog_scan');
  const np = a.next!.params as any;
  assert.equal(np.pack, '2');
  assert.equal(np.page, 1);
  assert.equal(np.then_import, true);
  assert.ok(!np.packs.includes('10') && !np.packs.includes('1'));
  // Pack terakhir selesai baru lanjut impor.
  const z = await runJob(io, job('catalog_scan', { pack: '20', packs: ['20'], page: 1, then_import: true }));
  assert.equal((z.result as any).done, true);
  assert.equal(z.next?.type, 'import');
  // Pack 10 yang diminta langsung ditolak tanpa memanggil Sancay.
  const before = calls.length;
  const x = await runJob(io, job('catalog_scan', { pack: '10' }));
  assert.equal(x.ok, false);
  assert.equal(calls.length, before);
});

test('catalog_scan: anggaran waktu langkah berlaku juga di dalam penantian sibuk', async () => {
  const realNow = Date.now;
  const realPause = timing.pause;
  let t = 1_000_000;
  Date.now = () => t;
  // Setiap permintaan lambat 14 detik, setiap penantian memajukan jam.
  timing.pause = async (ms: number) => { t += ms; };
  try {
    const { io } = fakeIO({ relay: () => { t += 14_000; return BUSY; } });
    const r = await runJob(io, job('catalog_scan', { pack: '1' }));
    assert.equal(r.ok, true);
    assert.equal((r.result as any).busy, true);
    assert.ok(t - 1_000_000 <= 60_000 + 14_000, `langkah memakan ${t - 1_000_000} md`);
  } finally {
    Date.now = realNow;
    timing.pause = realPause;
  }
});

test('import: game yang terus lambat dicatat gagal setelah MAX_STALLS langkah, impor lanjut', async () => {
  const marks: any[] = [];
  const { io } = fakeIO({
    rpc: {
      topup_import_next: () => ({ items: [{ slug: 'macet', pack: '1' }, { slug: 'bbb', pack: '1' }], left: 2 }),
      topup_import_mark: (a: any) => { marks.push(a); return null; },
    },
    relay: () => ({ status: 504, data: { error: 'relay_unreachable' } }),
  });
  let params: Record<string, unknown> = {};
  for (let n = 1; n < MAX_STALLS; n++) {
    const r = await runJob(io, job('import', params));
    assert.equal((r.next!.params as any).stall, n);
    assert.equal(marks.length, 0);
    params = r.next!.params;
  }
  const r = await runJob(io, job('import', params));
  assert.deepEqual(marks.map((m) => m.p_slug), ['macet']);
  assert.equal(r.next?.type, 'import');
  assert.equal((r.next!.params as any).stall, undefined);
});

test('catalog_scan: pack yang tidak ada (Sancay mengabaikan filter) dilewati, tidak dibaca 1.308 halaman', async () => {
  const { io, calls } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    // Isi campuran pack lain, seperti seluruh katalog.
    const games = [
      { slug: `lain-${page}-a`, name: 'A', category: 'Game', pack: '1' },
      { slug: `lain-${page}-b`, name: 'B', category: 'Game Keys', pack: '10' },
    ];
    return { status: 200, data: { games, page, last_page: 1308 } };
  } });
  const r = await runJob(io, job('catalog_scan', { pack: 'all', packs: ['3', '4'], page: 1 }));
  assert.equal(calls.filter((c) => c.kind === 'relay').length, 1);
  assert.equal(calls.filter((c) => c.name === 'topup_sancay_catalog_upsert').length, 0);
  assert.equal((r.result as any).pack_done, true);
  assert.equal((r.next!.params as any).pack, '4');
});

test('Game Keys dan Software tidak dijual: dibuang saat pindai, dilewati sinkron semua', async () => {
  assert.deepEqual([...EXCLUDED_CATEGORIES], ['Game Keys', 'Software']);
  assert.ok(excludedCategory('Game Keys') && excludedCategory(' software ') && !excludedCategory('Game') && !excludedCategory(null));
  // Halaman pack yang benar tetapi seluruhnya Game Keys: baris dibuang, pack TIDAK
  // dianggap tidak ada (halaman berikut tetap dibaca).
  const { io, calls } = fakeIO({ relay: (_m, path) => {
    const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
    const games = page === 1
      ? [{ slug: 'kunci-a', name: 'Kunci A', category: 'Game Keys', pack: '1' }, { slug: 'lisensi-b', name: 'Lisensi B', category: 'Software', pack: '1' }]
      : [{ slug: 'game-c', name: 'Game C', category: 'Game', pack: '1' }];
    return { status: 200, data: { games, page, last_page: 2 } };
  } });
  const r = await runJob(io, job('catalog_scan', { pack: '1', packs: ['1'] }));
  assert.equal(r.ok, true);
  const rows = calls.filter((c) => c.name === 'topup_sancay_catalog_upsert').flatMap((u) => u.args.p_rows);
  assert.deepEqual(rows.map((x: any) => x.slug), ['game-c']);
  assert.equal(calls.filter((c) => c.kind === 'relay').length, 2);
  // Sinkron semua game menyaring kategori di query, kategori kosong tetap ikut.
  const s = fakeIO({});
  await runJob(s.io, job('sync_all'));
  const q = s.calls.find((c) => c.kind === 'select')!.name;
  assert.ok(q.includes('or=(category.is.null,category.not.in.(%22Game%20Keys%22,%22Software%22))'), q);
});

test('sync_all: Sancay sibuk ditunggu lalu diulang, only_active memuat anggota Gabung Pack', async () => {
  let n = 0;
  const { io, calls } = fakeIO({
    select: () => [{ slug: 'a' }, { slug: 'b' }],
    relay: (_m, path) => ++n === 2 ? { status: 429, data: { message: 'Catalogue processing is temporarily busy. Retry after 10 seconds.' } } : sancayGame(path.split('/').pop()!, 'Game'),
    rpc: { topup_sync_apply: () => ({ products: 1 }) },
  });
  const r = await runJob(io, job('sync_all', { only_active: true }));
  assert.equal((r.result as any).synced, 2);
  assert.deepEqual((r.result as any).failed, []);
  assert.ok(calls.find((c) => c.kind === 'select')!.name.includes('or=(active.eq.true,merge_into.not.is.null)'));
});

test('sync_all: sibuk terus melanjutkan dari game yang sama, menyerah setelah MAX_STALLS', async () => {
  const sibuk = () => fakeIO({ select: () => [{ slug: 'a' }], relay: () => ({ status: 429, data: {} }) });
  const r = await runJob(sibuk().io, job('sync_all', { offset: 20 }));
  assert.deepEqual(r.next, { type: 'sync_all', params: { offset: 20, stall: 1, step: 1 } });
  const akhir = await runJob(sibuk().io, job('sync_all', { offset: 20, stall: MAX_STALLS - 1 }));
  assert.equal((akhir.result as any).failed.length, 1);
  assert.equal((akhir.result as any).done, true);
});
