// Daftar nominal di halaman beli: nama yang rapi, tab, cari, dan rentang harga
// (docs/TOPUP.md §3i). Hanya tampilan: ID produk, harga, dan nama di pesanan
// tidak berubah. Murni, dites di tests/topup-nominal.test.ts.
import { matchKey, REGION, stripGamePrefix } from '../../../supabase/functions/_shared/topup/catalog.ts';
import { normCari, rapikanNama } from './groups.ts';

export interface NominalMasuk { id: number; name: string; denom_label: string | null; price: number; flash?: unknown }
export type Jenis = 'nominal' | 'paket';
export interface Nominal<T> { p: T; judul: string; rincian: string; jenis: Jenis; jumlah: number | null; cari: string }

/** Nominal yang digambar sekali tampil (tombol Tampilkan lagi). */
export const PER_NOMINAL = 24;
/** Kolom cari dan rentang harga hanya muncul bila daftarnya lebih panjang dari ini. */
export const BATAS_ALAT = 24;

export const RENTANG: { key: string; label: string; min: number; max: number }[] = [
  { key: '', label: 'Semua harga', min: 0, max: Infinity },
  { key: 'a', label: 'Sampai Rp50.000', min: 0, max: 50_000 },
  { key: 'b', label: 'Rp50.000 sampai Rp200.000', min: 50_000, max: 200_000 },
  { key: 'c', label: 'Rp200.000 sampai Rp1.000.000', min: 200_000, max: 1_000_000 },
  { key: 'd', label: 'Di atas Rp1.000.000', min: 1_000_001, max: Infinity },
];

const spasi = (s: string) => s.replace(/\s+/g, ' ').trim();

export { rapikanNama };

/** Wilayah yang tertulis di nama game: "Mobile Legends (ID)" = indonesia. */
function wilayahGame(game: string): Set<string> {
  const s = new Set<string>();
  for (const w of game.toLowerCase().split(/[^a-z]+/)) if (REGION[w]) { s.add(w); s.add(REGION[w].toLowerCase()); }
  return s;
}

/** Nama nominal untuk dibaca pembeli. Teks yang tidak dikenali dibiarkan apa adanya. */
export function labelNominal(teks: string, game: string): { judul: string; rincian: string } {
  let t = spasi(teks ?? '');
  // "Garena Free Fire (ID) - Member Mingguan" di game "FREE FIRE".
  const depan = /^([^()]{2,40})\([A-Za-z ]{2,12}\)\s*-\s*(.+)$/.exec(t);
  const inti = normCari(game.replace(/\([^)]*\)/g, ' ')).trim();
  if (depan && inti && normCari(depan[1]).includes(` ${inti} `)) t = depan[2];
  t = stripGamePrefix(t, game);
  const milik = wilayahGame(game);
  t = spasi(t.replace(/\(([^()]*)\)/g, (utuh, isi) => (milik.has(isi.trim().toLowerCase()) ? ' ' : utuh)));
  let rincian = '';
  const bonus = /^(.*\S)\s*\(\s*(\d[\d.,]*)\s*\+\s*(\d[\d.,]*)\s*bonus\s*\)$/i.exec(t);
  if (bonus) { t = bonus[1]; rincian = `${bonus[2]} + ${bonus[3]} bonus`; }
  t = rapikanNama(t).replace(/\bLevel UP PAS\b/g, 'Level Up Pass').replace(/^(\D+ )(\d+)x$/, '$1x$2');
  t = t.replace(/^(\d[\d.,]*(?:\s*\+\s*\d[\d.,]*)?) diamonds$/i, '$1 Diamond').replace(/\bStartlight\b/g, 'Starlight');
  // Seluruhnya huruf besar ("MEMBERSHIP MINGGUAN"): singkatan sampai 3 huruf tetap.
  if (/[A-Z]{4}/.test(t) && t === t.toUpperCase()) t = t.replace(/[A-Z]{4,}/g, (w) => w[0] + w.slice(1).toLowerCase());
  return { judul: t || spasi(teks ?? ''), rincian };
}

/**
 * Susun nominal satu game. "nominal" = jumlah mata uang game ("86 Diamond")
 * yang satuannya dipakai minimal tiga kali, sisanya "paket" (pass, membership,
 * bonus top up pertama). Flash sale didahulukan, sisanya urut seperti server.
 */
export function susunNominal<T extends NominalMasuk>(products: T[], game: string): Nominal<T>[] {
  const kunci = products.map((p) => matchKey(p.denom_label ?? p.name, game));
  // Voucher dan gift card tidak punya pass: semuanya nominal.
  const kartu = /gift card|voucher|wallet|e-?pin|access code/i.test(game);
  const pakai = new Map<string, number>();
  for (const k of kunci) if (k.unit) pakai.set(k.unit, (pakai.get(k.unit) ?? 0) + 1);
  const list = products.map((p, i): Nominal<T> => {
    const { judul, rincian } = labelNominal(p.denom_label ?? p.name, game);
    const k = kunci[i];
    // "|" di kunci = ada syarat tambahan (bonus top up pertama, promo).
    const biasa = kartu || (Boolean(k.unit) && pakai.get(k.unit!)! >= 3 && !k.key.includes('|') && /^\D{0,4}\d/.test(judul));
    return { p, judul, rincian, jenis: biasa ? 'nominal' : 'paket', jumlah: k.amount, cari: normCari(`${judul} ${p.name}`) };
  });
  return [...list.filter((n) => n.p.flash), ...list.filter((n) => !n.p.flash)];
}

/** Tab hanya bila kedua jenis ada dan daftarnya cukup panjang. */
export function tabNominal<T>(list: Nominal<T>[]): { key: '' | Jenis; label: string }[] {
  if (list.length <= 12 || new Set(list.map((n) => n.jenis)).size < 2) return [];
  // Satu satuan ("Diamond", "UC") dipakai sebagai nama tab, selain itu "Nominal".
  const satuan = new Set(list.filter((n) => n.jenis === 'nominal').map((n) => n.judul.replace(/^[\d.,\s+]+/, '')));
  const satu = satuan.size === 1 ? [...satuan][0] : '';
  return [{ key: '', label: 'Semua' }, { key: 'nominal', label: satu && satu.length <= 20 ? satu : 'Nominal' }, { key: 'paket', label: 'Paket dan pass' }];
}

/** Angka mencari jumlah ("86" menemukan 86 lebih dulu, lalu 860 dan seterusnya), teks mencari nama. */
export function saringNominal<T extends NominalMasuk>(list: Nominal<T>[], f: { jenis: string; rentang: string; q: string }): Nominal<T>[] {
  const r = RENTANG.find((x) => x.key === f.rentang) ?? RENTANG[0];
  const dasar = list.filter((n) => (!f.jenis || n.jenis === f.jenis) && n.p.price >= r.min && n.p.price <= r.max);
  const angka = f.q.replace(/[\s.,]/g, '');
  if (/^\d+$/.test(angka)) {
    const cocok = dasar.filter((n) => String(n.jumlah ?? '').startsWith(angka) || n.cari.includes(` ${angka} `));
    const pas = (n: Nominal<T>) => String(n.jumlah ?? '') === angka;
    return [...cocok.filter(pas), ...cocok.filter((n) => !pas(n))];
  }
  const kata = normCari(f.q).trim().split(' ').filter(Boolean);
  return dasar.filter((n) => kata.every((k) => n.cari.includes(` ${k}`)));
}

/**
 * Cara menemukan ID di dalam game. Hanya game yang letaknya sudah umum diketahui;
 * game lain memakai kalimat umum. Admin tetap bisa menulis catatan per game di CMS.
 */
const PANDUAN: [RegExp, string][] = [
  [/^mobile legends/, 'Ketuk foto profil di game. User ID adalah angka di depan kurung, Zone ID angka di dalam kurung. Contoh: 12345678 (1234).'],
  [/free fire/, 'Ketuk foto profil di lobi game. ID berupa angka di bawah nama akunmu.'],
  [/pubg mobile/, 'Buka profil di game. ID berupa angka di dekat nama akunmu.'],
  [/^(genshin impact|honkai: star rail|zenless zone zero)/, 'UID berupa angka di pojok layar saat bermain. Pilih server yang sama dengan akunmu.'],
  [/^roblox(?!.*gift card)/, 'Tulis Username Roblox (bukan Display Name), diawali huruf atau angka tanpa tanda @. Pastikan ejaan benar sebelum membayar.'],
];
export function panduanId(namaGame: string, adaIsian: boolean): string {
  if (!adaIsian) return '';
  const n = rapikanNama(namaGame).toLowerCase();
  if (/riot|valorant|league of legends|runeterra|teamfight|wild rift/.test(n)) return 'Tulis Riot ID lengkap dengan tagar, contoh: Nama#1234.';
  return PANDUAN.find(([re]) => re.test(n))?.[1] ?? 'Salin ID dari halaman profil di dalam game supaya tidak salah ketik.';
}
