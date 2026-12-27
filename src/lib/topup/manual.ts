// Order manual owner: hitungan dan peringatan ringkasan (murni, dites).
// Aturan yang mengikat ada di server (parseManual, topup_order_create_manual).
import { rupiah } from './rupiah.ts';
import { kelompokkan, kunciGrup, rapikanNama, urutVarian, type GameKatalog } from './groups.ts';

export interface PilihanGame { key: string; nama: string; cari: string; region: { slug: string; label: string; name: string }[] }

/** Satu baris per game (grup toko), dengan region di dalamnya. Indonesia paling depan, sama seperti halaman beli. */
export function susunPilihan(rows: { slug: string; name: string; group_name: string | null; variant_label: string | null }[]): PilihanGame[] {
  const games: GameKatalog[] = rows.map((r) => ({ slug: r.slug, name: r.name, group: r.group_name, variant: r.variant_label, category: null, image: null, popular: false, from_price: null }));
  return kelompokkan(games).map((k) => ({
    key: k.key, nama: k.name, cari: k.cari,
    region: urutVarian(games.filter((g) => kunciGrup(g) === k.key).map((g) => ({ slug: g.slug, name: rapikanNama(g.name), label: (g.variant ?? '').trim() || rapikanNama(g.name) }))),
  })).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

/** Teks region untuk pilihan dan tombol salin: "Asia Tenggara (Nama game)". */
export const labelRegion = (r: { label: string; name: string }) => (r.label === r.name ? r.name : `${r.label} (${r.name})`);

/** Teks tombol salin region dan nominal, untuk ditempel saat menulis judul dan deskripsi produk. */
export const teksSalin = (region: { label: string; name: string }, nominal: string) => `${labelRegion(region)}\n\n${nominal}`;

export interface ProdukManual { id: number; name: string; denom_label: string | null; cost: number; price: number; price_override: number | null; in_stock: boolean }

/** Harga normal toko, tanpa flash sale dan voucher. Tidak pernah di bawah modal. */
export const hargaToko = (p: Pick<ProdukManual, 'cost' | 'price' | 'price_override'>) => Math.max(p.cost, p.price_override ?? p.price);

export interface Platform { id: number; name: string; fee_pct: number | null; fee_flat: number; active: boolean }

/** Fee yang dipotong platform dari harga jual. Tidak pernah melebihi harga jual. */
export const feePlatform = (jual: number, p: Pick<Platform, 'fee_pct' | 'fee_flat'>) =>
  Math.min(jual, Math.round((jual * Number(p.fee_pct ?? 0)) / 100) + p.fee_flat);

/** Harga jual terendah yang masih menutup modal setelah fee. */
export function jualMinimal(cost: number, p: Pick<Platform, 'fee_pct' | 'fee_flat'>): number {
  const sisa = 1 - Number(p.fee_pct ?? 0) / 100;
  // Mulai sedikit di bawah perkiraan karena pembulatan fee, lalu naik sampai pas.
  let jual = Math.max(cost, Math.floor((cost + p.fee_flat - 1) / sisa) - 1);
  while (jual - feePlatform(jual, p) < cost) jual += 1;
  return jual;
}

/**
 * Saran harga jual bila rugi atau labanya di bawah laba di toko sendiri (`toko` =
 * harga toko, sudah termasuk markup yang diatur owner). Dibulatkan naik ke Rp100.
 * Null = harga sudah cukup, atau order gratis. Fee yang dikoreksi owner (berbeda
 * dari tarif) dianggap potongan pasti.
 */
export function saranHarga(o: { cost: number; toko: number; jual: number; fee: number; platform?: Pick<Platform, 'fee_pct' | 'fee_flat'> }): { harga: number; laba: number } | null {
  if (o.jual <= 0 || o.jual - o.fee >= o.toko) return null;
  const tarif = o.platform && o.fee === feePlatform(o.jual, o.platform) ? o.platform : null;
  const harga = Math.ceil((tarif ? jualMinimal(o.toko, tarif) : o.toko + o.fee) / 100) * 100;
  return { harga, laba: harga - (tarif ? feePlatform(harga, tarif) : o.fee) - o.cost };
}

const kutip = (v: string) => `"${v.replace(/[\\"]/g, '\\$&')}"`;
/** Nilai `ilike` PostgREST: mengandung teks ini apa adanya. */
export const ilikeBerisi = (t: string) => kutip(`*${t.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_')}*`);

/**
 * Saringan PostgREST (`or`) untuk kolom cari Pesanan: nomor invoice atau ID akun
 * persis, atau sebagian catatan owner (misalnya nomor pesanan di marketplace).
 * Teks dikutip dan `%`, `_`, `\\` dicari apa adanya, jadi isian tidak bisa mengubah
 * saringan. `*` selalu wildcard di PostgREST, jadi diganti `_` (satu huruf apa saja).
 */
export function saringPesanan(teks: string): string | null {
  const t = teks.trim().slice(0, 100);
  if (!t) return null;
  return `invoice.eq.${kutip(t.toUpperCase())},target.eq.${kutip(t)},manual_note.ilike.${ilikeBerisi(t)}`;
}

export type CekNama = 'cocok' | 'tidak_ditemukan' | 'tidak_ada' | 'gagal';

export function peringatan(o: { cost: number; received: number; cekNama: CekNama; fee?: number }): string[] {
  const out: string[] = [];
  if (o.cekNama === 'tidak_ditemukan') out.push('Akun tidak ditemukan. Kemungkinan besar ID atau server salah.');
  if (o.cekNama === 'tidak_ada') out.push('Game ini tidak mendukung cek nama. Cocokkan ID dengan pembeli, karena salah ID tidak bisa dikembalikan.');
  if (o.cekNama === 'gagal') out.push('Nama akun sedang tidak bisa dicek. Cocokkan ID dengan pembeli, karena salah ID tidak bisa dikembalikan.');
  if (o.received < o.cost) out.push(`Uang yang diterima${o.fee ? ' setelah fee' : ''} di bawah modal. Kamu rugi ${rupiah(o.cost - o.received)}.`);
  return out;
}
