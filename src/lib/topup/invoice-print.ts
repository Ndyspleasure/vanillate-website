// Membuka invoice resmi di tab baru (browser saja). Isinya dari ./invoice.ts,
// data sudah ada di halaman: tidak ada permintaan jaringan tambahan.
import { site } from '@data/site';
import { businessAddress, formatWhatsappNumber, supportEmail } from '@data/support';
import { invoiceHtml, type InvoiceOrder } from './invoice.ts';

/** false = pop up diblokir browser. Panggil langsung dari klik. */
export function bukaInvoice(o: InvoiceOrder): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(invoiceHtml(o, {
    name: site.name, site: site.url.replace(/^https?:\/\//, ''), address: businessAddress,
    phone: formatWhatsappNumber(), email: supportEmail, logo: `${location.origin}/apple-touch-icon.png`,
  }));
  w.document.close();
  w.document.getElementById('cetak')?.addEventListener('click', () => w.print());
  return true;
}

export const POPUP_DIBLOKIR = 'Browser memblokir tab baru. Izinkan pop up untuk situs ini, lalu klik lagi.';
