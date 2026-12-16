// Model halaman CMS Top Up › Pembayaran (Duitku, Midtrans, DOKU). Murni, dites di
// tests/topup-payment.test.ts. Aturan pemilihan gateway ada di
// supabase/functions/_shared/topup/logic.ts (resolveRoutes); docs/TOPUP-PEMBAYARAN.md.

export const GATEWAY_LABEL: Record<string, string> = { duitku: 'Duitku', midtrans: 'Midtrans', doku: 'DOKU' };

export const MODE_LABEL: Record<string, string> = {
  auto: 'Otomatis (termurah)',
  duitku: 'Selalu Duitku',
  midtrans: 'Selalu Midtrans',
  doku: 'Selalu DOKU',
  off: 'Matikan',
};

export interface PreviewCand { code: string; fee: number; min: number }
export type GatewayId = 'duitku' | 'midtrans' | 'doku';
export interface PreviewRow {
  code: string; duitku: PreviewCand | null; midtrans: PreviewCand | null; doku?: PreviewCand | null;
  midtrans_ready: boolean; doku_ready?: boolean; chosen: GatewayId | null; cheapest: GatewayId | null;
}

/**
 * Kode payment_method_types DOKU Checkout, mis. QRIS, VIRTUAL_ACCOUNT_BCA,
 * EMONEY_SHOPEE_PAY, ONLINE_TO_OFFLINE_ALFA. Kosong = metode tidak lewat DOKU.
 */
export function parseDokuCode(raw: string): { ok: true; code: string | null } | { ok: false; error: string } {
  const c = raw.trim().toUpperCase();
  if (!c) return { ok: true, code: null };
  if (!/^[A-Z][A-Z0-9_]{1,47}$/.test(c)) return { ok: false, error: `Kode DOKU "${raw.trim()}" tidak valid (huruf besar, angka, garis bawah, contoh: QRIS, VIRTUAL_ACCOUNT_BCA).` };
  return { ok: true, code: c };
}

/** "sp, nq" → ['SP','NQ']. Kode Duitku 2 sampai 4 huruf besar atau angka, maks. 8. */
export function parseDuitkuCodes(raw: string): { ok: true; codes: string[] } | { ok: false; error: string } {
  const codes = [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length > 8) return { ok: false, error: 'Maksimal 8 kode Duitku per metode.' };
  const bad = codes.find((c) => !/^[A-Z0-9]{2,4}$/.test(c));
  if (bad) return { ok: false, error: `Kode Duitku "${bad}" tidak valid (2 sampai 4 huruf atau angka, contoh: SP, BC, I1).` };
  return { ok: true, codes };
}

/** Tarif Midtrans atau DOKU perlu dicek ulang bila terakhir diperiksa lebih dari 90 hari lalu. */
export function tarifBasi(checkedAt: string | null | undefined, now = Date.now()): boolean {
  if (!checkedAt) return false;
  const t = new Date(checkedAt).getTime();
  return Number.isFinite(t) && now - t > 90 * 86_400_000;
}
