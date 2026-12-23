// Ikon game toko: salinan kecil di website bila ada, selain itu gambar asli.
// Salinannya dibuat scripts/topup-ikon.mjs (docs/TOPUP.md §3h).
import daftar from '../../data/topup-ikon.json' with { type: 'json' };
import { kunciIkon } from './ikon-kunci.mjs';

const ada = new Set<string>(daftar);

export function ikon(url: string | null | undefined): string | null {
  const k = kunciIkon(url);
  return k && ada.has(k) ? `/topup-ikon/${k}.webp` : url ?? null;
}
