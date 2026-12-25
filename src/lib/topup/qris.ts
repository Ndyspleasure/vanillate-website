// QRIS langsung di halaman invoice (khusus iPaymu, keputusan pemilik 2026-12-25).
// Murni (tanpa DOM dan jaringan). Acuan docs/TOPUP-PEMBAYARAN.md §4e.
import { encode } from 'uqr';

/** Isi QRIS bila tagihannya dari iPaymu, selain itu null (pembeli memakai halaman gateway). */
export function qrisIpaymu(o: { qr_string?: string | null; pay_url?: string | null }): string | null {
  // Semua QRIS (EMVCo) diawali 000201.
  if (!o.qr_string?.startsWith('000201') || !o.pay_url) return null;
  try {
    const { protocol, hostname } = new URL(o.pay_url);
    return protocol === 'https:' && (hostname === 'ipaymu.com' || hostname.endsWith('.ipaymu.com')) ? o.qr_string : null;
  } catch { return null; }
}

/** Kotak QR (true = hitam), termasuk tepi putih 4 kotak yang diminta standar QR. */
export const kotakQr = (isi: string): boolean[][] => encode(isi, { ecc: 'M', border: 4 }).data;

/** Sisa waktu bayar "04:32", atau null bila sudah habis. Tanpa batas waktu = ''. */
export function sisaBayar(sampai: string | null | undefined, kini = Date.now()): string | null {
  if (!sampai) return '';
  const d = Math.ceil((Date.parse(sampai) - kini) / 1000);
  if (!(d > 0)) return null;
  const jam = Math.floor(d / 3600);
  const mmdd = [Math.floor((d % 3600) / 60), d % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return jam ? `${jam}:${mmdd}` : mmdd;
}
