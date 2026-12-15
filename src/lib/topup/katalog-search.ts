// Saringan hasil pencarian katalog Sancay di /admin/topup/katalog.
// Murni (tanpa DOM dan jaringan) supaya dites di tests/topup-katalog-search.test.ts.
// Saringan di sini hanya atas hasil yang sudah termuat: tidak menambah
// permintaan ke Sancay atau query database.

export interface HasilGame {
  slug: string;
  name: string;
  category?: string | null;
  image?: string | null;
  from_price?: number | null;
  denom_count?: number | null;
  pack?: string | null;
}

export type Urutan = 'sancay' | 'termurah' | 'termahal' | 'nominal' | 'nama';

export const URUTAN: { value: Urutan; label: string }[] = [
  { value: 'sancay', label: 'Urutan Sancay' },
  { value: 'termurah', label: 'Harga mulai termurah' },
  { value: 'termahal', label: 'Harga mulai termahal' },
  { value: 'nominal', label: 'Nominal terbanyak' },
  { value: 'nama', label: 'Nama A sampai Z' },
];

export interface Saringan {
  /** slug game yang sudah ada di toko → pack tersimpan (null bila tidak diketahui). */
  diToko: Map<string, string | null>;
  sembunyikanAda: boolean;
  urut: Urutan;
  hargaMin: number | null;
  hargaMax: number | null;
}

const kunci = (g: HasilGame) => `${g.slug}|${g.pack ?? ''}`;
const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Gabungkan halaman baru ke hasil lama tanpa duplikat (slug + pack), urutan dipertahankan. */
export function gabungHasil(lama: HasilGame[], baru: HasilGame[]): HasilGame[] {
  const ada = new Set(lama.map(kunci));
  const out = lama.slice();
  for (const g of baru) {
    if (!g?.slug || ada.has(kunci(g))) continue;
    ada.add(kunci(g));
    out.push(g);
  }
  return out;
}

/** Daftar kategori unik (tanpa melihat huruf besar kecil), terurut abjad. */
export function daftarKategori(...daftar: (string | null | undefined)[][]): string[] {
  const peta = new Map<string, string>();
  for (const list of daftar) {
    for (const v of list) {
      const s = norm(v);
      if (s && s.length <= 40 && !peta.has(s.toLowerCase())) peta.set(s.toLowerCase(), s);
    }
  }
  return [...peta.values()].sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
}

/** Angka harga dari input; kosong atau tidak valid = null (tanpa batas). */
export function angkaHarga(v: unknown): number | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Math.round(Number(s));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Saring dan urutkan hasil yang sudah termuat. */
export function saringHasil(games: HasilGame[], s: Saringan): HasilGame[] {
  const out = games.filter((g) => {
    if (s.sembunyikanAda && s.diToko.has(g.slug)) return false;
    const harga = Number(g.from_price);
    const adaHarga = g.from_price != null && Number.isFinite(harga);
    if (s.hargaMin != null && (!adaHarga || harga < s.hargaMin)) return false;
    if (s.hargaMax != null && (!adaHarga || harga > s.hargaMax)) return false;
    return true;
  });
  // Game tanpa harga selalu di akhir, apa pun arah urutannya.
  const harga = (g: HasilGame) => (g.from_price != null && Number.isFinite(Number(g.from_price)) ? Number(g.from_price) : null);
  const banding = (arah: 1 | -1) => (a: HasilGame, b: HasilGame) => {
    const x = harga(a), y = harga(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return (x - y) * arah;
  };
  switch (s.urut) {
    case 'termurah': return out.sort(banding(1));
    case 'termahal': return out.sort(banding(-1));
    case 'nominal': return out.sort((a, b) => (Number(b.denom_count) || 0) - (Number(a.denom_count) || 0));
    case 'nama': return out.sort((a, b) => norm(a.name).localeCompare(norm(b.name), 'id', { sensitivity: 'base' }));
    default: return out;
  }
}
