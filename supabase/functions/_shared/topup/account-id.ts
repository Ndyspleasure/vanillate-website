// Format ID akun tujuan. Dipakai server (checkout, cek nama, order manual) dan
// halaman toko, supaya aturannya satu. Murni, dites di tests/topup-account-id.test.ts.

/** Riot ID: Nama#TAG. Nama boleh berspasi dan memakai huruf non-Latin, tag 3 sampai 5 huruf atau angka. */
const RIOT = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{1,21}#[\p{L}\p{N}]{3,5}$/u;
const BIASA = /^[\w.@+-]{1,64}$/;

/** ID yang sudah dirapikan, atau null bila formatnya tidak dikenal. */
export function cleanTarget(raw: unknown): string | null {
  const s = String(raw ?? '').normalize('NFC').trim();
  if (BIASA.test(s)) return s;
  // "Nama #TAG" sering tersalin dengan spasi di sekitar tagar.
  const riot = s.replace(/\s*#\s*/, '#').replace(/\s+/g, ' ');
  return RIOT.test(riot) ? riot : null;
}

/** Pesan bila kolomnya Riot ID tetapi tagarnya belum ditulis atau salah. Null = boleh lanjut. */
export function riotError(label: string | null | undefined, target: string): string | null {
  if (!/riot/i.test(label ?? '')) return null;
  return cleanTarget(target)?.includes('#') ? null : 'Tulis Riot ID lengkap dengan tagar, contoh: Nama#1234.';
}
