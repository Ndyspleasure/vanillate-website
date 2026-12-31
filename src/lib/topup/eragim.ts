// Bot Eragim di CMS: teks tampilan untuk hasil perintah `sys.eragim.*` (docs/TOPUP.md §3o).
// Aturan pembelian ada di repo bot (eragim/proses.js), di sini hanya menerjemahkan keadaannya.

import { kalimatKurang, type Beli } from './batas.ts';

export interface PesananBot {
  /** Kosong dari bot lama = RierBux. */
  toko?: string;
  ref: string; judul?: string; robux: number; username: string | null; bersih: number; total: number | null;
  tahap: string; alasan: string | null; catatan?: string | null; rb: string | null; sejak: number; dibayar: boolean;
}
export interface BarangGift { id: number; slug: string; item: string; variasi: string; game: string }
export interface BarangCari extends BarangGift { harga: number; tersedia: boolean }
export type CaraServer = 'teman' | 'tautan';
export interface GiftBot {
  aktif: boolean; caraServer: CaraServer; selesai: number; minSelesai: number;
  /** Kosong bila bot utama belum memuat sakelar AI. `kurang` null = proses bot Eragim belum memuatnya. */
  ai?: { aktif: boolean; kurang: string[] | null };
  produk: (BarangGift & { nama: string })[]; belum: string[];
}
type ProdukGift = GiftBot['produk'][number];
/** Jawaban perintah dengan `ringkas`: daftar produk tidak dikirim ulang, hanya yang berubah. */
export type StatusRingkas = Omit<StatusBot, 'gift'> & {
  gift?: Omit<GiftBot, 'produk'> & { produk?: ProdukGift[]; diubah?: { nama: string; barang: BarangGift | null } };
};
export interface StatusBot {
  /** Kosong bila bot utama di VPS belum memuat fitur gift. */
  gift?: GiftBot;
  mode: 'mati' | 'setuju' | 'otomatis'; hidupPada: number | null; rierbuxHenti: string | null;
  beli: Beli | null;
  terpakai: number; selesai: number; minSelesai: number; pesanan: PesananBot[];
}

const TAHAP: Record<string, string> = {
  menunggu: 'Menunggu persetujuanmu', setuju: 'Disetujui, menunggu giliran', memesan: 'Memesan di RierBux', belumbayar: 'Memesan di RierBux',
  cek: 'Memeriksa barang dan akun di RierBux', nama: 'Menunggu username dari pembeli', yakin: 'Menunggu pembeli memastikan akunnya',
  tahan: 'Memeriksa barang dan akun di RierBux', // sisa pesanan dari versi bot yang masih menahan
  koreksi: 'Salah akun, menunggu username yang benar', periksa: 'Memeriksa akun pengganti di RierBux', pastikan: 'Menunggu pembeli memastikan akun pengganti',
  minta: 'Meminta refund ke admin RierBux', refund: 'Menunggu refund RierBux',
  siapkan: 'Menyiapkan petunjuk untuk pembeli', teman: 'Menunggu pembeli menambahkan teman', buka: 'Menunggu admin RierBux aktif', masuk: 'Menunggu pembeli masuk server',
  lapor: 'Mengabari admin RierBux', gift: 'Menunggu admin RierBux mengirim',
  kosong: 'Menunggu stok akun', akun: 'Mengirim akun lewat chat',
  membayar: 'Membayar di RierBux', diproses: 'Menunggu barang terkirim', terkirim: 'Barang terkirim, menandai di Eragim', mengirim: 'Menandai di Eragim',
  selesai: 'Selesai', ditolak: 'Ditolak', henti: 'Perlu kamu tangani',
};
export const labelTahap = (t: string, toko = 'RierBux') => (TAHAP[t] ?? t).replace('RierBux', toko);

/** Teks dan tautan menurut supplier tempat pesanan ini dibeli. */
export const tokoPesanan = (p: Pick<PesananBot, 'toko' | 'rb'>) => (p.toko === 'Stok Akun'
  ? { nama: 'Stok Akun', uang: '', tautan: '/admin/topup/eragim-akun/' }
  : p.toko === 'VCGamers'
  ? { nama: 'VCGamers', uang: 'saldo VCGamers', tautan: 'https://mitra.vcgamers.com/list-transaction' }
  : { nama: 'RierBux', uang: 'RierCoins', tautan: `https://rierbux.com/orders/${encodeURIComponent(p.rb ?? '')}` });

export const judulPesanan = (p: Pick<PesananBot, 'judul' | 'robux'>) => p.judul ?? `${p.robux.toLocaleString('id-ID')} Robux`;

/** Satu kalimat keadaan gift. */
export function keadaanGift(g: GiftBot): string {
  if (!g.aktif) return 'Gift mati. Pesanan gift hanya dikabarkan di Discord.';
  if (!g.produk.length) return 'Gift menyala, tetapi belum ada produk yang didaftarkan.';
  return g.selesai < g.minSelesai ? 'Gift menyala. Pesanan gift pertama tetap menunggu persetujuanmu, juga di mode Otomatis.' : 'Gift menyala dan mengikuti mode di atas.';
}

/** Satu kalimat keadaan AI. `bisa` = tombolnya boleh ditekan. Mematikan selalu boleh. */
export function keadaanAi(ai: GiftBot['ai']): { teks: string; bisa: boolean } {
  const kunci = !ai || !ai.kurang ? 'Perbarui dan restart bot Eragim di VPS untuk memakai AI.'
    : ai.kurang.length ? `Isi dulu di .env VPS, lalu restart bot Eragim: ${ai.kurang.join(', ')}.` : '';
  if (kunci) return { teks: `AI belum bisa dipakai. ${kunci}`, bisa: Boolean(ai?.aktif) };
  return { teks: ai!.aktif ? 'AI menyala.' : 'AI mati. Chat yang tidak dimengerti bot ditanyakan ulang ke pembeli atau diteruskan ke kamu.', bisa: true };
}

/** Lengkapi jawaban ringkas dengan daftar produk yang sudah ada di halaman. Bot lama mengirim daftar utuh. */
export function gabungStatus(lama: StatusBot | null, baru: StatusRingkas): StatusBot {
  if (!baru.gift || baru.gift.produk) return baru as StatusBot;
  const { diubah, ...gift } = baru.gift;
  let produk = lama?.gift?.produk ?? [];
  if (diubah) {
    const isi = diubah.barang ? [{ nama: diubah.nama, ...diubah.barang }] : [];
    const i = produk.findIndex((p) => p.nama === diubah.nama);
    produk = i < 0 ? [...produk, ...isi] : [...produk.slice(0, i), ...isi, ...produk.slice(i + 1)];
  }
  return { ...baru, gift: { ...gift, produk } };
}

/** Satu halaman dari baris yang memuat semua kata `q`. Nomor halaman yang lewat batas dirapatkan. */
export function potong<T>(semua: T[], teks: (x: T) => string, { q = '', hal = 1, per = 10 }) {
  const kata = q.toLowerCase().split(/\s+/).filter(Boolean);
  const cocok = kata.length ? semua.filter((x) => { const t = teks(x).toLowerCase(); return kata.every((k) => t.includes(k)); }) : semua;
  const jumlahHal = Math.max(1, Math.ceil(cocok.length / per));
  const h = Math.min(Math.max(1, hal), jumlahHal);
  const mulai = (h - 1) * per;
  const isi = cocok.slice(mulai, mulai + per);
  return { isi, hal: h, jumlahHal, info: cocok.length ? `${mulai + 1} sampai ${mulai + isi.length} dari ${cocok.length}` : 'Tidak ada yang cocok' };
}

const LAMA_MS = 15 * 60_000;

/** Satu kalimat keadaan bot, dan apakah pembelian bisa dinyalakan. */
export function keadaan(s: StatusBot, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.beli) return { teks: 'Bot Eragim versi baru belum berjalan di VPS.', siap: false };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.beli.kurang.length) return { teks: `Pembelian belum bisa dinyalakan. ${kalimatKurang(s.beli.kurang)}`, siap: false };
  if (s.rierbuxHenti) return { teks: `Pembelian berhenti: ${s.rierbuxHenti} Setelah diperbaiki, restart bot Eragim.`, siap: true };
  return { teks: 'Bot Eragim berjalan.', siap: true };
}
