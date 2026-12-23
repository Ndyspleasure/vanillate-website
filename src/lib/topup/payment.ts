// Model halaman CMS Top Up › Pembayaran (Duitku, Midtrans, DOKU, iPaymu). Murni, dites di
// tests/topup-payment.test.ts. Aturan pemilihan gateway ada di
// supabase/functions/_shared/topup/logic.ts (resolveRoutes); docs/TOPUP-PEMBAYARAN.md.

import { IPAYMU_EXPIRY } from '../../../supabase/functions/_shared/topup/logic.ts';

export const GATEWAY_LABEL: Record<string, string> = { duitku: 'Duitku', midtrans: 'Midtrans', doku: 'DOKU', ipaymu: 'iPaymu' };

export const MODE_LABEL: Record<string, string> = {
  auto: 'Otomatis (termurah)',
  duitku: 'Selalu Duitku',
  midtrans: 'Selalu Midtrans',
  doku: 'Selalu DOKU',
  ipaymu: 'Selalu iPaymu',
  off: 'Matikan',
};

export interface PreviewCand { code: string; fee: number; min: number }
export type GatewayId = 'duitku' | 'midtrans' | 'doku' | 'ipaymu';
export interface PreviewRow {
  code: string; duitku: PreviewCand | null; midtrans: PreviewCand | null; doku?: PreviewCand | null; ipaymu?: PreviewCand | null;
  midtrans_ready: boolean; doku_ready?: boolean; ipaymu_ready?: boolean; chosen: GatewayId | null; cheapest: GatewayId | null;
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

/**
 * Kode iPaymu "metode:channel", mis. va:bri, cstore:alfamart, qris:mpm, ewallet:dana.
 * Channel yang didukung ditentukan relay (topup/relay/ipaymu.js di repo bot).
 */
export function parseIpaymuCode(raw: string): { ok: true; code: string | null } | { ok: false; error: string } {
  const c = raw.trim().toLowerCase();
  if (!c) return { ok: true, code: null };
  if (!/^(va|cstore|qris|ewallet):[a-z][a-z0-9_]{1,19}$/.test(c)) return { ok: false, error: `Kode iPaymu "${raw.trim()}" tidak valid (metode:channel, contoh: va:bri, cstore:alfamart, qris:mpm, ewallet:dana).` };
  return { ok: true, code: c };
}

/**
 * DOKU SNAP VA: channel (VIRTUAL_ACCOUNT_...) dan partnerServiceId (1 sampai 8 angka dari DOKU).
 * Keduanya kosong = metode tetap lewat DOKU Checkout. Harus diisi berdua.
 */
export function parseSnapVa(channelRaw: string, psidRaw: string):
  { ok: true; channel: string | null; psid: string | null } | { ok: false; error: string } {
  const channel = channelRaw.trim().toUpperCase();
  const psid = psidRaw.trim();
  if (!channel && !psid) return { ok: true, channel: null, psid: null };
  if (!channel || !psid) return { ok: false, error: 'DOKU SNAP butuh channel dan partnerServiceId sekaligus. Kosongkan keduanya untuk memakai DOKU Checkout.' };
  if (!/^VIRTUAL_ACCOUNT_[A-Z0-9_]{2,40}$/.test(channel)) return { ok: false, error: `Channel SNAP "${channelRaw.trim()}" tidak valid (contoh: VIRTUAL_ACCOUNT_BRI).` };
  if (!/^[0-9]{1,8}$/.test(psid)) return { ok: false, error: `partnerServiceId "${psid}" tidak valid (1 sampai 8 angka dari DOKU, tanpa spasi).` };
  return { ok: true, channel, psid };
}

/** "sp, nq" → ['SP','NQ']. Kode Duitku 2 sampai 4 huruf besar atau angka, maks. 8. */
export function parseDuitkuCodes(raw: string): { ok: true; codes: string[] } | { ok: false; error: string } {
  const codes = [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length > 8) return { ok: false, error: 'Maksimal 8 kode Duitku per metode.' };
  const bad = codes.find((c) => !/^[A-Z0-9]{2,4}$/.test(c));
  if (bad) return { ok: false, error: `Kode Duitku "${bad}" tidak valid (2 sampai 4 huruf atau angka, contoh: SP, BC, I1).` };
  return { ok: true, codes };
}

/**
 * Penjelasan bila kolom gateway belum ada di database (supabase/topup.sql belum
 * diterapkan ulang). Isian dikunci dan alasannya tampil, supaya angka yang diketik
 * tidak hilang diam-diam saat disimpan. null = kolom ada.
 */
export function kolomTerkunci(row: object, codeColumn: string, label: string): string | null {
  return codeColumn in row ? null : `${label} belum bisa diisi karena kolomnya belum ada di database. Terapkan ulang supabase/topup.sql, lalu muat ulang halaman ini.`;
}

/** Batas bayar per metode dalam menit. Kosong = ikut batas bayar toko (halaman Katalog). */
export function parseBatasBayar(raw: string): { ok: true; minutes: number | null } | { ok: false; error: string } {
  const c = raw.trim();
  if (!c) return { ok: true, minutes: null };
  const n = Number(c);
  if (!Number.isInteger(n) || n < 5 || n > 1440) return { ok: false, error: 'Batas bayar 5 sampai 1440 menit (24 jam). Kosongkan untuk mengikuti batas bayar toko.' };
  return { ok: true, minutes: n };
}

const lama = (menit: number) => (menit >= 60 ? `${menit / 60} jam` : `${menit} menit`);

/** Penjelasan batas masa berlaku dari iPaymu untuk kode ini. null = tidak ada batas khusus. */
export function catatanBatasIpaymu(ipCode: string | null | undefined): string | null {
  const b = ipCode && Object.hasOwn(IPAYMU_EXPIRY, ipCode) ? IPAYMU_EXPIRY[ipCode] : null;
  if (!b) return null;
  if (!b.fixed) return `Lewat iPaymu maksimal ${lama(b.max)}.`;
  return b.max < 60
    ? `Lewat iPaymu selalu ${lama(b.max)}, angka yang lebih besar tidak dipakai.`
    : `Kode bayar iPaymu selalu aktif ${lama(b.max)}. Angka ini hanya mengatur batas di invoice.`;
}

/** Tarif Midtrans, DOKU, atau iPaymu perlu dicek ulang bila terakhir diperiksa lebih dari 90 hari lalu. */
export function tarifBasi(checkedAt: string | null | undefined, now = Date.now()): boolean {
  if (!checkedAt) return false;
  const t = new Date(checkedAt).getTime();
  return Number.isFinite(t) && now - t > 90 * 86_400_000;
}
