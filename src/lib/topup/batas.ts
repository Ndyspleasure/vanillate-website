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
  ? 'Isi Batas belanja di bawah.' : `Isi dulu di .env VPS: ${kurang.join(', ')}.`);

/** Hidupkan formulir. `simpan` menjawab dengan teks hasil. Mengembalikan pengisi yang dipanggil setiap status dimuat. */
export function buatBatas(simpan: (b: { harian: number; pesanan: number }) => Promise<string> | string) {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const h = el<HTMLInputElement>('batas-harian'), p = el<HTMLInputElement>('batas-pesanan'), info = el('batas-pesan');
  for (const x of [h, p]) x.addEventListener('input', () => { x.value = rapikanAngka(x.value, 0); x.dataset.diubah = '1'; });
  el('batas').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = bacaBatas(h.value, p.value);
    if (typeof b === 'string') { info.textContent = b; return; }
    info.textContent = 'Menyimpan...';
    info.textContent = await simpan(b);
  });
  return (beli: Beli | null, tersimpan = false) => {
    // Isian yang sedang diketik tidak ditimpa oleh muat ulang.
    for (const [x, n] of [[h, beli?.batasHarian], [p, beli?.batasPesanan]] as const) {
      if (tersimpan) delete x.dataset.diubah;
      if (!x.dataset.diubah) x.value = n ? n.toLocaleString('id-ID') : '';
      x.disabled = !beli?.batasCms;
    }
    el('batas').querySelector('button')!.toggleAttribute('data-habis', !beli?.batasCms);
    if (beli?.batasCms) return;
    info.textContent = 'Belum bisa diubah dari sini. Jalankan Update & Restart, lalu restart bot ini di VPS.';
  };
}
