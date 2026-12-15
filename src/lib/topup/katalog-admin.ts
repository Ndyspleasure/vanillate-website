// Tampilan CMS katalog besar (docs/TOPUP-KATALOG-BESAR.md): label tugas
// antrean, ringkasan rantai tugas, dan status nominal di perbandingan
// Gabung Pack. Murni (tanpa DOM dan jaringan) supaya dites di
// tests/topup-katalog-admin.test.ts. Teks tanpa tanda pisah.

export const JOB_LABEL: Record<string, string> = {
  catalog_scan: 'Pindai katalog Sancay',
  search: 'Cari di Sancay',
  preview: 'Lihat nominal',
  add_game: 'Tambah game',
  import: 'Impor game',
  sync: 'Sinkron game',
  sync_all: 'Sinkron seluruh katalog',
  auto_merge: 'Gabung Pack otomatis',
};

export const JOB_STATUS: Record<string, { label: string; tone: 'ok' | 'run' | 'bad' | 'muted' }> = {
  queued: { label: 'Mengantre', tone: 'run' },
  running: { label: 'Berjalan', tone: 'run' },
  done: { label: 'Selesai', tone: 'ok' },
  error: { label: 'Gagal', tone: 'bad' },
  cancelled: { label: 'Dibatalkan', tone: 'muted' },
};

export interface JobRow {
  id: number;
  type: string;
  status: string;
  params?: Record<string, any> | null;
  result?: Record<string, any> | null;
  error?: string | null;
  parent_id?: number | null;
  root_id?: number | null;
  created_at: string;
  finished_at?: string | null;
  started_at?: string | null;
}

/** Ringkasan satu tugas dalam satu kalimat. */
export function ringkasTugas(j: JobRow): string {
  const r = j.result ?? {};
  const p = j.params ?? {};
  if (j.status === 'error') return j.error || 'Gagal tanpa keterangan.';
  if (j.status === 'cancelled') return 'Dibatalkan admin.';
  if (j.status !== 'done') return p.slug ? `Game ${p.slug}.` : p.page ? `Mulai halaman ${p.page}.` : 'Menunggu giliran.';
  switch (j.type) {
    case 'catalog_scan':
      return r.done ? `${r.games ?? 0} game Sancay terbaca dari ${r.pages ?? 0} halaman.` : `${r.games ?? 0} game terbaca, lanjut halaman ${r.next_page}.`;
    case 'import':
      return `${r.imported ?? 0} game diimpor${r.failed?.length ? `, ${r.failed.length} gagal` : ''}${r.done ? '. Selesai.' : `, sisa ${r.left ?? 0}.`}`;
    case 'sync_all':
      return `${r.synced ?? 0} game tersinkron, ${r.cost_changed ?? 0} modal berubah, ${r.stock_changed ?? 0} stok berubah, ${r.new ?? 0} nominal baru${r.failed?.length ? `, ${r.failed.length} gagal` : ''}.`;
    case 'auto_merge':
      return `${r.merged ?? 0} game digabung dari ${r.families ?? 0} keluarga${r.skipped?.length ? `, ${r.skipped.length} dilewati` : ''}.`;
    case 'add_game':
    case 'sync':
      return `${p.slug ?? ''}: ${r.products ?? 0} nominal${r.cost_changed ? `, ${r.cost_changed} modal berubah` : ''}.`;
    case 'search':
      return `${r.games?.length ?? 0} hasil untuk "${r.q ?? ''}".`;
    case 'preview':
      return `${r.products?.length ?? 0} nominal.`;
    default:
      return 'Selesai.';
  }
}

export interface Rantai {
  root: JobRow;
  langkah: number;
  terakhir: JobRow;
  status: string;
  gagal: number;
  /** Jumlah total dari semua langkah (impor, sinkron, pindai). */
  total: { imported: number; failed: number; synced: number; games: number; merged: number; cost_changed: number; stock_changed: number };
  /** Game yang gagal diimpor atau disinkron di seluruh langkah (maks. 50). */
  gagalList: { slug: string; error: string }[];
}

/**
 * Satukan tugas berantai menjadi satu baris per tugas induk. Status rantai =
 * status langkah terakhir; rantai yang langkah terakhirnya selesai tetapi
 * mengantrekan langkah berikut dianggap masih berjalan.
 */
export function rangkumRantai(roots: JobRow[], anak: JobRow[]): Rantai[] {
  return roots.map((root) => {
    const list = [root, ...anak.filter((j) => j.root_id === root.id)].sort((a, b) => a.id - b.id);
    const terakhir = list[list.length - 1];
    const total = { imported: 0, failed: 0, synced: 0, games: 0, merged: 0, cost_changed: 0, stock_changed: 0 };
    const gagalList: { slug: string; error: string }[] = [];
    for (const j of list) {
      const r = j.result ?? {};
      for (const f of Array.isArray(r.failed) ? r.failed : []) {
        if (gagalList.length < 50) gagalList.push({ slug: String(f?.slug ?? ''), error: String(f?.error ?? 'tanpa keterangan') });
      }
      total.imported += Number(r.imported) || 0;
      total.failed += Array.isArray(r.failed) ? r.failed.length : 0;
      total.synced += Number(r.synced) || 0;
      total.merged += Number(r.merged) || 0;
      total.cost_changed += Number(r.cost_changed) || 0;
      total.stock_changed += Number(r.stock_changed) || 0;
      if (j.type === 'catalog_scan') total.games = Math.max(total.games, Number(r.games) || 0);
    }
    let status = terakhir.status;
    if (root.status === 'cancelled') status = 'cancelled';
    else if (status === 'done' && terakhir.result?.next_job) status = 'running';
    return { root, langkah: list.length, terakhir, status, gagal: list.filter((j) => j.status === 'error').length, total, gagalList };
  });
}

/** Tugas boleh diulang dari CMS: gagal, atau macet (sama dengan topup_job_retry). */
export function bisaUlang(j: JobRow, now = Date.now()): boolean {
  if (j.status === 'error') return true;
  const umur = (iso?: string | null) => (iso ? now - new Date(iso).getTime() : 0);
  if (j.status === 'queued') return umur(j.created_at) > 2 * 60_000;
  if (j.status === 'running') return umur(j.started_at) > 10 * 60_000;
  return false;
}

export interface NominalKeluarga {
  id: number;
  game_slug: string;
  name: string;
  denom_label: string | null;
  cost: number;
  in_stock: boolean;
  active: boolean;
  gone: boolean;
  dup_of: number | null;
  match_key: string | null;
  match_ok: boolean | null;
  match_override: string | null;
}

/** Status satu nominal di perbandingan keluarga. */
export function statusNominal(p: NominalKeluarga, byId: Map<number, NominalKeluarga>): { label: string; tone: 'ok' | 'muted' | 'bad' | 'warn' } {
  if (p.gone) return { label: 'Hilang dari Sancay', tone: 'muted' };
  if (!p.active) return { label: 'Dimatikan admin', tone: 'muted' };
  if (p.dup_of != null) {
    const w = byId.get(p.dup_of);
    return { label: w ? `Diganti #${w.id} (${w.game_slug})` : `Diganti #${p.dup_of}`, tone: 'muted' };
  }
  if (p.match_ok === false && !p.match_override) return { label: 'Dijual, perlu ditinjau', tone: 'warn' };
  if (!p.in_stock) return { label: 'Dijual, stok habis', tone: 'bad' };
  return { label: 'Dijual', tone: 'ok' };
}

/** Kunci nominal yang dipakai pencocokan (sama dengan topup_dedupe). */
export function kunciNominal(p: NominalKeluarga): string {
  if (p.match_override) return `admin: ${p.match_override}`;
  if (p.match_key && p.match_ok) return p.match_key;
  return `nama: ${(p.denom_label ?? p.name).toLowerCase().replace(/\s+/g, ' ').trim()}`;
}
