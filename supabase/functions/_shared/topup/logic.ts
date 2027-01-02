// ════════════════════════════════════════════════════════════════════════════
//  Top Up Vanillate: logika murni bersama (docs/TOPUP.md).
//  Dipakai Edge Function topup, topup-webhook, dan topup-admin. Hanya Web Crypto,
//  tanpa I/O, sehingga berjalan sama di Deno (Supabase) dan Node (tests/topup-*.test.ts).
// ════════════════════════════════════════════════════════════════════════════

import { cleanTarget } from './account-id.ts';
import { matchKey } from './catalog.ts';

// ─── Hash ────────────────────────────────────────────────────────────────────

/** MD5 hex dari string UTF-8. Duitku memakai MD5; Web Crypto tidak menyediakannya. */
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const words = new Uint32Array((((len + 8) >>> 6) + 1) * 16);
  for (let i = 0; i < len; i += 1) words[i >>> 2] |= bytes[i] << ((i % 4) * 8);
  words[len >>> 2] |= 0x80 << ((len % 4) * 8);
  words[words.length - 2] = (len * 8) >>> 0;
  words[words.length - 1] = Math.floor((len * 8) / 0x100000000);
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < words.length; off += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const tmp = d;
      d = c;
      c = b;
      const sum = (a + f + K[i] + words[off + g]) >>> 0;
      const s = S[(i >>> 4) * 4 + (i % 4)];
      b = (b + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  let hex = '';
  for (const w of [a0, b0, c0, d0]) for (let i = 0; i < 4; i += 1) hex += ((w >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  return hex;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** Bandingkan dua string tanpa bocor waktu. */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ─── Relay VPS (repo bot: topup/relay/core.js, format HARUS sama) ───────────

export function relaySigningString(ts: number, nonce: string, method: string, pathWithQuery: string, body: string): string {
  return `${ts}\n${nonce}\n${method.toUpperCase()}\n${pathWithQuery}\n${body || ''}`;
}

/** Nonce acak per permintaan (24 karakter hex) supaya permintaan identik di detik yang sama tidak dianggap replay. */
export function relayNonce(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function relayHeaders(secret: string, method: string, pathWithQuery: string, body: string, nowSec = Math.floor(Date.now() / 1000), nonce = relayNonce()) {
  const sig = await hmacHex(secret, relaySigningString(nowSec, nonce, method, pathWithQuery, body));
  return { 'x-relay-ts': String(nowSec), 'x-relay-nonce': nonce, 'x-relay-sig': sig };
}

/** Path tetap yang ditandatangani relay saat meneruskan callback iPaymu ke topup-webhook. */
export const IPAYMU_HOOK_PATH = '/webhook/ipaymu';

/** Kabar dari relay VPS: tanda tangan HMAC yang sama dengan arah sebaliknya, jendela 5 menit. */
export async function verifyRelayHook(secret: string, h: { ts: string | null; nonce: string | null; sig: string | null }, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const ts = Number(h.ts);
  if (!secret || !Number.isInteger(ts) || Math.abs(nowSec - ts) > 300 || !/^[A-Za-z0-9_-]{16,64}$/.test(h.nonce ?? '')) return false;
  return safeEqual(await hmacHex(secret, relaySigningString(ts, h.nonce!, 'POST', IPAYMU_HOOK_PATH, body)), String(h.sig ?? '').toLowerCase());
}

/** Verifikasi webhook RierBux (format Standard Webhooks: v1,<base64(HMAC-SHA256)>). */
export async function verifyRierbuxWebhook(
  secret: string,
  h: { id: string | null; ts: string | null; sig: string | null },
  rawBody: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const id = (h.id ?? '').trim();
  const tsStr = (h.ts ?? '').trim();
  const sigHeader = (h.sig ?? '').trim();
  const ts = Number(tsStr);
  if (!secret || !id || !sigHeader || !Number.isInteger(ts) || Math.abs(nowSec - ts) > 300) return false;
  let keyBytes: Uint8Array;
  try {
    const rawKey = atob(secret.replace(/^whsec_/, ''));
    keyBytes = Uint8Array.from(rawKey, (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  if (keyBytes.length === 0) return false;
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${id}.${tsStr}.${rawBody}`)));
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  const expected = `v1,${btoa(bin)}`;
  return sigHeader.split(/\s+/).some((part) => safeEqual(part, expected));
}

// ─── Duitku ──────────────────────────────────────────────────────────────────

export function duitkuBase(sandbox: boolean): string {
  return sandbox ? 'https://sandbox.duitku.com/webapi/api/merchant' : 'https://passport.duitku.com/webapi/api/merchant';
}

// Tanda tangan Duitku versi 2.0 (dokumentasi Des 2026): HMAC-SHA256(stringToSign, apiKey),
// hex huruf kecil. MD5 lama dan SHA256 biasa dinyatakan usang sejak April 2026.

/** v2/inquiry formula V1: merchantCode + merchantOrderId + paymentAmount. */
export const duitkuInquirySignature = (mc: string, orderId: string, amount: number, key: string) => hmacHex(key, `${mc}${orderId}${amount}`);
/** Callback formula V1: merchantCode + amount + merchantOrderId. */
export const duitkuCallbackSignature = (mc: string, amount: string | number, orderId: string, key: string) => hmacHex(key, `${mc}${amount}${orderId}`);
/** transactionStatus: merchantCode + merchantOrderId. */
export const duitkuStatusSignature = (mc: string, orderId: string, key: string) => hmacHex(key, `${mc}${orderId}`);
/** getpaymentmethod: merchantCode + amount + datetime. */
export const duitkuMethodsSignature = (mc: string, amount: number, datetime: string, key: string) => hmacHex(key, `${mc}${amount}${datetime}`);

/** "YYYY-MM-DD HH:mm:ss" waktu WIB, format yang diminta getpaymentmethod. */
export function duitkuDatetime(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

/** Kode metode Virtual Account Duitku. */
const DUITKU_VA = new Set(['A1', 'AG', 'B1', 'BC', 'BR', 'BT', 'BV', 'DM', 'I1', 'M2', 'NC', 'S1', 'VA']);

/**
 * Batas minimal pembayaran per metode yang sudah terbukti di Duitku (getpaymentmethod
 * tidak menyebutkannya). Virtual Account menolak di bawah Rp10.000 ("Minimum Payment
 * 10000 IDR", uji sandbox 2026-12-13); metode lain belum diketahui, 0 = tidak dibatasi.
 */
export function duitkuMethodMinimum(code: string, name = ''): number {
  if (DUITKU_VA.has(code.toUpperCase()) || /\bVA\b|virtual account/i.test(name)) return 10_000;
  return 0;
}

export interface DuitkuCallback {
  merchantCode: string;
  amount: string;
  merchantOrderId: string;
  resultCode: string;
  reference: string;
  signature: string;
  paymentCode: string;
  publisherOrderId: string;
}

/** Callback Duitku berbentuk application/x-www-form-urlencoded. */
export function parseDuitkuCallback(raw: string): DuitkuCallback | null {
  const p = new URLSearchParams(raw);
  const out = {
    merchantCode: p.get('merchantCode') ?? '',
    amount: p.get('amount') ?? '',
    merchantOrderId: p.get('merchantOrderId') ?? '',
    resultCode: p.get('resultCode') ?? '',
    reference: p.get('reference') ?? '',
    signature: (p.get('signature') ?? '').toLowerCase(),
    paymentCode: p.get('paymentCode') ?? '',
    publisherOrderId: p.get('publisherOrderId') ?? '',
  };
  if (!out.merchantCode || !out.merchantOrderId || !out.signature || !/^[0-9]+(\.[0-9]+)?$/.test(out.amount)) return null;
  return out;
}

/**
 * Callback diterima bila tanda tangannya cocok dengan salah satu rumus Duitku:
 * HMAC V1 (bawaan, kita tidak mengirim signatureVersion), HMAC V2, atau MD5 lama
 * (masa transisi). Semua memakai apiKey rahasia, jadi tidak ada yang lebih lemah dari MD5 lama.
 */
export async function verifyDuitkuCallback(cb: DuitkuCallback, merchantCode: string, apiKey: string): Promise<boolean> {
  if (!merchantCode || !apiKey || cb.merchantCode !== merchantCode) return false;
  const v1 = await duitkuCallbackSignature(cb.merchantCode, cb.amount, cb.merchantOrderId, apiKey);
  const v2 = await hmacHex(apiKey, `${cb.merchantCode}${cb.amount}${cb.merchantOrderId}${cb.reference}${cb.paymentCode}${cb.resultCode}${cb.publisherOrderId}`);
  const legacy = md5(`${cb.merchantCode}${cb.amount}${cb.merchantOrderId}${apiKey}`);
  return [v1, v2, legacy].some((s) => safeEqual(cb.signature, s));
}

// ─── Midtrans (Core API) ─────────────────────────────────────────────────────────

export function midtransApiBase(sandbox: boolean): string {
  return sandbox ? 'https://api.sandbox.midtrans.com' : 'https://api.midtrans.com';
}

/** Header Basic: base64(serverKey + ':'). */
export function midtransAuth(serverKey: string): string {
  return `Basic ${btoa(`${serverKey}:`)}`;
}

export async function sha512Hex(input: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(input)));
}

/** Bank VA yang bisa ditagih langsung lewat Core API (kode CMS → nama bank Core API). */
const MIDTRANS_VA: Record<string, string> = { bca_va: 'bca', bni_va: 'bni', bri_va: 'bri', cimb_va: 'cimb', permata_va: 'permata' };

/**
 * Bagian khusus metode untuk POST /v2/charge (Core API), supaya pembeli membayar
 * dari invoice kita. null = Midtrans hanya punya halaman Snap untuk metode itu (DANA, BSI,
 * Danamon), jadi tidak ditawarkan (keputusan pemilik 2027-01-02: halaman Midtrans tidak tampil).
 */
export function midtransCharge(code: string, returnUrl: string): Record<string, unknown> | null {
  if (code === 'gopay') return { payment_type: 'gopay', gopay: { enable_callback: true, callback_url: returnUrl } };
  if (code === 'other_qris') return { payment_type: 'qris', qris: { acquirer: 'gopay' } };
  if (code === 'shopeepay') return { payment_type: 'shopeepay', shopeepay: { callback_url: returnUrl } };
  if (code === 'alfamart') return { payment_type: 'cstore', cstore: { store: 'alfamart', alfamart_free_text_1: 'Vanillate Store' } };
  if (code === 'indomaret') return { payment_type: 'cstore', cstore: { store: 'indomaret', message: 'Vanillate Store' } };
  if (code === 'echannel') return { payment_type: 'echannel', echannel: { bill_info1: 'Pembayaran', bill_info2: 'Vanillate Store' } };
  return Object.hasOwn(MIDTRANS_VA, code) ? { payment_type: 'bank_transfer', bank_transfer: { bank: MIDTRANS_VA[code] } } : null;
}

/**
 * Cara bayar dari jawaban charge, atau null bila tidak lengkap.
 * GoPay: url = tautan aplikasi, qr = alamat gambar QR. VA: code = nomor VA.
 * QRIS: url = alamat gambar QR, qr = isi QRIS bila dikirim Midtrans, selain itu alamat gambar yang sama.
 * ShopeePay: url = tautan aplikasi. Alfamart dan Indomaret: code = kode bayar di kasir.
 * Mandiri: code = "kode perusahaan-kode bayar".
 */
export function midtransInstruction(code: string, d: any): { url: string | null; code: string | null; qr: string | null } | null {
  const digits = (v: unknown) => (/^[0-9]{4,30}$/.test(String(v ?? '')) ? String(v) : null);
  const find = (name: string, ok: RegExp) => {
    const u = (Array.isArray(d?.actions) ? d.actions : []).find((x: any) => x?.name === name)?.url;
    return typeof u === 'string' && ok.test(u) ? u : null;
  };
  if (code === 'other_qris') {
    const url = find('generate-qr-code', /^https:\/\//);
    const isi = typeof d?.qr_string === 'string' && d.qr_string.startsWith('000201') ? d.qr_string : null;
    return url ? { url, code: null, qr: isi ?? url } : null;
  }
  if (code === 'gopay') {
    const url = find('deeplink-redirect', /^(https|gojek|gopay):\/\//);
    const qr = find('generate-qr-code', /^https:\/\//);
    // Dua-duanya wajib: tautan untuk HP, QR untuk komputer.
    return url && qr ? { url, code: null, qr } : null;
  }
  if (code === 'shopeepay') {
    const url = find('deeplink-redirect', /^(https|shopeeid):\/\//);
    return url ? { url, code: null, qr: null } : null;
  }
  if (code === 'alfamart' || code === 'indomaret') {
    const kode = digits(d?.payment_code);
    return kode ? { url: null, code: kode, qr: null } : null;
  }
  if (code === 'echannel') {
    const biller = digits(d?.biller_code);
    const bill = digits(d?.bill_key);
    return biller && bill ? { url: null, code: `${biller}-${bill}`, qr: null } : null;
  }
  const va = digits(code === 'permata_va' ? d?.permata_va_number : d?.va_numbers?.[0]?.va_number);
  return va ? { url: null, code: va, qr: null } : null;
}

export interface MidtransNotification {
  order_id: string; status_code: string; gross_amount: string; signature_key: string;
  transaction_status: string; fraud_status: string; transaction_id: string;
}

/** Notifikasi Midtrans berbentuk JSON. null bila bukan notifikasi Midtrans. */
export function parseMidtransNotification(raw: string): MidtransNotification | null {
  let b: any;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!b || typeof b !== 'object' || typeof b.signature_key !== 'string' || typeof b.order_id !== 'string') return null;
  const n = {
    order_id: b.order_id,
    status_code: String(b.status_code ?? ''),
    gross_amount: String(b.gross_amount ?? ''),
    signature_key: b.signature_key.toLowerCase(),
    transaction_status: String(b.transaction_status ?? ''),
    fraud_status: String(b.fraud_status ?? ''),
    transaction_id: String(b.transaction_id ?? ''),
  };
  if (!n.status_code || !/^[0-9]+(\.[0-9]+)?$/.test(n.gross_amount)) return null;
  return n;
}

/** signature_key = SHA512(order_id + status_code + gross_amount + SignatureSecretKey). */
export async function verifyMidtransNotification(n: MidtransNotification, signatureKey: string): Promise<boolean> {
  if (!signatureKey) return false;
  return safeEqual(n.signature_key, await sha512Hex(`${n.order_id}${n.status_code}${n.gross_amount}${signatureKey}`));
}

/** Lunas: settlement, atau capture (kartu) yang tidak ditolak FDS. */
export function midtransPaid(transactionStatus: unknown, fraudStatus: unknown): boolean {
  if (transactionStatus === 'settlement') return true;
  return transactionStatus === 'capture' && (fraudStatus === 'accept' || !fraudStatus);
}

// ─── DOKU Checkout (Non-SNAP) ────────────────────────────────────────────────
// developers.doku.com › Accept Payments › DOKU Checkout dan Signature Component
// (Non-SNAP). Setiap permintaan ditandatangani HMAC-SHA256 dengan Secret Key:
// baris "Client-Id:", "Request-Id:", "Request-Timestamp:", "Request-Target:" dan
// (khusus POST) "Digest:" digabung dengan "\n", hasilnya base64 dengan awalan
// "HMACSHA256=". Notifikasi DOKU memakai rumus yang sama dengan Request-Target =
// path URL notifikasi kita.

export function dokuBase(sandbox: boolean): string {
  return sandbox ? 'https://api-sandbox.doku.com' : 'https://api.doku.com';
}

export const DOKU_CHECKOUT_PATH = '/checkout/v1/payment';
export const dokuStatusPath = (invoice: string) => `/orders/v1/status/${encodeURIComponent(invoice)}`;

function toBase64(buf: ArrayBuffer): string {
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Digest = base64(SHA-256(body mentah)). */
export async function dokuDigest(body: string): Promise<string> {
  return toBase64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
}

/** Request-Timestamp DOKU: ISO 8601 UTC tanpa milidetik, mis. 2026-12-16T03:04:05Z. */
export function dokuTimestamp(now = new Date()): string {
  return now.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export interface DokuSignParts { clientId: string; requestId: string; timestamp: string; target: string; digest?: string | null }

export function dokuComponent(p: DokuSignParts): string {
  const lines = [`Client-Id:${p.clientId}`, `Request-Id:${p.requestId}`, `Request-Timestamp:${p.timestamp}`, `Request-Target:${p.target}`];
  if (p.digest) lines.push(`Digest:${p.digest}`);
  return lines.join('\n');
}

export async function dokuSignature(secret: string, p: DokuSignParts): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `HMACSHA256=${toBase64(await crypto.subtle.sign('HMAC', key, enc.encode(dokuComponent(p))))}`;
}

/** Header lengkap untuk satu permintaan ke DOKU. body = string JSON yang benar-benar dikirim (POST). */
export async function dokuHeaders(clientId: string, secret: string, target: string, body: string | null, requestId: string, now = new Date()): Promise<Record<string, string>> {
  const timestamp = dokuTimestamp(now);
  const digest = body === null ? null : await dokuDigest(body);
  return {
    'Client-Id': clientId,
    'Request-Id': requestId,
    'Request-Timestamp': timestamp,
    Signature: await dokuSignature(secret, { clientId, requestId, timestamp, target, digest }),
  };
}

export interface DokuNotification { invoice: string; amount: number; status: string; channel: string }

/** Isi notifikasi DOKU (JSON). null bila bukan bentuk notifikasi DOKU. */
export function parseDokuNotification(raw: string): DokuNotification | null {
  let b: any;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  const invoice = b?.order?.invoice_number;
  const status = b?.transaction?.status;
  if (typeof invoice !== 'string' || typeof status !== 'string') return null;
  return {
    invoice,
    amount: Math.round(Number(b.order.amount) || 0),
    status: status.toUpperCase(),
    channel: String(b?.channel?.id ?? b?.service?.id ?? '').slice(0, 60),
  };
}

/**
 * Verifikasi notifikasi DOKU: Client-Id harus milik kita, tanda tangan dihitung
 * ulang dari header + Digest body mentah. targets = path URL notifikasi yang mungkin
 * (path publik Supabase dan path yang dilihat fungsi), salah satu harus cocok.
 */
export async function verifyDokuNotification(
  headers: { clientId: string | null; requestId: string | null; timestamp: string | null; signature: string | null },
  raw: string, targets: string[], clientId: string, secret: string,
): Promise<boolean> {
  if (!clientId || !secret || headers.clientId !== clientId || !headers.requestId || !headers.timestamp || !headers.signature) return false;
  const digest = await dokuDigest(raw);
  for (const target of [...new Set(targets.filter(Boolean))]) {
    const want = await dokuSignature(secret, { clientId, requestId: headers.requestId, timestamp: headers.timestamp, target, digest });
    if (safeEqual(headers.signature.trim(), want)) return true;
  }
  return false;
}

/** Lunas hanya bila transaction.status = SUCCESS (FAILED di Checkout wajib diabaikan). */
export function dokuPaid(status: unknown): boolean {
  return String(status ?? '').toUpperCase() === 'SUCCESS';
}

// ─── Rute metode pembayaran: satu metode, gateway termurah ──────────────────
// docs/TOPUP-PEMBAYARAN.md. Pembeli melihat setiap metode SATU kali. Gateway
// dipilih per pesanan dari biaya nyata: Duitku dari API getpaymentmethod untuk
// nominal itu, Midtrans dari tarif yang diisi admin (Midtrans tidak punya API biaya).

export type Gateway = 'duitku' | 'midtrans' | 'doku' | 'ipaymu';
/** Urutan saat biaya seri: Duitku, lalu Midtrans, lalu DOKU, lalu iPaymu. */
export const GATEWAYS: Gateway[] = ['duitku', 'midtrans', 'doku', 'ipaymu'];
export type GatewayOn = { duitku: boolean; midtrans: boolean; doku?: boolean; ipaymu?: boolean };
export type RouteMode = 'auto' | Gateway | 'off';

export interface PayRoute {
  code: string; name: string; kind: string; sort: number; mode: RouteMode;
  duitku_codes: string[]; midtrans_code: string | null;
  mt_fee_pct: number; mt_fee_flat: number; mt_min: number; mt_fee_checked_at: string | null;
  doku_code?: string | null; doku_fee_pct?: number; doku_fee_flat?: number; doku_min?: number; doku_fee_checked_at?: string | null;
  /** DOKU SNAP VA: channel (mis. VIRTUAL_ACCOUNT_BRI) dan partnerServiceId (BIN dari DOKU). Keduanya terisi = VA langsung. */
  doku_snap_channel?: string | null; doku_snap_psid?: string | null;
  /** iPaymu: 'metode:channel', mis. va:bri, cstore:alfamart, qris:mpm. */
  ip_code?: string | null; ip_fee_pct?: number; ip_fee_flat?: number; ip_min?: number; ip_fee_checked_at?: string | null;
  /** Batas bayar metode ini (menit). Kosong = ikut batas bayar toko. */
  expiry_min?: number | null;
}

/**
 * Masa berlaku kode bayar yang dibatasi iPaymu (docs.ipaymu.com, Direct Payment),
 * dalam menit. fixed = tidak bisa diatur, jadi angka ini selalu berlaku di iPaymu.
 */
export const IPAYMU_EXPIRY: Record<string, { max: number; fixed: boolean }> = {
  'qris:mpm': { max: 5, fixed: true },
  'va:bri': { max: 120, fixed: false },
  'va:bsi': { max: 180, fixed: false },
  'va:bca': { max: 720, fixed: true },
  'cstore:alfamart': { max: 1440, fixed: true },
};

/** Batas bayar pesanan (menit): setelan metode, atau batas toko, tidak melebihi batas gateway. */
export function payExpiryMin(expiryMin: number | null | undefined, gateway: Gateway, gatewayCode: string, storeMin: number): number {
  const own = Number(expiryMin);
  const want = Number.isInteger(own) && own >= 5 && own <= 1440 ? own : storeMin;
  const cap = gateway === 'ipaymu' && Object.hasOwn(IPAYMU_EXPIRY, gatewayCode) ? IPAYMU_EXPIRY[gatewayCode].max : null;
  return cap === null ? want : Math.min(want, cap);
}

/** Metode Duitku dari getpaymentmethod (biaya untuk nominal yang ditanyakan). */
export interface GatewayMethod { code: string; name: string; image: string | null; fee: number; min: number }

export interface PayCandidate { gateway: Gateway; gatewayCode: string; fee: number; min: number; image: string | null }

/** Yang dikirim ke pembeli: satu baris per metode, tanpa nama gateway. */
export interface PayOption { code: string; name: string; kind: string; image: string | null; fee: number; min: number }

/** Biaya Midtrans (juga DOKU dan iPaymu) untuk nominal: persen dibulatkan ke atas + biaya tetap. */
export function midtransFee(amount: number, pct: number, flat: number): number {
  return Math.ceil((Math.max(0, amount) * Math.max(0, pct)) / 100 - 1e-9) + Math.max(0, Math.round(flat));
}

/** Midtrans siap bila tarifnya sudah diperiksa admin dan metodenya bisa dibayar tanpa halaman Midtrans. */
export function midtransReady(r: PayRoute): boolean {
  return Boolean(r.midtrans_code && r.mt_fee_checked_at && midtransCharge(r.midtrans_code, ''));
}

/** Tarif DOKU siap dipakai hanya bila admin sudah memeriksanya. */
export function dokuReady(r: PayRoute): boolean {
  return Boolean(r.doku_code && r.doku_fee_checked_at);
}

/** Tarif iPaymu siap dipakai hanya bila admin sudah memeriksanya. */
export function ipaymuReady(r: PayRoute): boolean {
  return Boolean(r.ip_code && r.ip_fee_checked_at);
}

/** Calon gateway untuk satu metode. Duitku: kode termurah yang aktif di akun. */
export function routeCandidates(r: PayRoute, duitku: GatewayMethod[], amount: number, enabled: GatewayOn): PayCandidate[] {
  const out: PayCandidate[] = [];
  if (enabled.duitku) {
    const codes = new Set((r.duitku_codes ?? []).map((c) => c.toUpperCase()));
    const found = duitku.filter((m) => codes.has(m.code)).sort((a, b) => a.fee - b.fee)[0];
    if (found) out.push({ gateway: 'duitku', gatewayCode: found.code, fee: found.fee, min: found.min, image: found.image });
  }
  if (enabled.midtrans && midtransReady(r)) {
    out.push({ gateway: 'midtrans', gatewayCode: r.midtrans_code!, fee: midtransFee(amount, Number(r.mt_fee_pct), Number(r.mt_fee_flat)), min: Math.max(0, r.mt_min || 0), image: null });
  }
  if (enabled.doku && dokuReady(r)) {
    out.push({ gateway: 'doku', gatewayCode: r.doku_code!, fee: midtransFee(amount, Number(r.doku_fee_pct ?? 0), Number(r.doku_fee_flat ?? 0)), min: Math.max(0, r.doku_min || 0), image: null });
  }
  if (enabled.ipaymu && ipaymuReady(r)) {
    out.push({ gateway: 'ipaymu', gatewayCode: r.ip_code!, fee: midtransFee(amount, Number(r.ip_fee_pct ?? 0), Number(r.ip_fee_flat ?? 0)), min: Math.max(0, r.ip_min || 0), image: null });
  }
  return out;
}

/**
 * Pilih gateway untuk satu metode. Mode terkunci memakai gateway itu (atau tidak
 * tampil bila tidak tersedia). Mode auto: yang memenuhi batas minimal lebih dulu,
 * lalu biaya termurah; seri = Duitku.
 */
export function pickCandidate(r: PayRoute, cands: PayCandidate[], amount: number, feeByBuyer: boolean): PayCandidate | null {
  if (r.mode === 'off') return null;
  if (r.mode !== 'auto') return cands.find((c) => c.gateway === r.mode) ?? null;
  if (!cands.length) return null;
  const meetsMin = (c: PayCandidate) => !c.min || amount + (feeByBuyer ? c.fee : 0) >= c.min;
  return [...cands].sort((a, b) =>
    Number(meetsMin(b)) - Number(meetsMin(a)) || a.fee - b.fee || GATEWAYS.indexOf(a.gateway) - GATEWAYS.indexOf(b.gateway))[0];
}

export interface ResolvedRoute { route: PayRoute; pick: PayCandidate; option: PayOption }

/** Semua metode yang tampil untuk nominal ini, satu per kode, urut sesuai `sort`. */
export function resolveRoutes(routes: PayRoute[], duitku: GatewayMethod[], amount: number, enabled: GatewayOn, feeByBuyer: boolean): ResolvedRoute[] {
  return [...routes]
    .sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code))
    .map((route) => {
      const pick = pickCandidate(route, routeCandidates(route, duitku, amount, enabled), amount, feeByBuyer);
      if (!pick) return null;
      return { route, pick, option: { code: route.code, name: route.name, kind: route.kind, image: pick.image, fee: pick.fee, min: pick.min } };
    })
    .filter((x): x is ResolvedRoute => x !== null);
}

/** Total yang dibayar pembeli untuk satu metode. */
export function payTotal(subtotal: number, fee: number, feeByBuyer: boolean): number {
  return subtotal + (feeByBuyer ? fee : 0);
}

// ─── Harga & voucher ─────────────────────────────────────────────────────────

export interface PriceRule { pct: number; flat: number; roundTo: number }

/** Harga jual = modal + markup persen + markup tetap, dibulatkan ke atas. Tidak pernah di bawah modal. */
export function sellPrice(cost: number, rule: PriceRule): number {
  const round = Math.max(1, Math.floor(rule.roundTo || 1));
  const raw = cost * (1 + Math.max(0, rule.pct) / 100) + Math.max(0, rule.flat);
  return Math.max(cost, Math.ceil(raw / round) * round);
}

export interface Voucher {
  code: string; kind: 'percent' | 'flat'; value: number; max_discount: number | null; min_amount: number;
  quota: number | null; used: number; game_slug: string | null; active: boolean;
  starts_at: string | null; ends_at: string | null;
  description?: string | null; per_user_limit?: number | null;
}

export type VoucherCheck = { ok: true; discount: number } | { ok: false; reason: string };

/** Diskon voucher untuk harga jual. Diskon tidak pernah membuat harga di bawah modal. */
export function voucherDiscount(v: Voucher | null, price: number, cost: number, gameSlug: string, now = new Date()): VoucherCheck {
  if (!v || !v.active) return { ok: false, reason: 'Kode voucher tidak ditemukan atau sudah tidak berlaku.' };
  if (v.starts_at && new Date(v.starts_at) > now) return { ok: false, reason: 'Voucher ini belum bisa dipakai.' };
  if (v.ends_at && new Date(v.ends_at) < now) return { ok: false, reason: 'Masa berlaku voucher sudah habis.' };
  if (v.quota !== null && v.used >= v.quota) return { ok: false, reason: 'Kuota voucher sudah habis.' };
  if (v.game_slug && v.game_slug !== gameSlug) return { ok: false, reason: 'Voucher ini tidak berlaku untuk game ini.' };
  if (price < (v.min_amount || 0)) return { ok: false, reason: `Minimal pembelian untuk voucher ini Rp${rupiah(v.min_amount)}.` };
  let d = v.kind === 'percent' ? Math.floor((price * v.value) / 100) : v.value;
  if (v.max_discount) d = Math.min(d, v.max_discount);
  d = Math.max(0, Math.min(d, price - cost));
  if (d <= 0) return { ok: false, reason: 'Voucher tidak memberi potongan untuk produk ini.' };
  return { ok: true, discount: d };
}

/** Detail voucher untuk pembeli (tombol Detail voucher di halaman beli). Tanpa kuota/terpakai. */
export interface VoucherInfo { code: string; description: string | null; benefit: string; terms: string[] }

export function voucherInfo(v: Voucher, gameName: string | null = null): VoucherInfo {
  const benefit = v.kind === 'percent'
    ? `Potongan ${v.value}%${v.max_discount ? `, maksimal Rp${rupiah(v.max_discount)}` : ''}`
    : `Potongan Rp${rupiah(v.max_discount ? Math.min(v.value, v.max_discount) : v.value)}`;
  const terms: string[] = [];
  terms.push(v.min_amount > 0 ? `Minimal pembelian Rp${rupiah(v.min_amount)}.` : 'Tanpa minimal pembelian.');
  terms.push(v.game_slug ? `Hanya untuk ${gameName || 'game tertentu'}.` : 'Berlaku untuk semua game.');
  if (v.per_user_limit) terms.push(`Bisa dipakai ${v.per_user_limit} kali per pembeli.`);
  if (v.starts_at && new Date(v.starts_at) > new Date()) terms.push(`Mulai berlaku ${tanggalWib(v.starts_at)} WIB.`);
  terms.push(v.ends_at ? `Berlaku sampai ${tanggalWib(v.ends_at)} WIB.` : 'Tanpa batas waktu, selama kuota masih ada.');
  terms.push('Potongan tidak membuat harga di bawah harga modal, jadi di nominal tertentu potongannya bisa lebih kecil.');
  const d = (v.description ?? '').trim();
  return { code: v.code, description: d ? d.slice(0, 300) : null, benefit, terms };
}

export function tanggalWib(iso: string): string {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(iso));
}

export function rupiah(n: number): string {
  return Math.round(n).toLocaleString('id-ID');
}

// ─── Invoice ─────────────────────────────────────────────────────────────────

const B32 = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomChars(n: number, alphabet = B32): string {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => alphabet[b % alphabet.length]).join('');
}

/** Nomor invoice VTyymmddXXXXXXXX. Juga dipakai sebagai ref_id Sancay dan merchantOrderId Duitku. */
export function newInvoice(now = new Date()): string {
  const wib = new Date(now.getTime() + 7 * 3600_000).toISOString();
  return `VT${wib.slice(2, 4)}${wib.slice(5, 7)}${wib.slice(8, 10)}${randomChars(8)}`;
}

export const INVOICE_RE = /^VT[0-9]{6}[A-Z0-9]{8}$/;

/** Kunci rahasia halaman invoice (mencegah orang menebak invoice orang lain). */
export function newLookupKey(): string {
  return randomChars(24, 'abcdefghijkmnpqrstuvwxyz23456789');
}

// ─── Validasi input pembeli ──────────────────────────────────────────────────

export interface CheckoutInput {
  product_id: number; target: string; zone: string | null; email: string | null; wa: string | null;
  method: string; voucher: string | null; nickname: string | null;
  /** Pakai saldo akun (butuh login Google). Metode boleh kosong bila saldo menutup semua. */
  use_credit?: boolean;
  /** Harga yang dilihat pembeli. Database menolak pesanan bila harga sekarang berbeda (flash sale mulai atau selesai). */
  expect_price?: number | null;
}

export function normalizeWa(v: string): string | null {
  const d = v.replace(/[\s.-]/g, '');
  const m = /^(?:\+?62|0)(8[0-9]{7,12})$/.exec(d);
  return m ? `62${m[1]}` : null;
}

export function parseCheckout(body: Record<string, unknown>): { ok: true; input: CheckoutInput } | { ok: false; error: string } {
  const productId = Number(body.product_id);
  if (!Number.isInteger(productId) || productId <= 0) return { ok: false, error: 'Pilih nominal top up dulu.' };
  const target = cleanTarget(body.target);
  if (!target) return { ok: false, error: 'ID akun tidak valid.' };
  const zoneRaw = String(body.zone ?? '').trim();
  if (zoneRaw && (zoneRaw.length > 32 || !/^[\w.-]+$/.test(zoneRaw))) return { ok: false, error: 'Server atau zone tidak valid.' };
  // Email wajib: bukti pesanan, cek pesanan, dan pemilik saldo bila dana dikembalikan.
  const emailRaw = String(body.email ?? '').trim().toLowerCase();
  if (!emailRaw) return { ok: false, error: 'Isi email untuk bukti pesanan.' };
  if (emailRaw.length > 120 || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(emailRaw)) return { ok: false, error: 'Alamat email tidak valid.' };
  const waRaw = String(body.wa ?? '').trim();
  const wa = waRaw ? normalizeWa(waRaw) : null;
  if (waRaw && !wa) return { ok: false, error: 'Nomor WhatsApp tidak valid. Contoh: 081234567890.' };
  const useCredit = body.use_credit === true;
  const method = String(body.method ?? '').trim().toUpperCase();
  if (method ? !/^[A-Z][A-Z0-9_]{1,23}$/.test(method) : !useCredit) return { ok: false, error: 'Pilih metode pembayaran.' };
  const voucherRaw = String(body.voucher ?? '').trim().toUpperCase();
  if (voucherRaw && !/^[A-Z0-9]{3,24}$/.test(voucherRaw)) return { ok: false, error: 'Format kode voucher tidak valid.' };
  const nick = String(body.nickname ?? '').trim().slice(0, 64);
  const expect = Number(body.expect_price);
  const expectPrice = Number.isInteger(expect) && expect > 0 && expect < 1_000_000_000 ? expect : null;
  return {
    ok: true,
    input: { product_id: productId, target, zone: zoneRaw || null, email: emailRaw, wa, method, voucher: voucherRaw || null, nickname: nick || null, use_credit: useCredit, expect_price: expectPrice },
  };
}

export interface ManualInput {
  product_id: number; target: string; zone: string | null; nickname: string | null; email: string | null;
  /** Uang yang diterima owner. 0 = hadiah atau order sendiri. */
  received: number;
  /** Modal yang dilihat owner saat memeriksa ringkasan. Naik setelah itu = order ditolak. */
  expect_cost: number;
  note: string | null; request_id: string; confirm_duplicate: boolean;
  /** Hasil Cari di semua pack: game yang disembunyikan dari toko boleh dipesan owner. */
  allow_hidden: boolean;
  /** Marketplace tempat order dijual (null = langsung) dan fee yang dipotong platform dari `received`. */
  platform_id: number | null; fee: number;
}

/** Validasi order manual owner. Aturan ID, server, dan email sama dengan checkout pembeli. */
export function parseManual(body: Record<string, unknown>): { ok: true; input: ManualInput } | { ok: false; error: string } {
  const email = String(body.email ?? '').trim();
  const base = parseCheckout({ product_id: body.product_id, target: body.target, zone: body.zone, nickname: body.nickname, email: email || 'kosong@vanillate.id', method: 'MANUAL' });
  if (!base.ok) return base;
  const amount = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? NaN : Number(v));
  const received = amount(body.received);
  if (!Number.isInteger(received) || received < 0 || received > 100_000_000) return { ok: false, error: 'Isi uang yang diterima (Rp0 sampai Rp100.000.000).' };
  const langsung = body.platform_id === null || body.platform_id === undefined || body.platform_id === '';
  const platformId = langsung ? null : Number(body.platform_id);
  if (platformId !== null && (!Number.isInteger(platformId) || platformId <= 0)) return { ok: false, error: 'Platform tidak valid.' };
  const fee = platformId === null ? 0 : amount(body.fee);
  if (!Number.isInteger(fee) || fee < 0 || fee > received) return { ok: false, error: 'Isi fee platform, dari 0 sampai sebesar harga jual.' };
  const cost = amount(body.expect_cost);
  const requestId = String(body.request_id ?? '');
  if (!Number.isInteger(cost) || cost <= 0 || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) return { ok: false, error: 'Muat ulang halaman lalu coba lagi.' };
  const b = base.input;
  return {
    ok: true,
    input: {
      product_id: b.product_id, target: b.target, zone: b.zone, nickname: b.nickname, email: email ? b.email : null,
      received, expect_cost: cost, note: String(body.note ?? '').trim().slice(0, 300) || null,
      request_id: requestId, confirm_duplicate: body.confirm_duplicate === true,
      allow_hidden: body.allow_hidden === true, platform_id: platformId, fee,
    },
  };
}

// ─── Status order ────────────────────────────────────────────────────────────

export type OrderStatus = 'unpaid' | 'paid' | 'processing' | 'success' | 'failed' | 'expired' | 'refunded';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  unpaid: 'Menunggu pembayaran',
  paid: 'Pembayaran diterima',
  processing: 'Sedang diproses',
  success: 'Berhasil',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  refunded: 'Dana dikembalikan',
};

/** Peta state Sancay ke status order kita. */
export function fromSancayState(state: unknown): 'processing' | 'success' | 'failed' {
  if (state === 'success') return 'success';
  if (state === 'failed') return 'failed';
  return 'processing';
}

/** Kode galat Sancay yang aman diulang otomatis (saldo tidak terpotong). */
export function retryableSancayError(code: unknown): boolean {
  return code === 'INSUFFICIENT_BALANCE' || code === 'SERVICE_OFF_HOURS' || code === 'RESTOCK' || code === 'SERVICE_UNAVAILABLE';
}

/** Kolom order yang boleh dilihat pembeli (tanpa modal, tanpa kunci). */
/** Catatan admin untuk Robux yang sudah dikirim tetapi belum disetujui orang tua di Roblox. */
export const PESAN_IZIN_ORTU = 'menunggu persetujuan orang tua sampai ';

/** Batas persetujuan orang tua dari catatan pesanan berhasil; null = tidak ada yang ditunggu. */
export function batasIzinOrtu(o: Record<string, any>): string | null {
  if (o.status !== 'success') return null;
  const [, batas] = String(o.message ?? '').split(PESAN_IZIN_ORTU);
  return batas && !Number.isNaN(Date.parse(batas)) ? batas : null;
}

// Nama dan kode supplier tidak pernah sampai ke pembeli, termasuk dari alasan yang
// diketik di CMS atau tersimpan di pesanan lama. Disaring di sini dan di email.
const NAMA_SUPPLIER = /rier\s*(bux|coins?)|sancay|eragim|game\s*market|vc\s*gamers?/i;
export const PESAN_GAGAL_UMUM = 'Pesanan gagal diproses. Pilih cara pengembalian dana di halaman pesanan.';

export function pesanPublik(teks: unknown): string | null {
  if (typeof teks !== 'string' || !teks) return null;
  return NAMA_SUPPLIER.test(teks) ? PESAN_GAGAL_UMUM : teks;
}

/** Kode pesanan supplier (RB-...) bukan nomor seri untuk pembeli. */
export function snPublik(sn: unknown): string | null {
  return typeof sn === 'string' && sn && !/^RB-/i.test(sn) ? sn : null;
}

export function publicOrder(o: Record<string, any>) {
  return {
    invoice: o.invoice,
    status: o.status,
    status_label: STATUS_LABEL[o.status as OrderStatus] ?? o.status,
    game_slug: o.game_slug,
    game_name: o.game_name,
    product_name: o.product_name,
    target: o.target,
    zone: o.zone,
    nickname: o.nickname,
    price: o.price,
    discount: o.discount,
    // Biaya yang ditanggung pembeli saja (fee toko tidak ditampilkan ke pembeli).
    fee: Math.max(0, (Number(o.total) || 0) + (Number(o.credit_used) || 0) - ((Number(o.price) || Number(o.total) || 0) - (Number(o.discount) || 0))),
    total: o.total,
    credit_used: Number(o.credit_used) || 0,
    refund_choice: o.refund_choice ?? null,
    // Pesanan gagal yang sudah dibayar dan belum dipilih cara pengembaliannya.
    can_choose_refund: o.status === 'failed' && Boolean(o.paid_at) && !o.refund_choice && Number(o.total) > 0 && !o.manual,
    can_credit: Boolean(o.contact_email),
    pay_method: o.pay_method,
    pay_name: o.pay_name,
    pay_url: o.status === 'unpaid' ? o.pay_url : null,
    pay_code: o.status === 'unpaid' ? o.pay_code : null,
    qr_string: o.status === 'unpaid' ? o.qr_string : null,
    pay_expires_at: o.pay_expires_at,
    sn: o.status === 'success' ? snPublik(o.sn) : null,
    parent_approval_until: batasIzinOrtu(o),
    message: o.status === 'failed' || o.status === 'refunded' ? pesanPublik(o.public_message) : null,
    created_at: o.created_at,
    paid_at: o.paid_at,
    done_at: o.done_at,
  };
}

// ─── Katalog Sancay → baris tabel ────────────────────────────────────────────


/**
 * Nomor Pack Sancay (penyedia berbeda untuk game yang sama), hanya untuk CMS.
 * Nama kolom di respons Sancay belum terdokumentasi, jadi beberapa nama umum
 * dicoba; nilai yang bukan angka 1 sampai 3 digit diabaikan.
 */
export function packOf(...vals: unknown[]): string | null {
  for (const v of vals) {
    const m = /^(?:pack\s*)?([0-9]{1,3})$/i.exec(String(v ?? '').trim());
    if (m) return String(Number(m[1]));
  }
  return null;
}

/** Kategori Sancay untuk saringan pencarian CMS: teks pendek tanpa simbol aneh, atau null. */
export function categoryOf(v: unknown): string | null {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 40) return null;
  return /^[\p{L}\p{N} &'().,+/-]+$/u.test(s) ? s : null;
}

/** Kategori sama tanpa melihat huruf besar kecil dan spasi berlebih. */
export function sameCategory(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return n(a) !== '' && n(a) === n(b);
}

export interface SancaySearch { q: string; page: number; pack: string | null; category: string | null; localCategory: boolean; /** pack=all: semua pack Sancay, termasuk yang tidak tampil di daftar bawaan (mis. pack 16). */ allPacks?: boolean }

/** Opsi pencarian katalog Sancay dari body aksi `sancay_search` (sudah divalidasi). */
export function searchOptions(body: Record<string, unknown>): SancaySearch {
  const page = Number(body.page);
  return {
    q: String(body.q ?? '').trim().slice(0, 60),
    page: Number.isInteger(page) && page > 1 && page < 100000 ? page : 1,
    pack: packOf(body.pack),
    category: categoryOf(body.category),
    localCategory: body.category_mode === 'local',
    allPacks: body.pack === 'all',
  };
}

/** Path relay `/products` untuk opsi pencarian. `withCategory` false = kategori disaring sendiri. */
export function sancaySearchPath(o: SancaySearch, withCategory = !o.localCategory): string {
  const q = new URLSearchParams();
  if (o.q) q.set('q', o.q);
  if (o.page > 1) q.set('page', String(o.page));
  if (o.pack) q.set('pack', o.pack);
  else if (o.allPacks) q.set('pack', 'all');
  if (withCategory && o.category) q.set('category', o.category);
  const s = q.toString();
  return `/products${s ? `?${s}` : ''}`;
}

/** Ringkasan game hasil pencarian Sancay untuk CMS (tanpa data lain dari respons). */
export function searchGames(data: any, pack: string | null) {
  return (Array.isArray(data?.games) ? data.games : []).map((g: any) => ({
    slug: g.slug, name: g.name, category: g.category, image: g.image, from_price: g.from_price, denom_count: g.denom_count,
    pack: packOf(g.pack, g.pack_id, g.pack_name, g.pack_no) ?? pack,
  }));
}

export function gameRow(g: Record<string, any>) {
  const fields = Array.isArray(g.fields)
    ? g.fields
        .filter((f: any) => f && (f.name === 'target' || f.name === 'zone'))
        .map((f: any) => ({ name: f.name, label: String(f.label ?? '').slice(0, 60), required: Boolean(f.required) }))
    : [];
  return {
    slug: String(g.slug),
    sancay_id: Number.isInteger(g.id) ? g.id : null,
    name: String(g.name ?? g.slug).slice(0, 120),
    category: g.category ? String(g.category).slice(0, 40) : null,
    publisher: g.publisher ? String(g.publisher).slice(0, 80) : null,
    image: typeof g.image === 'string' && /^https:\/\//.test(g.image) ? g.image : null,
    fields,
    custom_methods: g.account_mode === 'custom_methods',
    sancay_pack: packOf(g.pack, g.pack_id, g.pack_name, g.pack_no),
  };
}

/**
 * Pratinjau game dari Sancay untuk CMS (tombol Lihat nominal) tanpa menyimpan
 * apa pun: data game, isian akun, dan nominal dengan modal serta perkiraan
 * harga jual (markup saat ini). Diurutkan dari modal termurah.
 */
export function previewGame(slug: string, data: any, rule: PriceRule) {
  const g = gameRow({ ...(data?.game ?? {}), slug });
  const products = productRows(slug, data?.products, rule, g.name)
    .map((p) => ({ id: p.id, name: p.denom_label ?? p.name, description: p.description, cost: p.cost, price: p.price, in_stock: p.in_stock }))
    .sort((a, b) => a.cost - b.cost || a.id - b.id);
  return {
    game: { slug, name: g.name, category: g.category, publisher: g.publisher, image: g.image, pack: g.sancay_pack, fields: g.fields },
    products,
  };
}

export function productRows(gameSlug: string, products: any[], rule: PriceRule, gameName = '') {
  return (Array.isArray(products) ? products : [])
    .filter((p) => Number.isInteger(p?.id) && Number.isInteger(p?.price) && p.price > 0)
    .map((p) => ({ p, m: matchKey(p.denom_label || p.name, gameName) }))
    .map(({ p, m }) => ({
      id: p.id,
      game_slug: gameSlug,
      code: p.code ? String(p.code).slice(0, 20) : null,
      name: String(p.name ?? '').slice(0, 120),
      denom_label: p.denom_label ? String(p.denom_label).slice(0, 120) : null,
      description: p.description ? String(p.description).slice(0, 600) : null,
      cost: p.price,
      price: sellPrice(p.price, rule),
      in_stock: p.stock_status !== 'out',
      // Kunci pencocokan lintas pack (catalog.ts). match_ok false = perlu dicek di CMS.
      match_key: m.key.slice(0, 200),
      match_ok: m.confident,
    }));
}

// ─── Laju panggilan ke Sancay ────────────────────────────────────────────────

/** Jeda antar panggilan. Bisa diganti di tes supaya tidak menunggu sungguhan. */
export const timing = { pause: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

/**
 * Sancay membatasi laju katalog ("Catalogue processing is temporarily busy.
 * Retry after 10 seconds."). Kembalikan lama tunggu dalam detik (maks. 20)
 * bila pesan atau status menandakan sibuk, atau null bila galat biasa.
 */
export function busyWait(status: number | null, message: unknown): number | null {
  const m = String(message ?? '');
  const sibuk = status === 429 || /temporarily busy|retry after|too many requests|rate limit|HTTP 429/i.test(m);
  // Sancay lambat: relay atau tunnel kehabisan waktu (504 upstream_unreachable,
  // 500 internal saat membaca respons, 504 relay_unreachable dari Edge). Sama-sama
  // sementara, jadi ditunggu dan dicoba lagi, dengan batas langkah macet (MAX_STALLS).
  const lambat = (status !== null && [500, 502, 503, 504].includes(status))
    || /^(internal|upstream_unreachable|relay_unreachable|(Relay|HTTP) 50[0234])$/.test(m.trim());
  if (!sibuk && !lambat) return null;
  if (!sibuk) return 10;
  const s = Number(/retry after\s+(\d+)/i.exec(m)?.[1]);
  return Math.min(20, Math.max(3, Number.isFinite(s) && s > 0 ? s + 1 : 10));
}
