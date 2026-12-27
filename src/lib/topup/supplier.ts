// Supplier luar Sancay: hitungan di browser (murni, dites). Aturan yang mengikat
// ada di database (supabase/topup-supplier.sql). docs/TOPUP.md §3m.

import { ilikeBerisi } from './manual.ts';

/**
 * Angka gaya Indonesia: titik = ribuan, koma = desimal, "Rp" boleh. Null bila
 * kosong, minus, atau penulisannya ambigu (misalnya "27800.50").
 */
export function angka(teks: string, desimal: 0 | 2 = 0): number | null {
  const m = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(teks.replace(/^\s*rp\.?/i, '').replace(/\s/g, ''));
  if (!m || (m[2] && !desimal)) return null;
  return Number(`${m[1].replace(/\./g, '')}.${m[2] ?? 0}`);
}

/** Modal rupiah untuk sejumlah koin, rata-rata bergerak. Null = saldo tidak cukup. */
export function modalKoin(saldo: { coins: number; value: number; auto?: boolean; direct?: boolean }, koin: number): number | null {
  // Sancay (1 saldo = Rp1) dan supplier bayar langsung tidak memakai rata-rata.
  if (saldo.auto || saldo.direct) return Math.round(koin) > 0 ? Math.round(koin) : null;
  if (koin <= 0 || koin > saldo.coins) return null;
  return koin === saldo.coins ? saldo.value : Math.min(saldo.value, Math.round((saldo.value * koin) / saldo.coins));
}

/** Jumlah barang satu pesanan ("2x"). Null = bukan 1 sampai 999. */
export function jumlahBarang(teks: string): number | null {
  const n = angka(teks);
  return n !== null && n >= 1 && n <= 999 ? n : null;
}

/** Harga atau saldo per barang menjadi total. Dibulatkan ke 2 desimal supaya bebas galat pecahan. */
export const kaliJumlah = (perBarang: number | null, jumlah: number): number | null =>
  perBarang === null ? null : Math.round(perBarang * jumlah * 100) / 100;

/** " (2x)" di belakang nama produk, kosong untuk satu barang. */
export const labelJumlah = (n: number | null | undefined): string => (n && n > 1 ? ` (${n}x)` : '');

export function selisih(tercatat: number, asli: number): { arah: 'cocok' | 'lebih' | 'kurang'; koin: number } {
  const d = Math.round((asli - tercatat) * 100) / 100;
  return { arah: d === 0 ? 'cocok' : d > 0 ? 'lebih' : 'kurang', koin: Math.abs(d) };
}

type Baris = { orders: number; revenue: number; profit: number } & Record<string, any>;

function jumlahkan(a: Baris[], b: Baris[], kunci: string): Baris[] {
  const peta = new Map<string, Baris>();
  for (const r of [...a, ...b]) {
    const k = String(r[kunci]).trim().toLowerCase();
    const x = peta.get(k);
    if (!x) peta.set(k, { ...r });
    else { x.orders += r.orders; x.revenue += r.revenue; x.profit += r.profit; }
  }
  return [...peta.values()];
}

/** Gabungan topup_report (Sancay) dan topup_outside_report. `luar` null = belum bisa dimuat. */
export function gabungLaporan(sancay: any, luar: any) {
  const l = luar ?? { totals: {}, money: {}, adjust: {}, by_day: [], by_game: [], by_supplier: [], by_platform: [] };
  const n = (x: unknown) => Number(x) || 0;
  const money = { ...sancay.money };
  for (const k of ['revenue', 'fee', 'cost', 'profit']) money[k] = n(money[k]) + n(l.money[k]);
  const adjust = { payout_diff: n(l.adjust.payout_diff), topup_diff: n(l.adjust.topup_diff), correction_loss: n(l.adjust.correction_loss), cancel_loss: n(l.adjust.cancel_loss) };
  return {
    totals: {
      ...sancay.totals,
      orders: n(sancay.totals.orders) + n(l.totals.orders),
      success: n(sancay.totals.success) + n(l.totals.success),
      failed: n(sancay.totals.failed) + n(l.totals.cancelled),
    },
    money,
    adjust,
    by_day: jumlahkan(sancay.by_day, l.by_day, 'd').sort((a, b) => (a.d < b.d ? -1 : 1)),
    by_game: jumlahkan(sancay.by_game, l.by_game, 'game').sort((a, b) => b.revenue - a.revenue),
    by_supplier: l.by_supplier as Baris[],
    by_platform: l.by_platform as Baris[],
    laba_akhir: money.profit + adjust.payout_diff + adjust.topup_diff - adjust.correction_loss - adjust.cancel_loss,
  };
}

/** Isian `datetime-local` dari sebuah waktu, selalu WIB (sama dengan laporan). */
export const keWib = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);
/** Kebalikan `keWib`: waktu berzona untuk database. Null bila kosong. */
export const dariWib = (v: string): string | null => (v ? `${v}:00+07:00` : null);

/** Saringan `or` PostgREST untuk kolom cari Pesanan Luar. Null = tampilkan yang terbaru. */
export function saringLuar(teks: string): string | null {
  const t = teks.trim().slice(0, 100);
  if (!t) return null;
  const id = /^VT\d{6}L(\d{4,9})$/i.exec(t)?.[1];
  return ['platform_ref', 'supplier_ref', 'game', 'product', 'note', 'platform_name', 'target', 'nickname'].map((k) => `${k}.ilike.${ilikeBerisi(t)}`).join(',') + (id ? `,id.eq.${Number(id)}` : '');
}

export const KOLOM_LUAR = 'id,supplier_id,supplier_ref,platform_name,platform_ref,game,product,qty,sale,fee,coins,cost,status,coins_returned,note,occurred_at,target,nickname,buyer_paid_at,supplier_paid_at,done_at';
export interface PesananLuar {
  id: number; supplier_id: number; supplier_ref: string | null; platform_name: string | null; platform_ref: string | null;
  game: string; product: string;
  /** Jumlah barang. sale, fee, coins, dan cost adalah total semuanya. */
  qty: number; sale: number; fee: number; coins: number; cost: number;
  status: string; coins_returned: boolean | null; note: string | null; occurred_at: string;
  target: string | null; nickname: string | null; buyer_paid_at: string | null; supplier_paid_at: string | null; done_at: string | null;
}

/** Nomor invoice pesanan luar: tanggal WIB dan id. Keduanya tidak pernah berubah, jadi tidak perlu disimpan. */
export const invoiceLuar = (o: Pick<PesananLuar, 'id' | 'occurred_at'>): string =>
  `VT${keWib(new Date(o.occurred_at)).slice(2, 10).replaceAll('-', '')}L${String(o.id).padStart(4, '0')}`;

/** Bentuk yang sama dengan pesanan Sancay, untuk daftar Pesanan dan dokumen cetak. `luar` hanya untuk CMS. */
export function pesananLuar(o: PesananLuar) {
  const ok = o.status === 'success';
  return {
    luar: o, invoice: invoiceLuar(o), status: o.status, game_name: o.game, product_name: o.product, jumlah: o.qty, target: o.target ?? '',
    nickname: o.nickname, ref: o.platform_ref, dibayar: o.buyer_paid_at, done_at: o.done_at,
    price: o.sale, total: o.sale, pay_name: o.platform_name ?? 'Pembayaran langsung',
    created_at: o.occurred_at, paid_at: ok ? o.occurred_at : null, tanpaRiwayat: true,
  };
}

/**
 * Isi kolom angka saat diketik: selain angka dibuang, titik ribuan dipasang sendiri.
 * Koma = desimal (paling banyak 2 angka), kecuali jelas dipakai sebagai ribuan ("151,050").
 * `tempel`: teks utuh dari tempat lain, jadi ".50" atau ",00" di akhir dibaca sebagai desimal.
 */
export function rapikanAngka(teks: string, desimal: 0 | 2, tempel = false): string {
  let t = teks.replace(/^\s*rp\.?/i, '').replace(/[^\d.,]/g, '');
  if (tempel) {
    const m = /^(.*\d)[.,](\d{1,2})$/.exec(t);
    t = m ? `${m[1].replace(/\D/g, '')},${desimal ? m[2] : ''}` : t.replace(/\D/g, '');
  }
  const ribuan = /^\d{1,3},\d{3}$/.test(t);
  const koma = ribuan ? -1 : t.indexOf(',');
  const adaDesimal = koma >= 0 && (desimal === 2 || tempel);
  const bulat = (adaDesimal ? t.slice(0, koma) : t).replace(/\D/g, '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+$)/g, '.');
  return adaDesimal && desimal ? `${bulat || '0'},${t.slice(koma + 1).replace(/\D/g, '').slice(0, 2)}` : bulat;
}
