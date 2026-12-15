// Grup game di katalog Vanillate Store (docs/TOPUP.md §3b). Beberapa game
// Sancay dengan nama grup sama (Free Fire Indonesia, Free Fire Brazil, ...)
// tampil sebagai SATU kartu; pembeli memilih varian di halaman beli.
// Murni (tanpa DOM dan jaringan) supaya dites di tests/topup-groups.test.ts.

export interface GameKatalog {
  slug: string;
  name: string;
  category: string | null;
  image: string | null;
  popular: boolean;
  from_price: number | null;
  group?: string | null;
  variant?: string | null;
}

export interface KartuGame {
  /** Kunci unik kartu: `g:<grup>` atau `s:<slug>`. */
  key: string;
  /** Game yang dibuka saat kartu diklik (varian pertama yang masih ada stoknya). */
  slug: string;
  name: string;
  image: string | null;
  popular: boolean;
  /** Harga termurah di antara semua varian (null = semua habis). */
  from_price: number | null;
  kategori: string[];
  varian: number;
  /** Teks pencarian (huruf kecil): nama grup, nama, dan label setiap varian. */
  cari: string;
}

const kunciGrup = (g: GameKatalog) => {
  const n = (g.group ?? '').trim().toLowerCase();
  return n ? `g:${n}` : `s:${g.slug}`;
};

/** Satukan game per grup. Urutan kartu = urutan kemunculan pertama di katalog. */
export function kelompokkan(games: GameKatalog[]): KartuGame[] {
  const peta = new Map<string, GameKatalog[]>();
  for (const g of games) {
    if (!g?.slug) continue;
    const k = kunciGrup(g);
    const list = peta.get(k);
    if (list) list.push(g); else peta.set(k, [g]);
  }
  return [...peta.entries()].map(([key, list]) => {
    const pertama = list[0];
    const buka = list.find((g) => g.from_price) ?? pertama;
    const harga = list.map((g) => g.from_price).filter((h): h is number => typeof h === 'number' && h > 0);
    const grup = key.startsWith('g:') ? (pertama.group ?? '').trim() : '';
    return {
      key,
      slug: buka.slug,
      name: grup || pertama.name,
      image: list.find((g) => g.image)?.image ?? null,
      popular: list.some((g) => g.popular),
      from_price: harga.length ? Math.min(...harga) : null,
      kategori: [...new Set(list.map((g) => g.category).filter((c): c is string => Boolean(c)))],
      varian: list.length,
      cari: [grup, ...list.flatMap((g) => [g.name, g.variant ?? ''])].join(' ').toLowerCase(),
    };
  });
}

/** Saring kartu menurut kategori (kosong = semua) dan kata kunci. */
export function saringKartu(kartu: KartuGame[], kategori: string, q: string): KartuGame[] {
  const kata = q.trim().toLowerCase();
  return kartu.filter((k) => (!kategori || k.kategori.includes(kategori)) && (!kata || k.cari.includes(kata)));
}

// ─── Halaman CMS /admin/topup/grup ───────────────────────────────────────────

/** Kode region yang sering dipakai Sancay di nama game, contoh "Garena Free Fire (ID)". */
const NAMA_REGION: Record<string, string> = {
  ID: 'Indonesia', BR: 'Brazil', PH: 'Filipina', MY: 'Malaysia', SG: 'Singapura',
  TH: 'Thailand', VN: 'Vietnam', IN: 'India', TW: 'Taiwan', KR: 'Korea', JP: 'Jepang',
  US: 'Amerika', NA: 'Amerika Utara', EU: 'Eropa', ME: 'Timur Tengah', LATAM: 'Amerika Latin',
  SEA: 'Asia Tenggara', GLOBAL: 'Global',
};

/**
 * Saran Label varian dari nama game: isi kurung terakhir ("(ID)" jadi
 * "Indonesia"), atau sisa nama setelah awalan yang sama dengan nama grup.
 * Kosong bila tidak ada saran yang masuk akal.
 */
export function saranLabel(nama: string, grup = ''): string {
  const n = (nama ?? '').trim();
  const kurung = n.match(/\(([^()]{1,30})\)\s*$/);
  if (kurung) {
    const isi = kurung[1].trim();
    return (NAMA_REGION[isi.toUpperCase()] ?? isi).slice(0, 40);
  }
  const g = grup.trim().toLowerCase();
  if (!g) return '';
  const i = n.toLowerCase().indexOf(g);
  if (i < 0) return '';
  const sisa = n.slice(i + g.length).replace(/^[\s:\-–—,]+/, '').trim();
  return sisa ? (NAMA_REGION[sisa.toUpperCase()] ?? sisa).slice(0, 40) : '';
}

export interface GameAdmin {
  slug: string;
  name: string;
  active: boolean;
  sort: number;
  group_name: string | null;
  variant_label: string | null;
}

export interface GrupAdmin {
  /** Nama grup seperti tertulis pada varian pertama. */
  nama: string;
  varian: GameAdmin[];
  aktif: number;
}

/** Pisahkan game toko menjadi grup (varian urut Urutan lalu nama) dan game tanpa grup. */
export function susunGrup(games: GameAdmin[]): { grup: GrupAdmin[]; lepas: GameAdmin[] } {
  const urut = (a: GameAdmin, b: GameAdmin) => (a.sort - b.sort) || a.name.localeCompare(b.name, 'id');
  const peta = new Map<string, GameAdmin[]>();
  const lepas: GameAdmin[] = [];
  for (const g of games) {
    if (!g?.slug) continue;
    const k = (g.group_name ?? '').trim().toLowerCase();
    if (!k) { lepas.push(g); continue; }
    const list = peta.get(k);
    if (list) list.push(g); else peta.set(k, [g]);
  }
  const grup = [...peta.values()].map((list) => {
    list.sort(urut);
    return { nama: (list[0].group_name ?? '').trim(), varian: list, aktif: list.filter((v) => v.active).length };
  }).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  return { grup, lepas: lepas.sort((a, b) => a.name.localeCompare(b.name, 'id')) };
}

/**
 * Urutan baru setelah varian `slug` dipindah satu langkah (-1 naik, +1 turun).
 * Nomor dimulai dari Urutan terkecil grup supaya posisi kartu di toko tidak
 * bergeser. Hanya varian yang nomornya berubah dikembalikan.
 */
export function pindahVarian(varian: GameAdmin[], slug: string, arah: -1 | 1): { slug: string; sort: number }[] {
  const i = varian.findIndex((v) => v.slug === slug);
  const j = i + arah;
  if (i < 0 || j < 0 || j >= varian.length) return [];
  const baru = [...varian];
  [baru[i], baru[j]] = [baru[j], baru[i]];
  const dasar = Math.min(...varian.map((v) => v.sort));
  return baru.map((v, k) => ({ slug: v.slug, sort: dasar + k })).filter((x) => varian.find((v) => v.slug === x.slug)!.sort !== x.sort);
}
