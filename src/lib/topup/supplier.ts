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
export function modalKoin(saldo: { coins: number; value: number }, koin: number): number | null {
  if (koin <= 0 || koin > saldo.coins) return null;
  return koin === saldo.coins ? saldo.value : Math.min(saldo.value, Math.round((saldo.value * koin) / saldo.coins));
}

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
  const adjust = { payout_diff: n(l.adjust.payout_diff), correction_loss: n(l.adjust.correction_loss), cancel_loss: n(l.adjust.cancel_loss) };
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
    laba_akhir: money.profit + adjust.payout_diff - adjust.correction_loss - adjust.cancel_loss,
  };
}

/** Isian `datetime-local` dari sebuah waktu, selalu WIB (sama dengan laporan). */
export const keWib = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);
/** Kebalikan `keWib`: waktu berzona untuk database. Null bila kosong. */
export const dariWib = (v: string): string | null => (v ? `${v}:00+07:00` : null);

/** Saringan `or` PostgREST untuk kolom cari Pesanan Luar. Null = tampilkan yang terbaru. */
export function saringLuar(teks: string): string | null {
  const t = teks.trim().slice(0, 100);
  return t ? ['platform_ref', 'supplier_ref', 'game', 'product', 'note', 'platform_name'].map((k) => `${k}.ilike.${ilikeBerisi(t)}`).join(',') : null;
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
