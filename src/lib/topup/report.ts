// Lapor pesanan Vanillate Store lewat WhatsApp (halaman /support#lapor-pesanan).
//
// Logika murni tanpa DOM dan tanpa import.meta.env supaya bisa dites dengan
// node --test. Komponen StoreOrderReport memakai fungsi di sini lalu membuka
// wa.me; website tidak mengirim apa pun, pembeli tetap yang menekan Kirim.
//
// Aturan: kunci akses pesanan (`k`) TIDAK pernah masuk ke pesan. Admin cukup
// mencari nomor invoice di /admin/topup.

export const INVOICE_RE = /^VT[0-9]{6}[A-Z0-9]{8}$/;

export interface ReportProblem {
  id: string;
  label: string;
  /** Arahan singkat di bawah pilihan supaya laporan langsung lengkap. */
  hint: string;
  /** Catatan wajib diisi untuk masalah ini. */
  needsNote: boolean;
}

export const REPORT_PROBLEMS: ReportProblem[] = [
  {
    id: 'belum-masuk',
    label: 'Pesanan belum masuk',
    hint: 'Status Berhasil tetapi item belum ada di akun game. Tulis kapan terakhir kamu mengecek.',
    needsNote: false,
  },
  {
    id: 'status-tetap',
    label: 'Sudah bayar, status belum berubah',
    hint: 'Status masih Menunggu pembayaran padahal saldo atau rekeningmu sudah terpotong. Siapkan bukti bayar untuk dikirim di WhatsApp.',
    needsNote: false,
  },
  {
    id: 'salah-id',
    label: 'Salah isi ID akun',
    hint: 'Tulis ID akun (dan server bila ada) yang benar di catatan.',
    needsNote: true,
  },
  {
    id: 'pengembalian',
    label: 'Pengembalian dana atau saldo',
    hint: 'Untuk transfer, tulis bank atau e-wallet dan nomor tujuan di catatan. Saldo bisa dipilih sendiri di halaman invoice.',
    needsNote: false,
  },
  {
    id: 'lainnya',
    label: 'Lainnya',
    hint: 'Ceritakan masalahnya di catatan.',
    needsNote: true,
  },
];

export const NOTE_MAX = 500;

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/** Tanggal dari nomor invoice (VTyymmdd…), mis. "14 Des 2026". Kosong bila tidak valid. */
export function invoiceDate(invoice: string): string {
  const m = /^VT(\d{2})(\d{2})(\d{2})/.exec(invoice);
  if (!m) return '';
  const bulan = Number(m[2]);
  const hari = Number(m[3]);
  if (bulan < 1 || bulan > 12 || hari < 1 || hari > 31) return '';
  return `${hari} ${BULAN[bulan - 1]} 20${m[1]}`;
}

export function normalizeInvoice(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, '').toUpperCase();
}

/**
 * Invoice yang pernah dibuat di perangkat ini, dari kunci localStorage
 * `topup:<invoice>`. Terbaru dulu (urutan nomor invoice mengikuti tanggal),
 * tanpa duplikat, paling banyak `limit`.
 */
export function localInvoices(keys: Iterable<string>, limit = 5): string[] {
  const set = new Set<string>();
  for (const k of keys) {
    if (typeof k !== 'string' || !k.startsWith('topup:')) continue;
    const inv = k.slice(6);
    if (INVOICE_RE.test(inv)) set.add(inv);
  }
  return [...set].sort((a, b) => b.localeCompare(a)).slice(0, limit);
}

/** Ringkasan pesanan yang ikut di laporan. Semua opsional selain invoice. */
export interface ReportOrder {
  invoice: string;
  game_name?: string | null;
  product_name?: string | null;
  target?: string | null;
  zone?: string | null;
  status?: string | null;
  status_label?: string | null;
  total?: number | null;
  credit_used?: number | null;
  created_at?: string | null;
}

export interface ReportDraft {
  order: ReportOrder;
  problemId: string;
  note: string;
  /** Teks waktu sudah diformat oleh pemanggil (zona waktu browser). */
  createdText?: string;
  /** Teks total sudah diformat oleh pemanggil (rupiah). */
  totalText?: string;
  /** Alamat situs untuk tautan cek admin, tanpa garis miring di akhir. */
  siteUrl?: string;
}

/** Pesan error untuk pembeli, atau null bila laporan siap dikirim. */
export function validateReport(d: { invoice: string; problemId: string; note: string }): string | null {
  if (!INVOICE_RE.test(d.invoice)) return 'Pilih pesanan atau tulis nomor invoice yang benar (contoh VT261214A1B2C3D4).';
  const p = REPORT_PROBLEMS.find((x) => x.id === d.problemId);
  if (!p) return 'Pilih masalahnya dulu.';
  const note = d.note.trim();
  if (p.needsNote && note.length < 5) return p.id === 'salah-id' ? 'Tulis ID akun yang benar di catatan.' : 'Ceritakan masalahnya di catatan.';
  if (note.length > NOTE_MAX) return `Catatan paling banyak ${NOTE_MAX} karakter.`;
  return null;
}

const bersih = (s: unknown) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

/** Teks WhatsApp. Baris yang datanya tidak ada dilewati. */
export function buildReportMessage(d: ReportDraft): string {
  const o = d.order;
  const p = REPORT_PROBLEMS.find((x) => x.id === d.problemId);
  const akun = bersih(o.target) ? `${bersih(o.target)}${bersih(o.zone) ? ` (${bersih(o.zone)})` : ''}` : '';
  const baris: [string, string][] = [
    ['Invoice', o.invoice],
    ['Game', bersih(o.game_name)],
    ['Produk', bersih(o.product_name)],
    ['ID akun', akun],
    ['Status di web', bersih(o.status_label)],
    ['Waktu pesan', bersih(d.createdText)],
    ['Total', bersih(d.totalText)],
  ];
  const out = ['Halo Vanillate Store, saya mau melaporkan pesanan.', ''];
  for (const [k, v] of baris) if (v) out.push(`${k}: ${v}`);
  out.push('', `Masalah: ${p?.label ?? 'belum dipilih'}`);
  const note = d.note.trim().slice(0, NOTE_MAX);
  if (note) out.push(`Catatan: ${note}`);
  if (d.siteUrl) out.push('', `Cek admin: ${d.siteUrl}/admin/topup/?q=${o.invoice}`);
  return out.join('\n');
}
