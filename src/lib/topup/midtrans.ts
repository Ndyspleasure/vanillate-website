// Bayar langsung di halaman invoice untuk tagihan Midtrans Core API.
// Murni (tanpa DOM dan jaringan). Acuan docs/TOPUP-PEMBAYARAN.md §4.

const resmiMidtrans = (alamat: string) => {
  try {
    const { protocol, hostname } = new URL(alamat);
    return protocol === 'https:' && ['midtrans.com', 'veritrans.co.id'].some((d) => hostname === d || hostname.endsWith(`.${d}`));
  } catch { return false; }
};

type Tagihan = { qr_string?: string | null; pay_url?: string | null };

/**
 * QRIS Midtrans Core API. isi = teks QRIS (digambar di perangkat pembeli), atau null bila
 * Midtrans hanya memberi alamat gambar. null = bukan QRIS Core API (misalnya halaman Snap).
 */
export function qrisMidtrans(o: Tagihan): { isi: string | null; gambar: string } | null {
  if (!o.qr_string || !o.pay_url || !resmiMidtrans(o.pay_url)) return null;
  if (o.qr_string.startsWith('000201')) return { isi: o.qr_string, gambar: o.pay_url };
  return o.qr_string === o.pay_url ? { isi: null, gambar: o.pay_url } : null;
}

/** GoPay: gambar QR dari Midtrans dan tautan aplikasi. null = bukan GoPay Core API. */
export function gopayMidtrans(o: Tagihan): { qr: string; app: string } | null {
  if (!o.qr_string || !o.pay_url || !/^(https|gojek|gopay):\/\//.test(o.pay_url)) return null;
  // QRIS memakai alamat gambar yang sama di kedua kolom, jadi tidak punya tautan aplikasi.
  return o.qr_string !== o.pay_url && resmiMidtrans(o.qr_string) ? { qr: o.qr_string, app: o.pay_url } : null;
}

/** Kode yang perlu diketik pembeli. Mandiri lewat Midtrans punya dua bagian. */
export function kodeBayar(code: string | null | undefined): { label: string; kode: string }[] {
  if (!code) return [];
  const m = /^([0-9]{4,6})-([0-9]{6,30})$/.exec(code);
  return m ? [{ label: 'Kode perusahaan', kode: m[1] }, { label: 'Kode bayar', kode: m[2] }] : [{ label: 'Nomor pembayaran', kode: code }];
}
