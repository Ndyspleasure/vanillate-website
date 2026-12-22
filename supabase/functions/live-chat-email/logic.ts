// Isi email live chat dan kunci anti ganda. Logika murni, tanpa Deno/jaringan.

export interface ChatMail { subject: string; html: string; text: string }

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

const P = '<p style="font-size:14px;line-height:1.6">';

function susun(judul: string, nama: string, paragraf: string[], tombol: string, url: string): ChatMail {
  const html = `<!doctype html><html><body style="margin:0;background:#f5f3ee;font-family:Inter,Arial,sans-serif;color:#111015">
  <div style="max-width:520px;margin:0 auto;padding:32px 20px">
    <div style="background:#fff;border-radius:16px;padding:28px;border:1px solid #eee">
      <h1 style="margin:0 0 12px;font-size:20px">${esc(judul)}</h1>
      ${P}Halo <strong>${esc(nama)}</strong>,</p>
      ${paragraf.map((p) => `${P}${esc(p)}</p>`).join('\n      ')}
      <p style="margin:24px 0"><a href="${esc(url)}" style="background:#e8b84a;color:#111015;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;font-size:14px">${esc(tombol)}</a></p>
    </div>
    <p style="text-align:center;color:#8a8577;font-size:12px;margin-top:16px">Vanillate Studio. Email ini dikirim otomatis, mohon tidak membalas ke alamat ini.</p>
  </div></body></html>`;
  const text = `Halo ${nama},\n\n${paragraf.join('\n\n')}\n\n${tombol}: ${url}\n`;
  return { subject: judul, html, text };
}

interface Tiket { customer_name?: unknown; subject?: unknown }
const nama = (t: Tiket) => String(t.customer_name || 'Customer');
const topik = (t: Tiket) => (t.subject ? ` (${String(t.subject)})` : '');

export function replyMail(t: Tiket, url: string): ChatMail {
  return susun('Tim kami membalas tiketmu', nama(t), [
    `Tim support Vanillate baru saja membalas percakapan live chat-mu${topik(t)}. Buka kembali chat untuk melihat balasan dan melanjutkan percakapan.`,
  ], 'Buka Live Chat', url);
}

export function closedMail(t: Tiket, url: string): ChatMail {
  return susun('Tiketmu telah ditutup', nama(t), [
    `Sesi live chat-mu${topik(t)} telah ditutup oleh tim support kami. Terima kasih telah menghubungi Vanillate. Jika masih ada yang perlu dibantu, kamu bisa memulai chat baru kapan saja.`,
  ], 'Mulai Chat Baru', url);
}

/** Satu pesan admin = paling banyak satu email, walau webhook terkirim dua kali. */
export function replyKey(messageId: unknown): string {
  return `live-chat-balas-${String(messageId)}`;
}

/** Satu penutupan tiket = satu email. Tiket yang dibuka lalu ditutup lagi mendapat email baru. */
export function closedKey(t: { id?: unknown; closed_at?: unknown }): string {
  const ms = Date.parse(String(t.closed_at ?? ''));
  return `live-chat-tutup-${String(t.id)}-${Number.isFinite(ms) ? ms : 0}`;
}

/** API hanya menerima alamat polos: "Nama <a@b.id>" menjadi "a@b.id". Isi yang tidak valid diabaikan. */
export function plainAddress(v: string): string | undefined {
  const a = (/<([^<>]+)>\s*$/.exec(v)?.[1] ?? v).trim();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a) ? a : undefined;
}
