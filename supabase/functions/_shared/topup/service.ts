// ════════════════════════════════════════════════════════════════════════════
//  Top Up Vanillate: lapisan layanan (docs/TOPUP.md §4).
//  Semua I/O lewat objek `io` (database lewat RPC service_role, relay VPS,
//  Duitku, notifikasi) supaya alur bisa diuji di Node dengan io palsu
//  (tests/topup-service.test.ts). Edge Function hanya merakit io dari env.
// ════════════════════════════════════════════════════════════════════════════

import { finalMail, finalMailKey, sendTopupMail, type TopupMail } from './mail.ts';
import {
  busyWait, timing, dokuBase, dokuHeaders, dokuPaid, dokuStatusPath, DOKU_CHECKOUT_PATH,
  duitkuBase, duitkuDatetime, duitkuInquirySignature, duitkuMethodMinimum, duitkuMethodsSignature, duitkuStatusSignature,
  fromSancayState, gameRow, midtransApiBase, midtransAuth, midtransCharge, midtransInstruction, midtransPaid, payExpiryMin, payTotal, previewGame, productRows,
  relayHeaders, resolveRoutes, retryableSancayError, rupiah,
  type Gateway, type GatewayMethod, type ManualInput, type PayRoute, type PriceRule, type ResolvedRoute,
} from './logic.ts';
import {
  importSnapPrivateKey, parseSnapRef, snapAsymmetricSignature, snapCreateVaBody, snapCustomerNo, snapCustomerNoFrom,
  snapError, snapExternalId, snapPartnerServiceId, snapRef, snapStatusBody, snapStatusPaid, snapSymmetricSignature,
  snapTimestamp, snapVaNumber, SNAP_CREATE_VA_PATH, SNAP_STATUS_VA_PATH, SNAP_TOKEN_PATH,
} from './doku-snap.ts';

export interface TopupEnv {
  supabaseUrl: string;
  serviceKey: string;
  relayUrl: string;
  relaySecret: string;
  duitkuMerchant: string;
  duitkuKey: string;
  duitkuSandbox: boolean;
  midtransServerKey: string;
  /** Hanya untuk memverifikasi signature_key notifikasi. */
  midtransSignatureKey: string;
  midtransSandbox: boolean;
  dokuClientId: string;
  dokuSecretKey: string;
  dokuSandbox: boolean;
  /** PEM private key merchant untuk DOKU SNAP (kosong = SNAP mati, tetap Checkout). */
  dokuPrivateKey?: string;
  /** PEM public key DOKU, untuk memverifikasi permintaan token notifikasi SNAP. */
  dokuPublicKey?: string;
  /** iPaymu dipanggil lewat relay VPS (IP statis); kuncinya tidak pernah ada di sini. */
  ipaymuOn?: boolean;
  /** Secret Standard Webhooks RierBux (opsional, diawali whsec_). Kosong = petunjuk saja lalu cek ulang lewat relay. */
  rierbuxWebhookSecret?: string;
  siteUrl: string;
  callbackUrl: string;
  discordWebhook: string;
  resendKey: string;
  mailFrom: string;
  /** API key Vanillate Mail. Diisi = lewat api.vanillate.id, kosong = Resend langsung. */
  mailKey?: string;
  mailSender?: string;
}

export interface RelayResult { status: number; data: any }

export interface IO {
  rpc(name: string, args: Record<string, unknown>): Promise<any>;
  select(pathAndQuery: string): Promise<any[]>;
  relay(method: 'GET' | 'POST', path: string, body?: unknown): Promise<RelayResult>;
  duitku(path: string, body: Record<string, unknown>): Promise<any>;
  /** Midtrans Core API, mis. '/v2/charge' atau '/v2/<id>/status'. */
  midtrans(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: any }>;
  /** DOKU: permintaan bertanda tangan (path = Request-Target, mis. '/checkout/v1/payment'). */
  doku(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: any }>;
  /** DOKU Direct API SNAP: token B2B (di-cache) + tanda tangan simetris. Opsional supaya io uji lama tetap jalan. */
  snap?(method: 'POST', path: string, body: unknown): Promise<{ status: number; data: any }>;
  /** true hanya bila relay menyatakan Sancay mode uji. Tidak terbaca = dianggap mode asli. */
  sancaySandbox(): Promise<boolean>;
  discord(payload: Record<string, unknown>): Promise<void>;
  /** false = gagal terkirim padahal email diatur. */
  email(to: string, mail: TopupMail, idempotencyKey: string): Promise<boolean>;
  env: TopupEnv;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Rakit io sungguhan dari env (dipakai index.ts tiap Edge Function). */
export function createIO(env: TopupEnv, fetchImpl: typeof fetch = fetch): IO {
  const rest = `${env.supabaseUrl}/rest/v1`;
  const auth = { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}` };
  return {
    env,
    async rpc(name, args) {
      const res = await fetchImpl(`${rest}/rpc/${name}`, { method: 'POST', headers: { ...auth, ...JSON_HEADERS }, body: JSON.stringify(args) });
      const text = await res.text();
      if (!res.ok) throw new Error(`rpc ${name} → ${res.status} ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : null;
    },
    async select(pathAndQuery) {
      const res = await fetchImpl(`${rest}/${pathAndQuery}`, { headers: auth });
      if (!res.ok) throw new Error(`select ${pathAndQuery.split('?')[0]} → ${res.status}`);
      return res.json();
    },
    async sancaySandbox() {
      if (!env.relayUrl) return false;
      try {
        const res = await fetchImpl(`${env.relayUrl.replace(/\/+$/, '')}/health`, { signal: AbortSignal.timeout(5_000) });
        return res.ok && (await res.json())?.sandbox === true;
      } catch {
        return false;
      }
    },
    async relay(method, path, body) {
      if (!env.relayUrl || !env.relaySecret) return { status: 503, data: { error: 'relay_not_configured' } };
      const full = `/v1${path}`;
      const raw = body === undefined ? '' : JSON.stringify(body);
      const headers = { ...(await relayHeaders(env.relaySecret, method, full, raw)), ...(raw ? JSON_HEADERS : {}) };
      try {
        const res = await fetchImpl(env.relayUrl.replace(/\/+$/, '') + full, {
          method, headers, body: raw || undefined, signal: AbortSignal.timeout(path === '/order' ? 30_000 : path === '/ipaymu/payment' ? 25_000 : 15_000),
        });
        const data = await res.json().catch(() => ({}));
        return { status: res.status, data };
      } catch {
        return { status: 504, data: { error: 'relay_unreachable' } };
      }
    },
    async duitku(path, body) {
      const res = await fetchImpl(`${duitkuBase(env.duitkuSandbox)}${path}`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`duitku ${path} → ${res.status} ${String(data?.Message ?? data?.statusMessage ?? '').slice(0, 160)}`);
      return data;
    },
    async midtrans(method, path, body) {
      const url = `${midtransApiBase(env.midtransSandbox)}${path}`;
      const res = await fetchImpl(url, {
        method,
        headers: { ...JSON_HEADERS, Accept: 'application/json', Authorization: midtransAuth(env.midtransServerKey) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    },
    async doku(method, path, body) {
      // Body diserialisasi SEKALI: Digest harus dihitung dari byte yang sama dengan yang dikirim.
      const raw = body === undefined ? null : JSON.stringify(body);
      const headers = await dokuHeaders(env.dokuClientId, env.dokuSecretKey, path, method === 'POST' ? (raw ?? '') : null, crypto.randomUUID());
      try {
        const res = await fetchImpl(`${dokuBase(env.dokuSandbox)}${path}`, {
          method,
          headers: { ...headers, ...(raw ? JSON_HEADERS : {}), Accept: 'application/json' },
          body: raw ?? undefined,
          signal: AbortSignal.timeout(20_000),
        });
        const data = await res.json().catch(() => ({}));
        return { status: res.status, data };
      } catch (err) {
        return { status: 504, data: { error_messages: [`doku_unreachable: ${String(err).slice(0, 120)}`] } };
      }
    },
    async snap(method, path, body) {
      const token = await snapToken(env, fetchImpl);
      if (!token.ok) return { status: token.status, data: token.data };
      const raw = JSON.stringify(body);
      const ts = snapTimestamp();
      try {
        const res = await fetchImpl(`${dokuBase(env.dokuSandbox)}${path}`, {
          method,
          headers: {
            ...JSON_HEADERS, Accept: 'application/json',
            Authorization: `Bearer ${token.token}`,
            'X-PARTNER-ID': env.dokuClientId,
            'X-EXTERNAL-ID': snapExternalId(),
            'X-TIMESTAMP': ts,
            'X-SIGNATURE': await snapSymmetricSignature(env.dokuSecretKey, method, path, token.token, raw, ts),
            'CHANNEL-ID': 'H2H',
          },
          body: raw,
          signal: AbortSignal.timeout(20_000),
        });
        const data = await res.json().catch(() => ({}));
        // Token dicabut atau kedaluwarsa lebih cepat: buang cache, panggilan berikutnya minta baru.
        if (res.status === 401) snapCache = null;
        return { status: res.status, data };
      } catch (err) {
        return { status: 504, data: { responseMessage: `doku_unreachable: ${String(err).slice(0, 120)}` } };
      }
    },
    async discord(payload) {
      if (!env.discordWebhook) return;
      await fetchImpl(env.discordWebhook, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }).catch(() => {});
    },
    email: (to, mail, key) => sendTopupMail(env, to, mail, key, fetchImpl),
  };
}

// ─── DOKU SNAP: token B2B ────────────────────────────────────────────────────
// Satu token per instance fungsi (berlaku 900 detik), diperbarui 60 detik sebelum habis.

let snapCache: { token: string; until: number; key: string } | null = null;

async function snapToken(env: TopupEnv, fetchImpl: typeof fetch): Promise<{ ok: true; token: string } | { ok: false; status: number; data: any }> {
  const cacheKey = `${env.dokuSandbox}:${env.dokuClientId}`;
  if (snapCache && snapCache.key === cacheKey && snapCache.until > Date.now()) return { ok: true, token: snapCache.token };
  const key = await importSnapPrivateKey(env.dokuPrivateKey ?? '');
  if (!key) return { ok: false, status: 500, data: { responseMessage: 'DOKU_PRIVATE_KEY tidak bisa dibaca (harus PEM RSA)' } };
  const ts = snapTimestamp();
  try {
    const res = await fetchImpl(`${dokuBase(env.dokuSandbox)}${SNAP_TOKEN_PATH}`, {
      method: 'POST',
      headers: {
        ...JSON_HEADERS, Accept: 'application/json',
        'X-CLIENT-KEY': env.dokuClientId, 'X-TIMESTAMP': ts,
        'X-SIGNATURE': await snapAsymmetricSignature(key, env.dokuClientId, ts),
      },
      body: JSON.stringify({ grantType: 'client_credentials' }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data?.accessToken !== 'string' || !data.accessToken) {
      return { ok: false, status: res.status >= 300 ? res.status : 502, data: { ...data, responseMessage: `token: ${snapError(data)}` } };
    }
    const life = Math.max(120, Number(data.expiresIn) || 900);
    snapCache = { token: data.accessToken, until: Date.now() + (life - 60) * 1000, key: cacheKey };
    return { ok: true, token: data.accessToken };
  } catch (err) {
    return { ok: false, status: 504, data: { responseMessage: `token: doku_unreachable ${String(err).slice(0, 120)}` } };
  }
}

/** Hanya untuk tes: kosongkan cache token. */
export function resetSnapToken() {
  snapCache = null;
}

/** SNAP VA dipakai untuk metode ini bila kunci ada dan channel + partnerServiceId diisi admin. */
export function snapVaFor(env: TopupEnv, route: PayRoute): { channel: string; psid: string } | null {
  if (!env.dokuPrivateKey || !env.dokuClientId || !env.dokuSecretKey) return null;
  const psid = snapPartnerServiceId(route.doku_snap_psid);
  const channel = String(route.doku_snap_channel ?? '').trim();
  return psid && /^VIRTUAL_ACCOUNT_[A-Z0-9_]{2,40}$/.test(channel) ? { channel, psid } : null;
}

// ─── Duitku ──────────────────────────────────────────────────────────────────

export type PayMethod = GatewayMethod;

export const duitkuEnabled = (env: TopupEnv) => Boolean(env.duitkuMerchant && env.duitkuKey);
export const midtransEnabled = (env: TopupEnv) => Boolean(env.midtransServerKey);
export const dokuEnabled = (env: TopupEnv) => Boolean(env.dokuClientId && env.dokuSecretKey);
export const ipaymuEnabled = (env: TopupEnv) => Boolean(env.ipaymuOn && env.relayUrl && env.relaySecret);
/** Toko bisa menerima pembayaran bila minimal satu gateway terpasang. */
export const anyGateway = (env: TopupEnv) => duitkuEnabled(env) || midtransEnabled(env) || dokuEnabled(env) || ipaymuEnabled(env);
export const gatewaysOn = (env: TopupEnv) => ({ duitku: duitkuEnabled(env), midtrans: midtransEnabled(env), doku: dokuEnabled(env), ipaymu: ipaymuEnabled(env) });

/** Gateway terpasang yang masih mode uji. iPaymu dijaga relay sendiri (docs/topup-relay.md §6 repo bot). */
export function sandboxGateways(env: TopupEnv): ('duitku' | 'midtrans' | 'doku')[] {
  const on = gatewaysOn(env);
  const uji = { duitku: env.duitkuSandbox, midtrans: env.midtransSandbox, doku: env.dokuSandbox };
  return (['duitku', 'midtrans', 'doku'] as const).filter((g) => on[g] && uji[g]);
}

/**
 * Pagar uji coba: pembayaran sandbox bisa disimulasikan siapa saja, jadi gateway
 * mode uji ditutup selama Sancay mode asli. Tanpa panggilan bila tidak ada yang
 * mode uji, atau bila `routes` diisi dan tidak ada metode yang bisa memakainya.
 */
export async function gatewaysAllowed(io: IO, routes?: PayRoute[]) {
  const on = gatewaysOn(io.env);
  let blocked = sandboxGateways(io.env);
  if (routes) blocked = blocked.filter((g) => routes.some((r) => r.mode === 'auto' || r.mode === g));
  if (blocked.length && await io.sancaySandbox()) blocked = [];
  for (const g of blocked) on[g] = false;
  return { on, blocked };
}

/** Metode aktif di akun Duitku beserta biaya nyata untuk nominal ini (API getpaymentmethod). */
export async function paymentMethods(io: IO, amount: number): Promise<PayMethod[]> {
  const { duitkuMerchant: mc, duitkuKey: key } = io.env;
  const datetime = duitkuDatetime();
  const data = await io.duitku('/paymentmethod/getpaymentmethod', {
    merchantcode: mc, amount, datetime, signature: await duitkuMethodsSignature(mc, amount, datetime, key),
  });
  const list = Array.isArray(data?.paymentFee) ? data.paymentFee : [];
  return list
    .filter((m: any) => typeof m?.paymentMethod === 'string')
    .map((m: any) => {
      const code = String(m.paymentMethod).toUpperCase();
      const name = String(m.paymentName ?? m.paymentMethod).slice(0, 60);
      return {
        code,
        name,
        image: typeof m.paymentImage === 'string' && m.paymentImage.startsWith('https://') ? m.paymentImage : null,
        fee: Math.max(0, Math.round(Number(m.totalFee) || 0)),
        min: duitkuMethodMinimum(code, name),
      };
    });
}

/** Status transaksi langsung dari Duitku (sumber kebenaran pembayaran). */
export async function duitkuStatus(io: IO, invoice: string): Promise<{ paid: boolean; canceled: boolean; amount: number; reference: string }> {
  const { duitkuMerchant: mc, duitkuKey: key } = io.env;
  const d = await io.duitku('/transactionStatus', { merchantCode: mc, merchantOrderId: invoice, signature: await duitkuStatusSignature(mc, invoice, key) });
  return { paid: d?.statusCode === '00', canceled: d?.statusCode === '02', amount: Math.round(Number(d?.amount) || 0), reference: String(d?.reference ?? '') };
}

// ─── Midtrans ────────────────────────────────────────────────────────────────

/** Status transaksi langsung dari Midtrans (sumber kebenaran; notifikasi hanya pemicu). */
export async function midtransStatus(io: IO, invoice: string): Promise<{ paid: boolean; amount: number; reference: string }> {
  const { status, data } = await io.midtrans('GET', `/v2/${encodeURIComponent(invoice)}/status`);
  if (status !== 200 || data?.order_id !== invoice) return { paid: false, amount: 0, reference: '' };
  return {
    paid: midtransPaid(data.transaction_status, data.fraud_status),
    amount: Math.round(Number(data.gross_amount) || 0),
    reference: String(data.transaction_id ?? ''),
  };
}

// ─── DOKU ────────────────────────────────────────────────────────────────────

/**
 * Status pesanan langsung dari DOKU (GET /orders/v1/status/{invoice}). Notifikasi
 * hanya pemicu. Jawaban bisa berbentuk objek langsung atau dibungkus "response".
 */
export async function dokuStatus(io: IO, invoice: string): Promise<{ paid: boolean; amount: number; reference: string }> {
  const { status, data } = await io.doku('GET', dokuStatusPath(invoice));
  const d = data?.order ? data : (data?.response ?? {});
  if (status !== 200 || d?.order?.invoice_number !== invoice) return { paid: false, amount: 0, reference: '' };
  return {
    paid: dokuPaid(d?.transaction?.status),
    amount: Math.round(Number(d.order.amount) || 0),
    reference: String(d?.transaction?.original_request_id ?? d?.order?.session_id ?? '').slice(0, 128),
  };
}

/**
 * Status pesanan SNAP VA (POST /orders/v1.0/transfer-va/status). Bila jawaban SNAP
 * tidak memastikan lunas, cek status Non-SNAP per invoice tetap dicoba.
 */
export async function dokuSnapStatus(io: IO, invoice: string, ref: string, expected: number): Promise<{ paid: boolean; amount: number; reference: string }> {
  const r = parseSnapRef(ref);
  if (r && io.snap) {
    const { status, data } = await io.snap('POST', SNAP_STATUS_VA_PATH, snapStatusBody(r.psid, r.customerNo));
    if (status === 200) {
      const st = snapStatusPaid(data, expected);
      if (st.paid) return st;
    }
  }
  return dokuStatus(io, invoice);
}

// ─── iPaymu (lewat relay VPS) ────────────────────────────────────────────────

/** Nomor toko (WhatsApp support, sama dengan src/data/support.ts) bila pembeli tidak mengisi WA: iPaymu mewajibkan nomor. */
export const STORE_PHONE = '6281540040115';

/** ID transaksi iPaymu yang disimpan di pay_ref. */
const ipaymuTrx = (ref: unknown): string | null => (/^[1-9][0-9]{0,19}$/.test(String(ref ?? '')) ? String(ref) : null);

/** Status transaksi langsung dari iPaymu. Callback hanya pemicu; invoice harus cocok. */
export async function ipaymuStatus(io: IO, invoice: string, ref: unknown): Promise<{ paid: boolean; amount: number; reference: string }> {
  const trx = ipaymuTrx(ref);
  if (!trx) return { paid: false, amount: 0, reference: '' };
  const { status, data } = await io.relay('POST', '/ipaymu/transaction', { trx_id: trx });
  if (status !== 200 || data?.invoice !== invoice || String(data?.trx_id) !== trx) return { paid: false, amount: 0, reference: '' };
  return { paid: data.paid === true, amount: Math.round(Number(data.amount) || 0), reference: trx };
}

// ─── Rute metode (beberapa gateway) ──────────────────────────────────────────

/** Rute metode dari CMS (/admin/topup/pembayaran). Satu SELECT kecil. */
export async function loadRoutes(io: IO): Promise<PayRoute[]> {
  const rows = await io.select('topup_pay_methods?select=*');
  return rows.map((r: any) => ({
    ...r,
    mt_fee_pct: Number(r.mt_fee_pct) || 0, mt_fee_flat: Number(r.mt_fee_flat) || 0, mt_min: Number(r.mt_min) || 0,
    doku_code: r.doku_code ?? null, doku_fee_pct: Number(r.doku_fee_pct) || 0, doku_fee_flat: Number(r.doku_fee_flat) || 0,
    doku_min: Number(r.doku_min) || 0, doku_fee_checked_at: r.doku_fee_checked_at ?? null,
    doku_snap_channel: r.doku_snap_channel ?? null, doku_snap_psid: r.doku_snap_psid ?? null,
    ip_code: r.ip_code ?? null, ip_fee_pct: Number(r.ip_fee_pct) || 0, ip_fee_flat: Number(r.ip_fee_flat) || 0,
    ip_min: Number(r.ip_min) || 0, ip_fee_checked_at: r.ip_fee_checked_at ?? null,
    duitku_codes: r.duitku_codes ?? [],
  }));
}

/**
 * Metode yang tampil untuk nominal ini, masing-masing dari gateway termurah.
 * Duitku ditanya sekali (getpaymentmethod) hanya bila ada rute yang bisa memakai
 * Duitku; Midtrans tidak butuh panggilan (tarif dari CMS). Duitku gagal = tetap
 * jalan dengan Midtrans saja (dan sebaliknya), supaya satu gateway down tidak
 * menutup toko.
 */
export async function resolvePayment(io: IO, amount: number, feeByBuyer: boolean, routes?: PayRoute[], duitkuList?: PayMethod[]): Promise<ResolvedRoute[]> {
  const rs = routes ?? (await loadRoutes(io));
  const { on: enabled } = await gatewaysAllowed(io, rs);
  let dk = duitkuList ?? [];
  if (!duitkuList && enabled.duitku && rs.some((r) => (r.mode === 'auto' || r.mode === 'duitku') && r.duitku_codes?.length)) {
    try {
      dk = await paymentMethods(io, amount);
    } catch (err) {
      console.error('[topup] getpaymentmethod:', String(err).slice(0, 200));
      enabled.duitku = false;
    }
  }
  return resolveRoutes(rs, dk, amount, enabled, feeByBuyer);
}

// ─── Checkout ────────────────────────────────────────────────────────────────

export interface CheckoutArgs {
  invoice: string; lookupKey: string; userId: string | null;
  /** Email akun Google terverifikasi pemakai saldo (dari JWT di server, bukan dari browser). */
  creditEmail?: string | null;
  input: { product_id: number; target: string; zone: string | null; email: string | null; wa: string | null; method: string; voucher: string | null; nickname: string | null; use_credit?: boolean; expect_price?: number | null };
}

export type CheckoutResult = { ok: true; invoice: string; key: string; total: number; payUrl: string | null } | { ok: false; error: string };

/** Pesan untuk pembeli saat Duitku menolak membuat tagihan. Batas nominal metode disebutkan apa adanya. */
export function inquiryErrorMessage(raw: string): string {
  const min = /minimum payment\s+([0-9.,]+)/i.exec(raw);
  if (min) {
    const n = Number(min[1].replace(/[.,]/g, ''));
    if (Number.isFinite(n) && n > 0) return `Metode pembayaran ini minimal Rp${rupiah(n)}. Pilih nominal yang lebih besar atau metode lain.`;
  }
  const max = /maximum payment\s+([0-9.,]+)/i.exec(raw);
  if (max) {
    const n = Number(max[1].replace(/[.,]/g, ''));
    if (Number.isFinite(n) && n > 0) return `Metode pembayaran ini maksimal Rp${rupiah(n)}. Pilih metode lain.`;
  }
  return 'Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.';
}

/** Angka saldo dari jawaban relay `/balance` (angka atau teks angka), selain itu null. */
export function parseVaultBalance(data: any): number | null {
  const v = data?.balance ?? data?.data?.balance;
  const n = typeof v === 'string' && /^[0-9]{1,15}$/.test(v.trim()) ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
}

/**
 * Saldo Sancay Vault saat ini lewat relay (satu panggilan, tanpa query database).
 * null bila relay tidak terjangkau atau jawabannya tidak dikenali.
 */
export async function vaultBalance(io: IO): Promise<number | null> {
  const r = await io.relay('GET', '/balance');
  return r.status === 200 ? parseVaultBalance(r.data) : null;
}

/** Nomor WA untuk DOKU: format {kode negara}{nomor}, mis. 6281122334455 (maks. 16 digit). */
export function dokuPhone(wa: string | null | undefined): string | null {
  let d = String(wa ?? '').replace(/[^0-9]/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return /^[1-9][0-9]{7,15}$/.test(d) ? d : null;
}

/** Alasan penolakan DOKU apa adanya (bentuk jawaban berbeda per jenis error). */
export function dokuError(data: any): string {
  if (Array.isArray(data?.error_messages)) return data.error_messages.join('; ');
  if (Array.isArray(data?.message)) return data.message.join('; ');
  if (data?.error?.message) return `${data.error.code ?? ''} ${data.error.message}`.trim();
  try { return JSON.stringify(data ?? {}).slice(0, 250); } catch { return ''; }
}

/** Harga yang disinkronkan dalam rentang ini dipakai langsung saat checkout. */
export const PRICE_FRESH_MS = 60_000;
/** Bila Sancay tidak terjangkau, harga setua ini masih boleh dipakai. */
export const PRICE_GRACE_MS = 10 * 60_000;

/** Baca slug game, waktu sinkron, dan supplier_id dari satu nominal. null = Sancay. */
async function productSource(io: IO, productId: number): Promise<{ gameSlug: string; syncedAt: string | null; supplierId: number | null } | null> {
  const [p] = await io.select(`topup_products?id=eq.${productId}&select=game_slug,synced_at`);
  if (!p?.game_slug) return null;
  const [g] = await io.select(`topup_games?slug=eq.${encodeURIComponent(p.game_slug)}&select=supplier_id`);
  const sup = Number(g?.supplier_id);
  return {
    gameSlug: String(p.game_slug),
    syncedAt: typeof p.synced_at === 'string' ? p.synced_at : null,
    supplierId: Number.isInteger(sup) && sup > 0 ? sup : null,
  };
}

/**
 * Pastikan modal di database sama dengan harga Sancay sekarang SEBELUM pembeli
 * ditagih (docs/TOPUP.md §3e). Produk supplier luar (supplier_id non-null)
 * memakai harga CMS sendiri dan tidak pernah menyinkron ke Sancay.
 */
export async function ensureFreshPrice(io: IO, productId: number, now = Date.now(), src?: { gameSlug: string; syncedAt: string | null; supplierId: number | null } | null): Promise<'fresh' | 'synced' | 'stale'> {
  const p = src === undefined ? await productSource(io, productId) : src;
  if (!p || p.supplierId !== null) return 'fresh';
  const age = now - (Date.parse(p.syncedAt ?? '') || 0);
  if (age < PRICE_FRESH_MS) return 'fresh';
  let r = await syncGame(io, p.gameSlug);
  // Sancay membatasi laju (misalnya saat admin menyinkron katalog): coba lagi sebentar.
  // Yang lambat atau mati (5xx, timeout) tidak diulang supaya pembeli tidak menunggu lama.
  for (let t = 0; !r.ok && t < 2 && busyWait(null, r.error) !== null && !/(relay_unreachable|upstream_unreachable|internal|50[0234])$/.test(r.error ?? ''); t++) {
    await timing.pause(3000);
    r = await syncGame(io, p.gameSlug);
  }
  if (r.ok) return 'synced';
  console.error(`[topup] cek harga ${p.gameSlug} sebelum checkout gagal: ${String(r.error).slice(0, 160)}`);
  return age < PRICE_GRACE_MS ? 'fresh' : 'stale';
}

export async function checkout(io: IO, a: CheckoutArgs): Promise<CheckoutResult> {
  // Produk supplier luar (mis. RierBux) tidak mengecek saldo Vault atau harga Sancay.
  const src = await productSource(io, a.input.product_id);
  const nonSancay = src?.supplierId != null;
  const [vault, price] = nonSancay
    ? [null, 'fresh' as const]
    : await Promise.all([vaultBalance(io), ensureFreshPrice(io, a.input.product_id, Date.now(), src)]);
  if (price === 'stale') return { ok: false, error: 'Harga terbaru sedang tidak bisa dicek. Kamu belum ditagih. Coba lagi beberapa saat.' };
  const created = await io.rpc('topup_order_create', {
    p: {
      invoice: a.invoice, lookup_key: a.lookupKey, user_id: a.userId, product_id: a.input.product_id,
      target: a.input.target, zone: a.input.zone, nickname: a.input.nickname, email: a.input.email,
      wa: a.input.wa, method: a.input.method || null, voucher: a.input.voucher,
      use_credit: Boolean(a.input.use_credit && a.creditEmail), credit_email: a.creditEmail ?? null,
      ...(a.input.expect_price ? { expect_price: a.input.expect_price } : {}),
      ...(vault !== null ? { vault_balance: vault } : {}),
    },
  });
  if (!created?.ok) {
    if (created?.vault_short) {
      await io.discord({ content: `💸 Saldo Vault Rp${rupiah(vault ?? 0)} tidak cukup untuk pesanan baru. Nominal itu ditandai stok habis di toko sampai saldo diisi. Isi saldo Vault lalu buka /admin/topup.` });
    }
    const error: string = created?.error ?? 'Pesanan tidak bisa dibuat.';
    // Sinkron barusan bisa membuat nominal ini habis, hilang, atau kalah murah dari
    // kembarannya. "Periksa harga terbaru" membuat halaman beli memuat ulang daftarnya.
    if (price === 'synced' && !created?.vault_short && /^(Nominal ini tidak tersedia|Stok nominal ini sedang habis)/.test(error)) {
      return { ok: false, error: `${error} Periksa harga terbaru lalu pilih lagi.` };
    }
    return { ok: false, error };
  }

  // Saldo menutup seluruh harga: pesanan langsung lunas, tanpa tagihan pembayaran.
  if (created.paid) {
    const supId = created.supplier_id ?? src?.supplierId ?? null;
    if (supId != null || nonSancay) {
      const rb = supId != null ? await rierbuxRobuxOrder(io, supId, a.input.product_id) : null;
      if (rb) {
        await io.discord({ content: `💜 Top up **${a.invoice}** dibayar penuh dengan saldo Rp${rupiah(created.credit_used)} (${created.game_name} ${created.product_name}). Mengirim otomatis ke RierBux.` });
        await dispatch(io, a.invoice);
      } else {
        await io.discord({ content: `💜 Top up **${a.invoice}** dibayar penuh dengan saldo Rp${rupiah(created.credit_used)} (${created.game_name} ${created.product_name}). Pesanan supplier luar, proses di ${io.env.siteUrl}/admin/topup/?q=${a.invoice}` });
      }
    } else {
      await io.discord({ content: `💜 Top up **${a.invoice}** dibayar penuh dengan saldo Rp${rupiah(created.credit_used)} (${created.game_name} ${created.product_name}). Mengirim ke Sancay.` });
      await dispatch(io, a.invoice);
    }
    return { ok: true, invoice: a.invoice, key: a.lookupKey, total: 0, payUrl: null };
  }

  const fail = async (why: string, note: string) => {
    await io.rpc('topup_order_cancel', { p_invoice: a.invoice, p_status: 'failed', p_public: why, p_note: note });
    return { ok: false as const, error: why };
  };

  const subtotal: number = created.subtotal;
  let chosen: ResolvedRoute | undefined;
  try {
    chosen = (await resolvePayment(io, subtotal, Boolean(created.fee_by_buyer))).find((r) => r.route.code === a.input.method);
  } catch (err) {
    return fail('Layanan pembayaran sedang bermasalah. Coba lagi beberapa saat.', String(err));
  }
  if (!chosen) return fail('Metode pembayaran ini tidak tersedia untuk nominal tersebut.', 'method_unavailable');

  // fee = biaya gateway yang sebenarnya (untuk laporan laba); hanya ditambahkan ke
  // total bila pembeli yang menanggung.
  const { pick, route } = chosen;
  const fee = pick.fee;
  const total = payTotal(subtotal, fee, Boolean(created.fee_by_buyer));
  if (pick.min && total < pick.min) {
    return fail(`Metode pembayaran ini minimal Rp${rupiah(pick.min)}. Pilih nominal yang lebih besar atau metode lain.`, 'below_method_min');
  }
  // Satu pesanan = satu tagihan di satu gateway. Gateway dicatat dulu supaya kabar
  // lunas dari gateway lain tidak pernah diterima untuk pesanan ini.
  await io.rpc('topup_order_set_gateway', { p_invoice: a.invoice, p_gateway: pick.gateway });
  // Batas bayar mengikuti metode dan gateway, supaya invoice tidak menjanjikan
  // waktu lebih lama daripada umur kode bayarnya.
  const expiryMin = payExpiryMin(route.expiry_min, pick.gateway, pick.gatewayCode, created.expiry_min);
  if (expiryMin !== created.expiry_min) await io.rpc('topup_order_set_expiry', { p_invoice: a.invoice, p_minutes: expiryMin });
  const returnUrl = `${io.env.siteUrl}/topup/invoice/?id=${a.invoice}&k=${a.lookupKey}`;
  const productDetails = `${created.game_name} ${created.product_name}`;

  let pay: { ref: string; url: string | null; code: string | null; qr: string | null } | null = null;
  const snapVa = pick.gateway === 'doku' && io.snap ? snapVaFor(io.env, route) : null;
  if (snapVa) {
    // DOKU Direct API SNAP: nomor VA langsung tampil di halaman invoice kita.
    // Ditolak DOKU (4xx) = lanjut DOKU Checkout seperti biasa; alasannya dicatat
    // ke Discord supaya setelan channel dan partnerServiceId bisa dibetulkan.
    // Tidak terjangkau (5xx/timeout) = pesanan gagal, karena VA mungkin sudah terbit.
    const customerNo = snapCustomerNo(snapVa.psid);
    const res = await io.snap!('POST', SNAP_CREATE_VA_PATH, snapCreateVaBody({
      psid: snapVa.psid, customerNo, channel: snapVa.channel, invoice: a.invoice, amount: total,
      name: 'Vanillate Top Up', email: a.input.email ?? null, phone: dokuPhone(a.input.wa),
      expiryMin,
    }));
    const vaNo = res.status < 300 ? snapVaNumber(res.data) : null;
    if (vaNo) {
      pay = { ref: snapRef(snapVa.psid, snapCustomerNoFrom(res.data, customerNo)), url: null, code: vaNo, qr: null };
    } else if (res.status >= 500 || res.status === 0) {
      return fail('Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.', `doku snap: HTTP ${res.status} ${snapError(res.data)}`.slice(0, 300));
    } else {
      await io.discord({ content: `⚠️ DOKU SNAP VA ${route.code} ditolak (HTTP ${res.status} ${snapError(res.data)}). Pesanan ${a.invoice} memakai DOKU Checkout. Periksa channel dan partnerServiceId di /admin/topup/pembayaran.`.slice(0, 1900) });
    }
  }
  if (pay) {
    // VA SNAP sudah terbit.
  } else if (pick.gateway === 'doku') {
    const res = await io.doku('POST', DOKU_CHECKOUT_PATH, {
      order: {
        amount: total,
        invoice_number: a.invoice,
        currency: 'IDR',
        callback_url: returnUrl,
        callback_url_result: returnUrl,
        auto_redirect: true,
        line_items: [{ id: String(a.input.product_id), name: productDetails.slice(0, 50), price: total, quantity: 1 }],
      },
      payment: { payment_due_date: expiryMin, payment_method_types: [pick.gatewayCode] },
      customer: { name: 'Vanillate Top Up', email: a.input.email ?? 'topup@vanillate.id', ...(dokuPhone(a.input.wa) ? { phone: dokuPhone(a.input.wa) } : {}) },
      // Notifikasi pesanan ini selalu ke topup-webhook, tidak bergantung setelan per channel di Back Office.
      additional_info: { override_notification_url: io.env.callbackUrl },
    });
    const url = res.data?.response?.payment?.url;
    const token = res.data?.response?.payment?.token_id;
    if (res.status >= 300 || typeof url !== 'string' || !url.startsWith('https://')) {
      return fail('Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.', `doku: HTTP ${res.status} ${dokuError(res.data)}`.slice(0, 300));
    }
    pay = { ref: typeof token === 'string' && token ? token.slice(0, 200) : a.invoice, url, code: null, qr: null };
  } else if (pick.gateway === 'ipaymu') {
    // Direct Payment: nomor VA atau kode bayar tampil di invoice kita; QRIS dan
    // e-wallet memakai halaman pembayaran iPaymu.
    const [method, channel] = pick.gatewayCode.split(':');
    const res = await io.relay('POST', '/ipaymu/payment', {
      invoice: a.invoice, amount: total, method, channel, name: 'Vanillate Top Up',
      email: a.input.email ?? 'topup@vanillate.id', phone: dokuPhone(a.input.wa) ?? STORE_PHONE,
      product: productDetails.slice(0, 100), expiry_min: expiryMin, return_url: returnUrl,
    });
    const d = res.data ?? {};
    const trx = ipaymuTrx(d.trx_id);
    const code = (method === 'va' || method === 'cstore') && typeof d.code === 'string' && d.code ? d.code : null;
    const url = typeof d.url === 'string' && d.url.startsWith('https://') ? d.url : null;
    if (res.status !== 200 || !trx || d.invoice !== a.invoice || (!code && !url)) {
      return fail('Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.', `ipaymu: HTTP ${res.status} ${String(d.message ?? d.error ?? 'jawaban tanpa kode bayar')}`.slice(0, 300));
    }
    pay = { ref: trx, url, code, qr: typeof d.qr === 'string' ? d.qr : null };
  } else if (pick.gateway === 'midtrans') {
    const gagal = (why: string) => fail('Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.', `midtrans: ${why}`.slice(0, 220));
    const alasan = (r: { status: number; data: any }) => String(Array.isArray(r.data?.error_messages) ? r.data.error_messages.join('; ')
      : Array.isArray(r.data?.validation_messages) ? r.data.validation_messages.join('; ') : r.data?.status_message ?? `HTTP ${r.status}`);
    const isi = {
      transaction_details: { order_id: a.invoice, gross_amount: total },
      item_details: [{ id: String(a.input.product_id), price: total, quantity: 1, name: productDetails.slice(0, 50) }],
      customer_details: { email: a.input.email ?? 'topup@vanillate.id', ...(a.input.wa ? { phone: a.input.wa } : {}) },
    };
    try {
      // Selalu Core API: pembeli membayar dari invoice kita, halaman Midtrans tidak pernah dipakai.
      // Apa pun selain jawaban lengkap membatalkan pesanan, tanpa membuat tagihan kedua.
      const charge = midtransCharge(pick.gatewayCode, returnUrl);
      if (!charge) return gagal(`${pick.gatewayCode} tidak tersedia di Core API`);
      const res = await io.midtrans('POST', '/v2/charge', { ...isi, ...charge, custom_expiry: { expiry_duration: expiryMin, unit: 'minute' } });
      const st = Number(res.data?.status_code ?? res.status);
      if (st !== 200 && st !== 201) return gagal(`${st} ${alasan(res)}`);
      const cara = midtransInstruction(pick.gatewayCode, res.data);
      if (!cara || res.data?.order_id !== a.invoice || !res.data?.transaction_id) return gagal('jawaban charge tidak lengkap');
      pay = { ref: String(res.data.transaction_id), ...cara };
    } catch (err) {
      return gagal(String(err));
    }
  } else {
    const { duitkuMerchant: mc, duitkuKey: key } = io.env;
    let inq: any;
    try {
      inq = await io.duitku('/v2/inquiry', {
        merchantCode: mc,
        paymentAmount: total,
        paymentMethod: pick.gatewayCode,
        merchantOrderId: a.invoice,
        productDetails: productDetails.slice(0, 250),
        email: a.input.email ?? 'topup@vanillate.id',
        phoneNumber: a.input.wa ?? '',
        customerVaName: 'Vanillate Top Up',
        callbackUrl: io.env.callbackUrl,
        returnUrl,
        expiryPeriod: expiryMin,
        signature: await duitkuInquirySignature(mc, a.invoice, total, key),
      });
    } catch (err) {
      return fail(inquiryErrorMessage(String(err)), String(err));
    }
    if (inq?.statusCode !== '00' || !inq?.reference) {
      const why = String(inq?.statusMessage ?? 'inquiry_failed');
      return fail(inquiryErrorMessage(why), why);
    }
    pay = {
      ref: String(inq.reference),
      url: typeof inq.paymentUrl === 'string' ? inq.paymentUrl : null,
      code: inq.vaNumber ? String(inq.vaNumber) : null,
      qr: inq.qrString ? String(inq.qrString) : null,
    };
  }
  if (!pay) return fail('Tagihan pembayaran gagal dibuat. Coba lagi atau pilih metode lain.', 'no_payment');
  await io.rpc('topup_order_set_payment', {
    p_invoice: a.invoice, p_fee: fee, p_total: total, p_pay_name: route.name, p_ref: pay.ref,
    p_url: pay.url, p_code: pay.code, p_qr: pay.qr,
  });
  return { ok: true, invoice: a.invoice, key: a.lookupKey, total, payUrl: pay.url };
}

// ─── Kirim ke Sancay & perbarui status ───────────────────────────────────────

const PUBLIC_FAIL: Record<string, string> = {
  INVALID_TARGET: 'ID akun tidak ditemukan oleh distributor. Pilih cara pengembalian dana di halaman pesanan.',
  TARGET_REQUIRED: 'Data akun belum lengkap. Pilih cara pengembalian dana di halaman pesanan.',
  ZONE_REQUIRED: 'Server atau zone belum diisi. Pilih cara pengembalian dana di halaman pesanan.',
  PRODUCT_OUT_OF_STOCK: 'Stok produk habis di distributor. Pilih cara pengembalian dana di halaman pesanan.',
  PRODUCT_NOT_ORDERABLE: 'Produk sedang tidak bisa dipesan. Pilih cara pengembalian dana di halaman pesanan.',
  PRICE_LIMIT_EXCEEDED: 'Harga dari distributor berubah saat diproses. Pilih cara pengembalian dana di halaman pesanan.',
};
const DEFAULT_FAIL = 'Pesanan gagal diproses distributor. Pilih cara pengembalian dana di halaman pesanan.';

async function apply(io: IO, invoice: string, status: string, d: any, note: string | null) {
  const code = d?.error_code ?? null;
  const r = await io.rpc('topup_order_apply', {
    p_invoice: invoice,
    p_status: status,
    p_sancay_ref: typeof d?.ref === 'string' ? d.ref : null,
    p_sn: typeof d?.sn === 'string' ? d.sn : null,
    p_error_code: code,
    p_message: note ?? (typeof d?.message === 'string' ? d.message : null),
    p_public: status === 'failed' ? (PUBLIC_FAIL[code] ?? DEFAULT_FAIL) : null,
    p_cost_actual: Number.isInteger(d?.price) ? d.price : null,
  });
  if (r?.became_final) await notify(io, r.order);
  return r?.order ?? null;
}

/**
 * Periksa apakah pesanan adalah produk Robux Transfer dari supplier RierBux
 * (kode `robux:<jumlah>`). Mengembalikan `{ quantity }` atau null untuk supplier manual.
 */
export async function rierbuxRobuxOrder(
  io: IO,
  supplierId: number | null | undefined,
  productId: number | null | undefined,
): Promise<{ quantity: number } | null> {
  if (supplierId == null || !Number.isInteger(Number(supplierId)) || !Number.isInteger(Number(productId))) return null;
  const [[sup], [pr]] = await Promise.all([
    io.select(`topup_suppliers?id=eq.${Number(supplierId)}&select=name,active`),
    io.select(`topup_products?id=eq.${Number(productId)}&select=code`),
  ]);
  if (!sup || sup.active === false || String(sup.name ?? '').trim().toLowerCase() !== 'rierbux') return null;
  const m = /^robux:([1-9][0-9]*)$/.exec(String(pr?.code ?? '').trim());
  if (!m) return null;
  const quantity = Number(m[1]);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 100_000 ? { quantity } : null;
}

/** Keterangan pesanan yang belum terkirim. Batas waktu terisi = menunggu orang tua menyetujui di Roblox. */
function pesanMenunggu(batas: unknown): string {
  const t = typeof batas === 'string' ? new Date(batas) : null;
  if (!t || Number.isNaN(t.getTime())) return 'Dikirim otomatis ke RierBux, menunggu pengiriman Robux.';
  const tanggal = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(t);
  return `Robux sudah dikirim dan menunggu persetujuan orang tua di Roblox sampai ${tanggal} WIB.`;
}

/** Terapkan status pesanan RierBux ke database, potong buku RierBux bila berhasil, dan kirim notifikasi. */
async function applyRierbuxState(io: IO, invoice: string, d: any): Promise<any> {
  const ref = typeof d?.ref === 'string' && d.ref ? d.ref : null;
  const total = Number.isFinite(Number(d?.total)) && Number(d.total) >= 0 ? Math.round(Number(d.total)) : null;
  const st = String(d?.state ?? 'pending').toLowerCase();
  if (st === 'delivered') {
    const r = await fulfillSupplierOrder(io, {
      invoice,
      status: 'success',
      ref,
      sn: ref,
      coins: total,
      message: 'Terkirim otomatis lewat RierBux.',
      actor: null,
    });
    if (r.ok) return r.order;
    // RierBux sudah mengirim Robux, tetapi buku saldo CMS mungkin belum dikalibrasi.
    // Tetap tandai berhasil agar pembeli tidak menunggu, lalu beri tahu owner di Discord.
    const ord = await apply(io, invoice, 'success', { ref, sn: ref, price: total }, `Terkirim otomatis RierBux (perlu kalibrasi saldo: ${r.error})`);
    await io.discord({ content: `⚠️ Top up RierBux **${invoice}** (${ref ?? '-'}) sudah terkirim, tetapi buku saldo RierBux gagal dipotong otomatis: ${r.error}. Kalibrasi di ${io.env.siteUrl}/admin/topup/supplier` });
    return ord;
  }
  if (st === 'failed' || st === 'canceled') {
    const reason = String(d?.failure_reason || `Pesanan ditolak RierBux (${st}).`).slice(0, 300);
    const r = await fulfillSupplierOrder(io, { invoice, status: 'failed', ref, message: reason, actor: null });
    return r.ok ? r.order : apply(io, invoice, 'failed', { ref, error_code: 'RIERBUX_FAILED' }, reason);
  }
  const r = await fulfillSupplierOrder(io, {
    invoice,
    status: 'processing',
    ref,
    message: pesanMenunggu(d?.parent_approval_deadline),
    actor: null,
  });
  return r.ok ? r.order : null;
}

/** Kirim pesanan Robux Transfer yang sudah lunas ke RierBux lewat relay VPS (idempoten). */
async function dispatchRierbux(io: IO, o: any, quantity: number): Promise<any> {
  const { status, data } = await io.relay('POST', '/rierbux/order', {
    ref_id: o.invoice,
    quantity,
    username: o.target,
    max_price: o.cost,
  });
  if (status === 200 && data?.ok) {
    return applyRierbuxState(io, o.invoice, data);
  }
  const code = String(data?.error_code ?? data?.error ?? `HTTP_${status}`);
  const msg = String(data?.message ?? data?.error ?? `Relay RierBux ${status}`).slice(0, 240);
  if (data && data.retryable === false) {
    const r = await fulfillSupplierOrder(io, { invoice: o.invoice, status: 'failed', message: `Ditolak RierBux (${code}): ${msg}`, actor: null });
    return r.ok ? r.order : apply(io, o.invoice, 'failed', { error_code: code }, `Ditolak RierBux (${code}): ${msg}`);
  }
  const note = `Belum terkirim ke RierBux (${status} ${code}): ${msg}. Dicoba ulang otomatis.`;
  await apply(io, o.invoice, o.status === 'processing' ? 'processing' : 'paid', { error_code: code }, note);
  if (o.dispatch_attempts === 1 || code === 'INSUFFICIENT_RIERCOINS' || code === 'NO_PERMISSION') {
    await io.discord({ content: `⚠️ Top up RierBux **${o.invoice}** belum terkirim: ${note} Cek di ${io.env.siteUrl}/admin/topup/?q=${o.invoice}` });
  }
  return null;
}

/**
 * Kirim pesanan yang sudah lunas ke distributor lewat relay (Sancay atau RierBux).
 * Aman dipanggil berulang: dikunci 30 detik per pesanan di database, dan ref_id = invoice idempoten.
 * Pesanan supplier manual lainnya dilewati.
 */
export async function dispatch(io: IO, invoice: string): Promise<any> {
  const [chk] = await io.select(`topup_orders?invoice=eq.${invoice}&select=supplier_id,product_id`);
  if (chk?.supplier_id != null) {
    const rb = await rierbuxRobuxOrder(io, chk.supplier_id, chk.product_id);
    if (!rb) return null;
    const o = await io.rpc('topup_order_claim_dispatch', { p_invoice: invoice });
    if (!o) return null;
    return dispatchRierbux(io, o, rb.quantity);
  }
  const o = await io.rpc('topup_order_claim_dispatch', { p_invoice: invoice });
  if (!o || o.supplier_id != null) return null;
  const body: Record<string, unknown> = { ref_id: o.invoice, product_id: o.product_id, target: o.target, max_price: o.cost };
  if (o.zone) body.zone = o.zone;
  const { status, data } = await io.relay('POST', '/order', body);
  if (status === 200 && data && data.status !== false) {
    return apply(io, invoice, fromSancayState(data.state), data, null);
  }
  const code = data?.error_code ?? (status === 409 ? 'PRICE_LIMIT_EXCEEDED' : null);
  if (status === 409 || (status === 422 && !retryableSancayError(code)) || status === 404) {
    return apply(io, invoice, 'failed', { ...data, error_code: code }, `Ditolak Sancay (${status} ${code ?? ''}): ${String(data?.message ?? '').slice(0, 200)}`);
  }
  // Saldo kurang, di luar jam layanan, relay sibuk/batas harian, jaringan: tetap 'paid', dicoba lagi.
  const note = `Belum terkirim (${status} ${code ?? data?.error ?? ''}). Dicoba ulang otomatis.`;
  await apply(io, invoice, o.status === 'processing' ? 'processing' : 'paid', { error_code: code }, note);
  if (o.dispatch_attempts === 1 || code === 'INSUFFICIENT_BALANCE') {
    await io.discord({ content: `⚠️ Top up **${invoice}** belum terkirim ke Sancay: ${note}${code === 'INSUFFICIENT_BALANCE' ? ' Isi saldo Vault.' : ''}` });
  }
  return null;
}

/** Cek status pesanan di Sancay atau RierBux (maks. sekali per 30 detik per pesanan). Dilewati untuk supplier manual. */
export async function refresh(io: IO, invoice: string): Promise<any> {
  const [chk] = await io.select(`topup_orders?invoice=eq.${invoice}&select=supplier_id,sancay_ref`);
  if (chk?.supplier_id != null) {
    if (!chk.sancay_ref || !/^RB-[A-Za-z0-9-]{3,40}$/.test(chk.sancay_ref)) return null;
    if (!(await io.rpc('topup_order_claim_check', { p_invoice: invoice }))) return null;
    const { status, data } = await io.relay('GET', `/rierbux/order/${encodeURIComponent(chk.sancay_ref)}`);
    if (status !== 200 || !data?.ok) return null;
    return applyRierbuxState(io, invoice, data);
  }
  if (!(await io.rpc('topup_order_claim_check', { p_invoice: invoice }))) return null;
  const { status, data } = await io.relay('GET', `/order/${invoice}`);
  if (status === 404) return dispatch(io, invoice); // belum sampai ke Sancay: kirim (idempoten)
  if (status !== 200 || !data || data.status === false) return null;
  const st = fromSancayState(data.state);
  return apply(io, invoice, st, data, st === 'failed' ? `Gagal di Sancay: ${data.error_code ?? ''} ${data.message ?? ''}` : null);
}

/** Langkah lanjut sesuai status: kirim yang lunas, cek yang diproses. Dipanggil malas dari halaman invoice. */
export async function advance(io: IO, o: any): Promise<void> {
  if (!o) return;
  if (o.status === 'paid') await dispatch(io, o.invoice);
  else if (o.status === 'processing') await refresh(io, o.invoice);
}

/** Perbarui status pesanan supplier luar (mis. RierBux) dari CMS owner atau otomatis, dan kirim kabar bila final. */
export async function fulfillSupplierOrder(
  io: IO,
  a: { invoice: string; status: 'processing' | 'success' | 'failed'; ref?: string | null; sn?: string | null; costActual?: number | null; coins?: number | null; message?: string | null; actor?: string | null },
): Promise<{ ok: true; order: any } | { ok: false; error: string }> {
  const r = await io.rpc('topup_order_fulfill', {
    p_invoice: a.invoice,
    p_status: a.status,
    p_ref: a.ref ?? null,
    p_sn: a.sn ?? null,
    p_cost_actual: a.costActual ?? null,
    p_coins: a.coins ?? null,
    p_message: a.message ?? null,
    p_actor: a.actor ?? null,
  });
  if (!r?.ok) return { ok: false, error: r?.error ?? 'Status pesanan gagal diperbarui.' };
  if (r.became_final && r.order) await notify(io, r.order);
  return { ok: true, order: r.order };
}

// ─── Order manual owner (docs/TOPUP.md §3j) ──────────────────────────────────

export type ManualResult = { ok: true; invoice: string; repeat: boolean } | { ok: false; error: string; duplicate?: string; cost_changed?: boolean };

/**
 * Order tanpa payment gateway: owner sudah menerima uangnya sendiri. Lebih ketat
 * dari checkout pembeli: untuk produk Sancay, harga dan saldo Vault wajib bisa dicek.
 */
export async function manualOrder(io: IO, a: { invoice: string; lookupKey: string; actor: string; actorName: string; input: ManualInput }): Promise<ManualResult> {
  const src = await productSource(io, a.input.product_id);
  const nonSancay = src?.supplierId != null;
  const [vault, price] = nonSancay
    ? [null, 'fresh' as const]
    : await Promise.all([vaultBalance(io), ensureFreshPrice(io, a.input.product_id, Date.now(), src)]);
  if (price === 'stale') return { ok: false, error: 'Harga terbaru sedang tidak bisa dicek. Order belum dibuat.' };
  if (!nonSancay && vault === null) return { ok: false, error: 'Saldo Vault sedang tidak bisa dicek. Order belum dibuat.' };
  const r = await io.rpc('topup_order_create_manual', {
    p: { ...a.input, invoice: a.invoice, lookup_key: a.lookupKey, actor: a.actor, actor_name: a.actorName, ...(vault !== null ? { vault_balance: vault } : {}) },
  });
  if (!r?.ok) {
    return {
      ok: false, error: r?.error ?? 'Order tidak bisa dibuat.',
      ...(r?.duplicate ? { duplicate: r.duplicate } : {}), ...(r?.cost_changed ? { cost_changed: true } : {}),
    };
  }
  // Ulangan formulir yang sama: pesanan pertama tetap satu-satunya, tidak dikirim lagi dari sini.
  if (r.repeat) return { ok: true, invoice: r.invoice, repeat: true };
  const supId = r.supplier_id ?? src?.supplierId ?? null;
  if (supId != null || nonSancay) {
    const rb = supId != null ? await rierbuxRobuxOrder(io, supId, a.input.product_id) : null;
    if (rb) {
      await io.discord({ content: `🧾 Order manual **${r.invoice}** oleh ${a.actorName}: ${r.game_name} ${r.product_name}, diterima Rp${rupiah(a.input.received)}${a.input.platform_id === null ? '' : `, fee platform Rp${rupiah(a.input.fee)}`}. Mengirim otomatis ke RierBux.`, allowed_mentions: { parse: [] } });
      await dispatch(io, r.invoice);
    } else {
      await io.discord({ content: `🧾 Order manual **${r.invoice}** oleh ${a.actorName}: ${r.game_name} ${r.product_name}, diterima Rp${rupiah(a.input.received)}${a.input.platform_id === null ? '' : `, fee platform Rp${rupiah(a.input.fee)}`}. Pesanan supplier luar, proses di ${io.env.siteUrl}/admin/topup/?q=${r.invoice}`, allowed_mentions: { parse: [] } });
    }
  } else {
    await io.discord({ content: `🧾 Order manual **${r.invoice}** oleh ${a.actorName}: ${r.game_name} ${r.product_name}, diterima Rp${rupiah(a.input.received)}${a.input.platform_id === null ? '' : `, fee platform Rp${rupiah(a.input.fee)}`}. Mengirim ke Sancay.`, allowed_mentions: { parse: [] } });
    await dispatch(io, r.invoice);
  }
  return { ok: true, invoice: r.invoice, repeat: false };
}

/**
 * Batalkan order manual yang belum masuk ke Sancay. Hanya jawaban "tidak ada" dari
 * Sancay sendiri (404 dengan status false) yang membolehkan pembatalan; jawaban lain
 * atau relay mati berarti pesanan mungkin sudah masuk, jadi tidak dibatalkan.
 */
export async function cancelManual(io: IO, invoice: string, actor: string, now = Date.now()): Promise<{ ok: true } | { ok: false; error: string }> {
  const [o] = await io.select(`topup_orders?invoice=eq.${invoice}&select=status,manual,last_dispatch_at,supplier_id`);
  if (!o?.manual || o.status !== 'paid') return { ok: false, error: 'Hanya order manual yang belum diproses bisa dibatalkan.' };
  if (o.supplier_id == null) {
    if (o.last_dispatch_at && now - Date.parse(o.last_dispatch_at) < 60_000) {
      return { ok: false, error: 'Order ini baru saja dicoba kirim. Tunggu satu menit lalu coba batalkan lagi.' };
    }
    const { status, data } = await io.relay('GET', `/order/${invoice}`);
    if (status === 200 && data && data.status !== false) {
      await refresh(io, invoice);
      return { ok: false, error: 'Order ini sudah masuk ke Sancay, jadi tidak bisa dibatalkan. Statusnya sudah diperbarui.' };
    }
    if (status !== 404 || data?.status !== false) return { ok: false, error: 'Sancay sedang tidak bisa dicek, jadi order belum dibatalkan. Coba lagi nanti.' };
  }
  const ok = await io.rpc('topup_order_cancel_manual', { p_invoice: invoice, p_last_dispatch: o.last_dispatch_at ?? null, p_actor: actor });
  if (!ok) return { ok: false, error: 'Status order baru saja berubah. Muat ulang lalu periksa lagi.' };
  await io.discord({ content: `🚫 Order manual **${invoice}** dibatalkan.${o.supplier_id == null ? ' Saldo Vault tidak terpotong.' : ''}` });
  return { ok: true };
}

// ─── Pembayaran masuk ────────────────────────────────────────────────────────

/**
 * Gateway memberi kabar lunas: pastikan pesanan memang ditagih di gateway itu,
 * cek ulang status langsung ke gateway, tandai lunas sekali, lalu kirim ke Sancay
 * (atau beri tahu owner di Discord bila produk memakai supplier luar).
 */
export async function handlePaid(io: IO, invoice: string, gateway: Gateway = 'duitku'): Promise<'paid' | 'ignored' | 'not_paid' | 'wrong_gateway' | 'sandbox'> {
  const [row] = await io.select(`topup_orders?invoice=eq.${invoice}&select=pay_gateway,pay_ref,total`);
  if (!row) return 'ignored';
  if ((row.pay_gateway ?? 'duitku') !== gateway) {
    console.error(`[topup] kabar lunas ${invoice} dari ${gateway}, padahal pesanan ditagih di ${row.pay_gateway}`);
    return 'wrong_gateway';
  }
  const st = gateway === 'midtrans' ? await midtransStatus(io, invoice)
    : gateway === 'doku' ? await dokuSnapStatus(io, invoice, String(row.pay_ref ?? ''), Number(row.total) || 0)
    : gateway === 'ipaymu' ? await ipaymuStatus(io, invoice, row.pay_ref)
    : await duitkuStatus(io, invoice);
  if (!st.paid) return 'not_paid';
  if (gateway !== 'ipaymu' && sandboxGateways(io.env).includes(gateway) && !(await io.sancaySandbox())) {
    console.error(`[topup] ${invoice} lunas di ${gateway} mode uji, diabaikan karena Sancay mode asli`);
    return 'sandbox';
  }
  const o = await io.rpc('topup_order_mark_paid', { p_invoice: invoice, p_amount: st.amount, p_ref: st.reference });
  if (!o) return 'ignored';
  if (o.supplier_id != null) {
    const rb = await rierbuxRobuxOrder(io, o.supplier_id, o.product_id);
    if (rb) {
      await io.discord({ content: `💳 Top up **${invoice}** lunas Rp${rupiah(o.total)} (${o.game_name} ${o.product_name}, akun: ${o.target}). Mengirim otomatis ke RierBux.` });
      await dispatch(io, invoice);
    } else {
      await io.discord({ content: `💳 Top up **${invoice}** lunas Rp${rupiah(o.total)} (${o.game_name} ${o.product_name}, akun: ${o.target}). Pesanan supplier luar, proses di ${io.env.siteUrl}/admin/topup/?q=${invoice}` });
    }
  } else {
    await io.discord({ content: `💳 Top up **${invoice}** lunas Rp${rupiah(o.total)} (${o.game_name} ${o.product_name}). Mengirim ke Sancay.` });
    await dispatch(io, invoice);
  }
  return 'paid';
}

/**
 * Cadangan notifikasi SNAP, iPaymu, dan Midtrans: saat pembeli membuka halaman invoice pesanan
 * SNAP VA, iPaymu, atau Midtrans yang belum lunas, status dicek ulang ke gateway-nya paling sering sekali per 60 detik
 * per pesanan (satu UPDATE kecil lewat topup_order_claim_check). Tanpa polling
 * di server; hanya selama halaman invoice terbuka.
 */
export async function recheckUnpaidSnap(io: IO, o: any, now = Date.now()): Promise<boolean> {
  if (o?.status !== 'unpaid') return false;
  const gateway: Gateway | null = o.pay_gateway === 'doku' && parseSnapRef(o.pay_ref) ? 'doku'
    : o.pay_gateway === 'ipaymu' && ipaymuTrx(o.pay_ref) ? 'ipaymu'
    : o.pay_gateway === 'midtrans' && o.pay_ref ? 'midtrans' : null;
  if (!gateway) return false;
  if (o.last_check_at && now - new Date(o.last_check_at).getTime() < 60_000) return false;
  if (!(await io.rpc('topup_order_claim_check', { p_invoice: o.invoice }))) return false;
  return (await handlePaid(io, o.invoice, gateway)) === 'paid';
}

// ─── Katalog ─────────────────────────────────────────────────────────────────

export async function priceRule(io: IO, slug: string): Promise<PriceRule> {
  const [s] = await io.select('topup_settings?id=eq.1&select=markup_pct,markup_flat,round_to');
  let [g] = await io.select(`topup_games?slug=eq.${encodeURIComponent(slug)}&select=markup_pct,markup_flat,merge_into`);
  // Gabung Pack: anggota memakai markup induknya supaya satu halaman satu aturan harga.
  if (g?.merge_into) [g] = await io.select(`topup_games?slug=eq.${encodeURIComponent(g.merge_into)}&select=markup_pct,markup_flat`);
  return {
    pct: Number(g?.markup_pct ?? s?.markup_pct ?? 0),
    flat: Number(g?.markup_flat ?? s?.markup_flat ?? 0),
    roundTo: Number(s?.round_to ?? 100),
  };
}

/** Lihat nominal satu game Sancay tanpa menyimpannya (satu panggilan relay, dua SELECT markup). */
export async function previewSancayGame(io: IO, slug: string): Promise<{ ok: true; preview: ReturnType<typeof previewGame> } | { ok: false; error: string }> {
  const { status, data } = await io.relay('GET', `/products/${slug}`);
  if (status !== 200 || !data?.game) return { ok: false, error: data?.message ?? data?.error ?? `HTTP ${status}` };
  return { ok: true, preview: previewGame(slug, data, await priceRule(io, slug)) };
}

/** Tarik satu game dari Sancay dan simpan (harga jual dihitung ulang dengan markup terbaru). */
export interface SyncReport { ok: boolean; products?: number; error?: string; name?: string; category?: string | null; new?: number; cost_changed?: number; stock_changed?: number; gone?: number }

export async function syncGame(io: IO, slug: string, pack: string | null = null): Promise<SyncReport> {
  const { status, data } = await io.relay('GET', `/products/${slug}`);
  if (status !== 200 || !data?.game) return { ok: false, error: data?.message ?? data?.error ?? `HTTP ${status}` };
  const rule = await priceRule(io, slug);
  const game = gameRow(data.game);
  game.slug = slug;
  // Pack dari filter pencarian CMS dipakai bila Sancay tidak menyebutkannya.
  if (!game.sancay_pack && pack) game.sancay_pack = pack;
  const rows = productRows(slug, data.products, rule, game.name);
  const r = await io.rpc('topup_sync_apply', { p_game: game, p_products: rows });
  return {
    ok: true, products: r?.products ?? rows.length, name: game.name, category: game.category,
    new: r?.new, cost_changed: r?.cost_changed, stock_changed: r?.stock_changed, gone: r?.gone,
  };
}

/**
 * Batas petunjuk harga Sancay. Isi webhook-nya tidak bisa diverifikasi, jadi selain
 * jeda per game ada jatah seluruh toko: kabar palsu tidak bisa membanjiri relay.
 */
export const HINT = { gameMs: 2 * 60_000, perCall: 20, windowMs: 10 * 60_000, budget: 100 } as const;

/**
 * Kabar price.update, product.new, atau stock.update: sinkron ulang game yang
 * disebut lewat relay. Yang terlewat batas tetap aman karena checkout mengecek
 * harga sendiri (ensureFreshPrice).
 */
export async function priceHint(io: IO, changes: unknown, now = Date.now()): Promise<{ synced: number; failed: number; skipped: number }> {
  const slugs = [...new Set((Array.isArray(changes) ? changes : []).map((c: any) => String(c?.game_slug ?? '')).filter((x) => /^[a-z0-9-]{1,100}$/.test(x)))].slice(0, 100);
  const out = { synced: 0, failed: 0, skipped: 0 };
  if (!slugs.length) return out;
  // Game aktif dan anggota Gabung Pack (induknya yang menentukan tampil atau tidak), yang paling lama dulu.
  const games = await io.select(`topup_games?or=(active.eq.true,merge_into.not.is.null)&slug=in.(${slugs.join(',')})&select=slug,synced_at&order=synced_at.asc.nullsfirst`);
  const due = games.filter((g) => now - (Date.parse(g.synced_at ?? '') || 0) >= HINT.gameMs);
  if (!due.length) return { ...out, skipped: games.length };
  const since = new Date(now - HINT.windowMs).toISOString();
  const recent = await io.select(`topup_games?synced_at=gte.${since}&select=slug&limit=${HINT.budget}`);
  const todo = due.slice(0, Math.max(0, Math.min(HINT.perCall, HINT.budget - recent.length)));
  for (const g of todo) {
    const r = await syncGame(io, g.slug);
    if (r.ok) out.synced += 1; else out.failed += 1;
  }
  out.skipped = games.length - todo.length;
  return out;
}

// ─── Notifikasi (sekali per pesanan final) ───────────────────────────────────

export async function notify(io: IO, o: any): Promise<void> {
  if (!o?.invoice || !(await io.rpc('topup_order_claim_notify', { p_invoice: o.invoice }))) return;
  const ok = o.status === 'success';
  // Dibayar penuh dengan saldo lalu gagal: saldo sudah kembali otomatis.
  const backToCredit = o.status === 'refunded' && o.refund_choice === 'credit';
  await io.discord({
    content: ok
      ? `✅ Top up **${o.invoice}** berhasil: ${o.game_name} ${o.product_name}, Rp${rupiah(o.total)}.`
      : backToCredit
        ? `↩️ Top up **${o.invoice}** gagal, saldo Rp${rupiah(o.credit_used)} sudah dikembalikan otomatis. Kode: ${o.error_code ?? 'tidak ada'}.`
        : o.manual ? `❌ Order manual **${o.invoice}** GAGAL (diterima Rp${rupiah(o.total)}). Kembalikan dana pembeli lalu tandai di /admin/topup. Kode: ${o.error_code ?? 'tidak ada'}.`
        : `❌ Top up **${o.invoice}** GAGAL setelah dibayar (Rp${rupiah(o.total)}). Menunggu pembeli memilih saldo atau transfer. Kode: ${o.error_code ?? 'tidak ada'}.`,
  });
  if (o.contact_email) {
    const sent = await io.email(o.contact_email, finalMail(o, io.env.siteUrl, DEFAULT_FAIL), finalMailKey(o.invoice));
    if (!sent) await io.discord({ content: `📭 Email hasil top up **${o.invoice}** gagal dikirim ke pembeli. Hasil pesanan tidak berubah.` });
  }
}
