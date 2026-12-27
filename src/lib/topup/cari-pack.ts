// Cari nominal di semua pack untuk Order Manual owner (murni, dites; docs/TOPUP.md §3k).
// Pencarian utama ada di RPC topup_admin_deep_search. Di sini: uraian kata kunci,
// saringan daftar Sancay langsung, dan kesimpulan yang ditampilkan.
import { REGION } from '../../../supabase/functions/_shared/topup/catalog.ts';
import { ALIAS, normCari } from './groups.ts';
import type { ProdukManual } from './manual.ts';

/** Satu grup = pilihan potongan teks; nama cocok bila setiap grup punya satu yang ditemukan. */
export type Grup = string[];

export interface GameLokal { slug: string; name: string; pack: string | null; root: string; synced_at: string | null }
/** Satu game di satu pack, dari pencarian tanpa nominal. n = jumlah nominal, min_cost = modal termurah yang ada stok. */
export interface GamePack extends GameLokal { root_active: boolean; variant: string | null; n: number; n_stock: number; min_cost: number | null }
export interface ProdukPack extends ProdukManual {
  unit: string | null; amount: number | null;
  /** False: namanya memuat angka yang dicari, tetapi isinya tidak terbaca pasti. */
  yakin: boolean;
  game_slug: string; game_name: string; pack: string | null; synced_at: string;
  root: string; root_name: string; variant: string | null; root_active: boolean; note: string | null;
  fields: { name: string; label: string; required: boolean }[];
}
export interface HasilCari {
  games: GameLokal[]; exact: ProdukPack[]; near: ProdukPack[]; combos: [ProdukPack, ProdukPack][];
}

const kataDari = (s: string) => normCari(s).trim().split(' ').filter(Boolean);
/** Semua ejaan region yang sama, sebagai kata utuh: "indonesia" juga menemukan "(ID)". */
const ejaanRegion = (nilai: string): Grup => Object.keys(REGION).filter((k) => REGION[k] === nilai).map((k) => normCari(k));

/**
 * Uraikan nama game: singkatan dibuka ("ml"), kata region menerima semua ejaannya.
 * `dasar` = nama tanpa region untuk ditanyakan ke Sancay, karena Sancay menulis
 * region dengan ejaan berbeda di tiap pack.
 */
export function uraiGame(teks: string): { grup: Grup[]; dasar: Grup[]; q: string } {
  const grup: Grup[] = [];
  const dasar: Grup[] = [];
  const q: string[] = [];
  kataDari(teks).forEach((k, i) => {
    if (i > 0 && REGION[k]) return void grup.push(ejaanRegion(REGION[k]));
    for (const w of kataDari(ALIAS[k] ?? k)) {
      grup.push([` ${w}`]);
      dasar.push([` ${w}`]);
      q.push(w);
    }
  });
  return { grup, dasar, q: q.join(' ') };
}

export const cocokGrup = (nama: string, grup: Grup[]) => {
  const t = normCari(nama);
  return grup.every((g) => g.some((x) => t.includes(x)));
};

/** "8", "8 diamond", "1.000 UC", atau "weekly pass". Angka pertama = jumlah, sisanya kata di nama nominal. */
export function uraiNominal(teks: string): { num: number | null; kata: string[] } {
  const t = teks.replace(/(\d)[.,](?=\d{3}(?!\d))/g, '$1');
  const m = /\d{1,9}/.exec(t);
  const sisa = m ? `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}` : t;
  // "diamonds" dan "diamond" sama: s di ujung dibuang, pencocokan memakai awal kata.
  return { num: m ? Number(m[0]) : null, kata: kataDari(sisa).map((k) => ` ${k.length > 3 ? k.replace(/([^s])s$/, '$1') : k}`) };
}

/** Kode pendek seperti ID atau US hanya dihitung bila di dalam kurung ("Among Us" bukan region). */
export function adaRegion(nama: string): boolean {
  const kurung = [...nama.matchAll(/\(([^()]+)\)/g)].map((m) => normCari(m[1])).join(' ');
  const semua = normCari(nama);
  return Object.keys(REGION).some((k) => (k.length > 3 ? semua : kurung).includes(normCari(k)));
}

export interface GameSancay { slug: string; name: string; category?: string | null; pack: string | null }

/**
 * Game dari daftar Sancay yang perlu dicek. Pack 10, Game Keys, dan Software tidak
 * dijual (keputusan pemilik). Nama tanpa region tetap ikut, supaya pack baru yang
 * tidak menulis regionnya tidak terlewat diam-diam.
 */
export function saringSancay(rows: GameSancay[], teks: string): GameSancay[] {
  const { grup, dasar } = uraiGame(teks);
  const lihat = new Set<string>();
  return rows.filter((g) => {
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(g.slug ?? '') || lihat.has(g.slug)) return false;
    lihat.add(g.slug);
    if (g.pack === '10' || /^(game keys|software)$/i.test((g.category ?? '').trim())) return false;
    return cocokGrup(g.name, grup) || (cocokGrup(g.name, dasar) && !adaRegion(g.name));
  });
}

export const urutPack = (games: { pack: string | null }[]) =>
  [...new Set(games.map((g) => g.pack).filter((p): p is string => Boolean(p)))].sort((a, b) => Number(a) - Number(b));

/** Hasil tanpa nominal, dikelompokkan per pack. Game tanpa nominal yang bisa dijual tidak ditampilkan. */
export function susunPack(games: GamePack[]): { pack: string | null; games: GamePack[] }[] {
  const isi = games.filter((g) => g.n > 0);
  const packs: (string | null)[] = urutPack(isi);
  if (isi.some((g) => !g.pack)) packs.push(null);
  return packs.map((pack) => ({
    pack,
    games: isi.filter((g) => (g.pack || null) === pack)
      .sort((a, b) => Number(b.n_stock > 0) - Number(a.n_stock > 0) || a.name.localeCompare(b.name, 'id')),
  }));
}

/** `langsung` null = baru data tersimpan. "Tidak ada" yang pasti hanya setelah semua yang cocok berhasil dicek. */
export function kesimpulan(o: { nominal: string; hasil: HasilCari; langsung: { gagal: string[]; berhenti: boolean } | null }): string {
  const { games, exact } = o.hasil;
  const packs = urutPack(games);
  const pack = packs.length ? `${packs.length} pack (${packs.join(', ')})` : 'pack mana pun';
  const ragu = o.langsung && (o.langsung.gagal.length || o.langsung.berhenti);
  if (!o.nominal && games.length) {
    const susun = susunPack(games as GamePack[]);
    const n = susun.reduce((t, x) => t + x.games.length, 0);
    const di = susun.map((x) => x.pack ?? 'tanpa nomor').join(', ');
    const lengkap = ragu ? ' Pengecekan ke Sancay belum lengkap.' : '';
    return n ? `${n} produk ditemukan di ${susun.length} pack (${di}). Buka salah satu untuk melihat nominalnya.${lengkap}`
      : `Produk ditemukan di ${pack}, tetapi belum ada nominal yang bisa dijual.${lengkap}`;
  }
  if (!o.nominal && ragu) return 'Belum ditemukan, tetapi pengecekan belum lengkap. Coba cek lagi sebelum menolak pesanan.';
  if (exact.length) return `${o.nominal}: ${exact.length} pilihan ditemukan, dicari di ${pack}.`;
  if (!games.length && !o.langsung) return 'Game ini belum ada di data tersimpan. Tekan Cek langsung ke Sancay untuk mencari di pack baru.';
  if (!o.langsung) return `${o.nominal}: tidak ada di data tersimpan dari ${pack}. Tekan Cek langsung ke Sancay untuk memastikan.`;
  if (ragu) return `${o.nominal}: belum ditemukan, tetapi pengecekan belum lengkap. Coba cek lagi sebelum menolak pesanan.`;
  if (!games.length) return 'Game ini tidak ditemukan di Sancay.';
  return `${o.nominal}: tidak dijual Sancay. Semua game yang cocok di ${pack} sudah dicek.`;
}
