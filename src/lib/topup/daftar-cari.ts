// Satu daftar CMS dengan pencarian dan halaman, pasangan components/AlatDaftar.astro.
// Hanya baris di halaman yang tampil yang digambar, tanpa perintah baru ke bot.
import { stateBlock } from '@/lib/admin-ui';
import { potong } from './eragim';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** `gambar` wajib meloloskan teks lewat esc(). `selesai` dipanggil setiap daftar digambar ulang. */
export function buatDaftar<T>(id: string, wadah: string, teks: (x: T) => string, gambar: (x: T) => string, kosong: string, selesai: () => void) {
  let semua: T[] = [];
  let hal = 1;
  const q = el<HTMLInputElement>(`${id}-q`), per = el<HTMLSelectElement>(`${id}-per`), mundur = el<HTMLButtonElement>(`${id}-mundur`), maju = el<HTMLButtonElement>(`${id}-maju`);
  const gambarUlang = () => {
    const r = potong(semua, teks, { q: q.value, hal, per: Number(per.value) });
    hal = r.hal;
    el(`${id}-alat`).classList.toggle('hidden', !semua.length);
    el(`${id}-info`).textContent = r.info;
    mundur.toggleAttribute('data-habis', hal <= 1);
    maju.toggleAttribute('data-habis', hal >= r.jumlahHal);
    el(wadah).innerHTML = r.isi.length ? `<ul class="divide-y divide-ink-900/5 dark:divide-cream-100/5 text-sm">${r.isi.map(gambar).join('')}</ul>` : semua.length ? '' : stateBlock('empty', kosong);
    selesai();
  };
  const keAwal = () => { hal = 1; gambarUlang(); };
  q.addEventListener('input', keAwal);
  per.addEventListener('change', keAwal);
  mundur.addEventListener('click', () => { hal--; gambarUlang(); });
  maju.addEventListener('click', () => { hal++; gambarUlang(); });
  return (x: T[]) => { semua = x; gambarUlang(); };
}
