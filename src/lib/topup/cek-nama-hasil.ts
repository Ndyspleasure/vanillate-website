// Kartu hasil Cek nama akun di halaman beli. Murni, dites di tests/topup-cek-nama.test.ts.
export type NadaNama = 'cek' | 'ada' | 'tidak' | 'info';
export interface HasilNama { nada: NadaNama; judul: string; teks: string }

export const SEDANG_CEK: HasilNama = { nada: 'cek', judul: 'Memeriksa akun', teks: 'Tunggu sebentar.' };
export const ISI_ID: HasilNama = { nada: 'info', judul: 'Isi data akun dulu', teks: 'Masukkan ID akun, lalu cek lagi.' };

export function hasilNama(data: { found?: boolean; nickname?: string | null; message?: string | null } | null | undefined, error?: string): HasilNama {
  if (data?.found) return { nada: 'ada', judul: data.nickname || 'Akun ditemukan', teks: 'Akun ditemukan. Pastikan ini akunmu dan region yang dipilih sudah sesuai.' };
  // Server menjawab found: false juga saat layanannya mati; itu bukan ID yang salah.
  if (error || !data || !data.message || data.message.includes('tidak tersedia')) {
    return { nada: 'info', judul: 'Belum bisa diperiksa', teks: error ?? data?.message ?? 'Cek nama akun sedang tidak tersedia. Kamu tetap bisa lanjut.' };
  }
  return { nada: 'tidak', judul: 'Akun tidak ditemukan', teks: 'Periksa lagi ID, server, dan region yang dipilih.' };
}
