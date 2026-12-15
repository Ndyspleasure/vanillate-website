// Model halaman CMS Top Up › Pembayaran (dua gateway). Murni, dites di
// tests/topup-payment.test.ts. Aturan pemilihan gateway ada di
// supabase/functions/_shared/topup/logic.ts (resolveRoutes); docs/TOPUP-PEMBAYARAN.md.

export const GATEWAY_LABEL: Record<string, string> = { duitku: 'Duitku', midtrans: 'Midtrans' };

export const MODE_LABEL: Record<string, string> = {
  auto: 'Otomatis (termurah)',
  duitku: 'Selalu Duitku',
  midtrans: 'Selalu Midtrans',
  off: 'Matikan',
};

export interface PreviewCand { code: string; fee: number; min: number }
export interface PreviewRow {
  code: string; duitku: PreviewCand | null; midtrans: PreviewCand | null;
  midtrans_ready: boolean; chosen: 'duitku' | 'midtrans' | null; cheapest: 'duitku' | 'midtrans' | null;
}

/** "sp, nq" → ['SP','NQ']. Kode Duitku 2 sampai 4 huruf besar atau angka, maks. 8. */
export function parseDuitkuCodes(raw: string): { ok: true; codes: string[] } | { ok: false; error: string } {
  const codes = [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length > 8) return { ok: false, error: 'Maksimal 8 kode Duitku per metode.' };
  const bad = codes.find((c) => !/^[A-Z0-9]{2,4}$/.test(c));
  if (bad) return { ok: false, error: `Kode Duitku "${bad}" tidak valid (2 sampai 4 huruf atau angka, contoh: SP, BC, I1).` };
  return { ok: true, codes };
}

/** Tarif Midtrans perlu dicek ulang bila terakhir diperiksa lebih dari 90 hari lalu. */
export function tarifBasi(checkedAt: string | null | undefined, now = Date.now()): boolean {
  if (!checkedAt) return false;
  const t = new Date(checkedAt).getTime();
  return Number.isFinite(t) && now - t > 90 * 86_400_000;
}
