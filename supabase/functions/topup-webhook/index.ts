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
//  1d. DOKU Direct API SNAP (VA yang nomornya tampil di invoice):
//     - Permintaan token B2B dari DOKU (header X-CLIENT-KEY, body grantType):
//       X-SIGNATURE diverifikasi dengan public key DOKU (DOKU_PUBLIC_KEY), lalu kita
//       menerbitkan token 900 detik tanpa tabel (HMAC dengan Secret Key).
//     - Notifikasi pembayaran (header X-PARTNER-ID + X-SIGNATURE, body trxId):
//       token + tanda tangan HMAC-SHA512 diverifikasi, lalu status DICEK ULANG ke DOKU.
//       Notifikasi yang tidak lolos verifikasi tetap hanya memicu satu cek ulang
//       (dibatasi 30 detik per pesanan) dan dijawab 401.
//     Path apa pun di bawah /functions/v1/topup-webhook diterima (mis. .../v1.1/transfer-va/payment).
//  1e. iPaymu: callback diterima relay VPS (domain vanillate.id, X-Signature dicek di
//     sana), lalu relay mengirim { invoice } dengan header X-Relay-Event dan tanda
//     tangan HMAC relay. Status DICEK ULANG ke iPaymu lewat relay sebelum lunas.
//  2. Webhook Sancay (header X-Vault-Event): tanda tangannya memakai API key
//     Sancay, yang sengaja TIDAK ada di sini (hanya di VPS). Isinya diperlakukan
//     sebagai PETUNJUK saja: status order diambil ulang lewat relay, harga
//     disinkron ulang lewat relay. Petunjuk palsu paling banyak memicu satu
//     pengecekan (dibatasi 30 detik per pesanan, 10 menit per sinkron).
// ════════════════════════════════════════════════════════════════════════════

import { json, readEnv } from '../_shared/topup/env.ts';
import { INVOICE_RE, verifyRelayHook, parseDokuNotification, parseDuitkuCallback, verifyDokuNotification, parseMidtransNotification, verifyDuitkuCallback, verifyMidtransNotification } from '../_shared/topup/logic.ts';
import { createIO, handlePaid, refresh, syncGame } from '../_shared/topup/service.ts';
import {
  bearer, importSnapPublicKey, parseSnapNotification, snapCheckNotifyToken, snapIssueNotifyToken, snapNotifyReply,
  snapTimestamp, snapVerifyAsymmetric, snapVerifySymmetric, SNAP_NOTIFY_TOKEN_TTL,
} from '../_shared/topup/doku-snap.ts';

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

/** Permintaan token B2B dari DOKU sebelum mengirim notifikasi SNAP. */
async function snapTokenRequest(req: Request): Promise<Response> {
  const head = { 'X-CLIENT-KEY': env.dokuClientId, 'X-TIMESTAMP': snapTimestamp() };
  const deny = (msg: string) => json(401, { responseCode: '4017300', responseMessage: msg }, head);
  const clientKey = req.headers.get('x-client-key') ?? '';
  const ts = req.headers.get('x-timestamp') ?? '';
  const sig = req.headers.get('x-signature') ?? '';
  if (!env.dokuClientId || !env.dokuSecretKey || clientKey !== env.dokuClientId) return deny('Unauthorized. Unknown Client');
  const pub = await importSnapPublicKey(env.dokuPublicKey ?? '');
  if (!pub) {
    console.error('[topup-webhook] permintaan token SNAP ditolak: DOKU_PUBLIC_KEY belum diisi atau tidak bisa dibaca');
    return deny('Unauthorized. Public Key Not Configured');
  }
  if (!ts || !sig || !(await snapVerifyAsymmetric(pub, clientKey, ts, sig))) return deny('Unauthorized. Invalid Signature');
  return json(200, {
    responseCode: '2007300', responseMessage: 'Successful',
    accessToken: await snapIssueNotifyToken(env.dokuSecretKey), tokenType: 'Bearer', expiresIn: String(SNAP_NOTIFY_TOKEN_TTL),
    additionalInfo: {},
  }, head);
}

/** Notifikasi pembayaran VA SNAP. Isinya hanya pemicu; lunas dipastikan lewat cek status. */
async function snapNotification(req: Request, raw: string): Promise<Response> {
  const n = parseSnapNotification(raw);
  if (!n) return json(400, { responseCode: '4002500', responseMessage: 'Bad Request' });
  const reply = (http: number, code: string, msg: string) => json(http, snapNotifyReply(code, msg, n.body));
  if (!INVOICE_RE.test(n.invoice)) return reply(404, '4042512', 'Invalid Bill/Virtual Account');
  const url = new URL(req.url);
  const sub = url.pathname.replace(/^.*?\/topup-webhook/, '');
  const paths = [url.pathname, `/functions/v1${url.pathname}`, new URL(env.callbackUrl).pathname + sub, sub];
  const token = bearer(req.headers.get('authorization'));
  const verified = req.headers.get('x-partner-id') === env.dokuClientId
    && await snapCheckNotifyToken(env.dokuSecretKey, token)
    && await snapVerifySymmetric(env.dokuSecretKey, 'POST', paths, token, raw, req.headers.get('x-timestamp') ?? '', req.headers.get('x-signature') ?? '');
  if (!verified) {
    console.error(`[topup-webhook] notifikasi SNAP ${n.invoice} tidak lolos verifikasi, hanya dicek ulang`);
    if (await io.rpc('topup_order_claim_check', { p_invoice: n.invoice })) await handlePaid(io, n.invoice, 'doku');
    return reply(401, '4012500', 'Unauthorized. Invalid Token or Signature');
  }
  const r = await handlePaid(io, n.invoice, 'doku');
  if (r === 'not_paid') return reply(500, '5002500', 'General Error. Payment Not Confirmed Yet');
  if (r === 'wrong_gateway') return reply(404, '4042512', 'Invalid Bill/Virtual Account');
  return reply(200, '2002500', 'Successful');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!env.serviceKey) return json(503, { error: 'NOT_CONFIGURED' });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(413, { error: 'TOO_LARGE' });

  try {
    const event = req.headers.get('x-vault-event');
    if (event) return await sancayHint(event.slice(0, 40), raw);

    if (req.headers.get('x-relay-event') === 'ipaymu.paid') {
      const h = { ts: req.headers.get('x-relay-ts'), nonce: req.headers.get('x-relay-nonce'), sig: req.headers.get('x-relay-sig') };
      if (!await verifyRelayHook(env.relaySecret, h, raw)) return json(401, { error: 'INVALID_SIGNATURE' });
      const invoice = String(JSON.parse(raw)?.invoice ?? '');
      if (!INVOICE_RE.test(invoice)) return json(200, { ok: true, ignored: 'unknown_order' });
      const r = await handlePaid(io, invoice, 'ipaymu');
      // Belum terkonfirmasi: 503 supaya relay menjawab gagal dan iPaymu mengirim ulang.
      return json(r === 'not_paid' ? 503 : 200, { ok: r !== 'not_paid', result: r });
    }

    if (req.headers.get('x-client-key') && /client_credentials/.test(raw)) return await snapTokenRequest(req);
    if (req.headers.get('x-partner-id') && req.headers.get('x-signature')) return await snapNotification(req, raw);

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
