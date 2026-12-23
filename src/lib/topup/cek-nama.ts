// Pencocokan otomatis kode Cek nama Sancay (GET /nickname/games) dengan game di
// toko, untuk /admin/topup/katalog. Murni, dites di tests/topup-cek-nama.test.ts.
// Tanpa tebakan mirip: nama harus sama setelah region dan kata umum dibuang.
// Kode yang salah menampilkan nama orang lain, jadi yang ragu tidak dicentang.
import { ALIAS, normCari } from './groups.ts';

export interface KodeNama { code: string; label: string; type?: string; zone_required?: boolean }
export interface GameNama {
  slug: string; name: string; group_name?: string | null; variant_label?: string | null;
  fields?: { name: string }[] | null; nickname_code?: string | null;
}
export interface Usulan { slug: string; name: string; code: string; label: string; yakin: boolean; alasan: string }
export interface HasilCocok { usulan: Usulan[]; tanpa: { slug: string; name: string; alasan: string }[]; sudah: number }

/** Nama region lengkap (boleh di mana saja), yang lebih panjang lebih dulu. */
const REGION_KATA: [string, string][] = ([
  ['ID', 'indonesia'], ['BR', 'brazil', 'brasil'], ['PH', 'philippines', 'philippine', 'filipina'], ['MY', 'malaysia'], ['SG', 'singapore', 'singapura'],
  ['TH', 'thailand'], ['VN', 'vietnam'], ['IN', 'india'], ['TW', 'taiwan'], ['KR', 'korea'], ['JP', 'japan', 'jepang'], ['KH', 'cambodia', 'kamboja'],
  ['CN', 'china'], ['PK', 'pakistan'], ['BD', 'bangladesh'], ['CA', 'canada', 'kanada'], ['SA', 'saudi arabia', 'arab saudi'], ['RU', 'russia', 'rusia'],
  ['TR', 'turkey', 'turki', 'turkiye'], ['US', 'united states', 'amerika', 'usa'], ['EU', 'europe', 'eropa'], ['MENA', 'middle east', 'timur tengah', 'mena'],
  ['LATAM', 'latin america', 'amerika latin', 'latam'], ['SEA', 'southeast asia', 'asia tenggara', 'sea'], ['ASIA', 'asia'], ['GLOBAL', 'global'], ['CIS', 'cis'],
] as string[][]).flatMap(([kode, ...kata]) => kata.map((k): [string, string] => [k, kode])).sort((a, b) => b[0].length - a[0].length);
const REGION_KODE = new Set(REGION_KATA.map(([, k]) => k));

const regionUtuh = (s: string): string | null => {
  const n = normCari(s).trim();
  return REGION_KATA.find(([k]) => k === n)?.[1] ?? (REGION_KODE.has(n.toUpperCase()) ? n.toUpperCase() : null);
};

/** Pisahkan nama game dari region: "Garena Free Fire (BR)" menjadi { kunci: "free fire", region: "BR" }. */
export function uraiNama(nama: string): { kunci: string; region: string | null } {
  let region: string | null = null;
  let s = (nama ?? '').replace(/\(([^()]*)\)/g, (_, isi: string) => {
    const r = regionUtuh(isi) ?? regionUtuh(isi.split('/')[0]);
    if (r) { region ??= r; return ' '; }
    return ` ${isi} `;
  }).trim();
  // Kode dua huruf di luar kurung hanya dianggap region bila huruf besar di akhir ("Free Fire BR").
  const akhir = /[\s-]([A-Z]{2})$/.exec(s);
  if (!region && akhir && REGION_KODE.has(akhir[1])) { region = akhir[1]; s = s.slice(0, akhir.index); }
  let n = normCari(s);
  for (const [kata, kode] of REGION_KATA) {
    if (n.includes(` ${kata} `)) { region ??= kode; n = n.replace(` ${kata} `, ' '); }
  }
  n = n.replace(/ (garena|direct|topup|top up|bang bang|go go|gogo)(?= )/g, '')
    .replace(/ 3rd /g, ' 3 ').replace(/ (eafc|ea sports fc|ea fc) /g, ' fc ').replace(/ tft /g, ' teamfight tactics ')
    .replace(/ league of legends wild rift /g, ' wild rift ').replace(/ teamfight tactics mobile /g, ' teamfight tactics ').trim();
  return { kunci: ALIAS[n] ?? n, region };
}

const punya = (g: GameNama, f: string) => (g.fields ?? []).some((x) => x.name === f);

export function cocokkan(games: GameNama[], kode: KodeNama[]): HasilCocok {
  const daftar = kode
    .filter((k) => k.type !== 'ewallet' && /^[a-z0-9-]{1,60}$/.test(k.code))
    .map((k) => ({ ...k, ...uraiNama(k.label) }))
    // Region kadang hanya ada di kode ("free-fire-br").
    .map((k) => { const m = /-([a-z]{2,6})$/.exec(k.code)?.[1].toUpperCase(); return { ...k, region: k.region ?? (m && REGION_KODE.has(m) ? m : null) }; });
  const out: HasilCocok = { usulan: [], tanpa: [], sudah: 0 };
  for (const g of games) {
    if (!punya(g, 'target')) continue;
    if (g.nickname_code) { out.sudah += 1; continue; }
    const nama = uraiNama(g.name);
    const region = (g.variant_label && regionUtuh(g.variant_label)) || nama.region;
    const kunci = new Set([nama.kunci, g.group_name ? uraiNama(g.group_name).kunci : ''].filter(Boolean));
    const senama = daftar.filter((k) => kunci.has(k.kunci));
    // Tanpa kode per region, kode umum berlaku untuk semua region (contoh Free Fire).
    const perRegion = senama.some((k) => k.region && k.region !== 'GLOBAL');
    const tolak = (alasan: string) => out.tanpa.push({ slug: g.slug, name: g.name, alasan });
    if (!senama.length) { tolak('tidak ada di daftar Sancay'); continue; }
    // Kode yang wajib zone tidak akan pernah berhasil di game tanpa isian zone.
    const bisa = senama.filter((k) => !k.zone_required || punya(g, 'zone'));
    if (!bisa.length) { tolak('kode butuh server atau zone, game ini tidak punya isiannya'); continue; }
    const seregion = region ? bisa.filter((k) => k.region === region) : [];
    const umum = bisa.filter((k) => !k.region || k.region === 'GLOBAL');
    const pilihan = seregion.length ? seregion : umum;
    if (!pilihan.length) { tolak('hanya ada kode untuk region lain'); continue; }
    const k = pilihan.find((x) => !x.region) ?? pilihan[0];
    const alasan = [
      pilihan.length > 1 && `ada ${pilihan.length} kode yang cocok`,
      !seregion.length && region && region !== 'GLOBAL' && perRegion && 'region lain punya kode sendiri, region ini tidak',
      punya(g, 'zone') && k.zone_required === false && 'kode tidak memakai server atau zone',
    ].filter(Boolean).join(', ');
    out.usulan.push({ slug: g.slug, name: g.name, code: k.code, label: k.label, yakin: !alasan, alasan });
  }
  return out;
}

/** Satu UPDATE per kode, bukan per game. */
export function perKode(pilih: Pick<Usulan, 'slug' | 'code'>[]): [string, string[]][] {
  const m = new Map<string, string[]>();
  for (const u of pilih) m.set(u.code, [...(m.get(u.code) ?? []), u.slug]);
  return [...m];
}
