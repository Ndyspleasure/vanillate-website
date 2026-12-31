// Supplier VCGamers Mitra di CMS: teks untuk hasil `sys.eragim.vcgamers.*` (docs/TOPUP.md §3r).
// Aturan pembelian ada di repo bot (eragim/vcgamers.js), di sini hanya menerjemahkan keadaannya.

export interface SambunganVcg { nama: string; q: string; region: string; id: string; item: string; kategori: string }
export interface VariasiVcg { id: string; item: string; harga: number; aktif: boolean; grup: string }
export interface HasilVariasi { q: string; region: string; kategori: string; pada: number; jumlah: number; variasi: VariasiVcg[] }
export interface StatusVcg {
  aktif: boolean; mode: 'mati' | 'setuju' | 'otomatis'; dimuat: boolean; henti: string | null; hidupPada: number | null;
  lokal?: { siap: boolean; sidik: string | null; dipasang: number | null; terhubung: boolean; sejak: number | null; masuk: boolean | null; galat: string | null };
  selesai: number; minSelesai: number; produk: SambunganVcg[]; belum: string[];
  baca: { q: string; region: string; menunggu: boolean; galat: string | null; kategori: string | null; jumlah: number } | null;
}

const LAMA_MS = 15 * 60_000;

/** Satu kalimat keadaan. `siap` = sakelarnya boleh dinyalakan. */
export function keadaanVcg(s: StatusVcg, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.dimuat) return { teks: 'Bot Eragim di VPS belum memuat VCGamers. Perbarui bot, lalu restart Bot Eragim.', siap: false };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.henti) return { teks: `Pembelian VCGamers berhenti: ${s.henti}${/login/i.test(s.henti) ? '' : ' Setelah diperbaiki, restart Bot Eragim.'}`, siap: true };
  if (!s.aktif) return { teks: 'VCGamers mati. Pesanannya hanya dikabarkan di Discord.', siap: true };
  if (!s.lokal?.terhubung) return { teks: 'VCGamers menyala, tetapi komputernya tidak tersambung. Pesanannya menunggu. Buka halaman Komputer VCGamers.', siap: true };
  if (s.mode === 'mati') return { teks: 'VCGamers menyala, tetapi Bot Eragim sedang mati. Pilih modenya di halaman Bot Eragim.', siap: true };
  if (!s.produk.length) return { teks: 'VCGamers menyala, tetapi belum ada produk yang disambungkan.', siap: true };
  return { teks: s.selesai < s.minSelesai ? 'VCGamers menyala. Pesanan pertama selalu menunggu persetujuanmu, juga di mode Otomatis.' : 'VCGamers menyala dan mengikuti mode Bot Eragim.', siap: true };
}

/** Keadaan pembacaan daftar variasi yang terakhir diminta. */
export function keadaanBaca(b: StatusVcg['baca']): string {
  if (!b) return '';
  if (b.menunggu) return 'Bot sedang membaca produknya di VCGamers. Tekan Muat ulang sebentar lagi.';
  if (b.galat) return `Gagal membaca: ${b.galat}`;
  return b.kategori ? `${b.kategori}, ${b.jumlah} variasi.` : 'Daftarnya belum terbaca. Tekan Baca lagi.';
}

/** Keadaan komputer owner, satu paragraf. */
export function keadaanLokal(s: StatusVcg): string {
  const l = s.lokal;
  if (!l?.siap) return 'Bot Eragim di VPS belum memuat fitur ini. Perbarui bot, lalu restart Bot Eragim.';
  if (l.galat) return l.galat;
  if (!l.sidik) return 'Belum ada komputer yang dipasangkan.';
  if (!l.terhubung) return `Komputer ${l.sidik} tidak tersambung. Pastikan komputernya menyala dan jendela VCGamers Lokal terbuka.`;
  if (l.masuk === false) return `Komputer ${l.sidik} tersambung, tetapi belum login di VCGamers. Login di jendela Chrome yang dibuka VCGamers Lokal.`;
  return l.masuk ? `Komputer ${l.sidik} tersambung dan sudah login. Siap memesan.` : `Komputer ${l.sidik} tersambung. Login VCGamers sedang diperiksa.`;
}

/** Kode komputer dari teks yang ditempel owner. Kosong = tidak lengkap. */
export const rapikanKode = (teks: string): string => /^[A-Za-z0-9+/]{87}=$/.exec(teks.replace(/\s+/g, ''))?.[0] ?? '';
