// Bayar langsung di halaman invoice untuk tagihan Midtrans Core API.
// Murni (tanpa DOM dan jaringan). Acuan docs/TOPUP-PEMBAYARAN.md §4.

/** GoPay: gambar QR dari Midtrans dan tautan aplikasi. null = bukan GoPay Core API. */
export function gopayMidtrans(o: { qr_string?: string | null; pay_url?: string | null }): { qr: string; app: string } | null {
  if (!o.qr_string || !o.pay_url || !/^(https|gojek|gopay):\/\//.test(o.pay_url)) return null;
  try {
    const { protocol, hostname } = new URL(o.qr_string);
    const resmi = ['midtrans.com', 'veritrans.co.id'].some((d) => hostname === d || hostname.endsWith(`.${d}`));
    return protocol === 'https:' && resmi ? { qr: o.qr_string, app: o.pay_url } : null;
  } catch { return null; }
}

/** Kode yang perlu diketik pembeli. Mandiri lewat Midtrans punya dua bagian. */
export function kodeBayar(code: string | null | undefined): { label: string; kode: string }[] {
  if (!code) return [];
  const m = /^([0-9]{4,6})-([0-9]{6,30})$/.exec(code);
  return m ? [{ label: 'Kode perusahaan', kode: m[1] }, { label: 'Kode bayar', kode: m[2] }] : [{ label: 'Nomor pembayaran', kode: code }];
}
