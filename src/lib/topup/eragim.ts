// Bot Eragim di CMS: teks tampilan untuk hasil perintah `sys.eragim.*` (docs/TOPUP.md §3o).
// Aturan pembelian ada di repo bot (eragim/proses.js), di sini hanya menerjemahkan keadaannya.

export interface PesananBot {
  ref: string; robux: number; username: string | null; bersih: number; total: number | null;
  tahap: string; alasan: string | null; rb: string | null; sejak: number; dibayar: boolean;
}
export interface StatusBot {
  mode: 'mati' | 'setuju' | 'otomatis'; hidupPada: number | null; rierbuxHenti: string | null;
  beli: { kurang: string[]; batasHarian: number; batasPesanan: number } | null;
  terpakai: number; selesai: number; minSelesai: number; pesanan: PesananBot[];
}

const TAHAP: Record<string, string> = {
  menunggu: 'Menunggu persetujuanmu', setuju: 'Disetujui, menunggu giliran', memesan: 'Memesan di RierBux', belumbayar: 'Memesan di RierBux',
  membayar: 'Membayar di RierBux', diproses: 'Menunggu Robux terkirim', terkirim: 'Robux terkirim, menandai di Eragim', mengirim: 'Menandai di Eragim',
  selesai: 'Selesai', ditolak: 'Ditolak', henti: 'Perlu kamu tangani',
};
export const labelTahap = (t: string) => TAHAP[t] ?? t;

const LAMA_MS = 15 * 60_000;

/** Satu kalimat keadaan bot, dan apakah pembelian bisa dinyalakan. */
export function keadaan(s: StatusBot, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.beli) return { teks: 'Bot Eragim versi baru belum berjalan di VPS.', siap: false };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.beli.kurang.length) return { teks: `Pembelian belum bisa dinyalakan. Isi dulu di .env VPS: ${s.beli.kurang.join(', ')}.`, siap: false };
  if (s.rierbuxHenti) return { teks: `Pembelian berhenti: ${s.rierbuxHenti} Setelah diperbaiki, restart bot Eragim.`, siap: true };
  return { teks: 'Bot Eragim berjalan.', siap: true };
}
