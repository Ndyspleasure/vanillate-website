// "Gunakan ID sebelumnya" di halaman beli (keputusan pemilik 2026-12-25).
// ID akun game terakhir disimpan di perangkat pembeli (localStorage) per game dan
// region, tidak pernah dikirim ke database. Murni, tanpa DOM. Acuan docs/TOPUP.md §3.

/** Tidak memakai awalan "topup:" karena itu milik kunci invoice. */
export const KUNCI_ID = 'vanillate-id-akun';
export const MAKS_ID = 3;

/** t = ID akun, z = server atau zone, n = nama akun yang sudah dicek. */
export interface IdAkun { t: string; z: string; n: string }
type Simpanan = Record<string, IdAkun[]>;

const teks = (v: unknown, maks: number) => (typeof v === 'string' ? v.trim().slice(0, maks) : '');
export const samaId = (a: IdAkun, b: IdAkun) => a.t === b.t && a.z === b.z;

/** Isi localStorage bisa rusak atau diubah: yang tidak dikenali dibuang. */
function baca(mentah: string | null): Simpanan {
  let d: unknown;
  try { d = JSON.parse(mentah ?? 'null'); } catch { d = null; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return {};
  return Object.fromEntries(Object.entries(d).map(([slug, l]) => [slug, (Array.isArray(l) ? l : [])
    .map((x) => ({ t: teks(x?.t, 64), z: teks(x?.z, 32), n: teks(x?.n, 64) }))
    .filter((x) => x.t).slice(0, MAKS_ID)]).filter(([, l]) => l.length));
}

export function daftarId(mentah: string | null, slug: string): IdAkun[] {
  const d = baca(mentah);
  return Object.hasOwn(d, slug) ? d[slug] : [];
}

/** Isi simpanan baru: ID ini paling depan, tanpa kembar. Nama lama dipertahankan bila kali ini tidak dicek. */
export function tambahId(mentah: string | null, slug: string, akun: { t: string; z?: string | null; n?: string | null }): string {
  const lama = daftarId(mentah, slug);
  const baru: IdAkun = { t: teks(akun.t, 64), z: teks(akun.z, 32), n: teks(akun.n, 64) };
  baru.n ||= lama.find((x) => samaId(x, baru))?.n ?? '';
  return JSON.stringify({ ...baca(mentah), [slug]: [baru, ...lama.filter((x) => !samaId(x, baru))].filter((x) => x.t).slice(0, MAKS_ID) });
}

export function hapusId(mentah: string | null, slug: string, akun: IdAkun): string {
  return JSON.stringify({ ...baca(mentah), [slug]: daftarId(mentah, slug).filter((x) => !samaId(x, akun)) });
}
