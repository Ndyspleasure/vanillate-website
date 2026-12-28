// ════════════════════════════════════════════════════════════════════════════
//  Edge Function: topup — API publik toko top up (vanillate.id/topup).
//  verify_jwt aktif (anon key atau JWT pembeli). Acuan: docs/TOPUP.md §4.
//
//  Aksi (body JSON { action, ... }):
//    methods   { amount }                       → metode bayar (satu per metode, gateway termurah) + biaya
//              Duitku, Midtrans, DOKU, dan iPaymu: docs/TOPUP-PEMBAYARAN.md
//    nickname  { game, target, zone? }          → cek nama akun lewat relay VPS
//    voucher   { code, product_id }             → pratinjau potongan + detail voucher (info)
//    checkout  { product_id, target, zone, email, wa, method, voucher, nickname, use_credit }
//                                               → { invoice, key, pay_url }
//              use_credit butuh login Google: saldo milik email akun (docs/TOPUP-SALDO.md)
//    refund    { invoice, key, choice: 'credit' | 'transfer' }
//                                               → pilihan pengembalian dana pesanan gagal
//    status    { invoice, key }                 → status publik (+ langkah lanjut malas)
//    find      { invoice, contact }             → { key } bila email/WA cocok
//  Tidak ada API key Sancay di sini; semua panggilan Sancay lewat relay VPS.
// ════════════════════════════════════════════════════════════════════════════

import { CORS, json, rateLimited, readEnv, userFromRequest } from '../_shared/topup/env.ts';
import { cleanTarget } from '../_shared/topup/account-id.ts';
import { INVOICE_RE, newInvoice, newLookupKey, normalizeWa, parseCheckout, publicOrder, safeEqual, voucherDiscount, voucherInfo } from '../_shared/topup/logic.ts';
import { advance, anyGateway, checkout, recheckUnpaidSnap, createIO, duitkuEnabled, loadRoutes, paymentMethods, resolvePayment, type PayMethod } from '../_shared/topup/service.ts';
import type { PayRoute } from '../_shared/topup/logic.ts';

const env = readEnv();
const io = createIO(env);
const reply = (status: number, body: unknown) => json(status, body, CORS);

// Biaya per metode jarang berubah: daftar Duitku di-cache 5 menit per nominal,
// rute CMS dan setelan biaya 60 detik. Tanpa polling; hanya saat pembeli membuka.
let duitkuCache: { at: number; amount: number; data: PayMethod[] } | null = null;
let routeCache: { at: number; routes: PayRoute[]; feeByBuyer: boolean } | null = null;

async function routesNow() {
  if (routeCache && Date.now() - routeCache.at < 60_000) return routeCache;
  const [routes, [s]] = await Promise.all([loadRoutes(io), io.select('topup_settings?id=eq.1&select=fee_by_buyer')]);
  routeCache = { at: Date.now(), routes, feeByBuyer: s?.fee_by_buyer !== false };
  return routeCache;
}

async function loadOrder(invoice: string) {
  const rows = await io.select(`topup_orders?invoice=eq.${invoice}&select=*`);
  return rows[0] ?? null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!env.serviceKey || !anyGateway(env)) return reply(503, { error: 'Toko top up belum dikonfigurasi.' });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'BAD_JSON' });
  }
  const action = String(body.action ?? '');

  try {
    if (action === 'methods') {
      const amount = Math.round(Number(body.amount));
      if (!Number.isInteger(amount) || amount < 1000 || amount > 10_000_000) return reply(400, { error: 'Nominal tidak valid.' });
      const { routes, feeByBuyer } = await routesNow();
      let dk: PayMethod[] | undefined;
      if (duitkuEnabled(env)) {
        if (duitkuCache && duitkuCache.amount === amount && Date.now() - duitkuCache.at < 300_000) dk = duitkuCache.data;
        else {
          try {
            dk = await paymentMethods(io, amount);
            duitkuCache = { at: Date.now(), amount, data: dk };
          } catch (err) {
            console.error('[topup] getpaymentmethod:', String(err).slice(0, 200));
            dk = undefined; // resolvePayment mencoba sekali lagi, lalu jalan dengan gateway lain
          }
        }
      }
      const resolved = await resolvePayment(io, amount, feeByBuyer, routes, dk);
      return reply(200, { methods: resolved.map((r) => r.option) });
    }

    if (action === 'nickname') {
      if (rateLimited(req, 'nick', 12)) return reply(429, { error: 'Terlalu sering. Tunggu sebentar.' });
      const slug = String(body.game ?? '');
      const target = cleanTarget(body.target);
      const zone = String(body.zone ?? '').trim();
      if (!/^[a-z0-9-]{1,100}$/.test(slug) || !target || (zone && !/^[\w.-]{1,32}$/.test(zone))) {
        return reply(400, { error: 'Data akun tidak valid.' });
      }
      // Gabung Pack: kode cek nama dari induk, atau dari anggota bila induk tidak punya.
      const root = (await io.rpc('topup_root', { p_slug: slug })) || slug;
      const fam = await io.select(`topup_games?or=(slug.eq.${encodeURIComponent(root)},merge_into.eq.${encodeURIComponent(root)})&select=slug,active,nickname_code`);
      const top = fam.find((x: any) => x.slug === root);
      const g = top?.active ? (top.nickname_code ? top : fam.find((x: any) => x.nickname_code)) : null;
      if (!g?.nickname_code) return reply(200, { supported: false });
      const q = new URLSearchParams({ game: g.nickname_code, target });
      if (zone) q.set('zone', zone);
      const { status, data } = await io.relay('GET', `/nickname?${q}`);
      if (status !== 200) return reply(200, { supported: true, found: false, message: 'Cek nama akun sedang tidak tersedia. Kamu tetap bisa lanjut.' });
      return reply(200, { supported: true, found: Boolean(data?.found), nickname: data?.found ? String(data.nickname ?? '').slice(0, 64) : null, message: data?.found ? null : 'Akun tidak ditemukan. Periksa ID dan server.' });
    }

    if (action === 'voucher') {
      if (rateLimited(req, 'voucher', 15)) return reply(429, { error: 'Terlalu sering. Tunggu sebentar.' });
      const code = String(body.code ?? '').trim().toUpperCase();
      const pid = Number(body.product_id);
      if (!/^[A-Z0-9]{3,24}$/.test(code) || !Number.isInteger(pid)) return reply(400, { error: 'Kode voucher tidak valid.' });
      const [v] = await io.select(`topup_vouchers?code=eq.${code}&select=*`);
      const [p] = await io.select(`topup_products?id=eq.${pid}&select=game_slug,cost`);
      if (!p) return reply(400, { error: 'Nominal tidak ditemukan.' });
      // Gabung Pack: voucher game berlaku untuk game induk (sama dengan checkout).
      p.game_slug = (await io.rpc('topup_root', { p_slug: p.game_slug })) || p.game_slug;
      // Harga sekarang dari database (ikut flash sale), sama dengan yang dipakai checkout.
      const price = Number(await io.rpc('topup_price_now', { p_product: pid })) || p.cost;
      const r = voucherDiscount(v ?? null, price, p.cost, p.game_slug);
      // Detail hanya untuk voucher aktif yang ada (juga saat tidak cocok, supaya
      // pembeli tahu syaratnya). Kode yang tidak ada atau mati: tanpa detail.
      let info = null;
      if (v?.active) {
        const [g] = v.game_slug ? await io.select(`topup_games?slug=eq.${encodeURIComponent(v.game_slug)}&select=name`) : [];
        info = voucherInfo(v, g?.name ?? null);
      }
      // Penolakan memakai `reason`, bukan `error`: klien browser membuang badan
      // respons yang berisi `error`, padahal `info` justru dibutuhkan di sini.
      return reply(200, r.ok ? { ok: true, discount: r.discount, info } : { ok: false, reason: r.reason, info });
    }

    if (action === 'checkout') {
      if (rateLimited(req, 'checkout', 6)) return reply(429, { error: 'Terlalu banyak pesanan dalam waktu singkat. Tunggu sebentar.' });
      const parsed = parseCheckout(body);
      if (!parsed.ok) return reply(400, { error: parsed.error });
      const user = await userFromRequest(req, env);
      if (parsed.input.use_credit && !user?.email) return reply(401, { error: 'Masuk dengan Google untuk memakai saldo.' });
      const r = await checkout(io, {
        invoice: newInvoice(), lookupKey: newLookupKey(), userId: user?.id ?? null,
        creditEmail: parsed.input.use_credit ? user!.email : null, input: parsed.input,
      });
      return reply(r.ok ? 200 : 400, r.ok ? { invoice: r.invoice, key: r.key, total: r.total, pay_url: r.payUrl } : { error: r.error });
    }

    if (action === 'status') {
      const invoice = String(body.invoice ?? '');
      const key = String(body.key ?? '');
      if (!INVOICE_RE.test(invoice) || !key) return reply(400, { error: 'Invoice tidak valid.' });
      let o = await loadOrder(invoice);
      if (!o || !safeEqual(o.lookup_key, key)) return reply(404, { error: 'Pesanan tidak ditemukan.' });
      if (o.status === 'paid' || o.status === 'processing') {
        await advance(io, o);
        o = (await loadOrder(invoice)) ?? o;
      } else if (o.status === 'unpaid' && o.pay_expires_at && new Date(o.pay_expires_at).getTime() < Date.now() - 15 * 60_000) {
        await io.rpc('topup_expire_unpaid', {});
        o = (await loadOrder(invoice)) ?? o;
      } else if (await recheckUnpaidSnap(io, o)) {
        // VA SNAP, iPaymu, atau Midtrans terbayar tetapi notifikasinya belum sampai.
        o = (await loadOrder(invoice)) ?? o;
      }
      return reply(200, { order: publicOrder(o) });
    }

    if (action === 'refund') {
      if (rateLimited(req, 'refund', 6)) return reply(429, { error: 'Terlalu sering. Tunggu sebentar.' });
      const invoice = String(body.invoice ?? '');
      const key = String(body.key ?? '');
      const choice = String(body.choice ?? '');
      if (!INVOICE_RE.test(invoice) || !key || (choice !== 'credit' && choice !== 'transfer')) return reply(400, { error: 'Permintaan tidak valid.' });
      const o = await loadOrder(invoice);
      if (!o || !safeEqual(o.lookup_key, key)) return reply(404, { error: 'Pesanan tidak ditemukan.' });
      const r = choice === 'credit'
        ? await io.rpc('topup_order_refund_credit', { p_invoice: invoice, p_actor: null, p_note: null })
        : await io.rpc('topup_order_choose_transfer', { p_invoice: invoice });
      if (!r?.ok) return reply(400, { error: r?.error ?? 'Pilihan tidak bisa disimpan.' });
      await io.discord({ content: choice === 'credit'
        ? `💜 Pembeli menjadikan **${invoice}** saldo Rp${Number(r.amount ?? 0).toLocaleString('id-ID')}.`
        : `🏦 Pembeli memilih refund transfer untuk **${invoice}**. Tunggu data rekening lewat bantuan.` });
      const after = await loadOrder(invoice);
      return reply(200, { order: publicOrder(after ?? o) });
    }

    if (action === 'find') {
      if (rateLimited(req, 'find', 8)) return reply(429, { error: 'Terlalu sering. Tunggu sebentar.' });
      const invoice = String(body.invoice ?? '').trim().toUpperCase();
      const contact = String(body.contact ?? '').trim().toLowerCase();
      if (!INVOICE_RE.test(invoice) || !contact) return reply(400, { error: 'Isi nomor invoice dan email atau WhatsApp.' });
      const o = await loadOrder(invoice);
      const wa = normalizeWa(contact);
      const match = o && ((o.contact_email && o.contact_email === contact) || (wa && o.contact_wa === wa));
      if (!match) return reply(404, { error: 'Pesanan tidak ditemukan. Periksa invoice dan kontak yang kamu isi saat membeli.' });
      return reply(200, { invoice, key: o.lookup_key });
    }

    return reply(400, { error: 'UNKNOWN_ACTION' });
  } catch (err) {
    console.error(`[topup] ${action}:`, String(err).slice(0, 300));
    return reply(500, { error: 'Terjadi kesalahan. Coba lagi beberapa saat.' });
  }
});
