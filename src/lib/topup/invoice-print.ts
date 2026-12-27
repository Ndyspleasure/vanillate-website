// Membuka invoice resmi di tab baru (browser saja). Isinya dari ./invoice.ts,
// data sudah ada di halaman: tidak ada permintaan jaringan tambahan.
import { site } from '@data/site';
import { businessAddress, formatWhatsappNumber, supportEmail } from '@data/support';
import { buktiHtml, invoiceHtml, pembelianHtml, type InvoiceOrder } from './invoice.ts';

/** false = pop up diblokir browser. Panggil langsung dari klik. */
function buka(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  w.document.getElementById('cetak')?.addEventListener('click', () => w.print());
  return true;
}

/** Invoice dengan identitas toko. */
export const bukaInvoice = (o: InvoiceOrder): boolean => buka(invoiceHtml(o, {
  name: site.name, site: site.url.replace(/^https?:\/\//, ''), address: businessAddress,
  phone: formatWhatsappNumber(), email: supportEmail, logo: `${location.origin}/apple-touch-icon.png`,
}));

/** Bukti pengiriman tanpa identitas toko, untuk marketplace. */
export const bukaBukti = (o: InvoiceOrder): boolean => buka(buktiHtml(o));

/** Bukti pembelian ke supplier, atas nama toko. Memuat modal, jadi bukan untuk pembeli. */
export const bukaPembelian = (o: InvoiceOrder, b: Omit<Parameters<typeof pembelianHtml>[1], 'toko'>): boolean => buka(pembelianHtml(o, { ...b, toko: site.name }));

export const POPUP_DIBLOKIR = 'Browser memblokir tab baru. Izinkan pop up untuk situs ini, lalu klik lagi.';
