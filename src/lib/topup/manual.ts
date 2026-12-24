// Order manual owner: hitungan dan peringatan ringkasan (murni, dites).
// Aturan yang mengikat ada di server (parseManual, topup_order_create_manual).
import { rupiah } from './rupiah.ts';

export interface ProdukManual { id: number; name: string; denom_label: string | null; cost: number; price: number; price_override: number | null; in_stock: boolean }

/** Harga normal toko, tanpa flash sale dan voucher. Tidak pernah di bawah modal. */
export const hargaToko = (p: Pick<ProdukManual, 'cost' | 'price' | 'price_override'>) => Math.max(p.cost, p.price_override ?? p.price);

export type CekNama = 'cocok' | 'tidak_ditemukan' | 'tidak_ada' | 'gagal';

export function peringatan(o: { cost: number; received: number; cekNama: CekNama }): string[] {
  const out: string[] = [];
  if (o.cekNama === 'tidak_ditemukan') out.push('Akun tidak ditemukan. Kemungkinan besar ID atau server salah.');
  if (o.cekNama === 'tidak_ada') out.push('Game ini tidak mendukung cek nama. Cocokkan ID dengan pembeli, karena salah ID tidak bisa dikembalikan.');
  if (o.cekNama === 'gagal') out.push('Nama akun sedang tidak bisa dicek. Cocokkan ID dengan pembeli, karena salah ID tidak bisa dikembalikan.');
  if (o.received < o.cost) out.push(`Uang yang diterima di bawah modal. Kamu rugi ${rupiah(o.cost - o.received)}.`);
  return out;
}
