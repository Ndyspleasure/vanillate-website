// Salinan kecil ikon game toko: public/topup-ikon/<kunci>.webp (192 px) dan
// daftarnya di src/data/topup-ikon.json. Gambar asli sampai 2 MB dan servernya
// lambat, padahal ikon tampil 96 px (docs/TOPUP.md §3h).
// Jalan otomatis sebelum build (npm prebuild) dan hanya mengambil yang belum ada.
// Tidak pernah menggagalkan build: ikon tanpa salinan memakai gambar asli.
//   node scripts/topup-ikon.mjs            maks. 60 ikon baru
//   node scripts/topup-ikon.mjs --semua    tanpa batas jumlah
//   node scripts/topup-ikon.mjs --ulang    ambil ulang semuanya (gambar asli berubah)
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { kunciIkon } from '../src/lib/topup/ikon-kunci.mjs';

const DIR = new URL('../public/topup-ikon/', import.meta.url);
const DAFTAR = new URL('../src/data/topup-ikon.json', import.meta.url);
// Daftar game untuk ditampilkan langsung di beranda (src/lib/topup/simpanan.ts), tidak di-commit.
const SIMPANAN = new URL('../node_modules/.cache/topup-katalog.json', import.meta.url);
const UKURAN = 192;
const PARALEL = 6;
const ulang = process.argv.includes('--ulang');
const maks = ulang || process.argv.includes('--semua') ? Infinity : 60;

async function jalan() {
  await rm(SIMPANAN, { force: true });
  const url = process.env.PUBLIC_SUPABASE_URL;
  const key = process.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return console.log('[ikon] Supabase belum diatur, dilewati.');
  const { default: sharp } = await import('sharp');
  const r = await fetch(`${url}/rest/v1/rpc/topup_catalog`, {
    method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`katalog HTTP ${r.status}`);
  const katalog = await r.json();
  await mkdir(new URL('.', SIMPANAN), { recursive: true });
  await writeFile(SIMPANAN, JSON.stringify({ enabled: katalog?.enabled, games: katalog?.games, banner: katalog?.banners?.length ?? 0, bannerTeks: (katalog?.banners ?? []).some((b) => !b.image) }));
  await mkdir(DIR, { recursive: true });
  const ada = new Set((await readdir(DIR)).filter((f) => f.endsWith('.webp')).map((f) => f.slice(0, -5)));
  const tugas = new Map();
  for (const g of katalog?.games ?? []) {
    const k = kunciIkon(g.image);
    if (k && (ulang || !ada.has(k))) tugas.set(k, g.image);
  }
  const antre = [...tugas].slice(0, maks);
  let gagal = 0;
  const pekerja = async () => {
    for (let t = antre.shift(); t; t = antre.shift()) {
      try {
        const g = await fetch(t[1], { signal: AbortSignal.timeout(20_000) });
        if (!g.ok) throw new Error(`HTTP ${g.status}`);
        const buf = await sharp(Buffer.from(await g.arrayBuffer())).resize(UKURAN, UKURAN, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
        await writeFile(new URL(`${t[0]}.webp`, DIR), buf);
        ada.add(t[0]);
      } catch (e) { gagal += 1; console.warn(`[ikon] ${t[0]} dilewati: ${e.message}`); }
    }
  };
  await Promise.all(Array.from({ length: PARALEL }, pekerja));
  const baru = `${JSON.stringify([...ada].sort())}\n`;
  if (baru !== await readFile(DAFTAR, 'utf8').catch(() => '')) await writeFile(DAFTAR, baru);
  console.log(`[ikon] ${ada.size} ikon tersimpan, ${Math.min(tugas.size, maks) - gagal} baru, ${gagal} gagal.`);
}

jalan().catch((e) => console.warn(`[ikon] dilewati: ${e.message}`));
