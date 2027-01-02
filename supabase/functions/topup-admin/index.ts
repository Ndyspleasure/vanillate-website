// ════════════════════════════════════════════════════════════════════════════
//  Edge Function: topup-admin — aksi admin CMS untuk Top Up Vanillate yang
//  butuh Sancay (lewat relay VPS) atau mengubah status pesanan.
//  verify_jwt aktif; peran dicek ulang dari admin_users. Acuan: docs/TOPUP.md §5.
//
//  viewer : balance, usage, events, check, pay_preview (biaya Duitku, Midtrans, DOKU, iPaymu per metode)
//  editor : sancay_search, preview_game (lihat nominal tanpa menyimpan), nickname_games, add_game, sync, retry
//  owner  : refund (tandai sudah ditransfer), refund_credit (jadikan saldo pembeli)
//           manual_create (order tanpa payment gateway), manual_cancel (belum masuk ke Sancay)
//  Pengaturan, katalog (aktif, markup, override harga), dan voucher diubah
//  langsung dari halaman CMS lewat RLS (editor), bukan lewat fungsi ini.
// ════════════════════════════════════════════════════════════════════════════

import { CORS, json, readEnv } from '../_shared/topup/env.ts';
import { INVOICE_RE, dokuReady, ipaymuReady, midtransReady, newInvoice, newLookupKey, parseManual, packOf, pickCandidate, routeCandidates, sameCategory, sancaySearchPath, searchGames, searchOptions } from '../_shared/topup/logic.ts';
import { advance, cancelManual, createIO, dispatch, fulfillSupplierOrder, gatewaysAllowed, loadRoutes, manualOrder, parseVaultBalance, paymentMethods, previewSancayGame, refresh, rierbuxRobuxOrder, syncGame } from '../_shared/topup/service.ts';

const env = readEnv();
const io = createIO(env);
const reply = (status: number, body: unknown) => json(status, body, CORS);
const RANK: Record<string, number> = { viewer: 1, admin: 2, owner: 3 };
const NEED: Record<string, number> = {
  balance: 1, usage: 1, events: 1, check: 1, pay_preview: 1,
  sancay_search: 2, preview_game: 2, nickname_games: 2, add_game: 2, sync: 2, retry: 2,
  refund: 3, refund_credit: 3, manual_create: 3, manual_cancel: 3, fulfill_supplier: 3,
};

async function caller(req: Request): Promise<{ id: string; role: string; name: string } | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const res = await fetch(`${env.supabaseUrl}/auth/v1/user`, { headers: { apikey: env.serviceKey, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  if (typeof u?.id !== 'string') return null;
  const [a] = await io.select(`admin_users?id=eq.${u.id}&select=role,username,display_name`);
  return a?.role ? { id: u.id, role: a.role, name: String(a.display_name || a.username || 'owner') } : null;
}

function invoiceOf(body: Record<string, unknown>): string | null {
  const v = String(body.invoice ?? '').trim().toUpperCase();
  return INVOICE_RE.test(v) ? v : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!env.serviceKey) return reply(503, { error: 'NOT_CONFIGURED' });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'BAD_JSON' });
  }
  const action = String(body.action ?? '');
  if (!NEED[action]) return reply(400, { error: 'UNKNOWN_ACTION' });
  const me = await caller(req);
  if (!me) return reply(401, { error: 'Khusus admin CMS.' });
  if ((RANK[me.role] ?? 0) < NEED[action]) return reply(403, { error: 'Peran kamu tidak boleh menjalankan aksi ini.' });

  try {
    switch (action) {
      case 'balance':
      case 'usage': {
        const r = await io.relay('GET', `/${action}`);
        // Membuka /admin/topup sekaligus menyegarkan saldo Vault yang dipakai katalog
        // (nominal yang tertutup karena saldo kurang terbuka lagi setelah saldo diisi).
        const bal = action === 'balance' && r.status === 200 ? parseVaultBalance(r.data) : null;
        if (bal !== null) await io.rpc('topup_vault_balance_set', { p_balance: bal }).catch(() => {});
        return reply(r.status === 200 ? 200 : 502, r.status === 200 ? r.data : { error: r.data?.message ?? r.data?.error ?? `Relay ${r.status}` });
      }
      case 'pay_preview': {
        // Perbandingan biaya per metode untuk satu nominal (halaman Pembayaran CMS).
        // Satu panggilan getpaymentmethod per klik, tanpa polling. Biaya Duitku langsung
        // dari Duitku; Midtrans, DOKU, dan iPaymu dari tarif yang diisi admin.
        const amount = Math.round(Number(body.amount));
        if (!Number.isInteger(amount) || amount < 1000 || amount > 10_000_000) return reply(400, { error: 'Nominal tidak valid (Rp1.000 sampai Rp10.000.000).' });
        const [routes, [s]] = await Promise.all([loadRoutes(io), io.select('topup_settings?id=eq.1&select=fee_by_buyer')]);
        const { on: enabled, blocked } = await gatewaysAllowed(io);
        const feeByBuyer = s?.fee_by_buyer !== false;
        let dk: Awaited<ReturnType<typeof paymentMethods>> = [];
        let duitkuError: string | null = null;
        if (enabled.duitku) {
          try {
            dk = await paymentMethods(io, amount);
          } catch (err) {
            duitkuError = String(err).slice(0, 200);
          }
        }
        const mapped = new Set(routes.flatMap((r) => r.duitku_codes ?? []));
        const rows = routes.map((r) => {
          const cands = routeCandidates(r, dk, amount, { ...enabled, duitku: enabled.duitku && !duitkuError });
          const pick = pickCandidate(r, cands, amount, feeByBuyer);
          const auto = pickCandidate({ ...r, mode: 'auto' }, cands, amount, feeByBuyer);
          const d = cands.find((c) => c.gateway === 'duitku');
          const m = cands.find((c) => c.gateway === 'midtrans');
          const k = cands.find((c) => c.gateway === 'doku');
          const i = cands.find((c) => c.gateway === 'ipaymu');
          return {
            code: r.code,
            duitku: d ? { code: d.gatewayCode, fee: d.fee, min: d.min } : null,
            midtrans: m ? { code: m.gatewayCode, fee: m.fee, min: m.min } : null,
            midtrans_ready: midtransReady(r),
            doku: k ? { code: k.gatewayCode, fee: k.fee, min: k.min } : null,
            doku_ready: dokuReady(r),
            ipaymu: i ? { code: i.gatewayCode, fee: i.fee, min: i.min } : null,
            ipaymu_ready: ipaymuReady(r),
            chosen: pick?.gateway ?? null,
            cheapest: auto?.gateway ?? null,
          };
        });
        const unmapped = dk.filter((x) => !mapped.has(x.code)).map((x) => ({ code: x.code, name: x.name, fee: x.fee }));
        return reply(200, { amount, fee_by_buyer: feeByBuyer, enabled, sandbox_blocked: blocked, snap: Boolean(env.dokuPrivateKey && enabled.doku), duitku_error: duitkuError, rows, unmapped });
      }
      case 'nickname_games': {
        const r = await io.relay('GET', '/nickname/games');
        return reply(r.status === 200 ? 200 : 502, r.status === 200 ? { items: r.data?.items ?? [] } : { error: r.data?.error ?? `Relay ${r.status}` });
      }
      case 'sancay_search': {
        // Kategori dikirim ke Sancay. Bila Sancay tidak mengenali nilainya (hasil
        // kosong), satu permintaan ulang tanpa kategori lalu disaring di sini;
        // `category_local` memberi tahu CMS supaya halaman berikutnya langsung
        // memakai cara itu (tanpa permintaan ganda).
        const o = searchOptions(body);
        const fail = (r: any) => reply(502, { error: r.data?.message ?? r.data?.error ?? `Relay ${r.status}` });
        let local = Boolean(o.category && o.localCategory);
        let r = await io.relay('GET', sancaySearchPath(o));
        if (r.status !== 200) return fail(r);
        let games = searchGames(r.data, o.pack);
        if (o.category && !local && games.length === 0) {
          const again = await io.relay('GET', sancaySearchPath(o, false));
          if (again.status === 200) { r = again; games = searchGames(r.data, o.pack); local = true; }
        }
        if (local) games = games.filter((g: any) => sameCategory(g.category, o.category));
        return reply(200, { games, page: r.data?.page ?? o.page, last_page: r.data?.last_page ?? 1, category_local: local });
      }
      case 'preview_game': {
        // Lihat nominal game Sancay sebelum ditambahkan ke toko. Tidak menulis apa pun.
        const slug = String(body.slug ?? '').trim();
        if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return reply(400, { error: 'Slug game tidak valid.' });
        const r = await previewSancayGame(io, slug);
        return r.ok ? reply(200, r.preview) : reply(502, { error: r.error });
      }
      case 'add_game':
      case 'sync': {
        const slug = String(body.slug ?? '').trim();
        if (slug) {
          if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return reply(400, { error: 'Slug game tidak valid.' });
          if (action === 'sync') {
            const [g] = await io.select(`topup_games?slug=eq.${encodeURIComponent(slug)}&select=supplier_id`);
            if (g?.supplier_id != null) {
              const updated = await io.rpc('topup_reprice', { p_slug: slug });
              await io.rpc('topup_refresh_price', { p_root: slug });
              return reply(200, { ok: true, products: Number(updated) || 0, repriced: true });
            }
          }
          const r = await syncGame(io, slug, action === 'add_game' ? packOf(body.pack) : null);
          return reply(r.ok ? 200 : 502, r);
        }
        // Sinkron semua game lewat antrean (tugas sync_all), bukan dari sini.
        return reply(400, { error: action === 'add_game' ? 'Pilih game.' : 'Muat ulang halaman, lalu klik Sinkron semua lagi.' });
      }
      case 'check':
      case 'retry': {
        const inv = invoiceOf(body);
        if (!inv) return reply(400, { error: 'Invoice tidak valid.' });
        const [o] = await io.select(`topup_orders?invoice=eq.${inv}&select=invoice,status,supplier_id,product_id`);
        if (!o) return reply(404, { error: 'Pesanan tidak ditemukan.' });
        if (o.supplier_id != null && !(await rierbuxRobuxOrder(io, o.supplier_id, o.product_id))) {
          return reply(400, { error: 'Pesanan ini memakai supplier manual. Perbarui statusnya dari bagian Proses Supplier.' });
        }
        if (action === 'retry') {
          if (o.status !== 'paid' && o.status !== 'processing') return reply(400, { error: 'Hanya pesanan lunas yang belum selesai bisa dikirim ulang.' });
          // Kirim ulang manual tetap bisa setelah batas 20 percobaan otomatis.
          await io.rpc('topup_order_reset_dispatch', { p_invoice: inv });
          await dispatch(io, inv);
        } else if (o.status === 'processing') {
          await refresh(io, inv);
        } else {
          await advance(io, o);
        }
        const [after] = await io.select(`topup_orders?invoice=eq.${inv}&select=invoice,status,message,sn,error_code,dispatch_attempts`);
        await io.rpc('topup_log', { p_invoice: inv, p_kind: `admin_${action}`, p_detail: { actor: me.id } });
        return reply(200, { order: after });
      }
      case 'fulfill_supplier': {
        const inv = invoiceOf(body);
        const st = String(body.status ?? '');
        if (!inv || !['processing', 'success', 'failed'].includes(st)) {
          return reply(400, { error: 'Invoice atau status tidak valid.' });
        }
        const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
        const coins = num(body.coins);
        const costActual = num(body.cost_actual);
        if (coins !== null && (!Number.isFinite(coins) || coins < 0)) return reply(400, { error: 'Saldo/koin supplier tidak valid.' });
        if (costActual !== null && (!Number.isInteger(costActual) || costActual < 0)) return reply(400, { error: 'Modal aktual tidak valid.' });
        const r = await fulfillSupplierOrder(io, {
          invoice: inv,
          status: st as 'processing' | 'success' | 'failed',
          ref: typeof body.ref === 'string' ? body.ref.trim() || null : null,
          sn: typeof body.sn === 'string' ? body.sn.trim() || null : null,
          costActual,
          coins,
          message: typeof body.message === 'string' ? body.message.trim() || null : null,
          actor: me.id,
        });
        return reply(r.ok ? 200 : 400, r.ok ? { ok: true, order: r.order } : { error: r.error });
      }
      case 'events': {
        const inv = invoiceOf(body);
        if (!inv) return reply(400, { error: 'Invoice tidak valid.' });
        const events = await io.select(`topup_events?invoice=eq.${inv}&select=kind,detail,created_at&order=id.desc&limit=50`);
        return reply(200, { events });
      }
      case 'manual_create': {
        const parsed = parseManual(body);
        if (!parsed.ok) return reply(400, { error: parsed.error });
        const r = await manualOrder(io, { invoice: newInvoice(), lookupKey: newLookupKey(), actor: me.id, actorName: me.name, input: parsed.input });
        // Penolakan memakai `reason` dengan status 200: CMS butuh `duplicate` dan `cost_changed`.
        if (!r.ok) return reply(200, { ok: false, reason: r.error, duplicate: r.duplicate ?? null, cost_changed: Boolean(r.cost_changed) });
        const [order] = await io.select(`topup_orders?invoice=eq.${r.invoice}&select=invoice,status,message`);
        return reply(200, { ok: true, repeat: r.repeat, order });
      }
      case 'manual_cancel': {
        const inv = invoiceOf(body);
        if (!inv) return reply(400, { error: 'Invoice tidak valid.' });
        const r = await cancelManual(io, inv, me.id);
        return reply(r.ok ? 200 : 400, r.ok ? { ok: true } : { error: r.error });
      }
      case 'refund': {
        const inv = invoiceOf(body);
        const note = String(body.note ?? '').trim();
        if (!inv || note.length < 3) return reply(400, { error: 'Isi catatan pengembalian dana (cara dan waktu transfer).' });
        const ok = await io.rpc('topup_order_refund', { p_invoice: inv, p_note: note, p_actor: me.id });
        return reply(ok ? 200 : 400, ok ? { ok: true } : { error: 'Hanya pesanan berstatus gagal yang bisa ditandai dikembalikan.' });
      }
      case 'refund_credit': {
        const inv = invoiceOf(body);
        if (!inv) return reply(400, { error: 'Invoice tidak valid.' });
        const note = String(body.note ?? '').trim().slice(0, 300) || 'Dijadikan saldo oleh admin';
        const r = await io.rpc('topup_order_refund_credit', { p_invoice: inv, p_actor: me.id, p_note: note });
        return reply(r?.ok ? 200 : 400, r?.ok ? { ok: true, amount: r.amount } : { error: r?.error ?? 'Gagal.' });
      }
    }
    return reply(400, { error: 'UNKNOWN_ACTION' });
  } catch (err) {
    console.error(`[topup-admin] ${action}:`, String(err).slice(0, 300));
    return reply(500, { error: 'Terjadi kesalahan di server.' });
  }
});
