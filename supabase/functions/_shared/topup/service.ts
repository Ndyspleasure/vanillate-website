// ════════════════════════════════════════════════════════════════════════════
//  Top Up Vanillate: lapisan layanan (docs/TOPUP.md §4).
//  Semua I/O lewat objek `io` (database lewat RPC service_role, relay VPS,
//  Duitku, notifikasi) supaya alur bisa diuji di Node dengan io palsu
//  (tests/topup-service.test.ts). Edge Function hanya merakit io dari env.
// ════════════════════════════════════════════════════════════════════════════

import {
  duitkuBase, duitkuDatetime, duitkuInquirySignature, duitkuMethodMinimum, duitkuMethodsSignature, duitkuStatusSignature,
  fromSancayState, gameRow, productRows, relayHeaders, retryableSancayError, rupiah, type PriceRule,
} from './logic.ts';

export interface TopupEnv {
  supabaseUrl: string;
  serviceKey: string;
  relayUrl: string;
  relaySecret: string;
  duitkuMerchant: string;
  duitkuKey: string;
  duitkuSandbox: boolean;
  siteUrl: string;
  callbackUrl: string;
  discordWebhook: string;
  resendKey: string;
  mailFrom: string;
}

export interface RelayResult { status: number; data: any }

export interface IO {
  rpc(name: string, args: Record<string, unknown>): Promise<any>;
  select(pathAndQuery: string): Promise<any[]>;
  relay(method: 'GET' | 'POST', path: string, body?: unknown): Promise<RelayResult>;
  duitku(path: string, body: Record<string, unknown>): Promise<any>;
  discord(payload: Record<string, unknown>): Promise<void>;
  email(to: string, subject: string, html: string): Promise<void>;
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
    async relay(method, path, body) {
      if (!env.relayUrl || !env.relaySecret) return { status: 503, data: { error: 'relay_not_configured' } };
      const full = `/v1${path}`;
      const raw = body === undefined ? '' : JSON.stringify(body);
      const headers = { ...(await relayHeaders(env.relaySecret, method, full, raw)), ...(raw ? JSON_HEADERS : {}) };
      try {
        const res = await fetchImpl(env.relayUrl.replace(/\/+$/, '') + full, {
          method, headers, body: raw || undefined, signal: AbortSignal.timeout(path === '/order' ? 30_000 : 15_000),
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
    async discord(payload) {
      if (!env.discordWebhook) return;
      await fetchImpl(env.discordWebhook, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }).catch(() => {});
    },
    async email(to, subject, html) {
      if (!env.resendKey || !env.mailFrom) return;
      await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { ...JSON_HEADERS, Authorization: `Bearer ${env.resendKey}` },
        body: JSON.stringify({ from: env.mailFrom, to: [to], subject, html }),
      }).catch(() => {});
    },
  };
}

// ─── Duitku ──────────────────────────────────────────────────────────────────

export interface PayMethod { code: string; name: string; image: string | null; fee: number; min: number }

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

export async function checkout(io: IO, a: CheckoutArgs): Promise<CheckoutResult> {
  const created = await io.rpc('topup_order_create', {
    p: {
      invoice: a.invoice, lookup_key: a.lookupKey, user_id: a.userId, product_id: a.input.product_id,
      target: a.input.target, zone: a.input.zone, nickname: a.input.nickname, email: a.input.email,
      wa: a.input.wa, method: a.input.method || null, voucher: a.input.voucher,
      use_credit: Boolean(a.input.use_credit && a.creditEmail), credit_email: a.creditEmail ?? null,
      ...(a.input.expect_price ? { expect_price: a.input.expect_price } : {}),
    },
  });
  if (!created?.ok) return { ok: false, error: created?.error ?? 'Pesanan tidak bisa dibuat.' };

  // Saldo menutup seluruh harga: pesanan langsung lunas, tanpa tagihan pembayaran.
  if (created.paid) {
    await io.discord({ content: `💜 Top up **${a.invoice}** dibayar penuh dengan saldo Rp${rupiah(created.credit_used)} (${created.game_name} ${created.product_name}). Mengirim ke Sancay.` });
    await dispatch(io, a.invoice);
    return { ok: true, invoice: a.invoice, key: a.lookupKey, total: 0, payUrl: null };
  }

  const fail = async (why: string, note: string) => {
    await io.rpc('topup_order_cancel', { p_invoice: a.invoice, p_status: 'failed', p_public: why, p_note: note });
    return { ok: false as const, error: why };
  };

  const subtotal: number = created.subtotal;
  let method: PayMethod | undefined;
  try {
    method = (await paymentMethods(io, subtotal)).find((m) => m.code === a.input.method);
  } catch (err) {
    return fail('Layanan pembayaran sedang bermasalah. Coba lagi beberapa saat.', String(err));
  }
  if (!method) return fail('Metode pembayaran ini tidak tersedia untuk nominal tersebut.', 'method_unavailable');

  // fee = biaya Duitku yang sebenarnya (untuk laporan laba); hanya ditambahkan ke
  // total bila pembeli yang menanggung.
  const fee = method.fee;
  const total = subtotal + (created.fee_by_buyer ? fee : 0);
  if (method.min && total < method.min) {
    return fail(`Metode pembayaran ini minimal Rp${rupiah(method.min)}. Pilih nominal yang lebih besar atau metode lain.`, 'below_method_min');
  }
  const { duitkuMerchant: mc, duitkuKey: key } = io.env;
  let inq: any;
  try {
    inq = await io.duitku('/v2/inquiry', {
      merchantCode: mc,
      paymentAmount: total,
      paymentMethod: method.code,
      merchantOrderId: a.invoice,
      productDetails: `${created.game_name} ${created.product_name}`.slice(0, 250),
      email: a.input.email ?? 'topup@vanillate.id',
      phoneNumber: a.input.wa ?? '',
      customerVaName: 'Vanillate Top Up',
      callbackUrl: io.env.callbackUrl,
      returnUrl: `${io.env.siteUrl}/topup/invoice/?id=${a.invoice}&k=${a.lookupKey}`,
      expiryPeriod: created.expiry_min,
      signature: await duitkuInquirySignature(mc, a.invoice, total, key),
    });
  } catch (err) {
    return fail(inquiryErrorMessage(String(err)), String(err));
  }
  if (inq?.statusCode !== '00' || !inq?.reference) {
    const why = String(inq?.statusMessage ?? 'inquiry_failed');
    return fail(inquiryErrorMessage(why), why);
  }
  await io.rpc('topup_order_set_payment', {
    p_invoice: a.invoice, p_fee: fee, p_total: total, p_pay_name: method.name, p_ref: String(inq.reference),
    p_url: typeof inq.paymentUrl === 'string' ? inq.paymentUrl : null,
    p_code: inq.vaNumber ? String(inq.vaNumber) : null,
    p_qr: inq.qrString ? String(inq.qrString) : null,
  });
  return { ok: true, invoice: a.invoice, key: a.lookupKey, total, payUrl: typeof inq.paymentUrl === 'string' ? inq.paymentUrl : null };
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
 * Kirim pesanan yang sudah lunas ke Sancay lewat relay. Aman dipanggil berulang:
 * dikunci 30 detik per pesanan di database, dan ref_id = invoice idempoten di Sancay.
 */
export async function dispatch(io: IO, invoice: string): Promise<any> {
  const o = await io.rpc('topup_order_claim_dispatch', { p_invoice: invoice });
  if (!o) return null;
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

/** Cek status pesanan di Sancay (maks. sekali per 30 detik per pesanan). */
export async function refresh(io: IO, invoice: string): Promise<any> {
  if (!(await io.rpc('topup_order_claim_check', { p_invoice: invoice }))) return null;
  const { status, data } = await io.relay('GET', `/order/${invoice}`);
  if (status === 404) return dispatch(io, invoice); // belum sampai ke Sancay: kirim (idempoten)
  if (status !== 200 || !data || data.status === false) return null;
  const st = fromSancayState(data.state);
  return apply(io, invoice, st, data, st === 'failed' ? `Gagal di Sancay: ${data.error_code ?? ''} ${data.message ?? ''}` : null);
}

/** Langkah lanjut sesuai status: kirim yang lunas, cek yang diproses. Dipanggil malas dari halaman invoice. */
export async function advance(io: IO, o: any): Promise<void> {
  if (o.status === 'paid') await dispatch(io, o.invoice);
  else if (o.status === 'processing') await refresh(io, o.invoice);
}

// ─── Pembayaran masuk ────────────────────────────────────────────────────────

/** Duitku memberi kabar lunas: cek ulang ke Duitku, tandai lunas sekali, lalu kirim ke Sancay. */
export async function handlePaid(io: IO, invoice: string): Promise<'paid' | 'ignored' | 'not_paid'> {
  const st = await duitkuStatus(io, invoice);
  if (!st.paid) return 'not_paid';
  const o = await io.rpc('topup_order_mark_paid', { p_invoice: invoice, p_amount: st.amount, p_ref: st.reference });
  if (!o) return 'ignored';
  await io.discord({ content: `💳 Top up **${invoice}** lunas Rp${rupiah(o.total)} (${o.game_name} ${o.product_name}). Mengirim ke Sancay.` });
  await dispatch(io, invoice);
  return 'paid';
}

// ─── Katalog ─────────────────────────────────────────────────────────────────

export async function priceRule(io: IO, slug: string): Promise<PriceRule> {
  const [s] = await io.select('topup_settings?id=eq.1&select=markup_pct,markup_flat,round_to');
  const [g] = await io.select(`topup_games?slug=eq.${encodeURIComponent(slug)}&select=markup_pct,markup_flat`);
  return {
    pct: Number(g?.markup_pct ?? s?.markup_pct ?? 0),
    flat: Number(g?.markup_flat ?? s?.markup_flat ?? 0),
    roundTo: Number(s?.round_to ?? 100),
  };
}

/** Tarik satu game dari Sancay dan simpan (harga jual dihitung ulang dengan markup terbaru). */
export async function syncGame(io: IO, slug: string, pack: string | null = null): Promise<{ ok: boolean; products?: number; error?: string }> {
  const { status, data } = await io.relay('GET', `/products/${slug}`);
  if (status !== 200 || !data?.game) return { ok: false, error: data?.message ?? data?.error ?? `HTTP ${status}` };
  const rule = await priceRule(io, slug);
  const game = gameRow(data.game);
  game.slug = slug;
  // Pack dari filter pencarian CMS dipakai bila Sancay tidak menyebutkannya.
  if (!game.sancay_pack && pack) game.sancay_pack = pack;
  const rows = productRows(slug, data.products, rule);
  const r = await io.rpc('topup_sync_apply', { p_game: game, p_products: rows });
  return { ok: true, products: r?.products ?? rows.length };
}

// ─── Notifikasi (sekali per pesanan final) ───────────────────────────────────

export async function notify(io: IO, o: any): Promise<void> {
  if (!o?.invoice || !(await io.rpc('topup_order_claim_notify', { p_invoice: o.invoice }))) return;
  const ok = o.status === 'success';
  // Dibayar penuh dengan saldo lalu gagal: saldo sudah kembali otomatis.
  const backToCredit = o.status === 'refunded' && o.refund_choice === 'credit';
  const link = `${io.env.siteUrl}/topup/invoice/?id=${o.invoice}&k=${o.lookup_key ?? ''}`;
  await io.discord({
    content: ok
      ? `✅ Top up **${o.invoice}** berhasil: ${o.game_name} ${o.product_name}, Rp${rupiah(o.total)}.`
      : backToCredit
        ? `↩️ Top up **${o.invoice}** gagal, saldo Rp${rupiah(o.credit_used)} sudah dikembalikan otomatis. Kode: ${o.error_code ?? 'tidak ada'}.`
        : `❌ Top up **${o.invoice}** GAGAL setelah dibayar (Rp${rupiah(o.total)}). Menunggu pembeli memilih saldo atau transfer. Kode: ${o.error_code ?? 'tidak ada'}.`,
  });
  if (o.contact_email) {
    const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const html = ok
      ? `<p>Top up kamu berhasil.</p><p><b>${esc(o.game_name)}</b> ${esc(o.product_name)}<br>ID: ${esc(o.target)}${o.zone ? ` (${esc(o.zone)})` : ''}<br>Invoice: ${esc(o.invoice)}${o.sn ? `<br>SN: ${esc(o.sn)}` : ''}</p><p>Lihat pesanan: <a href="${esc(link)}">${esc(link)}</a></p><p>Terima kasih sudah top up di Vanillate.</p>`
      : backToCredit
        ? `<p>Maaf, top up dengan invoice ${esc(o.invoice)} gagal diproses.</p><p>Saldo Rp${rupiah(o.credit_used)} yang kamu pakai sudah dikembalikan dan bisa dipakai lagi.</p><p>Lihat pesanan: <a href="${esc(link)}">${esc(link)}</a></p>`
        : `<p>Maaf, top up dengan invoice ${esc(o.invoice)} gagal diproses.</p><p>${esc(o.public_message ?? DEFAULT_FAIL)}</p><p>Buka halaman pesanan untuk memilih pengembalian dana: <b>jadikan saldo</b> (langsung bisa dipakai belanja lagi) atau <b>transfer</b> ke rekening atau e-wallet.</p><p><a href="${esc(link)}">${esc(link)}</a></p>`;
    await io.email(o.contact_email, ok ? `Top up berhasil (${o.invoice})` : `Top up gagal (${o.invoice})`, html);
  }
}
