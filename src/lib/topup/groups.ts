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
