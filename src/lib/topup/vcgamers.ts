// Supplier VCGamers Mitra di CMS: teks untuk hasil `sys.eragim.vcgamers.*` (docs/TOPUP.md §3r).
// Aturan pembelian ada di repo bot (eragim/vcgamers.js), di sini hanya menerjemahkan keadaannya.

export interface SambunganVcg { nama: string; q: string; region: string; id: string; item: string; kategori: string }
export interface VariasiVcg { id: string; item: string; harga: number; aktif: boolean; grup: string }
export interface HasilVariasi { q: string; region: string; kategori: string; pada: number; jumlah: number; variasi: VariasiVcg[] }
export interface StatusVcg {
  aktif: boolean; mode: 'mati' | 'setuju' | 'otomatis'; dimuat: boolean; henti: string | null; hidupPada: number | null;
  login?: { pada: number; keadaan: 'dibuka' | 'berhasil' | 'habis' | 'gagal'; pesan: string | null } | null;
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

/** Titik di gambar layar menjadi titik di halaman bot, walau gambarnya diperkecil. */
export function titik(x: number, y: number, kotak: { left: number; top: number; width: number; height: number }, asli: { lebar: number; tinggi: number }) {
  return { x: Math.round((x - kotak.left) / kotak.width * asli.lebar), y: Math.round((y - kotak.top) / kotak.height * asli.tinggi) };
}

/** Kenapa layar login tidak tersambung, dari status bot. */
export function sebabLogin(s: StatusVcg | null, pada: number): string {
  const l = s?.login;
  if (!l || l.pada !== pada) return 'Bot Eragim belum membuka layarnya. Periksa prosesnya di VPS, lalu coba lagi.';
  if (l.keadaan === 'berhasil') return 'Login berhasil.';
  if (l.keadaan === 'gagal') return l.pesan ?? 'Browser di VPS gagal dibuka. Coba lagi.';
  if (l.keadaan === 'habis') return 'Waktu login habis. Buka lagi layarnya.';
  return 'Layarnya sudah dibuka di VPS, tetapi belum tersambung. Periksa alamat vcgamers-login.vanillate.id di Cloudflare Tunnel.';
}
