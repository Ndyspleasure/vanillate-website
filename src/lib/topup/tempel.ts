// Tempel pesanan Eragim: membaca teks halaman Rincian Penjualan yang disalin owner
// (Ctrl+A, Ctrl+C). Eragim tidak punya API, dan CMS tidak pernah membuka Eragim.
// Nama pembeli di Eragim sengaja tidak dibaca. Murni, dites. docs/TOPUP.md §3n.

export interface PesananEragim {
  ref: string;
  produk: string;
  qty: number;
  /** Total semua barang, sebelum fee. */
  jual: number;
  /** Null = tidak tertulis, jadi memakai tarif platform. */
  fee: number | null;
  /** Penghasilan Akhir di Eragim, uang yang benar-benar diterima. */
  bersih: number | null;
  /** Data akun pembeli apa adanya: [label, isi]. */
  akun: [string, string][];
  /** Isian `datetime-local` WIB, sama dengan keWib. */
  dipesan: string | null;
  dibayar: string | null;
  dikirim: string | null;
}

const BULAN = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'];

/** "28 Des 2026, 16:14" menjadi "2026-12-28T16:14". Null bila bukan tanggal. */
export function waktuEragim(teks: string | undefined): string | null {
  const m = /^(\d{1,2}) (\p{L}{3,9}) (\d{4}),? (\d{1,2})[:.](\d{2})/u.exec(teks ?? '');
  if (!m) return null;
  const b = m[2].toLowerCase();
  const bulan = BULAN.indexOf(b === 'agt' || b === 'ags' ? 'agu' : b.slice(0, 3)) + 1;
  if (!bulan || +m[1] < 1 || +m[1] > 31 || +m[4] > 23 || +m[5] > 59) return null;
  return `${m[3]}-${String(bulan).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4].padStart(2, '0')}:${m[5]}`;
}

export function uraiEragim(teks: string): { ok: true; pesanan: PesananEragim } | { ok: false; error: string } {
  const b = teks.split(/[\n\r\t]+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const cari = (label: RegExp, dari = 0) => b.findIndex((x, i) => i >= dari && label.test(x));
  const sesudah = (label: RegExp) => { const i = cari(label); return i < 0 ? undefined : b[i + 1]; };
  // "Rp" dan angkanya bisa tersalin di baris terpisah.
  const uang = (label: RegExp) => {
    const i = cari(label);
    for (let n = 1; i >= 0 && n <= 3; n++) {
      const m = /^-?Rp\.?(\d{1,3}(?:\.\d{3})+|\d+)$/i.exec(b.slice(i + 1, i + 1 + n).join('').replace(/\s/g, ''));
      if (m) return Number(m[1].replace(/\./g, ''));
    }
    return null;
  };
  const gagal = (error: string) => ({ ok: false as const, error });

  const ref = /\bERG\/[A-Z]{1,5}-\d{6,20}\b/i.exec(teks)?.[0].toUpperCase();
  const info = cari(/^informasi produk$/i);
  if (!ref || info < 0) return gagal('Teks ini bukan halaman rincian penjualan Eragim. Buka satu pesanan, tekan Ctrl+A lalu Ctrl+C, dan tempel lagi.');
  if (new Set(teks.toUpperCase().match(/\bERG\/[A-Z]{1,5}-\d{6,20}\b/g)).size > 1) return gagal('Ada lebih dari satu nomor pesanan. Tempel satu pesanan saja.');

  const akhir = cari(/^informasi pembayaran$/i, info);
  const bagian = b.slice(info + 1, akhir < 0 ? undefined : akhir);
  const jumlah = bagian.filter((x) => /^\d{1,3}x$/i.test(x));
  const produk = bagian[0] ?? '';
  if (!produk || !jumlah.length) return gagal('Nama atau jumlah produk tidak terbaca. Salin seluruh halaman, atau isi formulir sendiri.');
  if (jumlah.length > 1) return gagal('Pesanan ini berisi lebih dari satu produk. Isi formulir sendiri untuk setiap produk.');
  const jual = uang(/^subtotal produk$/i);
  if (jual === null) return gagal('Harga jual tidak terbaca. Salin seluruh halaman, atau isi formulir sendiri.');

  const akun: [string, string][] = [];
  const mulai = bagian.findIndex((x) => /^data akun$/i.test(x));
  if (mulai >= 0) {
    const henti = bagian.findIndex((x, i) => i > mulai && /^(catatan (dari|untuk) |(kirim|batalkan) pesanan$)/i.test(x));
    const isi = bagian.slice(mulai + 1, henti < 0 ? undefined : henti);
    // Label dan isi selalu berpasangan. Ganjil = ada yang kosong atau berbeda, jadi jangan menebak.
    if (isi.length % 2) return gagal('Data akun pembeli tidak terbaca pasti. Isi formulir sendiri supaya tidak salah kirim.');
    for (let i = 0; i < isi.length; i += 2) akun.push([isi[i], isi[i + 1]]);
  }
  return {
    ok: true,
    pesanan: {
      ref, produk, qty: parseInt(jumlah[0], 10), jual, fee: uang(/^biaya layanan$/i), bersih: uang(/^penghasilan akhir$/i), akun,
      dipesan: waktuEragim(sesudah(/^waktu pemesanan$/i)), dibayar: waktuEragim(sesudah(/^waktu pembayaran$/i)), dikirim: waktuEragim(sesudah(/^waktu pengiriman$/i)),
    },
  };
}

/** Teks pesanan dari tautan bot Eragim (`#tempel=` base64url). Null bila bukan tautan itu. */
export function teksDariTautan(hash: string): string | null {
  const m = /^#tempel=([\w-]{1,20000})$/.exec(hash);
  if (!m) return null;
  try {
    const biner = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(biner, (c) => c.charCodeAt(0)));
  } catch { return null; }
}

const ZONE = /server|zone|zona/i;
/** Kolom Order Manual. Null = isinya harus dicocokkan owner karena kolomnya lebih banyak. */
export function kolomAkun(akun: [string, string][]): { target: string; zone: string } | null {
  const zone = akun.filter(([l]) => ZONE.test(l));
  const id = akun.filter(([l]) => !ZONE.test(l));
  return id.length === 1 && zone.length <= 1 ? { target: id[0][1], zone: zone[0]?.[1] ?? '' } : null;
}

/** Kolom Data akun Pesanan Luar, ditulis supaya barisAkun membacanya sebagai baris berlabel. */
export const teksAkun = (akun: [string, string][]): string =>
  akun.map(([l, v]) => `${/username/i.test(l) ? 'Username' : l.replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim()}: ${v}`).join(', ');

/** Nama game yang sudah pernah dicatat dan tertulis di nama produk. Kosong = owner mengisi sendiri. */
export function tebakGame(produk: string, pernah: string[]): string {
  const p = produk.toLowerCase();
  const ada = [...new Set(pernah)].filter((g) => g.trim().length > 2 && p.includes(g.trim().toLowerCase())).sort((a, b) => b.length - a.length)[0];
  return ada ?? (/\b(roblox|robux)\b/.test(p) ? 'Roblox' : '');
}

/** Yang harus diperiksa owner sebelum mengeluarkan uang. */
export function ingatEragim(p: PesananEragim, tercatat: string | null): string[] {
  const out: string[] = [];
  if (tercatat) out.push(`Nomor pesanan ini sudah tercatat di ${tercatat}. Jangan diproses dua kali.`);
  if (!p.dibayar) out.push('Waktu Pembayaran tidak ada di halaman. Pastikan pembeli sudah membayar sebelum kamu memproses.');
  if (p.dikirim) out.push('Pesanan ini sudah ditandai terkirim di Eragim. Jangan dikirim lagi, cukup dicatat.');
  // Diskon atau potongan lain belum pernah terlihat contohnya, jadi tidak dihitung sendiri.
  if (p.bersih !== null && p.fee !== null && p.jual - p.fee !== p.bersih) out.push(`Penghasilan Akhir di Eragim Rp${p.bersih.toLocaleString('id-ID')}, berbeda dari harga dikurangi fee. Mungkin ada diskon. Sesuaikan harga atau fee supaya labanya benar.`);
  if (!p.akun.length) out.push('Data akun pembeli tidak ada. Isi sendiri dari chat.');
  return out;
}

export const BALASAN = 'Pesanan sudah terkirim, silakan cek di akun kamu. Terima kasih sudah belanja di Vanillate Store 😊🙏';
