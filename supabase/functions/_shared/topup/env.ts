// Env Top Up untuk Edge Function (Deno). Rahasia hanya di secret Supabase, tidak pernah ke browser.
// Daftar lengkap dan cara mengisi: docs/TOPUP.md §6.
import type { TopupEnv } from './service.ts';

const clean = (v: string | undefined) => (v ?? '').trim().replace(/^["']+|["']+$/g, '').trim();

export function readEnv(): TopupEnv {
  const supabaseUrl = clean(Deno.env.get('SUPABASE_URL')).replace(/\/+$/, '');
  return {
    supabaseUrl,
    serviceKey: clean(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')),
    relayUrl: clean(Deno.env.get('TOPUP_RELAY_URL')),
    relaySecret: clean(Deno.env.get('TOPUP_RELAY_SECRET')),
    duitkuMerchant: clean(Deno.env.get('DUITKU_MERCHANT_CODE')),
    duitkuKey: clean(Deno.env.get('DUITKU_API_KEY')),
    duitkuSandbox: clean(Deno.env.get('DUITKU_SANDBOX')) !== '0',
    // Midtrans (gateway kedua, docs/TOPUP-PEMBAYARAN.md). Server Key hanya di sini.
    midtransServerKey: clean(Deno.env.get('MIDTRANS_SERVER_KEY')),
    // Sejak 2026-10-28 notifikasi Midtrans ditandatangani Signature Secret Key, bukan
    // Server Key. Kosong = pakai Server Key (akun lama yang nilainya masih sama).
    midtransSignatureKey: clean(Deno.env.get('MIDTRANS_SIGNATURE_KEY')) || clean(Deno.env.get('MIDTRANS_SERVER_KEY')),
    midtransSandbox: clean(Deno.env.get('MIDTRANS_SANDBOX')) !== '0',
    // DOKU Checkout (gateway ketiga). Client ID + Secret Key dari DOKU Back Office › Integration › API Keys.
    dokuClientId: clean(Deno.env.get('DOKU_CLIENT_ID')),
    dokuSecretKey: clean(Deno.env.get('DOKU_SECRET_KEY')),
    dokuSandbox: clean(Deno.env.get('DOKU_SANDBOX')) !== '0',
    // DOKU Direct API SNAP (VA tampil langsung di invoice). Private key RSA merchant
    // (pasangannya diunggah ke DOKU) dan public key DOKU (verifikasi permintaan token).
    // Kosong = tetap DOKU Checkout. Tidak di-trim tanda kutipnya karena berbentuk PEM.
    dokuPrivateKey: (Deno.env.get('DOKU_PRIVATE_KEY') ?? '').trim(),
    dokuPublicKey: (Deno.env.get('DOKU_PUBLIC_KEY') ?? '').trim(),
    // iPaymu (gateway keempat). VA dan API key hanya di .env VPS (relay); di sini cuma sakelar.
    ipaymuOn: clean(Deno.env.get('IPAYMU_ENABLED')) === '1',
    // Secret webhook RierBux (opsional, diawali whsec_). Bila kosong, webhook tetap aman karena dicek ulang lewat relay.
    rierbuxWebhookSecret: clean(Deno.env.get('RIERBUX_WEBHOOK_SECRET')),
    siteUrl: (clean(Deno.env.get('TOPUP_SITE_URL')) || 'https://vanillate.id').replace(/\/+$/, ''),
    callbackUrl: clean(Deno.env.get('TOPUP_CALLBACK_URL')) || `${supabaseUrl}/functions/v1/topup-webhook`,
    discordWebhook: clean(Deno.env.get('TOPUP_DISCORD_WEBHOOK_URL')),
    resendKey: clean(Deno.env.get('RESEND_API_KEY')),
    mailFrom: clean(Deno.env.get('TOPUP_MAIL_FROM')),
    mailKey: clean(Deno.env.get('TOPUP_MAIL_KEY')),
    mailSender: clean(Deno.env.get('TOPUP_MAIL_SENDER')),
  };
}

export const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });

/** CORS untuk supabase.functions.invoke dari vanillate.id. */
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/** Ambil user dari JWT pemanggil (null bila anon / tidak valid), beserta email terverifikasinya. */
export async function userFromRequest(req: Request, env: TopupEnv): Promise<{ id: string; email: string | null } | null> {
  const authz = req.headers.get('authorization') ?? '';
  const token = authz.replace(/^Bearer\s+/i, '');
  if (!token || token.split('.').length !== 3) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload?.role !== 'authenticated') return null;
  } catch {
    return null;
  }
  const res = await fetch(`${env.supabaseUrl}/auth/v1/user`, { headers: { apikey: env.serviceKey, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  if (typeof u?.id !== 'string') return null;
  // Email hanya dipakai bila sudah terverifikasi (Google): pemilik saldo.
  const email = typeof u.email === 'string' && u.email_confirmed_at ? u.email.trim().toLowerCase() : null;
  return { id: u.id, email };
}

/** Batas sederhana per alamat IP per instance (pelengkap, bukan satu-satunya pagar). */
const hits = new Map<string, number[]>();
export function rateLimited(req: Request, bucket: string, max: number, windowMs = 60_000): boolean {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const k = `${bucket}:${ip}`;
  const now = Date.now();
  const list = (hits.get(k) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(k, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}
