// Batas belanja bot marketplace. Penjaga sebenarnya ada di bot (eragim/batas.js), di sini hanya umpan balik.
import { rapikanAngka } from './supplier.ts';

export interface Beli { kurang: string[]; batasHarian: number; batasPesanan: number; batasCms?: boolean }

const MIN = 1_000, MAKS = 100_000_000;
const bilangan = (t: string) => Number(rapikanAngka(t, 0, true).replace(/\D/g, ''));
const tulis = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

/** Isian owner menjadi angka, atau kalimat yang menjelaskan salahnya. Titik ribuan dan "Rp" boleh ditulis. */
export function bacaBatas(harian: string, pesanan: string): { harian: number; pesanan: number } | string {
  const h = bilangan(harian), p = bilangan(pesanan);
  if (!h || !p) return 'Isi kedua batas dulu.';
  if (Math.min(h, p) < MIN || Math.max(h, p) > MAKS) return `Batas harus antara ${tulis(MIN)} dan ${tulis(MAKS)}.`;
  return p > h ? 'Batas per pesanan tidak boleh lebih besar dari batas per hari.' : { harian: h, pesanan: p };
}

/** Kalimat untuk setelan yang belum ada. */
export const kalimatKurang = (kurang: string[]) => (kurang.every((x) => x.includes('_BATAS_'))
  ? 'Isi dulu di halaman Batas Belanja.' : `Isi dulu di .env VPS: ${kurang.join(', ')}.`);

export interface StatusBatas { mode: string; terpakai: number; beli: Beli | null }
/** Keadaan satu bot di halaman Batas Belanja. */
export function infoBatas({ beli, terpakai }: StatusBatas, nama: string): string {
  if (!beli) return `${nama} belum berjalan di VPS, jadi batasnya belum bisa diisi. Pasang prosesnya dulu.`;
  if (!beli.batasCms) return `Belum bisa diubah dari sini. Jalankan Update & Restart, lalu restart ${nama}.`;
  return beli.kurang.some((x) => x.includes('_BATAS_')) ? 'Batasnya belum lengkap, jadi bot belum bisa membeli.' : `Belanja hari ini ${tulis(terpakai)}.`;
}
