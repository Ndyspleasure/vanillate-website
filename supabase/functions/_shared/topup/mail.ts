import { pesanPublik, snPublik, batasIzinOrtu } from './logic.ts';
// Email pembeli saat pesanan top up selesai. Logika murni, tanpa Deno/jaringan.
import { sendViaVanillateMail } from '../mail.ts';

export interface TopupMail { subject: string; html: string; text: string }

const rupiah = (n: unknown) => Number(n ?? 0).toLocaleString('id-ID');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function finalMail(o: any, siteUrl: string, defaultFail: string): TopupMail {
  const ok = o.status === 'success';
  // Dibayar penuh dengan saldo lalu gagal: saldo sudah kembali otomatis.
  const backToCredit = o.status === 'refunded' && o.refund_choice === 'credit';
  const link = `${siteUrl}/topup/invoice/?id=${o.invoice}&k=${o.lookup_key ?? ''}`;
  const a = `<a href="${esc(link)}">${esc(link)}</a>`;
  if (ok) {
    const id = `${o.target}${o.zone ? ` (${o.zone})` : ''}`;
    const batas = batasIzinOrtu(o);
    const sn = snPublik(o.sn);
    const izin = batas
      ? `Robux sudah dikirim. Untuk mengklaimnya, minta orang tua menyetujui di Roblox lewat akun orang tua yang tertaut sebelum ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(batas))} WIB.`
      : '';
    return {
      subject: `Top up berhasil (${o.invoice})`,
      html: `<p>Top up kamu berhasil.</p>${izin ? `<p><b>${esc(izin)}</b></p>` : ''}<p><b>${esc(o.game_name)}</b> ${esc(o.product_name)}<br>ID: ${esc(id)}<br>Invoice: ${esc(o.invoice)}${sn ? `<br>SN: ${esc(sn)}` : ''}</p><p>Lihat pesanan: ${a}</p><p>Terima kasih sudah top up di Vanillate.</p>`,
      text: `Top up kamu berhasil.\n\n${izin ? `${izin}\n\n` : ''}${o.game_name} ${o.product_name}\nID: ${id}\nInvoice: ${o.invoice}${sn ? `\nSN: ${sn}` : ''}\n\nLihat pesanan: ${link}\n\nTerima kasih sudah top up di Vanillate.\n`,
    };
  }
  const subject = `Top up gagal (${o.invoice})`;
  if (backToCredit) {
    return {
      subject,
      html: `<p>Maaf, top up dengan invoice ${esc(o.invoice)} gagal diproses.</p><p>Saldo Rp${rupiah(o.credit_used)} yang kamu pakai sudah dikembalikan dan bisa dipakai lagi.</p><p>Lihat pesanan: ${a}</p>`,
      text: `Maaf, top up dengan invoice ${o.invoice} gagal diproses.\n\nSaldo Rp${rupiah(o.credit_used)} yang kamu pakai sudah dikembalikan dan bisa dipakai lagi.\n\nLihat pesanan: ${link}\n`,
    };
  }
  const pesan = pesanPublik(o.public_message) ?? defaultFail;
  // Order manual dibayar langsung ke owner: tidak ada pilihan pengembalian di halaman pesanan.
  if (o.manual) {
    return {
      subject,
      html: `<p>Maaf, top up dengan invoice ${esc(o.invoice)} gagal diproses.</p><p>${esc(pesan)}</p><p>Lihat pesanan: ${a}</p>`,
      text: `Maaf, top up dengan invoice ${o.invoice} gagal diproses.\n\n${pesan}\n\nLihat pesanan: ${link}\n`,
    };
  }
  return {
    subject,
    html: `<p>Maaf, top up dengan invoice ${esc(o.invoice)} gagal diproses.</p><p>${esc(pesan)}</p><p>Buka halaman pesanan untuk memilih pengembalian dana: <b>jadikan saldo</b> (langsung bisa dipakai belanja lagi) atau <b>transfer</b> ke rekening atau e-wallet.</p><p>${a}</p>`,
    text: `Maaf, top up dengan invoice ${o.invoice} gagal diproses.\n\n${pesan}\n\nBuka halaman pesanan untuk memilih pengembalian dana: jadikan saldo (langsung bisa dipakai belanja lagi) atau transfer ke rekening atau e-wallet.\n\n${link}\n`,
  };
}

/** Satu pesanan = satu email hasil akhir. */
export const finalMailKey = (invoice: string) => `topup-hasil-${invoice}`;

export interface MailEnv { resendKey: string; mailFrom: string; mailKey?: string; mailSender?: string }

/**
 * Kirim email pembeli. false = seharusnya terkirim tetapi gagal (staff diberi tahu);
 * true = terkirim, atau email memang tidak diatur.
 */
export async function sendTopupMail(env: MailEnv, to: string, mail: TopupMail, idempotencyKey: string, fetchImpl: typeof fetch): Promise<boolean> {
  if (env.mailKey) {
    const input = { from: { email: env.mailSender || 'topup@notify.vanillate.id', name: 'Vanillate Store' }, to, ...mail, idempotencyKey };
    let r = await sendViaVanillateMail(env.mailKey, input, fetchImpl);
    // Kunci dan isi sama, jadi ulangan tidak pernah mengirim dua kali.
    if (!r.ok && r.retry) r = await sendViaVanillateMail(env.mailKey, input, fetchImpl);
    if (!r.ok) console.error(`[topup] email: ${r.error}`);
    return r.ok;
  }
  if (!env.resendKey || !env.mailFrom) return true;
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.resendKey}` },
      body: JSON.stringify({ from: env.mailFrom, to: [to], ...mail }),
    });
    if (!res.ok) console.error(`[topup] email: Resend ${res.status}`);
    return res.ok;
  } catch {
    return false;
  }
}
