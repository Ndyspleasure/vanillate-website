// ════════════════════════════════════════════════════════════════════════════
//  Klien Vanillate Mail (https://api.vanillate.id/v1), dipakai Edge Function.
//  Tanpa Deno supaya bisa diuji Node: tests/vanillate-mail.test.ts.
//  Panduan API ada di repo privat vanillate-mail, docs/API.md.
//
//  Setiap email WAJIB punya `idempotencyKey` tetap (mis. nomor barisnya). Mengulang
//  dengan kunci dan isi yang sama tidak pernah mengirim dua kali.
// ════════════════════════════════════════════════════════════════════════════

export const MAIL_API = 'https://api.vanillate.id/v1/emails/send';

export interface MailInput {
  from: { email: string; name: string };
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  correlationId?: string;
  replyTo?: string;
  priority?: 'normal' | 'critical';
}

/** `retry` true = boleh diulang nanti dengan `idempotencyKey` yang sama. */
export interface MailResult { ok: boolean; error: string; retry: boolean }

const TERKIRIM = new Set(['accepted', 'delivered', 'delivery_failed']);

/** API menolak subjek dengan baris baru atau karakter kontrol. */
function rapikanSubjek(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
}

export async function sendViaVanillateMail(key: string, m: MailInput, fetcher: typeof fetch = fetch): Promise<MailResult> {
  try {
    const res = await fetcher(MAIL_API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.idempotencyKey },
      body: JSON.stringify({
        from: m.from, to: m.to, subject: rapikanSubjek(m.subject), html: m.html, text: m.text, priority: m.priority ?? 'normal',
        ...(m.replyTo ? { reply_to: m.replyTo } : {}),
        ...(m.correlationId ? { metadata: { correlation_id: m.correlationId } } : {}),
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const data = (await res.json().catch(() => null)) as { status?: string; mode?: string; error_code?: string | null; retryable?: boolean; error?: { code?: string } } | null;
    // Mode simulasi mencatat tanpa mengirim, jadi tidak boleh dianggap terkirim.
    if (res.ok && data?.mode === 'live' && TERKIRIM.has(data.status ?? '')) return { ok: true, error: '', retry: false };
    const code = data?.error?.code ?? data?.error_code ?? data?.status ?? 'tidak dikenal';
    const retry = data?.status === 'unknown' || data?.status === 'queued' || data?.retryable === true || data?.mode === 'fake' || res.status === 429 || res.status >= 500;
    return { ok: false, error: `Vanillate Mail ${res.status}: ${code}`, retry };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'gagal terhubung', retry: true };
  }
}
