// Harga otomatis Eragim di CMS: teks tampilan untuk `sys.eragim.harga.*` (docs/TOPUP.md §3o).
// Rumus dan aturannya ada di repo bot (eragim/harga.js), di sini hanya menampilkan.

export interface Usulan {
  nama: string; target: number; harga: number; modalLama: number; modal: number; rugi: boolean; alasan: string;
  perlu: boolean; sejak: number; keputusan: 'setuju' | 'tolak' | null; gagal: boolean;
}
export interface Riwayat { nama: string; lama: number; baru: number; modalLama: number; modal: number; pada: number }
export interface ProdukHarga { nama: string; harga: number; modal: number | null; untung: number | null }
export type ModeHarga = 'mati' | 'setuju' | 'otomatis';
export interface StatusHarga {
  mode: ModeHarga; siap: boolean; kurang: string[]; hidupPada: number | null; biaya: number; selesai: number; minSelesai: number;
  henti: string | null; pindaiGagal: string | null; pindaiPada: number | null; total: number;
  kembar: string[]; tidakAda: string[]; riwayat: Riwayat[]; tunggu: Usulan[]; produk: ProdukHarga[];
}

const LAMA_MS = 15 * 60_000;

/** Satu kalimat keadaan, dan apakah harga otomatis bisa dinyalakan. */
export function keadaanHarga(s: StatusHarga, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.siap) return { teks: 'Bot Eragim di VPS belum memuat harga otomatis. Jalankan Update & Restart, lalu Restart bot Eragim.', siap: false };
  if (s.kurang.length) return { teks: `Belum bisa dinyalakan. Isi dulu di .env VPS: ${s.kurang.join(', ')}.`, siap: false };
  if (s.henti) return { teks: `Harga otomatis berhenti. ${s.henti} Setelah diperiksa, restart bot Eragim.`, siap: true };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.mode === 'mati') return { teks: 'Harga otomatis mati. Tidak ada harga yang dipantau atau diganti.', siap: true };
  if (s.pindaiGagal) return { teks: `Daftar harga Eragim belum terbaca: ${s.pindaiGagal}. Harga yang sudah tercatat tetap dijaga.`, siap: true };
  if (!s.pindaiPada) return { teks: 'Bot sedang mencatat harga di Eragim. Muat ulang beberapa menit lagi.', siap: true };
  return { teks: `${s.produk.length} dari ${s.total} produk toko dijaga harganya.`, siap: true };
}

/** Yang masih bisa disetujui atau ditolak owner. */
export const bisaDiputus = (u: Usulan) => u.perlu && !u.keputusan && !u.gagal;

export function labelUsulan(u: Usulan): string {
  if (u.gagal) return 'Gagal diganti. Ganti sendiri di Eragim.';
  if (u.keputusan === 'tolak') return 'Ditolak, harga tidak diganti';
  if (u.keputusan === 'setuju' || !u.perlu) return 'Menunggu giliran diganti';
  return u.rugi ? 'Sekarang rugi, menunggu persetujuanmu' : 'Menunggu persetujuanmu';
}

/** Usulan yang menunggu keputusan dulu, lalu yang rugi. */
export const urutUsulan = (x: Usulan[]) => [...x].sort((a, b) => Number(bisaDiputus(b)) - Number(bisaDiputus(a)) || Number(b.rugi) - Number(a.rugi) || a.nama.localeCompare(b.nama, 'id'));

/** Untung terkecil dulu, yang modalnya belum terbaca di akhir. */
export const urutProduk = (x: ProdukHarga[]) => [...x].sort((a, b) => (a.untung ?? Infinity) - (b.untung ?? Infinity) || a.nama.localeCompare(b.nama, 'id'));

/** Jawaban setelah menyimpan tidak memuat daftar produk, jadi dipakai yang sudah ada di halaman. */
export const gabungHarga = (lama: StatusHarga | null, baru: Omit<StatusHarga, 'produk'> & { produk?: ProdukHarga[] }): StatusHarga => ({ ...baru, produk: baru.produk ?? lama?.produk ?? [] });
