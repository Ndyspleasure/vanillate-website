// Klien browser Top Up Vanillate (docs/TOPUP.md §3). Hanya anon key + JWT
// pembeli (bila login Google). Tidak ada rahasia di sini: harga dan modal
// dihitung di database, pembayaran di Edge Function `topup`.
import type { SupabaseClient } from '@supabase/supabase-js';
import { getChatSupabase } from '@/lib/customer-auth';
import { getSupabase } from '@/lib/supabase';

/** Klien yang membawa sesi pembeli (login Google) bila ada, supaya pesanan masuk riwayat. */
export function topupClient(): SupabaseClient | null {
  return getChatSupabase() ?? getSupabase();
}

export interface CatalogGame { slug: string; name: string; category: string | null; publisher: string | null; image: string | null; popular: boolean; from_price: number | null;
  /** Grup game (Free Fire untuk Free Fire Indonesia, Brazil, ...), docs/TOPUP.md §3b. */
  group?: string | null; variant?: string | null;
  /** Kategori toko (store_tags), docs/TOPUP-KATALOG-BESAR.md. */
  tags?: string[] | null }
export interface Banner { id: number; title: string; subtitle: string | null; image: string | null; link: string | null; cta_label: string | null; theme: 'amber' | 'teal' | 'violet' | 'rose' | 'ink' }
export interface FlashItem { product_id: number; game_slug: string; game_name: string; image: string | null; name: string; price: number; normal_price: number; quota: number | null; sold: number }
export interface FlashSale { id: number; title: string; starts_at: string; ends_at: string; live: boolean; items: FlashItem[] }
export interface Catalog { enabled: boolean; notice: string | null; games: CatalogGame[]; banners?: Banner[]; flash?: FlashSale | null }
export interface Field { name: 'target' | 'zone'; label: string; required: boolean }
export interface Product {
  id: number; name: string; denom_label: string | null; description: string | null; price: number; in_stock: boolean;
  /** Ada bila nominal ini sedang flash sale: harga normal (dicoret) dan sisa kuota (null = tanpa batas). */
  normal_price?: number | null; flash?: { ends_at: string; left: number | null } | null;
}
export interface GameDetail { slug: string; name: string; category: string | null; publisher: string | null; image: string | null; fields: Field[]; nickname: boolean; note: string | null; notice: string | null; fee_by_buyer: boolean; products: Product[];
  /** Varian aktif satu grup (termasuk game ini). Kosong bila game tidak masuk grup. */
  group?: string | null; variants?: { slug: string; name: string; label: string }[] }
/** Satu metode untuk pembeli (gateway sudah dipilih server: yang termurah). */
export interface PayMethod { code: string; name: string; kind?: string; image: string | null; fee: number; min?: number }

export function rupiah(n: number | null | undefined): string {
  return `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
}

async function call<T>(body: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const sb = topupClient();
  if (!sb) return { error: 'Toko top up belum dikonfigurasi.' };
  const { data, error } = await sb.functions.invoke('topup', { body });
  if (error) {
    // Pesan dari Edge Function ada di badan respons.
    const ctx: any = (error as any).context;
    try {
      const j = ctx && typeof ctx.json === 'function' ? await ctx.json() : null;
      if (j?.error) return { error: String(j.error) };
    } catch { /* abaikan */ }
    return { error: 'Tidak bisa terhubung ke server. Coba lagi.' };
  }
  if ((data as any)?.error) return { error: String((data as any).error) };
  return { data: data as T };
}

let catalogOnce: Promise<{ data?: Catalog; error?: string }> | null = null;

/** Katalog, banner, dan flash sale. Satu RPC per kunjungan, dipakai bersama semua bagian beranda. */
export function loadCatalog(): Promise<{ data?: Catalog; error?: string }> {
  catalogOnce ??= (async () => {
    const sb = topupClient();
    if (!sb) return { error: 'Toko top up belum dikonfigurasi.' };
    const { data, error } = await sb.rpc('topup_catalog');
    return error ? { error: 'Katalog gagal dimuat.' } : { data: data as Catalog };
  })();
  return catalogOnce;
}

/** Sisa waktu "01:02:03" atau "2 hari 03:04:05". */
export function sisaWaktu(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(t / 86400);
  const hms = [Math.floor((t % 86400) / 3600), Math.floor((t % 3600) / 60), t % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return d ? `${d} hari ${hms}` : hms;
}

export async function loadGame(slug: string): Promise<{ data?: GameDetail | null; error?: string }> {
  const sb = topupClient();
  if (!sb) return { error: 'Toko top up belum dikonfigurasi.' };
  const { data, error } = await sb.rpc('topup_game', { p_slug: slug });
  return error ? { error: 'Data game gagal dimuat.' } : { data: (data as GameDetail) ?? null };
}

/** Semua varian aktif satu grup dalam satu panggilan (topup_game_all). Bila
 *  RPC belum terpasang atau gagal, jatuh ke topup_game (satu varian saja). */
export async function loadGameAll(slug: string): Promise<{ data?: { slug: string; games: GameDetail[] } | null; error?: string }> {
  const sb = topupClient();
  if (!sb) return { error: 'Toko top up belum dikonfigurasi.' };
  const { data, error } = await sb.rpc('topup_game_all', { p_slug: slug });
  if (!error) {
    const d = data as { slug: string; games: GameDetail[] } | null;
    return { data: d && Array.isArray(d.games) && d.games.length ? d : null };
  }
  const one = await loadGame(slug);
  if (one.error || !one.data) return { error: one.error, data: null };
  return { data: { slug: one.data.slug, games: [one.data] } };
}

export const methods = (amount: number) => call<{ methods: PayMethod[] }>({ action: 'methods', amount });
export const nickname = (game: string, target: string, zone: string) =>
  call<{ supported: boolean; found?: boolean; nickname?: string | null; message?: string | null }>({ action: 'nickname', game, target, zone });
export interface VoucherInfo { code: string; description: string | null; benefit: string; terms: string[] }
export const voucher = (code: string, product_id: number) => call<{ ok: boolean; discount?: number; reason?: string; error?: string; info?: VoucherInfo | null }>({ action: 'voucher', code, product_id });
export const checkout = (b: Record<string, unknown>) => call<{ invoice: string; key: string; total: number; pay_url: string | null }>({ action: 'checkout', ...b });
export const status = (invoice: string, key: string) => call<{ order: any }>({ action: 'status', invoice, key });
export const find = (invoice: string, contact: string) => call<{ invoice: string; key: string }>({ action: 'find', invoice, contact });

export const refundChoice = (invoice: string, key: string, choice: 'credit' | 'transfer') =>
  call<{ order: any }>({ action: 'refund', invoice, key, choice });

export interface CreditInfo { email: string | null; balance: number; history: { kind: string; amount: number; invoice: string; created_at: string }[] }

/** Saldo pembeli yang login (milik email akun Google). Null bila belum login. */
export async function myCredit(): Promise<CreditInfo | null> {
  const sb = getChatSupabase();
  if (!sb) return null;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data, error } = await sb.rpc('topup_my_credit');
  return error ? null : (data as CreditInfo);
}

/** Halaman Transaksi: riwayat dan saldo dalam satu panggilan. */
export async function myAccount(): Promise<{ data?: { orders: any[]; credit: CreditInfo }; error?: string }> {
  const sb = getChatSupabase();
  if (!sb) return { error: 'Login belum dikonfigurasi.' };
  const { data, error } = await sb.rpc('topup_my_account');
  return error ? { error: 'Riwayat gagal dimuat.' } : { data: data as any };
}

export const CREDIT_KIND: Record<string, string> = {
  refund: 'Pengembalian dana', spend: 'Dipakai belanja', return: 'Saldo dikembalikan', late: 'Pembayaran terlambat',
};

/** Riwayat pembeli yang login (RPC, hanya baris miliknya). */
export async function myOrders(): Promise<{ data?: any[]; error?: string }> {
  const sb = getChatSupabase();
  if (!sb) return { error: 'Login belum dikonfigurasi.' };
  const { data, error } = await sb.rpc('topup_my_orders');
  return error ? { error: 'Riwayat gagal dimuat.' } : { data: (data as any[]) ?? [] };
}

export const STATUS_STYLE: Record<string, string> = {
  unpaid: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  paid: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
  processing: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
  success: 'bg-teal-500/15 text-teal-700 dark:text-teal-400',
  failed: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
  expired: 'bg-ink-500/15 text-ink-600 dark:text-cream-300/70',
  refunded: 'bg-violet-500/15 text-violet-700 dark:text-violet-400',
};

export const STATUS_LABEL: Record<string, string> = {
  unpaid: 'Menunggu pembayaran', paid: 'Pembayaran diterima', processing: 'Sedang diproses',
  success: 'Berhasil', failed: 'Gagal', expired: 'Kedaluwarsa', refunded: 'Dana dikembalikan',
};
