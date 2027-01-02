// Model dan validasi Penarikan Saldo Vanillate Store (/topup/tarik dan /admin/topup/pencairan).
// Rekening tujuan mengikuti 7 tujuan yang didukung Penarikan Saldo Vani (Vanillate Wallet).

export type WithdrawProvider = 'bca' | 'bri' | 'bni' | 'mandiri' | 'seabank' | 'dana' | 'shopeepay';

export interface ProviderInfo {
  id: WithdrawProvider;
  label: string;
  kind: 'bank' | 'ewallet';
  placeholder: string;
  hint: string;
}

export const WITHDRAW_MIN_AMOUNT = 10_000;

export const WITHDRAW_PROVIDERS: ProviderInfo[] = [
  { id: 'bca', label: 'BCA', kind: 'bank', placeholder: 'Contoh: 1234567890', hint: '6 sampai 34 digit angka' },
  { id: 'bri', label: 'BRI', kind: 'bank', placeholder: '15 digit nomor rekening BRI', hint: 'Tepat 15 digit angka' },
  { id: 'bni', label: 'BNI', kind: 'bank', placeholder: 'Contoh: 0123456789', hint: '6 sampai 34 digit angka' },
  { id: 'mandiri', label: 'Mandiri', kind: 'bank', placeholder: 'Contoh: 1230001234567', hint: '6 sampai 34 digit angka' },
  { id: 'seabank', label: 'SeaBank', kind: 'bank', placeholder: 'Contoh: 901234567890', hint: '6 sampai 34 digit angka' },
  { id: 'dana', label: 'DANA', kind: 'ewallet', placeholder: '08xxxxxxxxxx', hint: 'Nomor HP terdaftar DANA (08... atau 628...)' },
  { id: 'shopeepay', label: 'ShopeePay', kind: 'ewallet', placeholder: '08xxxxxxxxxx', hint: 'Nomor HP terdaftar ShopeePay (08... atau 628...)' },
];

export const PROVIDER_MAP: Record<WithdrawProvider, ProviderInfo> = Object.fromEntries(
  WITHDRAW_PROVIDERS.map((p) => [p.id, p]),
) as Record<WithdrawProvider, ProviderInfo>;

export type WithdrawStatus = 'pending' | 'approved' | 'processing' | 'completed' | 'rejected' | 'cancelled';

export const WITHDRAW_STATUS: Record<WithdrawStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }> = {
  pending: { label: 'Menunggu', tone: 'warn' },
  approved: { label: 'Disetujui', tone: 'warn' },
  processing: { label: 'Diproses', tone: 'warn' },
  completed: { label: 'Berhasil', tone: 'ok' },
  rejected: { label: 'Ditolak', tone: 'bad' },
  cancelled: { label: 'Dibatalkan', tone: 'muted' },
};

export interface BuyerWithdrawal {
  id: number;
  ref: string;
  amount: number;
  provider: WithdrawProvider | string;
  account_hint: string;
  account_name: string;
  status: WithdrawStatus | string;
  note: string | null;
  admin_note: string | null;
  provider_ref: string | null;
  created_at: string;
  done_at: string | null;
}

export interface AdminWithdrawal extends BuyerWithdrawal {
  email: string;
  account_number: string;
}

export function providerLabel(id: string): string {
  return PROVIDER_MAP[id as WithdrawProvider]?.label ?? id;
}

export function withdrawStatusInfo(status: string): { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  return WITHDRAW_STATUS[status as WithdrawStatus] ?? { label: status, tone: 'muted' };
}

/**
 * Normalisasi nomor rekening/e-wallet sama persis dengan Vanillate Wallet (crypto.js):
 * - E-wallet (DANA, ShopeePay): 08... / +628... / 628... -> 628... (10 sampai 15 digit)
 * - BRI: tepat 15 digit angka
 * - Bank lain (BCA, BNI, Mandiri, SeaBank): 6 sampai 34 digit angka
 */
export function canonicalAccount(provider: string, raw: string): string | null {
  const p = PROVIDER_MAP[provider as WithdrawProvider];
  if (!p) return null;
  const s = String(raw || '').trim();
  if (!/^[0-9+\s.-]+$/.test(s)) return null;
  let d = s.replace(/[^0-9]/g, '');
  if (p.kind === 'ewallet') {
    if (d.startsWith('0')) d = `62${d.slice(1)}`;
    return /^628[0-9]{7,12}$/.test(d) ? d : null;
  }
  if (provider === 'bri') return /^[0-9]{15}$/.test(d) ? d : null;
  return /^[0-9]{6,34}$/.test(d) ? d : null;
}

export function parseNominalInput(raw: string): number {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return 0;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : 0;
}

export interface WithdrawFormValidation {
  ok: boolean;
  error?: string;
  amount?: number;
  provider?: WithdrawProvider;
  accountNumber?: string;
  accountName?: string;
  note?: string | null;
}

export function validateWithdrawForm(input: {
  amountRaw: string;
  balance: number;
  provider: string;
  accountNumber: string;
  accountName: string;
  note?: string;
  minAmount?: number;
}): WithdrawFormValidation {
  const min = input.minAmount ?? WITHDRAW_MIN_AMOUNT;
  const amount = parseNominalInput(input.amountRaw);
  if (amount < min) {
    return { ok: false, error: `Minimal penarikan saldo adalah Rp${min.toLocaleString('id-ID')}.` };
  }
  if (amount > input.balance) {
    return { ok: false, error: 'Nominal penarikan melebihi saldo yang tersedia.' };
  }
  const prov = PROVIDER_MAP[input.provider as WithdrawProvider];
  if (!prov) {
    return { ok: false, error: 'Pilih bank atau e-wallet tujuan terlebih dahulu.' };
  }
  const acc = canonicalAccount(prov.id, input.accountNumber);
  if (!acc) {
    if (prov.kind === 'ewallet') {
      return { ok: false, error: `Nomor HP ${prov.label} tidak valid. Gunakan format 08... atau 628...` };
    }
    if (prov.id === 'bri') {
      return { ok: false, error: 'Nomor rekening BRI harus terdiri dari 15 digit angka.' };
    }
    return { ok: false, error: `Nomor rekening ${prov.label} tidak valid. Tulis 6 sampai 34 digit angka.` };
  }
  const name = String(input.accountName || '').trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: 'Nama pemilik rekening harus 2 sampai 80 karakter.' };
  }
  const note = String(input.note || '').trim().slice(0, 300) || null;
  return { ok: true, amount, provider: prov.id, accountNumber: acc, accountName: name, note };
}

export function pesanWithdrawRpc(e: { message?: string; code?: string } | null | undefined, fallback: string): string {
  if (!e) return fallback;
  if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(e.code ?? '')) {
    return 'Fitur penarikan saldo belum dipasang di database (jalankan supabase/topup-withdraw.sql).';
  }
  if (e.code === '42501') return 'Halaman ini khusus owner.';
  return e.message || fallback;
}
