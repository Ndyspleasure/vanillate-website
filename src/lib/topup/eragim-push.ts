// Push produk otomatis Eragim di CMS: teks tampilan untuk `sys.eragim.push.*` (docs/TOPUP.md §3u).
// Aturan pemilihannya ada di repo bot (eragim/push.js), di sini hanya menampilkan.

export interface CalonPush { nama: string; game: string; alasan: string }
/** `pasti` false = tombol ditekan, tetapi kuota tidak terlihat berkurang. `naik` null = belum dibaca ulang. */
export interface RiwayatPush extends CalonPush { pada: number; pasti: boolean; naik: number | null }
export interface StatusPush {
  mode: 'mati' | 'otomatis'; siap: boolean; hidupPada: number | null; henti: string | null; pindaiGagal: string | null; pindaiPada: number | null; total: number;
  jam: string[]; maksJam: number; kecuali: string[]; kuota: number | null; kuotaPada: number | null; selesai: number;
  calon: CalonPush[]; riwayat: RiwayatPush[];
}

const LAMA_MS = 15 * 60_000;
const hariWib = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

/** Satu kalimat keadaan, dan apakah push otomatis bisa dinyalakan. */
export function keadaanPush(s: StatusPush, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.siap) return { teks: 'Bot Eragim di VPS belum memuat push otomatis. Jalankan Update & Restart, lalu Restart bot Eragim.', siap: false };
  if (s.henti) return { teks: `Push otomatis berhenti. ${s.henti} Setelah diperiksa, restart bot Eragim.`, siap: true };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.mode === 'mati') return { teks: 'Push otomatis mati. Kuota push tidak dipakai bot.', siap: true };
  if (!s.pindaiPada) return { teks: s.pindaiGagal ? `Daftar produk Eragim belum terbaca: ${s.pindaiGagal}.` : 'Bot sedang membaca daftar produk. Muat ulang beberapa menit lagi.', siap: true };
  // Kuota kembali penuh setiap 00.00 WIB, jadi angka kemarin tidak ditampilkan.
  const sisa = s.kuota !== null && s.kuotaPada && hariWib(s.kuotaPada) === hariWib(kini) ? ` Sisa kuota hari ini ${s.kuota}.` : '';
  return { teks: `Push otomatis menyala, memilih dari ${s.total} produk toko.${sisa}`, siap: true };
}

/** "11.00, 15:00 18:00" menjadi ["11:00", "15:00", "18:00"]. null = ada yang bukan jam. */
export function uraiJam(teks: string, maks: number): string[] | null {
  const isi = teks.split(/[\s,;]+/).filter(Boolean).map((x) => x.replace('.', ':').padStart(5, '0'));
  const jam = [...new Set(isi)].sort();
  return jam.length && jam.length <= maks && jam.every((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)) ? jam : null;
}
export const tulisJam = (jam: string[]) => jam.map((x) => x.replace(':', '.')).join(', ');

/** Hasil satu push. Kenaikan dilihat bisa juga datang dari sebab lain, jadi tidak disebut akibat push. */
export const hasilPush = (r: RiwayatPush) => (!r.pasti ? 'Belum pasti berhasil. Periksa di Eragim.'
  : r.naik === null ? 'Pengaruhnya dibaca dalam sehari.' : r.naik ? `Dilihat naik ${r.naik} setelah push.` : 'Dilihat belum naik setelah push.');
