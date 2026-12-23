// Khusus build (frontmatter Astro): daftar game yang disimpan npm prebuild.
import { readFileSync } from 'node:fs';
import { bacaSimpanan } from './kartu';

const teks = (() => { try { return readFileSync('node_modules/.cache/topup-katalog.json', 'utf8'); } catch { return null; } })();
export const simpanan = bacaSimpanan(teks);
