// Antrean tugas admin katalog (docs/TOPUP-KATALOG-BESAR.md §4). Dijalankan
// Edge Function topup-jobs untuk satu baris topup_admin_jobs. Tugas besar
// dipecah: satu panggilan mengerjakan satu potong (beberapa halaman Sancay
// atau beberapa game), lalu mengantrekan potongan berikutnya. Tidak ada
// polling: potongan berikut berjalan karena INSERT-nya memicu pg_net.
//
// Yang TIDAK pernah dilakukan antrean: uang (refund, saldo), membuka toko,
// menyalakan game, atau mengubah harga di luar aturan markup yang sudah ada.
// Game hasil impor selalu MATI sampai admin menyalakannya di CMS.

import { familyKey, planFamilies, popularRank, storeTags, type GameLite } from './catalog.ts';
import { packOf, sancaySearchPath, searchGames, searchOptions } from './logic.ts';
import { previewSancayGame, syncGame, type IO } from './service.ts';

export const JOB_TYPES = ['catalog_scan', 'search', 'preview', 'add_game', 'import', 'sync', 'sync_all', 'auto_merge'] as const;
export type JobType = typeof JOB_TYPES[number];

export interface Job { id: number; type: JobType; params: Record<string, any>; root_id: number; parent_id: number | null }
export interface JobOutcome { ok: boolean; result?: unknown; error?: string; next?: { type: JobType; params: Record<string, unknown> } | null }

/** Batas per potongan supaya satu panggilan Edge Function selesai jauh di bawah batas waktunya. */
export const LIMITS = { scanPages: 5, importGames: 8, syncGames: 10, maxSteps: 1000 } as const;

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** Jeda antar panggilan. Bisa diganti di tes supaya tidak menunggu sungguhan. */
export const timing = { pause: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
const pause = (ms: number) => timing.pause(ms);

/**
 * Sancay membatasi laju katalog ("Catalogue processing is temporarily busy.
 * Retry after 10 seconds."). Kembalikan lama tunggu dalam detik (maks. 20)
 * bila pesan atau status menandakan sibuk, atau null bila galat biasa.
 */
export function busyWait(status: number | null, message: unknown): number | null {
  const m = String(message ?? '');
  const sibuk = status === 429 || /temporarily busy|retry after|too many requests|rate limit/i.test(m);
  // Sancay lambat: relay atau tunnel kehabisan waktu (504 upstream_unreachable,
  // 500 internal saat membaca respons, 504 relay_unreachable dari Edge). Sama-sama
  // sementara, jadi ditunggu dan dicoba lagi, dengan batas langkah macet (MAX_STALLS).
  const lambat = (status !== null && [500, 502, 503, 504].includes(status))
    || /^(internal|upstream_unreachable|relay_unreachable|(Relay|HTTP) 50[0234])$/.test(m.trim());
  if (!sibuk && !lambat) return null;
  if (!sibuk) return 10;
  const s = Number(/retry after\s+(\d+)/i.exec(m)?.[1]);
  return Math.min(20, Math.max(3, Number.isFinite(s) && s > 0 ? s + 1 : 10));
}
/**
 * Pack Sancay yang tidak masuk Vanillate Store (keputusan pemilik 2026-12-15):
 * pack 10 berisi sekitar 75 ribu Steam CD Key, DLC, dan lisensi software, bukan
 * top up ke ID akun. Pindai "semua" berarti pack 1 sampai 20 satu per satu
 * tanpa pack ini; baris pack ini juga dibuang bila tetap terbawa.
 */
export const EXCLUDED_PACKS = ['10'] as const;
/**
 * Kategori Sancay yang tidak dijual di Vanillate Store (keputusan pemilik
 * 2026-12-16): Game Keys dan Software adalah kode lisensi, bukan top up ke ID
 * akun, sama seperti pack 10. Pindai katalog membuang barisnya, dan sinkron
 * semua game melewatinya. Game lama dari kategori ini tetap ada (tidak
 * dihapus), disembunyikan dan diberi catatan.
 */
export const EXCLUDED_CATEGORIES = ['Game Keys', 'Software'] as const;
export function excludedCategory(c: unknown): boolean {
  const v = String(c ?? '').trim().toLowerCase();
  return (EXCLUDED_CATEGORIES as readonly string[]).some((x) => x.toLowerCase() === v);
}
/** Saringan PostgREST: kategori kosong tetap ikut, kategori di atas tidak. */
const CATEGORY_FILTER = `&or=(category.is.null,category.not.in.(${EXCLUDED_CATEGORIES.map((c) => encodeURIComponent(`"${c}"`)).join(',')}))`;
export const SCAN_PACKS: string[] = Array.from({ length: 20 }, (_, i) => String(i + 1)).filter((x) => !(EXCLUDED_PACKS as readonly string[]).includes(x));

/** Berapa kali satu permintaan yang sibuk dicoba lagi dalam satu langkah. */
const BUSY_TRIES = 3;
/** Langkah berturut-turut tanpa kemajuan karena Sancay sibuk atau lambat sebelum menyerah. */
export const MAX_STALLS = 8;
const stallOf = (p: Record<string, any>) => Math.max(0, Number(p.stall) || 0);
const noStall = (p: Record<string, any>) => { const { stall: _s, ...rest } = p; return rest; };
/** Satu langkah berhenti menunggu Sancay setelah sekitar 60 detik, lalu lanjut di langkah berikut. */
export const STEP_BUDGET_MS = 60_000;

/** Langkah ke berapa dalam rantai (dibawa di params.step). */
function stepOf(p: Record<string, any>): number {
  const n = Number(p?.step);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

function chain(type: JobType, params: Record<string, any>, extra: Record<string, unknown>) {
  const step = stepOf(params) + 1;
  if (step > LIMITS.maxSteps) return null;
  return { type, params: { ...params, ...extra, step } };
}

/** Baris katalog Sancay (topup_sancay_catalog) dari satu game hasil daftar /products. */
export function scanRow(g: any) {
  const name = String(g?.name ?? g?.slug ?? '').slice(0, 120);
  const count = Number.isInteger(g?.denom_count) ? g.denom_count : null;
  return {
    slug: String(g?.slug ?? ''),
    name,
    category: g?.category ? String(g.category).slice(0, 40) : null,
    publisher: g?.publisher ? String(g.publisher).slice(0, 80) : null,
    image: typeof g?.image === 'string' && /^https:\/\//.test(g.image) ? g.image : null,
    pack: packOf(g?.pack, g?.pack_id, g?.pack_name, g?.pack_no),
    locked: Boolean(g?.locked ?? g?.is_locked ?? false),
    from_price: Number.isInteger(g?.from_price) ? g.from_price : null,
    denom_count: count,
    family_key: familyKey(name),
    popular_rank: popularRank(name),
    store_tags: storeTags(name, g?.category, count ?? 0),
  };
}

/** Kategori toko dan peringkat populer untuk satu game yang baru disinkron. */
function metaOf(slug: string, name: string, category: unknown, products: number) {
  return { slug, store_tags: storeTags(name, category, products), popular_rank: popularRank(name) };
}

async function runSearch(io: IO, p: Record<string, any>): Promise<JobOutcome> {
  const o = searchOptions({ q: p.q, page: p.page, pack: p.pack, category: p.category });
  // pack 'all' (lewat searchOptions) = lintas semua pack, supaya pack di luar 1 dan 7 ikut terlihat.
  const r = await io.relay('GET', sancaySearchPath(o));
  if (r.status !== 200) return { ok: false, error: r.data?.message ?? r.data?.error ?? `Relay ${r.status}` };
  const games = searchGames(r.data, o.pack).slice(0, 100);
  const slugs = games.map((g: any) => g.slug).filter((s: unknown) => typeof s === 'string' && SLUG.test(s));
  const have = slugs.length ? await io.select(`topup_games?slug=in.(${slugs.join(',')})&select=slug,active,merge_into`) : [];
  const bySlug = new Map(have.map((g: any) => [g.slug, g]));
  return {
    ok: true,
    result: {
      q: o.q, page: r.data?.page ?? o.page, last_page: r.data?.last_page ?? 1,
      games: games.map((g: any) => ({ ...g, in_store: bySlug.has(g.slug), active: Boolean((bySlug.get(g.slug) as any)?.active), merge_into: (bySlug.get(g.slug) as any)?.merge_into ?? null })),
    },
  };
}

async function runScan(io: IO, job: Job): Promise<JobOutcome> {
  const p = job.params;
  let page = Number.isInteger(p.page) && p.page > 0 ? p.page : 1;
  // "Semua pack" = antrean pack satu per satu (SCAN_PACKS), bukan daftar gabungan
  // Sancay yang didominasi pack 10. p.packs = pack yang masih menunggu.
  const queue: string[] = Array.isArray(p.packs)
    ? p.packs.map((x: unknown) => packOf(x)).filter((x: string | null): x is string => Boolean(x) && !(EXCLUDED_PACKS as readonly string[]).includes(x!))
    : p.pack === undefined || p.pack === 'all' ? [...SCAN_PACKS] : [];
  const pack = queue.length ? queue[0] : packOf(p.pack) ?? SCAN_PACKS[0];
  const rest = queue.slice(1);
  if ((EXCLUDED_PACKS as readonly string[]).includes(pack)) {
    return { ok: false, error: `Pack ${pack} tidak dipindai: isinya kode game PC, DLC, dan software, bukan top up (keputusan pemilik 2026-12-15).` };
  }
  let seen = Number(p.seen) || 0;
  let last = 1;
  const start = Date.now();
  for (let i = 0; i < LIMITS.scanPages && (i === 0 || Date.now() - start < STEP_BUDGET_MS); i++) {
    let r = await io.relay('GET', `/products?pack=${pack}&page=${page}`);
    // Sancay sibuk: tunggu sesuai yang diminta lalu coba lagi. Masih sibuk =
    // lanjut di langkah berikutnya dari halaman yang sama (bukan gagal).
    for (let t = 0; r.status !== 200 && t < BUSY_TRIES; t++) {
      const wait = busyWait(r.status, r.data?.message ?? r.data?.error);
      // Anggaran waktu langkah juga berlaku di dalam penantian: bila habis,
      // berhenti di sini dan lanjut di langkah berikut (bukan gagal).
      if (wait === null || Date.now() - start + wait * 1000 > STEP_BUDGET_MS) break;
      await pause(wait * 1000);
      r = await io.relay('GET', `/products?pack=${pack}&page=${page}`);
    }
    if (r.status !== 200 && busyWait(r.status, r.data?.message ?? r.data?.error) !== null) {
      const stall = (i === 0 ? stallOf(p) : 0) + 1;
      if (stall > MAX_STALLS) {
        return { ok: false, error: `Halaman ${page} pack ${pack}: Sancay tidak menjawab setelah ${MAX_STALLS} langkah (${r.data?.message ?? r.data?.error ?? `Relay ${r.status}`}). Jalankan ulang nanti.` };
      }
      return { ok: true, result: { done: false, busy: true, pack, next_page: page, games: seen, stall }, next: chain('catalog_scan', noStall(p), { pack, ...(queue.length ? { packs: queue } : {}), page, seen, stall }) };
    }
    if (r.status !== 200) return { ok: false, error: `Halaman ${page}: ${r.data?.message ?? r.data?.error ?? `Relay ${r.status}`}` };
    const all = (Array.isArray(r.data?.games) ? r.data.games : []).map(scanRow).filter((g: any) => SLUG.test(g.slug));
    // Hanya baris pack yang diminta. Pack yang tidak ada di Sancay (mis. 3)
    // tidak ditolak: Sancay mengabaikan filter dan mengembalikan seluruh
    // katalog (1.308 halaman, terlihat 2026-12-15). Halaman berisi tanpa satu
    // pun baris pack ini = filter tidak berlaku, pack dianggap selesai.
    const rows = all.filter((g: any) => (g.pack ?? pack) === pack && !(EXCLUDED_PACKS as readonly string[]).includes(g.pack ?? pack) && !excludedCategory(g.category));
    if (rows.length) await io.rpc('topup_sancay_catalog_upsert', { p_rows: rows, p_scan: job.root_id });
    seen += rows.length;
    const ignored = all.length > 0 && !all.some((g: any) => (g.pack ?? pack) === pack);
    last = Number.isInteger(r.data?.last_page) ? r.data.last_page : (all.length ? page + 1 : page);
    // Jangan menganggap halaman pertama sebagai seluruh katalog: lanjut sampai
    // halaman terakhir yang disebut Sancay, atau sampai halaman kosong.
    if (!all.length || ignored || page >= last) {
      if (rest.length) {
        return { ok: true, result: { done: false, pack, pack_done: true, games: seen, next_pack: rest[0] },
                 next: chain('catalog_scan', noStall(p), { pack: rest[0], packs: rest, page: 1, seen }) };
      }
      const next = p.then_import ? { type: 'import' as const, params: { popular_only: Boolean(p.popular_only), merge: p.merge !== false } } : null;
      return { ok: true, result: { done: true, pages: page, games: seen, pack }, next };
    }
    page += 1;
    await pause(300);
  }
  return { ok: true, result: { done: false, pack, next_page: page, last_page: last, games: seen },
           next: chain('catalog_scan', noStall(p), { pack, ...(queue.length ? { packs: queue } : {}), page, seen }) };
}

async function runImport(io: IO, job: Job): Promise<JobOutcome> {
  const p = job.params;
  const explicit: string[] = Array.isArray(p.slugs) ? p.slugs.filter((s: unknown) => typeof s === 'string' && SLUG.test(s)).slice(0, 200) : [];
  let items: { slug: string; pack: string | null }[];
  let left = 0;
  let offset = Number(p.offset) || 0;
  if (explicit.length) {
    items = explicit.slice(offset, offset + LIMITS.importGames).map((slug) => ({ slug, pack: null }));
    offset += items.length;
    left = Math.max(0, explicit.length - offset);
  } else {
    const r = await io.rpc('topup_import_next', { p_root: job.root_id, p_limit: LIMITS.importGames, p_popular_only: Boolean(p.popular_only) });
    items = Array.isArray(r?.items) ? r.items : [];
    left = Math.max(0, Number(r?.left ?? 0) - items.length);
  }
  const done: unknown[] = [];
  const failed: unknown[] = [];
  const meta: unknown[] = [];
  let busy = false;
  let stalledOut = false;
  const start = Date.now();
  for (const it of items) {
    if (done.length + failed.length > 0 && Date.now() - start > STEP_BUDGET_MS) { busy = true; break; }
    let r = await syncGame(io, it.slug, packOf(it.pack));
    for (let t = 0; !r.ok && t < BUSY_TRIES; t++) {
      const wait = busyWait(null, r.error);
      if (wait === null || Date.now() - start + wait * 1000 > STEP_BUDGET_MS) break;
      await pause(wait * 1000);
      r = await syncGame(io, it.slug, packOf(it.pack));
    }
    if (!r.ok && busyWait(null, r.error) !== null) {
      // Sancay masih sibuk atau lambat: game ini tidak ditandai, jadi diambil lagi
      // di langkah berikut. Bila macet MAX_STALLS langkah di game yang sama, game
      // itu dicatat gagal supaya tidak menahan seluruh impor.
      if (done.length + failed.length === 0 && stallOf(p) + 1 >= MAX_STALLS) {
        failed.push({ slug: it.slug, error: r.error });
        if (!explicit.length) await io.rpc('topup_import_mark', { p_slug: it.slug, p_root: job.root_id, p_error: r.error ?? 'gagal' });
        stalledOut = true;
      }
      busy = true;
      break;
    }
    if (r.ok) {
      done.push({ slug: it.slug, products: r.products });
      meta.push(metaOf(it.slug, r.name ?? it.slug, r.category, r.products ?? 0));
      if (!explicit.length) await io.rpc('topup_import_mark', { p_slug: it.slug, p_root: job.root_id, p_error: null });
    } else {
      failed.push({ slug: it.slug, error: r.error });
      if (!explicit.length) await io.rpc('topup_import_mark', { p_slug: it.slug, p_root: job.root_id, p_error: r.error ?? 'gagal' });
    }
    await pause(250);
  }
  if (meta.length) await io.rpc('topup_games_meta_apply', { p_items: meta });
  if (busy) {
    // Daftar eksplisit: lanjut dari game yang belum selesai.
    const resume = explicit.length ? { offset: offset - items.length + done.length + failed.length } : {};
    const progressed = stalledOut || done.length + failed.length > 0;
    const stall = progressed ? 0 : stallOf(p) + 1;
    return { ok: true, result: { imported: done.length, failed, left, busy: true, stall }, next: chain('import', noStall(p), { ...resume, ...(stall ? { stall } : {}) }) };
  }
  const result = { imported: done.length, failed, left };
  if (left > 0 && items.length) return { ok: true, result, next: chain('import', noStall(p), { offset }) };
  return { ok: true, result: { ...result, done: true }, next: p.merge === false ? null : chain('auto_merge', {}, {}) };
}

async function runSyncAll(io: IO, p: Record<string, any>): Promise<JobOutcome> {
  const offset = Number(p.offset) || 0;
  const filter = (p.only_active ? '&active=eq.true' : '') + CATEGORY_FILTER;
  const games = await io.select(`topup_games?select=slug${filter}&order=slug&offset=${offset}&limit=${LIMITS.syncGames}`);
  const report = { synced: 0, failed: [] as unknown[], new: 0, cost_changed: 0, stock_changed: 0, gone: 0 };
  for (const g of games) {
    const r = await syncGame(io, g.slug);
    if (!r.ok) { report.failed.push({ slug: g.slug, error: r.error }); continue; }
    report.synced += 1;
    report.new += r.new ?? 0;
    report.cost_changed += r.cost_changed ?? 0;
    report.stock_changed += r.stock_changed ?? 0;
    report.gone += r.gone ?? 0;
    await pause(250);
  }
  if (games.length === LIMITS.syncGames) return { ok: true, result: report, next: chain('sync_all', p, { offset: offset + games.length }) };
  return { ok: true, result: { ...report, done: true } };
}

async function runAutoMerge(io: IO): Promise<JobOutcome> {
  const games: GameLite[] = (await io.rpc('topup_family_candidates', {})) ?? [];
  const plans = planFamilies(games);
  let merged = 0;
  const skipped: unknown[] = [];
  for (const pl of plans) {
    for (const s of pl.skipped) skipped.push({ root: pl.root, ...s });
    if (!pl.members.length) continue;
    const r = await io.rpc('topup_merge_apply', { p_root: pl.root, p_members: pl.members });
    if (r?.ok) {
      merged += Array.isArray(r.merged) ? r.merged.length : 0;
      for (const s of Array.isArray(r.skipped) ? r.skipped : []) skipped.push({ root: pl.root, ...s });
    } else skipped.push({ root: pl.root, reason: r?.error ?? 'gagal' });
  }
  return { ok: true, result: { families: plans.length, merged, skipped: skipped.slice(0, 300) } };
}

/** Jalankan satu tugas. Tidak melempar: kegagalan dikembalikan sebagai ok false. */
export async function runJob(io: IO, job: Job): Promise<JobOutcome> {
  const p = job.params ?? {};
  try {
    switch (job.type) {
      case 'search':
        return await runSearch(io, p);
      case 'preview': {
        const slug = String(p.slug ?? '');
        if (!SLUG.test(slug)) return { ok: false, error: 'Slug game tidak valid.' };
        const r = await previewSancayGame(io, slug);
        return r.ok ? { ok: true, result: r.preview } : { ok: false, error: r.error };
      }
      case 'add_game':
      case 'sync': {
        const slug = String(p.slug ?? '');
        if (!SLUG.test(slug)) return { ok: false, error: 'Slug game tidak valid.' };
        const r = await syncGame(io, slug, job.type === 'add_game' ? packOf(p.pack) : null);
        if (!r.ok) return { ok: false, error: r.error };
        await io.rpc('topup_games_meta_apply', { p_items: [metaOf(slug, r.name ?? slug, r.category, r.products ?? 0)] });
        return { ok: true, result: r, next: job.type === 'add_game' && p.merge !== false ? chain('auto_merge', {}, {}) : null };
      }
      case 'catalog_scan':
        return await runScan(io, job);
      case 'import':
        return await runImport(io, job);
      case 'sync_all':
        return await runSyncAll(io, p);
      case 'auto_merge':
        return await runAutoMerge(io);
      default:
        return { ok: false, error: 'Jenis tugas tidak dikenal.' };
    }
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
}
