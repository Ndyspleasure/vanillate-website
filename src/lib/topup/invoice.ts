// Invoice Vanillate Store: hitungan, dokumen cetak, dan jejak pesanan untuk CMS.
// Murni (tanpa DOM dan jaringan), dipakai /topup/invoice dan /admin/topup.
// Dokumen ini dibaca pembeli dan mitra (marketplace), jadi TIDAK PERNAH memuat
// modal, laba, nama distributor, atau nama payment gateway. Acuan docs/TOPUP.md §3f.
import { esc } from '../admin-ui.ts';

export interface InvoiceOrder {
  invoice: string; status: string; game_name: string; product_name: string;
  target: string; zone?: string | null; nickname?: string | null; sn?: string | null;
  price: number | null; discount?: number | null; total: number; credit_used?: number | null;
  pay_name?: string | null; pay_method?: string | null;
  contact_email?: string | null;
  created_at: string; paid_at?: string | null; done_at?: string | null;
  /** Pesanan luar Sancay: tidak bisa dibuka pembeli di /topup/riwayat. */
  tanpaRiwayat?: boolean;
  /** Saat pembeli membayar di marketplace (pesanan luar). Null = belum diisi, jadi tidak ditulis di dokumen. */
  dibayar?: string | null;
  /** Nomor pesanan di marketplace (pesanan luar). Nama marketplace tidak ikut. */
  ref?: string | null;
  /** Jumlah barang (pesanan luar). `price` tetap total semuanya. Kosong = 1. */
  jumlah?: number;
}
export interface Seller { name: string; site: string; address: string; phone: string; email: string; logo: string }

const rp = (n: unknown) => `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;

/** "23 Desember 2026 pukul 20.21 WIB" */
export const waktuWib = (iso: string | null | undefined): string =>
  iso ? `${new Date(iso).toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' })} WIB` : 'belum ada';

/** Lama pesanan, dihitung per menit supaya cocok dengan jam yang tertulis di dokumen. Null = belum bisa dihitung. */
export function durasi(dari: string | null | undefined, sampai: string | null | undefined): string | null {
  if (!dari || !sampai) return null;
  const n = Math.floor(Date.parse(sampai) / 60_000) - Math.floor(Date.parse(dari) / 60_000);
  if (!(n >= 0)) return null;
  if (n === 0) return 'kurang dari 1 menit';
  const [h, j, m] = [Math.floor(n / 1440), Math.floor((n % 1440) / 60), n % 60];
  return [h && `${h} hari`, j && `${j} jam`, !h && m && `${m} menit`].filter(Boolean).join(' ');
}

const LABEL_AKUN = /^((?:user|player|server|zone|riot|game|akun)[ -]?id|id|uid|username|user|nickname|nick|server|zone|zona|tag|region|email|level)\s+(.+)$/i;
const rapikanLabel = (t: string) => { const x = t.trim().replace(/\s+/g, ' '); return (x[0].toUpperCase() + x.slice(1)).replace(/\b(u?id)\b/gi, (m) => m.toUpperCase()); };

/**
 * "server 1234, zone 5678" menjadi satu baris per data. Label umum boleh tanpa titik dua,
 * label lain ditulis "kode teman: 77". Bagian tanpa label tampil sebagai Data akun.
 */
export function barisAkun(teks: string | null | undefined): [string, string][] {
  const berlabel: [string, string][] = [];
  const polos: string[] = [];
  for (const b of (teks ?? '').split(/[,;|\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\p{L}[\p{L}\p{N} -]{0,29}?)\s*[:=]\s*(?!\/\/)(\S.*)$/u.exec(b) ?? LABEL_AKUN.exec(b);
    if (m) berlabel.push([rapikanLabel(m[1]), m[2]]);
    else polos.push(b);
  }
  if (!berlabel.length) return polos.length ? [['Data akun', teks!.trim()]] : [];
  return [...(polos.length ? [['Data akun', polos.join(', ')] as [string, string]] : []), ...berlabel];
}

/** Keterangan di bawah kolom Data akun: cara menulis, atau hasilnya di dokumen. */
export const pratinjauAkun = (teks: string): string => {
  const b = barisAkun(teks);
  return b.length ? `Di dokumen: ${b.map(([k, v]) => `${k} = ${v}`).join(' | ')}` : 'Pisahkan dengan koma, tiap data menjadi baris sendiri. Label lain memakai titik dua, contoh kode teman: 77.';
};

// Sebutan akun berbeda di tiap game, jadi pesanan luar memakai label yang ditulis owner.
const akunDokumen = (o: InvoiceOrder): [string, string][] => (o.tanpaRiwayat ? barisAkun(o.target) : [['ID akun', o.target]]);
const labelNama = (o: InvoiceOrder) => (o.tanpaRiwayat ? 'Nama pengguna' : 'Nama akun');

/**
 * Distributor mengirim nama akun di kolom SN ("IGN: Nama"). Dipisah di sini
 * supaya nama tidak tampil sebagai nomor seri.
 */
export function akunDanSn(o: { nickname?: string | null; sn?: string | null }): { nama: string | null; sn: string | null; dariKirim: boolean } {
  const m = /^\s*IGN\s*:\s*(.+?)\s*$/i.exec(o.sn ?? '');
  return { nama: o.nickname || m?.[1] || null, sn: m ? null : o.sn || null, dariKirim: !o.nickname && Boolean(m) };
}

/** Rincian uang dari sisi pembeli. `biaya` hanya yang ditanggung pembeli. */
export function rincian(o: Pick<InvoiceOrder, 'price' | 'discount' | 'total' | 'credit_used'>) {
  const saldo = Number(o.credit_used) || 0;
  const total = (Number(o.total) || 0) + saldo;
  const diskon = Number(o.discount) || 0;
  const harga = Number(o.price) || total + diskon;
  return { harga, diskon, biaya: Math.max(0, total - (harga - diskon)), total, saldo, sisa: Number(o.total) || 0 };
}

/** Email disamarkan karena dokumen ini diteruskan ke pihak lain. */
export function samarkanEmail(e: string | null | undefined): string | null {
  const m = /^([^@]+)@(.+)$/.exec(e ?? '');
  return m ? `${m[1].slice(0, 2)}***@${m[2]}` : null;
}

const STATUS_DOKUMEN: Record<string, string> = {
  unpaid: 'Belum dibayar', paid: 'Lunas, sedang diproses', processing: 'Lunas, sedang diproses',
  success: 'Lunas dan terkirim', failed: 'Gagal terkirim', expired: 'Kedaluwarsa', refunded: 'Dana dikembalikan',
};

/** Invoice hanya diterbitkan untuk pesanan yang sudah dibayar. */
export const bisaCetak = (o: { paid_at?: string | null }) => Boolean(o.paid_at);

// @page tanpa margin: browser jadi tidak mencetak judul dan alamat halaman di tepi
// kertas (alamat itu bisa memuat nama situs atau kunci pesanan). Jarak tepi dari padding.
const GAYA = `*{box-sizing:border-box}
body{margin:0;background:#f1ede4;color:#1c1917;font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
.alat{display:flex;gap:12px;align-items:center;justify-content:space-between;max-width:794px;margin:0 auto;padding:16px}
.alat button{font:inherit;font-weight:600;padding:10px 18px;border:0;border-radius:10px;background:#f59e0b;color:#1c1917;cursor:pointer;white-space:nowrap}
main{max-width:794px;margin:0 auto 32px;background:#fff;padding:48px}
header{display:flex;justify-content:space-between;gap:32px;border-bottom:2px solid #1c1917;padding-bottom:24px}
.toko{display:flex;gap:14px;max-width:380px}.toko img{width:48px;height:48px;border-radius:10px}
.toko b{font-size:18px}.toko p{margin:4px 0 0;font-size:12px;color:#57534e}
.judul{text-align:right}h1{margin:0;font-size:26px}.no{font:600 14px ui-monospace,Menlo,Consolas,monospace;margin:4px 0 8px}
.status{display:inline-block;border:1px solid #1c1917;border-radius:6px;padding:2px 10px;font-weight:600;font-size:13px}
.dua{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin:28px 0}
h2{font-size:14px;margin:0 0 8px}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0}dt{color:#57534e}dd{margin:0;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse}
.barang th{text-align:left;font-size:12px;color:#57534e;border-bottom:1px solid #a8a29e;padding:8px 0}
.barang td{border-bottom:1px solid #d6d3d1;padding:12px 0;vertical-align:top}.barang small{display:block;color:#57534e}
.barang th:not(:first-child),.barang td:not(:first-child),.uang td{text-align:right;white-space:nowrap;padding-left:16px}
.uang{width:340px;margin:16px 0 0 auto}.uang th{text-align:left;font-weight:400;padding:4px 0}.uang td{padding:4px 0}
.uang .total th,.uang .total td{font-weight:700;font-size:17px;border-top:2px solid #1c1917;border-bottom:1px solid #d6d3d1;padding:8px 0}
footer{margin-top:40px;border-top:1px solid #d6d3d1;padding-top:14px;font-size:12px;color:#57534e}footer p{margin:0 0 4px}
@media(max-width:640px){.alat{flex-direction:column;align-items:stretch}main{padding:24px}header,.dua{display:block}.judul{text-align:left;margin-top:20px}.dua>*+*{margin-top:20px}.uang{width:100%}}
@page{size:A4;margin:0}
@media print{body{background:#fff}.alat{display:none}main{max-width:none;margin:0;padding:14mm}
header{display:flex}.judul{text-align:right;margin:0}.dua{display:grid}.dua>*+*{margin:0}.uang{width:340px}}
`;

/** Dokumen HTML utuh satu halaman A4, siap dicetak atau disimpan sebagai PDF. */
export function invoiceHtml(o: InvoiceOrder, s: Seller): string {
  const r = rincian(o);
  const a = akunDanSn(o);
  const email = samarkanEmail(o.contact_email);
  const bayar = o.tanpaRiwayat ? o.dibayar : o.paid_at;
  const dl = (rows: [string, string | null | undefined][]) =>
    `<dl>${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const jumlah = (k: string, v: string, cls = '') => `<tr class="${cls}"><th scope="row">${esc(k)}</th><td>${v}</td></tr>`;
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoice ${esc(o.invoice)} ${esc(s.name)}</title>
<style>
${GAYA}</style></head><body>
<div class="alat"><span>Pilih "Simpan sebagai PDF" di jendela cetak untuk mengirimnya sebagai berkas.</span><button type="button" id="cetak">Cetak atau simpan PDF</button></div>
<main>
<header>
  <div class="toko"><img src="${esc(s.logo)}" alt=""><div><b>${esc(s.name)}</b><p>${esc(s.address)}</p><p>${esc(s.phone)}<br>${esc(s.email)}<br>${esc(s.site)}</p></div></div>
  <div class="judul"><h1>Invoice</h1><p class="no">${esc(o.invoice)}</p><span class="status">${esc(STATUS_DOKUMEN[o.status] ?? o.status)}</span></div>
</header>
<div class="dua">
  <section><h2>Akun tujuan</h2>${dl([['Game', o.game_name], ...akunDokumen(o), ['Server atau zone', o.zone], [labelNama(o), a.nama], ['Pembeli', email], ['Nomor pesanan', o.ref]])}</section>
  <section><h2>Waktu</h2>${dl([['Dipesan', waktuWib(o.created_at)], ['Dibayar', bayar ? waktuWib(bayar) : null], ['Terkirim', o.status === 'success' && o.done_at ? waktuWib(o.done_at) : null], ['Durasi pesanan', o.status === 'success' ? durasi(o.created_at, o.done_at) : null]])}</section>
</div>
<table class="barang"><thead><tr><th>Produk</th><th>Jumlah</th><th>Harga</th></tr></thead>
<tbody><tr><td><b>${esc(o.product_name)}</b><small>Top up ${esc(o.game_name)}</small>${a.sn ? `<small>Nomor seri: ${esc(a.sn)}</small>` : ''}</td><td>${o.jumlah ?? 1}</td><td>${rp(r.harga / (o.jumlah ?? 1))}</td></tr></tbody></table>
<table class="uang"><tbody>
${jumlah('Subtotal', rp(r.harga))}${r.diskon ? jumlah('Potongan voucher', `-${rp(r.diskon)}`) : ''}${r.biaya ? jumlah('Biaya pembayaran', rp(r.biaya)) : ''}
${jumlah('Total', rp(r.total), 'total')}
${r.saldo ? jumlah('Dibayar dengan Saldo Vanillate', rp(r.saldo)) : ''}${r.sisa ? jumlah(`Dibayar dengan ${o.pay_name || o.pay_method || 'pembayaran online'}`, rp(r.sisa)) : ''}
</tbody></table>
<footer><p>Invoice ini dibuat otomatis oleh sistem ${esc(s.name)} dan bukan faktur pajak.</p>${o.tanpaRiwayat ? '' : `<p>Pembeli bisa memeriksa pesanan ini di ${esc(s.site)}/topup/riwayat dengan nomor invoice dan email pesanan.</p>`}</footer>
</main></body></html>`;
}

/** Bukti pengiriman hanya untuk pesanan yang benar-benar terkirim. */
export const bisaBukti = (o: { status: string }) => o.status === 'success';

const GAYA_BUKTI = `${GAYA}
.data th{text-align:left;font-weight:400;color:#57534e;width:40%}.data th,.data td{padding:11px 0;border-bottom:1px solid #d6d3d1;vertical-align:top;overflow-wrap:anywhere}.data td{font-weight:600}
.data{margin-top:28px}.kirim{background:#0f766e;border-color:#0f766e;color:#fff;font-size:15px;padding:6px 14px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{align-items:center}`;

/** Satu halaman bukti: judul, nomor, lencana, dan tabel data. Baris kosong tidak ditulis. */
function halamanBukti(d: { judul: string; nomor: string; lencana: string; petunjuk: string; baris: [string, string | null | undefined][]; catatan?: string }): string {
  const baris = d.baris.filter(([, v]) => v).map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>${esc(d.judul)} ${esc(d.nomor)}</title>
<style>${GAYA_BUKTI}</style></head><body>
<div class="alat"><span>${esc(d.petunjuk)}</span><button type="button" id="cetak">Cetak atau simpan PDF</button></div>
<main>
<header><div><h1>${esc(d.judul)}</h1><p class="no">Nomor transaksi ${esc(d.nomor)}</p></div><span class="status kirim">${esc(d.lencana)}</span></header>
<table class="data"><tbody>${baris}</tbody></table>${d.catatan ? `\n<footer><p>${esc(d.catatan)}</p></footer>` : ''}
</main></body></html>`;
}

/**
 * Bukti pengiriman untuk marketplace yang melarang identitas toko: hanya data
 * pesanan dan status. TIDAK BOLEH memuat nama toko, situs, logo, kontak, harga,
 * cara bayar, atau email pembeli (dites).
 */
export function buktiHtml(o: InvoiceOrder): string {
  const a = akunDanSn(o);
  return halamanBukti({
    judul: 'Bukti pengiriman', nomor: o.invoice, lencana: 'Berhasil terkirim',
    petunjuk: 'Simpan sebagai PDF lalu kirim berkasnya. Jangan kirim tangkapan layar yang memuat bilah alamat browser.',
    baris: [['Nomor pesanan', o.ref], ['Game', o.game_name], ['Produk', o.product_name], ['Jumlah', String(o.jumlah ?? 1)], ...akunDokumen(o), ['Server atau zone', o.zone],
      [labelNama(o), a.nama], ['Nomor seri', a.sn], ['Waktu pesanan', waktuWib(o.created_at)], ['Waktu dibayar', o.dibayar ? waktuWib(o.dibayar) : null],
      ['Waktu terkirim', o.done_at ? waktuWib(o.done_at) : null], ['Durasi pesanan', durasi(o.created_at, o.done_at)]],
  });
}

/**
 * Bukti pembelian owner ke supplier (pesanan luar). Isinya hanya transaksi itu: harga jual,
 * marketplace, dan jam pembeli membayar adalah transaksi lain dan TIDAK BOLEH dicampur (dites).
 */
export function pembelianHtml(o: InvoiceOrder, b: { supplier: string; nomor: string | null; dibayar: string; pada: string | null; toko: string }): string {
  return halamanBukti({
    judul: 'Bukti pembelian ke supplier', nomor: o.invoice, lencana: 'Selesai',
    petunjuk: 'Dokumen ini memuat modalmu. Simpan sebagai arsip, atau kirim hanya bila diminta bukti pembelian.',
    baris: [['Dipesan oleh', b.toko], ['Supplier', b.supplier], ['Nomor pesanan supplier', b.nomor], ['Game', o.game_name], ['Produk', o.product_name], ['Jumlah', String(o.jumlah ?? 1)],
      ...akunDokumen(o), [labelNama(o), o.nickname], ['Dibayar ke supplier', b.dibayar], ['Waktu dibayar', b.pada ? waktuWib(b.pada) : null], ['Waktu terkirim', o.done_at ? waktuWib(o.done_at) : null]],
    catatan: `Disusun ${b.toko} dari catatan pembeliannya sendiri, bukan dokumen yang diterbitkan ${b.supplier}.`,
  });
}

/** Satu baris jejak pesanan dalam kalimat biasa (CMS saja, boleh menyebut nama supplier). */
export function jejak(kind: string, d: any, supplier?: string | null): { judul: string; isi: string } {
  const x = d && typeof d === 'object' ? d : {};
  const bagian = (...v: (string | false | null | undefined | 0)[]) => v.filter(Boolean).join(', ');
  const ref = x.ref ? `ref ${x.ref}` : '';
  const galat = x.error || x.note || '';
  const dist = supplier ? supplier : 'Sancay';
  switch (kind) {
    case 'created': return { judul: 'Pesanan dibuat', isi: bagian(`harga ${rp(x.price)}`, x.discount && `potongan ${rp(x.discount)}`, x.credit && `memakai saldo ${rp(x.credit)}`, x.flash && 'flash sale') };
    case 'paid': return { judul: 'Pembayaran diterima', isi: bagian(rp(x.amount), ref) };
    case 'processing': return { judul: `Dikirim ke ${dist}`, isi: bagian(ref, galat) };
    case 'success': return { judul: 'Top up berhasil', isi: ref };
    case 'failed': return { judul: 'Pesanan gagal', isi: bagian(galat, ref) };
    case 'refund_credit': return { judul: 'Dana dijadikan saldo', isi: bagian(rp(x.amount), x.note) };
    case 'manual_created': return { judul: 'Order manual dibuat', isi: bagian(x.by && `oleh ${x.by}`, `diterima ${rp(x.received)}`, x.platform && `lewat ${x.platform}, fee ${rp(x.fee)}`, `modal ${rp(x.cost)}`) };
    case 'manual_cancelled': return { judul: `Dibatalkan sebelum masuk ke ${dist}`, isi: '' };
    case 'admin_check': return { judul: 'Status dicek admin', isi: '' };
    case 'admin_retry': return { judul: 'Dikirim ulang oleh admin', isi: '' };
    case 'supplier_fulfill': return { judul: 'Diproses lewat supplier', isi: bagian(x.status && `status ${x.status}`, ref, x.cost && `modal ${rp(x.cost)}`) };
    default: return { judul: kind.replaceAll('_', ' '), isi: Object.entries(x).filter(([k, v]) => k !== 'actor' && v !== null && v !== '').map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ') };
  }
}
