// Harga otomatis Eragim di CMS: teks tampilan untuk `sys.eragim.harga.*` (docs/TOPUP.md §3o).
// Rumus dan aturannya ada di repo bot (eragim/harga.js), di sini hanya menampilkan.

export interface Usulan {
  nama: string; target: number; harga: number; modalLama: number; modal: number; rugi: boolean; alasan: string;
  /** Harga turun ke arah harga awal owner, karena modalnya sudah turun 24 jam. */
  turun?: boolean;
  perlu: boolean; sejak: number; keputusan: 'setuju' | 'tolak' | null; gagal: boolean;
}
export interface Riwayat { nama: string; lama: number; baru: number; modalLama: number; modal: number; pada: number }
export interface ProdukHarga { nama: string; harga: number; modal: number | null; untung: number | null; supplier?: string; hilang?: boolean; kosong?: boolean;
  /** Modal pack Sancay tempat membeli sekarang. `modal` = patokan harga jual. */
  rute?: number | null }
export interface GameSancay { slug: string; game: string; pack: string; jumlah: number }
export interface BarangSancay { id: number; slug: string; item: string; game: string }
export interface CariSancay extends BarangSancay { harga: number; tersedia: boolean }
/** `keadaan` null = belum dibaca bot. */
export interface PackSancay extends BarangSancay { harga: number | null; untung?: number | null; keadaan: 'dipakai' | 'cadangan' | 'habis' | 'hilang' | null }
export interface Sambungan { nama: string; barang: PackSancay[] }
export interface SambunganSancay {
  /** null = proses bot Eragim di VPS belum memuat Sancay. */
  kurang: string[] | null;
  produk?: Sambungan[]; diubah?: { nama: string; barang: PackSancay[] | null };
}
export type ModeHarga = 'mati' | 'setuju' | 'otomatis';
export interface StatusHarga {
  mode: ModeHarga; siap: boolean; kurang: string[]; hidupPada: number | null; biaya: number; selesai: number; minSelesai: number;
  henti: string | null; pindaiGagal: string | null; pindaiPada: number | null; total: number;
  kembar: string[]; tidakAda: string[]; riwayat: Riwayat[]; tunggu: Usulan[]; produk: ProdukHarga[];
  /** Kosong bila bot utama di VPS belum memuat Sancay. */
  sancay?: SambunganSancay;
  /** Nama produk toko yang belum punya sumber modal, untuk saran saat menyambungkan. */
  belum?: string[];
}

const LAMA_MS = 15 * 60_000;

/** Satu kalimat keadaan, dan apakah harga otomatis bisa dinyalakan. */
export function keadaanHarga(s: StatusHarga, kini = Date.now()): { teks: string; siap: boolean } {
  if (!s.siap) return { teks: 'Bot Eragim di VPS belum memuat harga otomatis. Jalankan Update & Restart, lalu Restart bot Eragim.', siap: false };
  if (s.kurang.length) return { teks: `Belum bisa dinyalakan. ${s.kurang.every((x) => x.includes('_BATAS_')) ? 'Isi dulu di halaman Batas Belanja.' : `Isi dulu di .env VPS: ${s.kurang.join(', ')}.`}`, siap: false };
  if (s.henti) return { teks: `Harga otomatis berhenti. ${s.henti} Setelah diperiksa, restart bot Eragim.`, siap: true };
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return { teks: 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.', siap: true };
  if (s.mode === 'mati') return { teks: 'Harga otomatis mati. Tidak ada harga yang dipantau atau diganti.', siap: true };
  if (s.pindaiGagal) return { teks: `Daftar harga Eragim belum terbaca: ${s.pindaiGagal}. Harga yang sudah tercatat tetap dijaga.`, siap: true };
  if (!s.pindaiPada) return { teks: 'Bot sedang mencatat harga di Eragim. Muat ulang beberapa menit lagi.', siap: true };
  return { teks: `${s.produk.length} dari ${s.total} produk toko dijaga harganya.`, siap: true };
}

/** Yang masih bisa disetujui atau ditolak owner. */
export const bisaDiputus = (u: Usulan) => u.perlu && !u.keputusan && !u.gagal;

export function labelUsulan(u: Usulan): string {
  if (u.gagal) return 'Gagal diganti. Ganti sendiri di Eragim.';
  if (u.keputusan === 'tolak') return 'Ditolak, harga tidak diganti';
  if (u.keputusan === 'setuju' || !u.perlu) return 'Menunggu giliran diganti';
  return u.rugi ? 'Sekarang rugi, menunggu persetujuanmu' : 'Menunggu persetujuanmu';
}

/** Usulan yang menunggu keputusan dulu, lalu yang rugi. */
export const urutUsulan = (x: Usulan[]) => [...x].sort((a, b) => Number(bisaDiputus(b)) - Number(bisaDiputus(a)) || Number(b.rugi) - Number(a.rugi) || a.nama.localeCompare(b.nama, 'id'));

/** Untung terkecil dulu, yang modalnya belum terbaca di akhir. */
export const urutProduk = (x: ProdukHarga[]) => [...x].sort((a, b) => (a.untung ?? Infinity) - (b.untung ?? Infinity) || a.nama.localeCompare(b.nama, 'id'));

/** Jawaban setelah menyimpan tidak memuat daftar produk, jadi dipakai yang sudah ada di halaman. */
export function gabungHarga(lama: StatusHarga | null, baru: Omit<StatusHarga, 'produk'> & { produk?: ProdukHarga[] }): StatusHarga {
  const hasil: StatusHarga = { ...baru, produk: baru.produk ?? lama?.produk ?? [], belum: baru.belum ?? lama?.belum ?? [] };
  if (!baru.sancay || baru.sancay.produk) return hasil;
  const { diubah, ...sancay } = baru.sancay;
  let produk = lama?.sancay?.produk ?? [];
  if (diubah) {
    produk = produk.filter((p) => p.nama !== diubah.nama);
    if (diubah.barang) produk = [{ nama: diubah.nama, barang: diubah.barang }, ...produk];
    hasil.belum = hasil.belum!.filter((n) => n !== diubah.nama);
  }
  hasil.sancay = { ...sancay, produk };
  return hasil;
}

/** Yang menghalangi harga Sancay dijaga, atau teks kosong. Menyambungkan tetap boleh. */
export function halanganSancay(x: SambunganSancay): string {
  if (!x.kurang) return 'Bot Eragim di VPS belum memuat Sancay. Tekan Restart bot Eragim di Kontrol Server.';
  return x.kurang.length ? `Isi dulu di .env VPS, lalu restart bot Eragim: ${x.kurang.join(', ')}.` : '';
}

export const MAKS_PACK = 10;
export const kodeBarang = (b: Pick<BarangSancay, 'slug' | 'id'>) => `${b.slug}#${b.id}`;

export function labelPack(b: PackSancay): string {
  return { dipakai: 'Beli di sini', cadangan: 'Cadangan, ada stok', habis: 'Stok habis', hilang: 'Tidak ditemukan di Sancay' }[b.keadaan ?? ''] ?? 'Belum dibaca bot';
}

export const untungRugi = (n: number, rp: (n: number) => string) => (n < 0 ? `Rugi ${rp(-n)}` : `Untung ${rp(n)}`);

/** Keterangan satu produk yang dijaga: modal dan untung, atau kenapa harganya tidak dijaga. */
export function ketProduk(p: ProdukHarga, rp: (n: number) => string): string {
  if (p.kosong) return 'Stok habis di semua pack, harga ditahan';
  if (p.hilang) return 'Barang supplier tidak ditemukan, harga tidak dijaga. Pilih ulang';
  if (p.modal === null || p.untung === null) return 'Modal belum terbaca';
  if (p.rute && p.rute !== p.modal) return `Modal sekarang ${rp(p.rute)}, ${untungRugi(p.untung + p.modal - p.rute, rp).replace(/^./, (c) => c.toLowerCase())}. Patokan pack termahal ${rp(p.modal)}, ${untungRugi(p.untung, rp).replace(/^./, (c) => c.toLowerCase())}`;
  return `Modal ${rp(p.modal)}. ${untungRugi(p.untung, rp)}`;
}

export interface BarisToko { id: number; game_slug: string; name: string; denom_label: string | null; cost: number; match_key: string | null; match_ok: boolean }
/** Nominal yang sama di pack lain menurut Gabung Pack toko, termurah dulu. Yang sudah tersambung dan yang namanya tidak yakin dibuang. */
export function pilihCadangan(barang: BarangSancay[], asal: BarisToko[], calon: BarisToko[], namaGame: Record<string, string>): CariSancay[] {
  const kunci = new Set(asal.filter((x) => x.match_ok && x.match_key).map((x) => x.match_key));
  const ada = new Set(barang.map(kodeBarang));
  return calon.filter((x) => x.match_ok && kunci.has(x.match_key) && !ada.has(kodeBarang({ slug: x.game_slug, id: x.id })))
    .sort((a, b) => a.cost - b.cost)
    .map((x) => ({ id: x.id, slug: x.game_slug, item: (x.denom_label || x.name).replace(/\s+/g, ' ').trim(), game: namaGame[x.game_slug] ?? x.game_slug, harga: x.cost, tersedia: true }));
}

/** Persen di atas yang termurah, dari semua pack yang diketahui harganya. */
export const selisihPersen = (harga: number, semua: number[]) => Math.round((harga / Math.min(harga, ...semua) - 1) * 100);
/** Pack yang lebih mahal dari ini tidak ikut Tambahkan semua, karena pack termahal menentukan harga jual. */
export const BATAS_CADANGAN = 10;
