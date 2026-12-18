// ════════════════════════════════════════════════════════════════════════════
//  DOKU Direct API SNAP: Virtual Account (docs/TOPUP-PEMBAYARAN.md §DOKU SNAP).
//  Fungsi murni (tanpa I/O) supaya bisa diuji di Node (tests/topup-doku-snap.test.ts).
//
//  Acuan: developers.doku.com › Direct API › SNAP dan SDK resmi
//  doku-nodejs-library 1.0.52 (_services/tokenService.js, _commons/config.js).
//  - Token B2B: X-SIGNATURE = base64(SHA256withRSA(privateKey merchant, "clientId|X-TIMESTAMP")).
//  - Transaksi: X-SIGNATURE = base64(HMAC-SHA512(Secret Key,
//      "METHOD:path:accessToken:hex(sha256(body)):X-TIMESTAMP")), body = string JSON yang dikirim.
//  - Notifikasi pembayaran dari DOKU memakai rumus simetris yang sama dengan token
//    yang kita terbitkan sendiri (permintaan token DOKU diverifikasi dengan public key DOKU).
//  Semua kabar dari DOKU tetap hanya PEMICU: status lunas selalu dicek ulang ke DOKU.
// ════════════════════════════════════════════════════════════════════════════

export const SNAP_TOKEN_PATH = '/authorization/v1/access-token/b2b';
export const SNAP_CREATE_VA_PATH = '/virtual-accounts/bi-snap-va/v1.1/transfer-va/create-va';
export const SNAP_STATUS_VA_PATH = '/orders/v1.0/transfer-va/status';

/** Awalan pay_ref untuk pesanan yang ditagih lewat SNAP VA: "snapva:<psid>:<customerNo>". */
export const SNAP_REF_PREFIX = 'snapva:';

const enc = new TextEncoder();

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  let bin = '';
  for (const b of buf instanceof Uint8Array ? buf : new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** X-TIMESTAMP SNAP: waktu WIB dengan offset, tanpa milidetik, mis. 2026-12-18T14:39:01+07:00. */
export function snapTimestamp(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+07:00');
}

/** expiredDate VA (ISO 8601 WIB) dari menit masa bayar. */
export function snapExpiredDate(minutes: number, now = new Date()): string {
  return snapTimestamp(new Date(now.getTime() + Math.max(1, minutes) * 60_000));
}

/** X-EXTERNAL-ID: string angka, unik dalam satu hari (milidetik + 6 digit acak). */
export function snapExternalId(now = new Date(), rnd: () => number = Math.random): string {
  return `${now.getTime()}${String(Math.floor(rnd() * 1e6)).padStart(6, '0')}`;
}

/** partnerServiceId: 8 karakter, angka rata kanan dengan spasi di kiri. null bila tidak valid. */
export function snapPartnerServiceId(raw: unknown): string | null {
  const d = String(raw ?? '').trim();
  return /^[0-9]{1,8}$/.test(d) ? d.padStart(8, ' ') : null;
}

/**
 * customerNo angka untuk VA sekali pakai. Panjang total VA dibuat 16 digit
 * (partnerServiceId tanpa spasi + customerNo), batas 6 sampai 20 digit.
 * Dibuat dari waktu (detik) + acak supaya tidak bentrok antar pesanan aktif.
 */
export function snapCustomerNo(psid: string, now = new Date(), rnd: () => number = Math.random): string {
  const len = Math.min(20, Math.max(6, 16 - psid.trim().length));
  const seed = `${Math.floor(now.getTime() / 1000)}${String(Math.floor(rnd() * 1e8)).padStart(8, '0')}`;
  return seed.slice(-len).padStart(len, '0');
}

/** Nominal SNAP: string dua desimal, mis. "10000.00". */
export const snapAmount = (n: number) => `${Math.round(n)}.00`;

// ─── Kunci RSA (PEM) ─────────────────────────────────────────────────────────

function pemBody(pem: string, label: RegExp): Uint8Array | null {
  const m = String(pem ?? '').replace(/\\n/g, '\n').match(new RegExp(`-----BEGIN ${label.source}-----([\\s\\S]+?)-----END ${label.source}-----`));
  if (!m) return null;
  try {
    return fromBase64(m[1].replace(/\s+/g, ''));
  } catch {
    return null;
  }
}

function derLen(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | out.length, ...out];
}

/** Bungkus kunci PKCS#1 ("BEGIN RSA PRIVATE KEY", keluaran openssl genrsa lama) menjadi PKCS#8. */
function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLen(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...algo, ...octet];
  const total = inner.length + pkcs1.length;
  const out = new Uint8Array([0x30, ...derLen(total), ...inner, ...pkcs1]);
  return out;
}

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

/** Import private key merchant (PKCS#8 atau PKCS#1). null bila PEM tidak bisa dibaca. */
export async function importSnapPrivateKey(pem: string): Promise<CryptoKey | null> {
  const p8 = pemBody(pem, /PRIVATE KEY/);
  const p1 = p8 ? null : pemBody(pem, /RSA PRIVATE KEY/);
  const der = p8 ?? (p1 ? pkcs1ToPkcs8(p1) : null);
  if (!der) return null;
  try {
    return await crypto.subtle.importKey('pkcs8', der, RSA, false, ['sign']);
  } catch {
    return null;
  }
}

/** Import public key DOKU (SPKI, "BEGIN PUBLIC KEY"). */
export async function importSnapPublicKey(pem: string): Promise<CryptoKey | null> {
  const der = pemBody(pem, /PUBLIC KEY/);
  if (!der) return null;
  try {
    return await crypto.subtle.importKey('spki', der, RSA, false, ['verify']);
  } catch {
    return null;
  }
}

/** X-SIGNATURE permintaan token B2B. */
export async function snapAsymmetricSignature(key: CryptoKey, clientId: string, timestamp: string): Promise<string> {
  return toBase64(await crypto.subtle.sign(RSA, key, enc.encode(`${clientId}|${timestamp}`)));
}

/** Verifikasi X-SIGNATURE permintaan token dari DOKU (SHA256withRSA dengan private key DOKU). */
export async function snapVerifyAsymmetric(key: CryptoKey, clientId: string, timestamp: string, signature: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify(RSA, key, fromBase64(signature.trim()), enc.encode(`${clientId}|${timestamp}`));
  } catch {
    return false;
  }
}

/** X-SIGNATURE transaksi (simetris). body = string JSON yang benar-benar dikirim/diterima. */
export async function snapSymmetricSignature(secret: string, method: string, path: string, token: string, body: string, timestamp: string): Promise<string> {
  const bodyHash = hex(await crypto.subtle.digest('SHA-256', enc.encode(body))).toLowerCase();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return toBase64(await crypto.subtle.sign('HMAC', key, enc.encode(`${method.toUpperCase()}:${path}:${token}:${bodyHash}:${timestamp}`)));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Verifikasi tanda tangan notifikasi DOKU. paths = path relatif yang mungkin
 * dipakai DOKU (URL kita dilihat dari luar dan dari dalam fungsi). Body dicoba
 * apa adanya dan dalam bentuk minified.
 */
export async function snapVerifySymmetric(
  secret: string, method: string, paths: string[], token: string, raw: string, timestamp: string, signature: string,
): Promise<boolean> {
  if (!secret || !token || !timestamp || !signature) return false;
  const bodies = [raw];
  try {
    const min = JSON.stringify(JSON.parse(raw));
    if (min !== raw) bodies.push(min);
  } catch { /* bukan JSON: hanya bentuk mentah */ }
  for (const path of [...new Set(paths.filter(Boolean))]) {
    for (const body of bodies) {
      if (sameString(signature.trim(), await snapSymmetricSignature(secret, method, path, token, body, timestamp))) return true;
    }
  }
  return false;
}

// ─── Token yang kita terbitkan untuk DOKU (notifikasi) ───────────────────────
// Tanpa tabel: token = "<kedaluwarsa detik>.<HMAC-SHA256(secret, kedaluwarsa)>".

export const SNAP_NOTIFY_TOKEN_TTL = 900;

async function hmac256(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`snap-notify:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64(await crypto.subtle.sign('HMAC', key, enc.encode(data))).replace(/[+/=]/g, (c) => (c === '+' ? '-' : c === '/' ? '_' : ''));
}

export async function snapIssueNotifyToken(secret: string, now = new Date()): Promise<string> {
  const exp = Math.floor(now.getTime() / 1000) + SNAP_NOTIFY_TOKEN_TTL;
  return `${exp}.${await hmac256(secret, String(exp))}`;
}

export async function snapCheckNotifyToken(secret: string, token: string, now = new Date()): Promise<boolean> {
  const m = /^([0-9]{10})\.([A-Za-z0-9_-]{20,})$/.exec(String(token ?? '').trim());
  if (!m || !secret) return false;
  if (Number(m[1]) < Math.floor(now.getTime() / 1000)) return false;
  return sameString(m[2], await hmac256(secret, m[1]));
}

/** "Bearer xxx" → "xxx". */
export const bearer = (h: string | null) => String(h ?? '').replace(/^Bearer\s+/i, '').trim();

// ─── Isi permintaan dan jawaban ──────────────────────────────────────────────

export interface SnapVaInput {
  psid: string; customerNo: string; channel: string; invoice: string; amount: number;
  name: string; email?: string | null; phone?: string | null; expiryMin: number; now?: Date;
}

/** Body create-va (DGPC, closed amount, sekali pakai). */
export function snapCreateVaBody(a: SnapVaInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    partnerServiceId: a.psid,
    customerNo: a.customerNo,
    virtualAccountNo: `${a.psid}${a.customerNo}`,
    virtualAccountName: a.name.replace(/[^a-zA-Z0-9.,_:'@% -]/g, '').slice(0, 255) || 'Vanillate Top Up',
    trxId: a.invoice,
    totalAmount: { value: snapAmount(a.amount), currency: 'IDR' },
    virtualAccountTrxType: 'C',
    expiredDate: snapExpiredDate(a.expiryMin, a.now),
    additionalInfo: { channel: a.channel, virtualAccountConfig: { reusableStatus: false } },
  };
  if (a.email) body.virtualAccountEmail = a.email.slice(0, 255);
  if (a.phone) body.virtualAccountPhone = a.phone.slice(0, 30);
  return body;
}

/** Nomor VA dari jawaban create-va (spasi partnerServiceId dibuang). null bila gagal. */
export function snapVaNumber(data: any): string | null {
  if (!/^200/.test(String(data?.responseCode ?? ''))) return null;
  const no = String(data?.virtualAccountData?.virtualAccountNo ?? '').replace(/\s+/g, '');
  return /^[0-9]{6,28}$/.test(no) ? no : null;
}

/** customerNo dari jawaban (DOKU bisa mengganti nomor untuk DGPC); cadangan nilai yang dikirim. */
export function snapCustomerNoFrom(data: any, fallback: string): string {
  const c = String(data?.virtualAccountData?.customerNo ?? '').trim();
  return /^[0-9]{1,20}$/.test(c) ? c : fallback;
}

export const snapRef = (psid: string, customerNo: string) => `${SNAP_REF_PREFIX}${psid.trim()}:${customerNo}`;

/** Urai pay_ref SNAP. null bila pesanan bukan SNAP VA. */
export function parseSnapRef(ref: unknown): { psid: string; customerNo: string } | null {
  const m = /^snapva:([0-9]{1,8}):([0-9]{1,20})$/.exec(String(ref ?? ''));
  if (!m) return null;
  return { psid: m[1].padStart(8, ' '), customerNo: m[2] };
}

/** Body cek status VA. */
export function snapStatusBody(psid: string, customerNo: string): Record<string, unknown> {
  return { partnerServiceId: psid, customerNo, virtualAccountNo: `${psid}${customerNo}`, additionalInfo: {} };
}

/**
 * Lunas menurut cek status SNAP: responseCode 2002600, paidAmount ada dan
 * paling sedikit tagihan, dan alasan status bukan "Pending/Belum Terbayar".
 */
export function snapStatusPaid(data: any, expected: number): { paid: boolean; amount: number; reference: string } {
  const v = data?.virtualAccountData ?? {};
  const amount = Math.round(Number(v?.paidAmount?.value) || 0);
  const reason = `${v?.paymentFlagReason?.english ?? ''} ${v?.paymentFlagReason?.indonesia ?? ''}`;
  const paid = String(data?.responseCode ?? '') === '2002600' && amount > 0 && amount >= expected
    && !/pending|belum|unpaid|not paid|failed|gagal|expired/i.test(reason);
  return { paid, amount, reference: String(v?.paymentRequestId ?? '').slice(0, 128) };
}

/** trxId (invoice) dari notifikasi pembayaran SNAP VA. null bila bukan bentuk itu. */
export function parseSnapNotification(raw: string): { invoice: string; body: any } | null {
  let b: any;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  const invoice = b?.trxId ?? b?.additionalInfo?.trxId;
  if (typeof invoice !== 'string' || typeof b?.virtualAccountNo !== 'string') return null;
  return { invoice, body: b };
}

/** Jawaban notifikasi pembayaran VA (service code 25). */
export function snapNotifyReply(code: string, message: string, b: any): Record<string, unknown> {
  return {
    responseCode: code,
    responseMessage: message,
    virtualAccountData: {
      partnerServiceId: b?.partnerServiceId ?? '',
      customerNo: b?.customerNo ?? '',
      virtualAccountNo: b?.virtualAccountNo ?? '',
      virtualAccountName: b?.virtualAccountName ?? '',
      paymentRequestId: b?.paymentRequestId ?? '',
    },
  };
}

/** Alasan penolakan SNAP apa adanya. */
export function snapError(data: any): string {
  const code = data?.responseCode ? String(data.responseCode) : '';
  const msg = data?.responseMessage ? String(data.responseMessage) : '';
  if (code || msg) return `${code} ${msg}`.trim().slice(0, 250);
  try {
    return JSON.stringify(data ?? {}).slice(0, 250);
  } catch {
    return 'tanpa keterangan';
  }
}
