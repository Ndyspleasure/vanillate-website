// Pemanggil RPC supplier luar dari halaman CMS (docs/TOPUP.md §3m). Peran owner
// diperiksa di database, bukan di sini.
import { getSupabase } from '@/lib/supabase';
import { pesanError } from '@/lib/admin-ui';

export interface Supplier { id: number; name: string; unit: string; active: boolean; auto: boolean; direct: boolean; coins: number; value: number; checked_at: string | null }
export type Balasan = { ok: boolean; error?: string; repeat?: boolean; stale?: boolean; [k: string]: any };

/** Fungsi atau tabel supplier belum ada = migrasinya belum dipasang. */
export const pesanSupplier = (e: { message?: string; code?: string }) =>
  ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code ?? '') ? 'Pencatatan supplier belum dipasang di database.' : pesanError(e);

/** Data dari RPC baca, dibungkus supaya kesalahan selalu berupa teks. */
export async function baca<T = any>(fn: string, args: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await getSupabase()!.rpc(fn, args);
  return error ? { error: pesanSupplier(error) } : { data: data as T };
}

/** RPC tulis: selalu `{ ok, error? }`. */
export async function catat(fn: string, args: Record<string, unknown>): Promise<Balasan> {
  const { data, error } = await getSupabase()!.rpc(fn, args);
  if (!error) return data as Balasan;
  return { ok: false, error: error.code ? pesanSupplier(error) : 'Koneksi terputus. Tekan simpan lagi, catatan tidak akan dobel.' };
}

export async function daftarSupplier(): Promise<{ data: Supplier[]; error?: string }> {
  const { data, error } = await getSupabase()!.from('topup_suppliers').select('id,name,unit,active,auto,direct,coins,value,checked_at').order('name');
  return { data: (data ?? []) as Supplier[], error: error ? pesanSupplier(error) : undefined };
}

/** "151.050 RC", atau "Rp151.050" untuk Sancay. */
export const koin = (n: unknown, unit: string) => {
  const x = Number(n) || 0;
  const teks = Math.abs(x).toLocaleString('id-ID', { maximumFractionDigits: 2 });
  return `${x < 0 ? '−' : ''}${unit === 'Rp' ? `Rp${teks}` : `${teks} ${unit}`}`;
};

export const ALASAN: Record<string, string> = { review: 'Review', promo: 'Promo', cashback: 'Cashback', lainnya: 'Lainnya' };

/** Isi satuan di semua kolom saldo (AngkaInput) sesuai supplier yang dipilih. */
export const satuanKoin = (unit: string) => document.querySelectorAll('[data-satuan-koin]').forEach((x) => { x.textContent = unit; });
