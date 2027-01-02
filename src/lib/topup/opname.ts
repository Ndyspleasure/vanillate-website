// Model dan label untuk halaman CMS Top Up: Opname Member Pembeli (/admin/topup/opname).
// Murni TypeScript tanpa DOM supaya bisa dites langsung dengan node --test.

export type BuyerFilter = 'all' | 'credit' | 'verified' | 'need_refund';

export interface OpnameTotals {
  buyers: number;
  verified_buyers: number;
  credit_holders: number;
  credit_outstanding: number;
  credit_in: number;
  credit_out: number;
  ledger_entries: number;
  need_refund_count: number;
  need_refund_amount: number;
}

export interface OpnameMismatch {
  code: 'negative_balance' | 'missing_spend' | 'missing_return' | 'missing_refund_credit' | 'email_mismatch' | string;
  email: string | null;
  invoice: string | null;
  expected: number;
  actual: number;
  detail: string;
}

export interface OpnameResult {
  ok: boolean;
  checked_at: string;
  totals: OpnameTotals;
  mismatch_count: number;
  mismatches: OpnameMismatch[];
}

export interface BuyerRow {
  email: string;
  verified: boolean;
  balance: number;
  orders_count: number;
  success_count: number;
  total_spent: number;
  credit_used_total: number;
  need_refund_count: number;
  ledger_count: number;
  last_activity: string | null;
}

export interface BuyerListResult {
  rows: BuyerRow[];
  total_match: number;
  page: number;
  has_more: boolean;
}

export interface BuyerLedgerItem {
  id: number;
  kind: 'refund' | 'spend' | 'return' | 'late' | string;
  amount: number;
  invoice: string;
  note: string | null;
  created_at: string;
}

export interface BuyerOrderItem {
  invoice: string;
  game_name: string;
  product_name: string;
  target: string;
  total: number;
  credit_used: number;
  status: string;
  refund_choice: string | null;
  manual: boolean;
  paid_at: string | null;
  created_at: string;
}

export interface BuyerDetailResult {
  summary: {
    email: string;
    verified: boolean;
    balance: number;
    credit_in: number;
    credit_out: number;
    ledger_count: number;
    orders_count: number;
    success_count: number;
    total_spent: number;
    need_refund_count: number;
  };
  ledger: BuyerLedgerItem[];
  orders: BuyerOrderItem[];
  mismatches: Omit<OpnameMismatch, 'email'>[];
}

export const FILTER_TABS: { id: BuyerFilter; label: string }[] = [
  { id: 'all', label: 'Semua member' },
  { id: 'credit', label: 'Punya saldo' },
  { id: 'verified', label: 'Akun terverifikasi' },
  { id: 'need_refund', label: 'Perlu refund' },
];

export const LEDGER_KIND_LABEL: Record<string, string> = {
  refund: 'Refund ke saldo',
  spend: 'Dipakai belanja',
  return: 'Saldo kembali',
  late: 'Bayar terlambat',
  withdraw_hold: 'Penarikan saldo',
  withdraw_refund: 'Penarikan dikembalikan',
};

export const ORDER_STATUS_LABEL: Record<string, string> = {
  unpaid: 'Belum dibayar',
  paid: 'Sudah dibayar',
  processing: 'Diproses',
  success: 'Berhasil',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  refunded: 'Dikembalikan',
};

export const MISMATCH_LABEL: Record<string, string> = {
  negative_balance: 'Saldo negatif',
  missing_spend: 'Selisih pemakaian saldo',
  missing_return: 'Saldo belum kembali',
  missing_refund_credit: 'Selisih refund ke saldo',
  email_mismatch: 'Email ledger berbeda',
  missing_withdraw_hold: 'Selisih tahan penarikan',
  missing_withdraw_refund: 'Selisih pengembalian penarikan',
};

export function normalizeFilter(raw: string | null | undefined): BuyerFilter {
  if (raw === 'credit' || raw === 'verified' || raw === 'need_refund') return raw;
  return 'all';
}

export function ledgerKindLabel(kind: string): string {
  return LEDGER_KIND_LABEL[kind] ?? kind;
}

export function orderStatusLabel(status: string): string {
  return ORDER_STATUS_LABEL[status] ?? status;
}

export function mismatchLabel(code: string): string {
  return MISMATCH_LABEL[code] ?? code;
}

export function formatSignedRp(amount: number): string {
  const n = Math.round(Number(amount) || 0);
  const abs = Math.abs(n).toLocaleString('id-ID');
  if (n > 0) return `+Rp${abs}`;
  if (n < 0) return `−Rp${abs}`;
  return 'Rp0';
}

export function pesanOpnameRpc(e: { message?: string; code?: string } | null | undefined, fallback: string): string {
  if (!e) return fallback;
  if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code ?? '')) {
    return 'Fungsi opname pembeli belum dipasang di database (jalankan supabase/topup-opname.sql).';
  }
  if (e.code === '42501') return 'Halaman ini khusus owner.';
  return e.message || fallback;
}

export function ringkasHasilOpname(r: OpnameResult): string {
  if (r.ok) {
    return `Semua catatan cocok. ${r.totals.buyers.toLocaleString('id-ID')} member pembeli, ${r.totals.credit_holders.toLocaleString('id-ID')} memegang saldo aktif.`;
  }
  return `Ditemukan ${r.mismatch_count.toLocaleString('id-ID')} selisih antara buku saldo dan pesanan. Periksa daftar di bawah sebelum melakukan tindakan.`;
}

export function linkPesananInvoice(invoice: string): string {
  return `/admin/topup?q=${encodeURIComponent(invoice)}`;
}
