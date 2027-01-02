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

/**
 * ShopeePay: tautan yang membuka aplikasi Shopee. null = bukan tagihan langsung
 * (misalnya halaman gateway dari pesanan lama).
 */
export function aplikasiShopee(o: Tagihan & { pay_method?: string | null }): string | null {
  if (o.pay_method !== 'SHOPEEPAY' || o.qr_string || !o.pay_url) return null;
  if (o.pay_url.startsWith('shopeeid://')) return o.pay_url;
  try {
    const { protocol, hostname } = new URL(o.pay_url);
    const resmi = ['airpay.co.id', 'shopee.co.id', 'shopeepay.co.id', 'shp.ee'].some((d) => hostname === d || hostname.endsWith(`.${d}`));
    return protocol === 'https:' && resmi ? o.pay_url : null;
  } catch { return null; }
}

/** Kode yang perlu diketik pembeli. Mandiri lewat Midtrans punya dua bagian. */
export function kodeBayar(code: string | null | undefined, metode = ''): { label: string; kode: string }[] {
  if (!code) return [];
  const m = /^([0-9]{4,6})-([0-9]{6,30})$/.exec(code);
  if (m) return [{ label: 'Kode perusahaan', kode: m[1] }, { label: 'Kode bayar', kode: m[2] }];
  return [{ label: metode.endsWith('_VA') ? 'Nomor Virtual Account' : ['ALFAMART', 'INDOMARET'].includes(metode) ? 'Kode pembayaran' : 'Nomor pembayaran', kode: code }];
}

/** Petunjuk singkat di bawah kode bayar. */
export function petunjukKode(code: string | null | undefined, metode = '', nama = ''): string {
  if (!code) return '';
  if (kodeBayar(code).length === 2) return 'Di Livin atau ATM Mandiri, pilih Bayar lalu Multipayment. Masukkan kedua kode di atas.';
  if (metode.endsWith('_VA')) return 'Buka m-banking atau ATM, pilih Virtual Account, lalu masukkan nomor di atas.';
  if (['ALFAMART', 'INDOMARET'].includes(metode)) return `Tunjukkan kode ini ke kasir ${nama || metode} dan sebutkan pembayaran Midtrans.`;
  return '';
}
