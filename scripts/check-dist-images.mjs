// Periksa hasil build: setiap gambar lokal (src, srcset, poster) harus ada
// berkasnya di dist/. Dijalankan CI setelah build. Pakai:
//   npm run build && node scripts/check-dist-images.mjs
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve(process.env.DIST ?? 'dist');
const rusak = new Map();
let halaman = 0;

for (const f of fs.readdirSync(DIST, { recursive: true })) {
  if (!f.endsWith('.html')) continue;
  halaman += 1;
  const html = fs.readFileSync(path.join(DIST, f), 'utf8');
  for (const [tag] of html.matchAll(/<(?:img|source|video)\b[^>]*>/g)) {
    for (const [, attr, nilai] of tag.matchAll(/\s(src|srcset|poster)="([^"]+)"/g)) {
      const daftar = attr === 'srcset' ? nilai.split(/,\s+/).map((x) => x.trim().split(/\s+/)[0]) : [nilai];
      for (const u of daftar) {
        if (!u.startsWith('/') || u.startsWith('//') || u.includes('${')) continue;
        const berkas = path.join(DIST, decodeURIComponent(u.split(/[?#]/)[0]));
        if (!fs.existsSync(berkas) || !fs.statSync(berkas).isFile()) rusak.set(u, (rusak.get(u) ?? 0) + 1);
      }
    }
  }
}

if (!halaman) throw new Error(`Tidak ada halaman di ${DIST}. Jalankan npm run build dulu.`);
for (const [u, n] of rusak) console.error(`Gambar tidak ada: ${u} (${n} kali)`);
console.log(`${halaman} halaman diperiksa, ${rusak.size} gambar rusak.`);
process.exit(rusak.size ? 1 : 0);
