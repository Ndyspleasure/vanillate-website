// Bot GameMarket di CMS: teks tampilan untuk hasil perintah `sys.gamemarket.*` (docs/TOPUP.md §3p).
// Aturan pembelian ada di repo bot (gamemarket/proses.js), di sini hanya menerjemahkan keadaannya.

import { kalimatKurang, type Beli } from './batas.ts';

export interface PesananGm {
  ref: string; robux: number; usd: number; username: string | null; bersih: number | null; total: number | null;
  tahap: string; alasan: string | null; galat: string | null; rb: string | null; dibayar: boolean;
}
export interface StatusGm {
  mode: 'mati' | 'setuju' | 'otomatis'; kurs: number | null; kursOtomatis?: boolean; potongan: number; listing: number;
  hidupPada: number | null; rierbuxHenti: string | null;
  beli: Beli | null;
  terpakai: number; selesai: number; minSelesai: number; pesanan: PesananGm[];
}
export interface ListingGm {
  code: string; judul: string; market: string; status: string; harga: number; stok: number | null;
  robux: number | null; berubah: boolean; terima: number | null; untung: number | null;
  diskon?: boolean; usulan?: UsulanGm | null;
}
export interface UsulanGm { target: number; rugi: boolean; alasan: string; keputusan: 'setuju' | 'tolak' | null; gagal: boolean }
export interface HargaGm { mode: 'mati' | 'setuju' | 'otomatis'; siap: boolean; selesai: number; minSelesai: number; henti: string | null; riwayat: { code: string; judul: string; lama: number; baru: number; pada: number }[] }
/** `bisaOtomatis` tidak ada = bot utama versi lama, false = Bot GameMarket belum di-restart. */
export interface DaftarListing {
  kurs: number | null; kursOtomatis?: boolean; bisaOtomatis?: boolean; aman?: number; pasar?: { nilai: number; tanggal: string } | null; potongan: number; satuan: number | null; listing: ListingGm[];
  /** Harga otomatis. Tidak ada = bot utama versi lama. */
  otomatis?: HargaGm;
}
/** Keadaan harga otomatis, dan apakah bisa dinyalakan. */
export function infoHarga(d: DaftarListing): { teks: string; siap: boolean } {
  const o = d.otomatis;
  if (!o?.siap) return { teks: 'Harga otomatis belum tersedia. Jalankan Update & Restart, lalu Restart bot GameMarket.', siap: false };
  if (!d.kurs) return { teks: 'Harga otomatis menunggu kurs dolar.', siap: false };
  if (o.henti) return { teks: `Harga otomatis berhenti. ${o.henti} Setelah diperiksa, restart bot GameMarket.`, siap: true };
  if (o.mode === 'mati') return { teks: 'Harga otomatis mati. Tidak ada harga yang dipantau atau diganti.', siap: true };
  const n = d.listing.filter((x) => x.robux && !x.berubah && !x.diskon && ['active', 'low_stock', 'expired_soon'].includes(x.status)).length;
  return { teks: n ? `${n} listing dijaga harganya, dicek tiap 10 menit.` : 'Belum ada listing terdaftar yang bisa dijaga harganya.', siap: true };
}
export const bisaDiputus = (u: UsulanGm) => !u.keputusan && !u.gagal;
export function labelUsulan(u: UsulanGm): string {
  if (u.gagal) return 'Gagal diganti. Ganti sendiri di GameMarket.';
  if (u.keputusan === 'tolak') return 'Ditolak, harga tidak diganti.';
  if (u.keputusan === 'setuju') return 'Disetujui, menunggu giliran diganti.';
  return u.rugi ? 'Sekarang rugi.' : '';
}
/** Penjelasan kurs otomatis di halaman Listing & Kurs. */
export function infoKurs(d: DaftarListing): string {
  if (!d.bisaOtomatis) return 'Kurs otomatis belum tersedia. Jalankan Update & Restart, lalu Restart bot GameMarket.';
  if (!d.pasar) return 'Kurs otomatis belum terbaca. Muat ulang sekitar satu menit lagi.';
  const pasar = `Kurs bank sentral Rp${Math.round(d.pasar.nilai).toLocaleString('id-ID')} (${d.pasar.tanggal.split('-').reverse().join('/')}).`;
  if (!d.kursOtomatis) return pasar;
  return d.kurs ? `${pasar} Yang dipakai bot Rp${d.kurs.toLocaleString('id-ID')}, sudah dikurangi pengaman.` : `${pasar} Kurs ini sudah lebih dari 7 hari, jadi bot tidak membeli.`;
}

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
  if (s.beli.kurang.length) return { teks: `Pembelian belum bisa dinyalakan. ${kalimatKurang(s.beli.kurang)}`, siap: false };
  if (!s.kurs) return { teks: `Pembelian belum bisa dinyalakan. ${s.kursOtomatis ? 'Kurs otomatis belum terbaca. Periksa' : 'Isi kurs dolar di'} Listing & Kurs.`, siap: false };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot GameMarket tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.rierbuxHenti) return { teks: `Pembelian berhenti: ${s.rierbuxHenti} Setelah diperbaiki, restart bot GameMarket.`, siap: true };
  if (!s.listing) return { teks: 'Bot GameMarket berjalan, tetapi belum ada listing yang didaftarkan.', siap: true };
  return { teks: 'Bot GameMarket berjalan.', siap: true };
}
