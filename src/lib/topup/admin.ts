// Pemanggil Edge Function topup-admin dari halaman CMS (docs/TOPUP.md §5).
import { getSupabase } from '@/lib/supabase';

export async function adminAction<T = any>(action: string, body: Record<string, unknown> = {}): Promise<{ data?: T; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase belum dikonfigurasi.' };
  const { data, error } = await sb.functions.invoke('topup-admin', { body: { action, ...body } });
  if (error) {
    const ctx: any = (error as any).context;
    try {
      const j = ctx && typeof ctx.json === 'function' ? await ctx.json() : null;
      if (j?.error) return { error: String(j.error) };
    } catch { /* abaikan */ }
    return { error: error.message || 'Gagal menghubungi server.' };
  }
  return { data: data as T };
}

export const rp = (n: unknown) => `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
export const tgl = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' }) : 'belum ada';
