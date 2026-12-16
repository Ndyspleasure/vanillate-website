// ════════════════════════════════════════════════════════════════════════════
//  Edge Function: topup-webhook — kabar masuk untuk Top Up Vanillate.
//  Deploy dengan verify_jwt = false (Duitku dan Sancay tidak mengirim JWT).
//  Acuan: docs/TOPUP.md §4.
//
//  1. Callback Duitku (x-www-form-urlencoded): tanda tangan HMAC-SHA256 (atau MD5 lama) diverifikasi,
//     lalu status DICEK ULANG langsung ke Duitku sebelum pesanan ditandai lunas.
//  1b. Notifikasi Midtrans (JSON, berisi signature_key): SHA512 diverifikasi dengan
//     Server Key, lalu status DICEK ULANG langsung ke Midtrans. Pesanan yang ditagih
//     di Duitku tidak pernah ditandai lunas oleh Midtrans (dan sebaliknya).
//     URL ini diisi sebagai Payment Notification URL di dashboard Midtrans.
//  1c. Notifikasi DOKU (JSON, header Client-Id + Signature "HMACSHA256=..."):
//     tanda tangan dihitung ulang dengan Secret Key (Request-Target = path URL ini,
//     Digest = SHA-256 body), lalu status DICEK ULANG ke DOKU (GET /orders/v1/status).
//     Status FAILED dari Checkout diabaikan sesuai panduan DOKU. URL ini dikirim per
//     pesanan lewat additional_info.override_notification_url.
//  2. Webhook Sancay (header X-Vault-Event): tanda tangannya memakai API key
//     Sancay, yang sengaja TIDAK ada di sini (hanya di VPS). Isinya diperlakukan
//     sebagai PETUNJUK saja: status order diambil ulang lewat relay, harga
//     disinkron ulang lewat relay. Petunjuk palsu paling banyak memicu satu
//     pengecekan (dibatasi 30 detik per pesanan, 10 menit per sinkron).
// ════════════════════════════════════════════════════════════════════════════

import { json, readEnv } from '../_shared/topup/env.ts';
import { INVOICE_RE, parseDokuNotification, parseDuitkuCallback, verifyDokuNotification, parseMidtransNotification, verifyDuitkuCallback, verifyMidtransNotification } from '../_shared/topup/logic.ts';
import { createIO, handlePaid, refresh, syncGame } from '../_shared/topup/service.ts';

const env = readEnv();
const io = createIO(env);
const MAX_BODY = 256 * 1024;

async function sancayHint(event: string, raw: string): Promise<Response> {
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(200, { ok: true, ignored: 'bad_json' });
  }
  if (event === 'order.update') {
    const inv = String(body?.api_ref ?? '');
    if (INVOICE_RE.test(inv)) await refresh(io, inv);
    return json(200, { ok: true });
  }
  if (event === 'price.update' || event === 'product.new' || event === 'stock.update') {
    const [s] = await io.select('topup_settings?id=eq.1&select=last_sync_at');
    if (s?.last_sync_at && Date.now() - new Date(s.last_sync_at).getTime() < 10 * 60_000) return json(200, { ok: true, throttled: true });
    const slugs = [...new Set((Array.isArray(body?.changes) ? body.changes : []).map((c: any) => String(c?.game_slug ?? '')).filter((x: string) => /^[a-z0-9-]{1,100}$/.test(x)))];
    if (!slugs.length) return json(200, { ok: true });
    // Game aktif dan anggota Gabung Pack (induknya yang menentukan tampil atau tidak).
    const active = await io.select(`topup_games?or=(active.eq.true,merge_into.not.is.null)&slug=in.(${slugs.slice(0, 50).join(',')})&select=slug`);
    for (const g of active.slice(0, 5)) await syncGame(io, g.slug);
    return json(200, { ok: true, synced: active.length });
  }
  return json(200, { ok: true, ignored: event });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!env.serviceKey) return json(503, { error: 'NOT_CONFIGURED' });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(413, { error: 'TOO_LARGE' });

  try {
    const event = req.headers.get('x-vault-event');
    if (event) return await sancayHint(event.slice(0, 40), raw);

    const dokuSig = req.headers.get('signature');
    if (dokuSig && /^HMACSHA256=/i.test(dokuSig.trim()) && req.headers.get('client-id')) {
      // Path publik (https://<ref>.supabase.co/functions/v1/topup-webhook) dan path yang dilihat fungsi.
      const targets = [new URL(env.callbackUrl).pathname, new URL(req.url).pathname, `/functions/v1${new URL(req.url).pathname}`];
      const ok = await verifyDokuNotification({
        clientId: req.headers.get('client-id'), requestId: req.headers.get('request-id'),
        timestamp: req.headers.get('request-timestamp'), signature: dokuSig,
      }, raw, targets, env.dokuClientId, env.dokuSecretKey);
      if (!ok) return json(401, { error: 'INVALID_SIGNATURE' });
      const n = parseDokuNotification(raw);
      if (!n || !INVOICE_RE.test(n.invoice)) return json(200, { ok: true, ignored: 'unknown_order' });
      if (n.status !== 'SUCCESS') return json(200, { ok: true, ignored: n.status.toLowerCase() || 'not_success' });
      const r = await handlePaid(io, n.invoice, 'doku');
      // Notifikasi SUCCESS yang sah tetapi belum terkonfirmasi di cek status (DOKU
      // meminta jeda sekitar 60 detik, atau cek status gagal dijangkau): jawab 503
      // supaya DOKU mengirim ulang, karena pesanan unpaid tidak dicek ulang di tempat lain.
      if (r === 'not_paid') return json(503, { ok: false, result: r, retry: true });
      return json(200, { ok: true, result: r });
    }

    const mt = raw.trimStart().startsWith('{') ? parseMidtransNotification(raw) : null;
    if (mt) {
      if (!await verifyMidtransNotification(mt, env.midtransServerKey)) return json(401, { error: 'INVALID_SIGNATURE' });
      if (!INVOICE_RE.test(mt.order_id)) return json(200, { ok: true, ignored: 'unknown_order' });
      // Notifikasi hanya pemicu; status lunas diambil ulang dari Midtrans di handlePaid.
      if (!['settlement', 'capture'].includes(mt.transaction_status)) return json(200, { ok: true, ignored: mt.transaction_status || 'not_success' });
      const r = await handlePaid(io, mt.order_id, 'midtrans');
      return json(200, { ok: true, result: r });
    }

    const cb = parseDuitkuCallback(raw);
    if (!cb) return json(400, { error: 'BAD_CALLBACK' });
    if (!await verifyDuitkuCallback(cb, env.duitkuMerchant, env.duitkuKey)) return json(401, { error: 'INVALID_SIGNATURE' });
    if (!INVOICE_RE.test(cb.merchantOrderId)) return json(200, { ok: true, ignored: 'unknown_order' });
    if (cb.resultCode !== '00') return json(200, { ok: true, ignored: 'not_success' });
    const r = await handlePaid(io, cb.merchantOrderId, 'duitku');
    return json(200, { ok: true, result: r });
  } catch (err) {
    console.error('[topup-webhook]', String(err).slice(0, 300));
    // 5xx → pengirim mencoba lagi; semua langkah idempoten.
    return json(500, { error: 'INTERNAL' });
  }
});
