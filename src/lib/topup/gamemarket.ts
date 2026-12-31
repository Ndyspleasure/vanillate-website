// Bot GameMarket di CMS: teks tampilan untuk hasil perintah `sys.gamemarket.*` (docs/TOPUP.md §3p).
// Aturan pembelian ada di repo bot (gamemarket/proses.js), di sini hanya menerjemahkan keadaannya.

export interface PesananGm {
  ref: string; robux: number; usd: number; username: string | null; bersih: number | null; total: number | null;
  tahap: string; alasan: string | null; galat: string | null; rb: string | null; dibayar: boolean;
}
export interface StatusGm {
  mode: 'mati' | 'setuju' | 'otomatis'; kurs: number | null; potongan: number; listing: number;
  hidupPada: number | null; rierbuxHenti: string | null;
  beli: { kurang: string[]; batasHarian: number; batasPesanan: number } | null;
  terpakai: number; selesai: number; minSelesai: number; pesanan: PesananGm[];
}
export interface ListingGm {
  code: string; judul: string; market: string; status: string; harga: number; stok: number | null;
  robux: number | null; berubah: boolean; terima: number | null; untung: number | null;
}
export interface DaftarListing { kurs: number | null; potongan: number; satuan: number | null; listing: ListingGm[] }

const TAHAP: Record<string, string> = {
  nama: 'Menunggu username dari pembeli', yakin: 'Menunggu pembeli memastikan akunnya', menunggu: 'Menunggu persetujuanmu',
  setuju: 'Disetujui, menunggu giliran', mulai: 'Memulai pengiriman di GameMarket', memesan: 'Memesan di RierBux', belumbayar: 'Memesan di RierBux',
  membayar: 'Membayar di RierBux', diproses: 'Menunggu Robux terkirim', bukti: 'Robux terkirim, unggah bukti di GameMarket',
  selesai: 'Selesai', ditolak: 'Ditolak', lepas: 'Dilepas, sudah tidak menunggu di GameMarket', henti: 'Perlu kamu tangani',
};
export const labelTahap = (t: string) => TAHAP[t] ?? t;

const STATUS: Record<string, string> = { active: 'Aktif', low_stock: 'Stok menipis', expired_soon: 'Segera kedaluwarsa', expired: 'Kedaluwarsa', deactivated: 'Nonaktif' };
export const labelStatus = (s: string) => STATUS[s] ?? s;

export const usd = (n: number) => `$${n.toFixed(2)}`;

/** Jumlah Robux yang ditulis di judul, hanya sebagai saran isian. Null = tidak jelas. */
export function saranRobux(judul: string): number | null {
  const m = [...judul.matchAll(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:x\s*)?robux/gi)];
  return m.length === 1 ? Number(m[0][1].replace(/[.,]/g, '')) || null : null;
}

const LAMA_MS = 15 * 60_000;
/** Satu kalimat keadaan bot, dan apakah pembelian bisa dinyalakan. */
export function keadaan(s: StatusGm, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.beli) return { teks: 'Bot GameMarket belum berjalan di VPS.', siap: false };
  if (s.beli.kurang.length) return { teks: `Pembelian belum bisa dinyalakan. Isi dulu di .env VPS: ${s.beli.kurang.join(', ')}.`, siap: false };
  if (!s.kurs) return { teks: 'Pembelian belum bisa dinyalakan. Isi kurs dolar di Listing & Kurs.', siap: false };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot GameMarket tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.rierbuxHenti) return { teks: `Pembelian berhenti: ${s.rierbuxHenti} Setelah diperbaiki, restart bot GameMarket.`, siap: true };
  if (!s.listing) return { teks: 'Bot GameMarket berjalan, tetapi belum ada listing yang didaftarkan.', siap: true };
  return { teks: 'Bot GameMarket berjalan.', siap: true };
}
