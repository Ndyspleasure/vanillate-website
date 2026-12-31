// Stok Akun Eragim di CMS: membaca tempelan dan teks tampilan (docs/TOPUP.md §3s).
// Aturan stok dan pengirimannya ada di repo bot (eragim/stok.js). Murni, dites.

export interface DataStok { id: number; produk: string; tersedia: number; terkunci: number; terkirim: number }
export interface AkunStok {
  id: number; nomor: number; status: 'tersedia' | 'terkunci' | 'terkirim'; ref: string | null; pada: number | null;
  /** Null = sudah dihapus karena lewat 90 hari. */
  isi: string | null;
  /** Pesanannya masih dikerjakan bot, jadi belum boleh diputuskan. */
  berjalan: boolean;
}
export interface StatusStok {
  aktif: boolean; mode: 'mati' | 'setuju' | 'otomatis'; hidupPada: number | null; selesai: number; minSelesai: number;
  /** Alasan fitur belum bisa dipakai, ditulis bot. */
  kendala: string | null;
  kunci: string; data: DataStok[]; belum: string[];
  batas: { huruf: number; tambah: number; tersedia: number; tipis: number };
  lihat: { data: number; isi: string } | null;
  jumlah?: number; dipakai?: number;
}

/**
 * Tempelan menjadi daftar akun. Bernomor: setiap nomor satu akun, dan baris tanpa nomor ikut akun di
 * atasnya. Tanpa nomor: setiap baris satu akun. Null = ada teks sebelum nomor pertama, jadi tidak ditebak.
 */
export function bacaTempelan(teks: string): string[] | null {
  const baris = teks.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!baris.length) return [];
  let nomor = /^\d{1,3}[.)](?:\s+|$)/;
  // "1.akun" tanpa spasi hanya dianggap nomor bila daftarnya memang dimulai dari 1.
  if (!baris.some((x) => nomor.test(x)) && /^1[.)]\S/.test(baris[0])) nomor = /^\d{1,3}[.)]/;
  if (!baris.some((x) => nomor.test(x))) return baris;
  if (!nomor.test(baris[0])) return null;
  const isi: string[][] = [];
  for (const x of baris) if (nomor.test(x)) isi.push([x.replace(nomor, '')]); else isi.at(-1)!.push(x);
  return isi.map((x) => x.filter(Boolean).join('\n'));
}

/** Keterangan di bawah kotak isian, dan apakah boleh disimpan. Bot memeriksa ulang semuanya. */
export function periksaIsian(isi: string[] | null, { ada, sisa, batas, ubah = false }: { ada: Set<string>; sisa: number; batas: StatusStok['batas']; ubah?: boolean }): { teks: string; boleh: boolean } {
  const tidak = (teks: string) => ({ teks, boleh: false });
  if (!isi) return tidak('Ada teks sebelum nomor pertama. Hapus teks itu, atau hapus semua nomornya.');
  if (!isi.length) return tidak(ubah ? 'Catatan masih kosong.' : 'Satu nomor untuk satu akun. Bisa tempel banyak sekaligus.');
  const kosong = isi.findIndex((x) => !x);
  if (kosong >= 0) return tidak(`Akun ke ${kosong + 1} masih kosong.`);
  const panjang = isi.findIndex((x) => x.length > batas.huruf);
  if (panjang >= 0) return tidak(ubah ? `Paling panjang ${batas.huruf} huruf.` : `Akun ke ${panjang + 1} lebih dari ${batas.huruf} huruf.`);
  if (new Set(isi).size !== isi.length) return tidak('Ada akun yang sama persis di daftar ini.');
  const ganda = isi.filter((x) => ada.has(x)).length;
  if (ganda) return tidak(`${ganda} akun sudah ada di Data ini.`);
  if (isi.length > batas.tambah) return tidak(`Terbaca ${isi.length} akun. Sekali simpan paling banyak ${batas.tambah}.`);
  if (!ubah && isi.length > sisa) return tidak(`Terbaca ${isi.length} akun, tetapi Data ini hanya bisa ditambah ${sisa} lagi.`);
  return { teks: ubah ? '' : `Terbaca ${isi.length} akun.`, boleh: true };
}

const LAMA_MS = 15 * 60_000;
/** Satu kalimat keadaan fitur. */
export function keadaanStok(s: StatusStok, kini = Date.now()): string {
  if (s.kendala) return s.kendala;
  if (!s.aktif) return 'Stok Akun mati. Pesanan akun hanya dikabarkan di Discord.';
  if (s.mode === 'mati') return 'Stok Akun menyala, tetapi mode di Bot Eragim masih Mati. Belum ada akun yang dikirim.';
  if (!s.hidupPada || kini - s.hidupPada > LAMA_MS) return 'Bot Eragim tidak memberi kabar lebih dari 15 menit. Periksa prosesnya di VPS.';
  return s.selesai < s.minSelesai ? 'Stok Akun menyala. Pesanan akun pertama menunggu persetujuanmu di Bot Eragim.'
    : s.mode === 'otomatis' ? 'Stok Akun menyala. Pesanan baru langsung dikirim.' : 'Stok Akun menyala. Setiap pesanan menunggu persetujuanmu di Bot Eragim.';
}

export const labelSisa = (d: DataStok, tipis: number) => (d.tersedia ? { teks: `Sisa ${d.tersedia}`, nada: d.tersedia <= tipis ? 'tipis' : 'cukup' } : { teks: 'Habis', nada: 'habis' }) as { teks: string; nada: 'cukup' | 'tipis' | 'habis' };

/** Terkunci tampil paling atas karena mungkin butuh keputusan. Terkirim: yang terbaru dulu. */
export function saring(semua: AkunStok[], terkirim: boolean, q = ''): AkunStok[] {
  const cari = q.trim().toLowerCase();
  const l = semua.filter((x) => (x.status === 'terkirim') === terkirim && (!cari || `${x.nomor} ${x.isi ?? ''} ${x.ref ?? ''}`.toLowerCase().includes(cari)));
  const kunci = (x: AkunStok) => (x.status === 'terkunci' ? 0 : 1);
  return l.sort((a, b) => (terkirim ? (b.pada ?? 0) - (a.pada ?? 0) || b.nomor - a.nomor : kunci(a) - kunci(b) || a.nomor - b.nomor));
}
