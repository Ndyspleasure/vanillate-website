// HTML kartu game dan tab kategori beranda toko. Dipakai dua kali: saat build
// (daftar tersimpan, langsung tampil) dan di browser (data terbaru).
// Murni, dites di tests/topup-kartu.test.ts. docs/BERANDA-TOKO.md §5.
import { esc } from '../admin-ui.ts';
import { kelompokkan, type GameKatalog, type KartuGame } from './groups.ts';
import { ikon } from './ikon.ts';
import { rupiah } from './rupiah.ts';

/** Kartu per halaman (tombol Tampilkan lagi). */
export const PER = 48;
/** Baris pertama langsung dimuat, sisanya saat mendekati layar. */
const AWAL = 16;

const TAB = 'relative flex-none px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors';
const TAB_ON = 'text-amber-700 dark:text-amber-400 after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-full after:bg-amber-500';
const TAB_OFF = 'text-ink-500 dark:text-cream-300/70 hover:text-ink-900 dark:hover:text-cream-50';
export const kelasTab = (on: boolean) => `${TAB} ${on ? TAB_ON : TAB_OFF}`;

function inisial(nama: string): string {
  return nama.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

/** `terbaru` false = daftar tersimpan saat build: harga dan stok tidak ditulis karena bisa sudah berubah. */
export function tile(g: KartuGame, i: number, terbaru: boolean): string {
  const habis = terbaru && !g.from_price;
  const gambar = g.image
    ? `<img src="${esc(ikon(g.image)!)}" alt="" width="96" height="96" decoding="async" ${i < AWAL ? '' : 'loading="lazy"'} class="h-full w-full object-cover ${habis ? 'grayscale' : ''}" />`
    : `<span class="flex h-full w-full items-center justify-center bg-amber-400 font-display text-xl font-semibold text-ink-950">${esc(inisial(g.name))}</span>`;
  const label = !terbaru ? '' : habis ? '. Stok habis' : `. Mulai ${rupiah(g.from_price)}`;
  const varian = g.varian > 1 ? `<span class="mt-0.5 text-[11px] sm:text-xs text-ink-500 dark:text-cream-300/70">${g.varian} pilihan</span>` : '';
  return `
      <a href="/topup/beli/?g=${encodeURIComponent(g.slug)}" class="group flex flex-col items-center text-center" title="${esc(g.name + label)}">
        <span class="relative block w-full max-w-[96px] aspect-square overflow-hidden rounded-2xl bg-ink-900/5 dark:bg-cream-100/5 shadow-sm ring-1 ring-ink-900/15 dark:ring-cream-100/15 group-hover:ring-amber-500/60 transition">
          ${gambar}
          ${g.popular && !habis ? '<span class="absolute left-1 top-1 hidden sm:block rounded-md bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">Populer</span>' : ''}
          ${habis ? '<span class="absolute inset-x-0 bottom-0 bg-ink-950/70 py-0.5 text-[10px] font-medium text-cream-50">Habis</span>' : ''}
        </span>
        <span class="mt-2 text-[12px] sm:text-sm leading-tight line-clamp-2 text-ink-800 dark:text-cream-100">${esc(g.name)}</span>
        ${varian}
      </a>`;
}

export function tabsHtml(list: { key: string; label: string }[], aktif: string): string {
  return [{ key: '', label: 'Semua' }, ...list].map((c) =>
    `<button type="button" role="tab" data-cat="${esc(c.key)}" aria-selected="${c.key === aktif}" class="${kelasTab(c.key === aktif)}">${esc(c.label)}</button>`).join('');
}

/** Isi berkas simpanan scripts/topup-ikon.mjs. Rusak, kosong, atau toko tutup = tanpa kartu. */
export function bacaSimpanan(teks: string | null | undefined): { kartu: KartuGame[]; banner: number; bannerTeks: boolean } {
  try {
    const d = JSON.parse(teks ?? '');
    const banner = Number(d?.banner) || 0;
    const bannerTeks = Boolean(d?.bannerTeks);
    if (!d?.enabled || !Array.isArray(d.games)) return { kartu: [], banner, bannerTeks };
    // Harga tidak ikut dibawa ke halaman.
    return { kartu: kelompokkan(d.games as GameKatalog[]).map((k) => ({ ...k, from_price: null })), banner, bannerTeks };
  } catch { return { kartu: [], banner: 0, bannerTeks: false }; }
}

/** JSON untuk <script type="application/json">: "<" diganti supaya tidak bisa menutup tag. */
export const jsonAman = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
