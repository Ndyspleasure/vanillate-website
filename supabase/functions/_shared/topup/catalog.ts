// ════════════════════════════════════════════════════════════════════════════
//  Top Up Vanillate: logika murni katalog besar (docs/TOPUP-KATALOG-BESAR.md).
//  Pencocokan nominal lintas pack, kunci keluarga game (Gabung Pack), kategori
//  toko, dan daftar game populer. Tanpa I/O supaya berjalan sama di Deno
//  (Edge Function) dan Node (tests/topup-catalog.test.ts).
//
//  Prinsip pencocokan: LEBIH BAIK TIDAK DIGABUNG daripada salah gabung.
//  Dua nominal dari pack berbeda hanya dianggap barang yang sama bila kunci
//  hasil uraiannya sama persis. Teks yang tidak bisa diuraikan dengan yakin
//  tetap punya kunci (teks rapi), tetapi ditandai "perlu dicek" di CMS.
// ════════════════════════════════════════════════════════════════════════════

/** Kode region di nama game Sancay, contoh "Garena Free Fire (ID)" atau "Mobile Legends (Indonesia)". */
export const REGION: Record<string, string> = {
  id: 'indonesia', idn: 'indonesia', indonesia: 'indonesia',
  ph: 'philippines', phl: 'philippines', philippines: 'philippines', filipina: 'philippines',
  my: 'malaysia', mys: 'malaysia', malaysia: 'malaysia',
  sg: 'singapore', sgp: 'singapore', singapore: 'singapore', singapura: 'singapore',
  th: 'thailand', tha: 'thailand', thailand: 'thailand',
  vn: 'vietnam', vnm: 'vietnam', vietnam: 'vietnam',
  br: 'brazil', bra: 'brazil', brazil: 'brazil', brasil: 'brazil',
  us: 'united states', usa: 'united states', 'united states': 'united states',
  uk: 'united kingdom', gb: 'united kingdom', 'united kingdom': 'united kingdom',
  ru: 'russia', rus: 'russia', russia: 'russia',
  tr: 'turkey', tur: 'turkey', turkey: 'turkey', turkiye: 'turkey',
  in: 'india', ind: 'india', india: 'india',
  tw: 'taiwan', taiwan: 'taiwan', hk: 'hong kong', 'hong kong': 'hong kong',
  kr: 'korea', korea: 'korea', jp: 'japan', japan: 'japan',
  sea: 'southeast asia', 'southeast asia': 'southeast asia',
  global: 'global', gl: 'global', intl: 'global', international: 'global',
  latam: 'latin america', 'latin america': 'latin america', me: 'middle east', 'middle east': 'middle east',
  eu: 'europe', europe: 'europe', na: 'north america', 'north america': 'north america',
};

const spaces = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Huruf kecil, tanpa aksen, tanda baca umum jadi spasi. */
export function normText(s: unknown): string {
  return spaces(String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/[·•|_]/g, ' ')
    .replace(/[’`]/g, "'"));
}

/**
 * Kunci keluarga game: judul dasar + region. Game dari pack berbeda dengan
 * kunci sama adalah calon Gabung Pack. "Mobile Legends (ID)" dan
 * "Mobile Legends (Indonesia)" sama; "Mobile Legends (Promo)" tetap berbeda.
 */
export function familyKey(name: unknown): string {
  let n = normText(name).replace(/\bpack\s*\d{1,3}\b/g, ' ');
  const parts: string[] = [];
  // Ambil semua isi kurung di ujung, satu per satu dari belakang.
  for (;;) {
    const m = /\(([^()]{1,40})\)\s*$/.exec(n);
    if (!m) break;
    parts.unshift(spaces(m[1]));
    n = n.slice(0, m.index);
  }
  const base = spaces(n.replace(/[:\-–—]+\s*$/, ''));
  const tags = parts.map((p) => REGION[p] ?? p).filter(Boolean);
  return tags.length ? `${base} (${tags.join(') (')})` : base;
}

/** Isian akun (target/zone) sama, syarat dua pack boleh digabung. */
export function sameFields(a: unknown, b: unknown): boolean {
  const sig = (f: unknown) => (Array.isArray(f) ? f : [])
    .filter((x: any) => x && (x.name === 'target' || x.name === 'zone'))
    .map((x: any) => `${x.name}:${x.required ? 1 : 0}`).sort().join(',');
  return sig(a) === sig(b);
}

// ─── Pencocokan nominal ──────────────────────────────────────────────────────

/** Satuan yang dikenali. Kata jamak dan variasi ejaan dipetakan ke satu nama. */
const UNIT: Record<string, string> = {
  diamond: 'diamond', diamonds: 'diamond', dm: 'diamond', dias: 'diamond',
  uc: 'uc', 'unknown cash': 'uc',
  cp: 'cp', vp: 'vp', 'valorant point': 'vp', 'valorant points': 'vp', rp: 'riot point', 'riot points': 'riot point', 'riot point': 'riot point',
  robux: 'robux', token: 'token', tokens: 'token', coin: 'coin', coins: 'coin',
  gem: 'gem', gems: 'gem', crystal: 'crystal', crystals: 'crystal', shell: 'shell', shells: 'shell',
  point: 'point', points: 'point', cash: 'cash', gold: 'gold', golds: 'gold', credit: 'credit', credits: 'credit',
  'genesis crystal': 'genesis crystal', 'genesis crystals': 'genesis crystal',
  'oneiric shard': 'oneiric shard', 'oneiric shards': 'oneiric shard',
  'lunite': 'lunite', 'lunites': 'lunite', 'monochrome': 'monochrome', 'polychrome': 'polychrome',
  'dragon crystal': 'dragon crystal', 'dragon crystals': 'dragon crystal',
  'm-cash': 'm-cash', 'mcash': 'm-cash', 'ticket': 'ticket', 'tickets': 'ticket', 'star': 'star', 'stars': 'star',
  'jade': 'jade', 'jades': 'jade', 'pearl': 'pearl', 'pearls': 'pearl', 'ruby': 'ruby', 'rubies': 'ruby',
  'emerald': 'emerald', 'emeralds': 'emerald', 'bell': 'bell', 'bells': 'bell', 'orb': 'orb', 'orbs': 'orb',
  'cube': 'cube', 'cubes': 'cube', 'stone': 'stone', 'stones': 'stone', 'bean': 'bean', 'beans': 'bean',
};

/** Mata uang untuk voucher dan gift card. */
const CURRENCY: Record<string, string> = {
  usd: 'usd', '$': 'usd', eur: 'eur', '€': 'eur', gbp: 'gbp', '£': 'gbp', idr: 'idr', rp: 'idr', myr: 'myr', rm: 'myr',
  sgd: 'sgd', php: 'php', thb: 'thb', vnd: 'vnd', aud: 'aud', cad: 'cad', inr: 'inr', aed: 'aed', sar: 'sar',
  jpy: 'jpy', krw: 'krw', twd: 'twd', hkd: 'hkd', brl: 'brl', try: 'try', rub: 'rub', mxn: 'mxn', pln: 'pln',
  chf: 'chf', nzd: 'nzd', zar: 'zar', sek: 'sek', nok: 'nok', dkk: 'dkk', cny: 'cny', kwd: 'kwd', qar: 'qar',
};

export interface MatchKey {
  /** Kunci pembanding. Dua nominal sama hanya bila kunci ini sama persis. */
  key: string;
  /** true = teks berhasil diuraikan (jumlah + satuan atau teks paket yang jelas). */
  confident: boolean;
  /** Satuan (diamond, uc, usd, ...) atau null untuk paket bernama. */
  unit: string | null;
  /** Jumlah total (dasar + bonus), null untuk paket bernama. */
  amount: number | null;
  /** Teks nominal tanpa nama game, untuk ditampilkan di CMS. */
  label: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Buang nama game di depan label nominal. Sancay memakai dua gaya:
 * "Mobile Legends (Philippines) - 5 Diamonds" dan "MOBILE LEGENDS 56 Diamond".
 */
export function stripGamePrefix(label: unknown, gameName: unknown): string {
  let s = spaces(String(label ?? ''));
  const g = spaces(String(gameName ?? ''));
  if (!s) return '';
  // "GAME FREE FIRE 5 Diamonds": kata GAME hanya dibuang bila langsung diikuti nama gamenya.
  if (g && /^game\s/i.test(s) && !/^game\s/i.test(g)) {
    const base = spaces(g.replace(/\([^()]*\)/g, ' ')).toLowerCase();
    if (base && s.slice(5).toLowerCase().startsWith(`${base} `)) s = spaces(s.slice(5));
  }
  if (g) {
    // Gaya 1: "<nama game> - sisa" (nama persis, huruf besar kecil diabaikan).
    const full = new RegExp(`^${escapeRe(g)}\\s*[-–—:]\\s*`, 'i');
    if (full.test(s)) return spaces(s.replace(full, '')) || s;
    // Gaya 2: kata judul dasar (tanpa kurung) di depan, contoh "MOBILE LEGENDS 56 Diamond".
    // Kurung sesudah judul hanya dibuang bila milik nama game itu sendiri (atau
    // region yang sama). Kurung lain ("(First Top-Up Bonus)", region lain) adalah
    // syarat produk dan harus tetap ada supaya tidak dicocokkan dengan nominal biasa.
    const base = spaces(g.replace(/\([^()]*\)/g, ' '));
    if (base.length >= 3) {
      const head = new RegExp(`^${escapeRe(base).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu');
      const m = head.exec(s);
      if (m) {
        const own = new Set<string>();
        for (const x of g.matchAll(/\(([^()]*)\)/g)) { const t = normText(x[1]); own.add(t); if (REGION[t]) own.add(REGION[t]); }
        let rest = s.slice(m[0].length);
        for (;;) {
          const q = /^\s*\(([^()]*)\)/.exec(rest);
          if (!q) break;
          const t = normText(q[1]);
          if (!own.has(t) && !(REGION[t] && own.has(REGION[t]))) break;
          rest = rest.slice(q[0].length);
        }
        rest = rest.replace(/^\s*[-–—:]?\s*/, '');
        if (rest.trim()) return spaces(rest);
      }
    }
    // Gaya 3: nama game disingkat di depan tanda pisah, contoh "Mobile Legends - 51 + 5 Diamonds"
    // di game "Mobile Legends Global". Hanya bila SEMUA kata awalan ada di nama game dan
    // awalan tanpa kurung atau angka: "(Philippines)" atau "(First Top-Up Bonus)" tetap ikut.
    const sep = /^([^()\d]{2,60}?)\s+[-–—:]\s+(.+)$/.exec(s);
    if (sep) {
      const words = (x: string) => normText(x.replace(/\([^()]*\)/g, ' ')).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      const own = new Set(words(g));
      const head = words(sep[1]);
      if (head.length && head.every((w) => own.has(w))) return spaces(sep[2]);
    }
  }
  return s;
}

/** "20 000", "1.000", "1,000" jadi 20000/1000; "2.5" tetap desimal. */
function parseAmount(raw: string): number | null {
  const t = raw.trim();
  if (/^\d{1,3}([ .,]\d{3})+$/.test(t)) return Number(t.replace(/[ .,]/g, ''));
  if (/^\d+([.,]\d{1,2})?$/.test(t)) return Number(t.replace(',', '.'));
  return null;
}

const NUM = String.raw`\d{1,3}(?:[ .,]\d{3})+|\d+(?:[.,]\d{1,2})?`;

/** Kata yang tidak mengubah isi nominal (boleh dibuang dari kunci). */
const FILLER = /\b(top[ -]?up|topup|instant|direct|official|pack(?:age)?)\b/g;

/**
 * Nama satuan baku. Satuan umum dipetakan (diamonds, dm, dias jadi diamond);
 * satuan khas game ("Syndicate Gold", "Delta Coins") dibakukan per kata
 * (bentuk jamak sederhana dibuang), jadi tetap harus ditulis sama untuk cocok.
 */
function unitOf(raw: string): string | null {
  const w = spaces(raw.replace(/[-–—:]+$/, ''));
  if (!w || w.length > 40) return null;
  if (UNIT[w]) return UNIT[w];
  if (CURRENCY[w]) return CURRENCY[w];
  const words = w.split(' ').map((x) => (x.length > 3 && /[^s]s$/.test(x) ? x.slice(0, -1) : x));
  const last = words[words.length - 1];
  if (UNIT[last]) words[words.length - 1] = UNIT[last];
  return words.join(' ');
}

// ─── Perapian label sebelum dicocokkan ───────────────────────────────────────
// Pack berbeda menulis barang yang sama dengan cara berbeda. Yang dirapikan hanya
// keterangan yang pasti tidak mengubah isi nominal; selain itu dibiarkan berbeda.

/** Nama wilayah tambahan di label nominal. Terpisah dari REGION supaya familyKey tidak berubah. */
const LABEL_REGION: Record<string, string> = {
  ...REGION,
  uae: 'uae', ae: 'uae', ksa: 'saudi arabia', sa: 'saudi arabia', de: 'germany', fr: 'france', ca: 'canada', canada: 'canada',
  au: 'australia', australia: 'australia', nz: 'new zealand', mx: 'mexico', es: 'spain', it: 'italy', pl: 'poland', no: 'norway',
  co: 'colombia', eg: 'egypt', bh: 'bahrain', kw: 'kuwait', qa: 'qatar', kh: 'cambodia', cambodia: 'cambodia', za: 'south africa',
};

/** Wilayah yang disebut di nama game, dengan atau tanpa kurung ("Mobile legends Turkey"). */
function ownRegions(game: string): Set<string> {
  const g = normText(game).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const out = new Set<string>();
  for (const w of g.split(' ')) if (LABEL_REGION[w]) out.add(LABEL_REGION[w]);
  for (const two of ['united states', 'united kingdom', 'hong kong']) if (g.includes(two)) out.add(two);
  return out;
}

/** Game yang nominalnya saldo atau voucher bermata uang. */
const VOUCHER_GAME = /gift card|voucher|razer gold|garena shells|karma koin|access code|steam|google play|nintendo|playstation|mycard|itunes|roblox \(/;
/** Kata merek dan kemasan yang tidak mengubah isi voucher. Kata lain membuat voucher tidak disamakan. */
const VOUCHER_WORD = new Set(['gift', 'card', 'code', 'pin', 'psn', 'playstation', 'network', 'live', 'xbox', 'nintendo', 'eshop', 'wallet',
  'itunes', 'apple', 'google', 'play', 'razer', 'gold', 'riot', 'access', 'cash', 'mycard', 'ipoints', 'karma', 'koin', 'roblox', 'steam',
  'amazon', 'netflix', 'garena', 'shells']);
const VOUCHER_CURRENCY: Record<string, string> = {
  ...CURRENCY, 'r$': 'brl', tl: 'try', won: 'krw', yen: 'jpy', euro: 'eur', cop: 'cop', egp: 'egp', bhd: 'bhd', omr: 'omr',
  point: 'point', points: 'point', ipoints: 'point',
};
/** Wilayah yang memakai tanda $ untuk mata uangnya sendiri. */
const DOLLAR_REGION = ['canada', 'australia', 'singapore', 'hong kong', 'new zealand', 'mexico', 'taiwan', 'colombia'];

/** "Razer Gold PIN (US) - USD 1" dan "1 USD" sama-sama usd:1. null = bukan voucher yang terbaca pasti. */
function voucherKey(shown: string, game: string, own: Set<string>): { unit: string; amount: number } | null {
  if (!VOUCHER_GAME.test(normText(game))) return null;
  const nums = normText(shown).match(new RegExp(NUM, 'g')) ?? [];
  if (nums.length !== 1) return null;
  const amount = parseAmount(nums[0]);
  if (!amount) return null;
  const cur = new Set<string>();
  let dollar = false;
  const text = normText(shown).replace(nums[0], ' ').replace(/hong kong/g, 'hk').replace(/r\$/g, ' brl ');
  for (const w of text.split(/[^\p{L}$€£]+/u).filter(Boolean)) {
    if (w === '$' || w === 'us$') { dollar = true; continue; }
    if (VOUCHER_CURRENCY[w]) { cur.add(VOUCHER_CURRENCY[w]); continue; }
    if (VOUCHER_WORD.has(w) || (LABEL_REGION[w] && own.has(LABEL_REGION[w]))) continue;
    return null;
  }
  if (dollar && !cur.size) {
    if (DOLLAR_REGION.some((r) => own.has(r))) return null;
    cur.add('usd');
  }
  return cur.size === 1 ? { unit: [...cur][0], amount } : null;
}

/** Ejaan lain dari paket yang sama. Hanya pasangan yang sudah diperiksa di katalog. */
const ALIAS: Record<string, string> = {
  'weekly elite pack': 'weekly elite bundle', 'weekly pass diamonds': 'weekly diamond pass', 'booyah pas': 'booyah pass',
  'membership mingguan': 'mingguan membership', 'membership bulanan': 'bulanan membership',
};

const FIRST = /\bfirst (?:top[ -]?up|recharge)(?: double)?(?: bonus)?\b/;

/**
 * Bonus top up pertama: "First Recharge: 100 Diamonds (50+50)" = "First Top Up 50 + 50 Diamonds".
 * Rincian dasar + bonus ikut kunci. "50+Bonus" (jumlah tidak tertulis) dan "500 + 500 Diamonds
 * (First Recharge)" (tidak jelas dasar atau total) sengaja tidak dibaca di sini.
 */
function firstTopUpKey(t: string): { key: string; unit: string | null; amount: number } | null {
  if (!FIRST.test(t)) return null;
  const inParen = /\(first[^()]*\)/.test(t);
  const rest = spaces(t.replace(FIRST, ' ').replace(/\(\s*\)/g, ' ').replace(/[:\-–—]/g, ' '));
  const m = new RegExp(`^(?:(${NUM})(?=[ (])\\s*)?(diamonds?)?\\s*\\(?\\s*(${NUM})\\s*\\+\\s*(${NUM})\\s*(?:bonus)?\\s*\\)?\\s*(diamonds?)?$`).exec(rest);
  if (!m) return null;
  const total = m[1] ? parseAmount(m[1]) : null; const a = parseAmount(m[3]); const b = parseAmount(m[4]);
  if (a === null || b === null || (total !== null && total !== a + b)) return null;
  if (a === b) return inParen ? null : { key: `first top-up:${a}+${b}`, unit: null, amount: a + b };
  return m[2] || m[5] ? { key: `diamond:${a + b}|first top-up bonus`, unit: 'diamond', amount: a + b } : null;
}

/** Rapikan teks nominal (sudah normText) tanpa mengubah barangnya. */
function tidyLabel(raw: string, game: string, own: Set<string>): string {
  const isOwn = (w: string) => Boolean(LABEL_REGION[w]) && own.has(LABEL_REGION[w]);
  // Wilayah milik game sendiri dan "(Instant)": dalam kurung, di ujung, atau di depan.
  let t = spaces(raw.replace(/\(([^()]*)\)/g, (all, q) => (isOwn(spaces(q)) || spaces(q) === 'instant' ? ' ' : all)));
  const words = t.split(' ');
  if (words.length > 2 && isOwn(words[words.length - 1])) words.pop();
  if (words.length > 2 && isOwn(words[0])) words.shift();
  t = words.join(' ');
  // Kata nama game di depan angka: "Magic Chess 14 Diamonds" di "Magic Chess (Malaysia)".
  const gw = new Set(normText(game).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const lead = /^([\p{L} :]+?)\s+(\d.*\p{L}.*)$/u.exec(t);
  if (lead && lead[1].split(/[ :]+/).filter(Boolean).every((w) => gw.has(w) && !UNIT[w])) t = lead[2];
  // Rincian "(39 + 3 Bonus)" hanya dibuang bila jumlahnya sama dengan angka di depannya.
  // Selisih sampai 1% adalah salah ketik Sancay ("6030 Diamond ( 5069 + 962 Bonus )").
  const det = new RegExp(`^(${NUM})\\s*([^()\\d]*)\\(\\s*(${NUM})\\s*\\+\\s*(${NUM})\\s*(?:bonus)?\\s*\\)\\s*([^()\\d]*)$`).exec(t);
  if (det && !FIRST.test(t)) {
    const n = parseAmount(det[1]); const a = parseAmount(det[3]); const b = parseAmount(det[4]);
    if (n && a !== null && b !== null && Math.abs(n - a - b) <= n * 0.01) t = spaces(`${det[1]} ${det[2]} ${det[5]}`);
  }
  // "57 + 3 Extra UC" = "57 + 3 UC".
  t = t.replace(new RegExp(`^(${NUM})\\s*\\+\\s*(${NUM})\\s*extra\\s+`), '$1 + $2 ');
  // "Monochrome x300 + 30" = "300 + 30 Monochrome"; "Weekly Diamond Pass 2x" = "Weekly Diamond Pass x2".
  const times = new RegExp(`^([a-z][a-z' -]*?)\\s+(?:x\\s?(${NUM})(\\s*\\+\\s*\\d+)?|(\\d+)x)$`).exec(t);
  if (times) t = `${times[2] ?? times[4]}${times[3] ?? ''} ${times[1]}`;
  // "1 Week Tinder Plus" = "Tinder Plus 1 Week".
  const dur = /^(\d+) (day|week|month)s? ([a-z][a-z ]*)$/.exec(t);
  if (dur) t = `${dur[3]} ${dur[1]} ${dur[2]}`;
  t = t.replace(/\bwild cores\b/, 'cores');
  return ALIAS[t] ?? t;
}

/**
 * Kunci pencocokan satu nominal. Contoh yang dianggap SAMA:
 * "56 Diamond" = "51 + 5 Diamonds" = "Mobile Legends (ID) - 51+5 Diamonds" (diamond, total 56).
 * Yang dianggap BERBEDA: "50 + 5 Diamonds (First Top-Up Bonus)" dengan "55 Diamonds"
 * (ada syarat tambahan), "Weekly Diamond Pass" dengan "Weekly Diamond Pass x2".
 */
export function matchKey(label: unknown, gameName: unknown = ''): MatchKey {
  const shown = stripGamePrefix(label, gameName);
  const game = String(gameName ?? '');
  const own = ownRegions(game);
  const v = voucherKey(shown, game, own);
  if (v) return { key: `${v.unit}:${Math.round(v.amount * 100) / 100}`, confident: true, unit: v.unit, amount: v.amount, label: shown };
  let t = tidyLabel(normText(shown), game, own);
  const first = firstTopUpKey(t);
  if (first) return { ...first, confident: true, label: shown };
  // Syarat dalam kurung disimpan terpisah (First Top-Up Bonus, Promo, region, dst.).
  const quals: string[] = [];
  t = t.replace(/\(([^()]*)\)/g, (_m, q) => { const x = spaces(q); if (x) quals.push(x); return ' '; });
  t = spaces(t.replace(FILLER, ' ').replace(/\s*[-–—:]\s*$/, ''));

  const q = quals.sort().join('|');
  const done = (unit: string, amount: number, pre = ''): MatchKey => ({
    key: `${unit}:${Math.round(amount * 100) / 100}${pre ? `|${pre}` : ''}${q ? `|${q}` : ''}`,
    confident: true, unit, amount: Math.round(amount * 100) / 100, label: shown,
  });
  const W = String.raw`[a-z$€£][a-z$€£'.&/ -]*?`;

  // A. "<angka> [+ <angka>] <satuan>": "51 + 5 Diamonds", "6820 Bonds", "10 EUR".
  let m = new RegExp(`^(${NUM})\\s*(?:\\+\\s*(${NUM}))?\\s*(?:bonus\\s*)?(${W})$`).exec(t);
  if (m) {
    const base = parseAmount(m[1]); const bonus = m[2] ? parseAmount(m[2]) : 0; const unit = unitOf(m[3]);
    if (base !== null && bonus !== null && unit) return done(unit, base + bonus);
  }
  // A1. "<angka> <satuan> + <angka> [bonus]": "15000 Crystal + 4800 Bonus".
  m = new RegExp(`^(${NUM})\\s*(${W})\\s*\\+\\s*(${NUM})\\s*(?:bonus)?$`).exec(t);
  if (m) {
    const base = parseAmount(m[1]); const bonus = parseAmount(m[3]); const unit = unitOf(m[2]);
    if (base !== null && bonus !== null && unit) return done(unit, base + bonus);
  }
  // A2. "<satuan> <angka>": "RM 5", "Bigo Diamond 500", "USD 10".
  m = new RegExp(`^(${W})\\s*(${NUM})$`).exec(t);
  if (m) {
    const amt = parseAmount(m[2]); const unit = unitOf(m[1]);
    if (amt !== null && unit) return done(unit, amt);
  }
  // A3. "<kata pembuka> - <angka> <satuan>" (contoh "Amazon Gift Card DE - 10 EUR"):
  //     kata pembuka ikut kunci, jadi hanya cocok dengan nominal yang ditulis sama.
  m = new RegExp(`^(${W})\\s+(${NUM})\\s*(${W})$`).exec(t);
  if (m) {
    const pre = spaces(m[1].replace(/[-–—:]+$/, ''));
    const amt = parseAmount(m[2]); const unit = unitOf(m[3]);
    if (pre && amt !== null && unit) return done(unit, amt, pre);
  }
  // A4. Dua satuan: "1980 Crystals + 360 Diamonds", "1.000 Goldstar + 60 Extra Goldstar".
  //     Kedua bagian disimpan apa adanya (urutan tetap), TIDAK dijumlahkan: "2 GB + 1 GB"
  //     kuota bisa berbeda jenis, jadi hanya cocok dengan nominal yang ditulis sama.
  m = new RegExp(`^(${NUM})\\s*(${W})\\s*\\+\\s*(${NUM})\\s*(${W})$`).exec(t);
  if (m) {
    const a = parseAmount(m[1]); const b = parseAmount(m[3]); const ua = unitOf(m[2]); const ub = unitOf(m[4]);
    if (a !== null && b !== null && ua && ub) {
      const r = (x: number) => Math.round(x * 100) / 100;
      return { key: `${ua}:${r(a)}+${ub}:${r(b)}${q ? `|${q}` : ''}`, confident: true, unit: null, amount: null, label: shown };
    }
  }
  // B. Paket bernama (Weekly Diamond Pass, Starlight Member, BP card): kunci = teks rapi.
  //    Yakin hanya bila tidak ada angka lepas yang belum terurai.
  const text = spaces([t, ...quals.sort().map((q) => `(${q})`)].join(' '));
  const confident = text.length > 0 && !/\d/.test(t);
  return { key: `text:${text}`, confident, unit: null, amount: null, label: shown };
}

// ─── Kategori toko ───────────────────────────────────────────────────────────

/** Tab kategori yang dipakai beranda toko. Urutan = urutan tab. */
export const STORE_TAGS = ['mobile', 'pc', 'konsol', 'rpg', 'voucher', 'aplikasi', 'lainnya'] as const;
export type StoreTag = typeof STORE_TAGS[number];

export const STORE_TAG_LABEL: Record<StoreTag, string> = {
  mobile: 'Game Mobile', pc: 'Game PC', konsol: 'Konsol', rpg: 'RPG & Gacha',
  voucher: 'Voucher & Gift Card', aplikasi: 'Aplikasi & Hiburan', lainnya: 'Lainnya',
};

const has = (n: string, words: string[]) => words.some((w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w)}([^a-z0-9]|$)`).test(n));

const KW_KONSOL = ['playstation', 'psn', 'ps4', 'ps5', 'xbox', 'nintendo', 'eshop', 'switch online'];
const KW_VOUCHER = ['gift card', 'giftcard', 'voucher', 'wallet', 'steam', 'google play', 'itunes', 'app store', 'apple',
  'razer gold', 'amazon', 'unipin', 'garena shells', 'shell', 'a-cash', 'mol points', 'paysafecard', 'neosurf', 'karma koin',
  'cash card', 'prepaid', 'e-pin', 'epin', 'loaded account', 'loaded accounts', 'gamestop', 'ikea', 'sephora', 'walmart', 'target', 'uber', 'zalando'];
const KW_APLIKASI = ['netflix', 'spotify', 'youtube', 'disney', 'vidio', 'viu', 'wetv', 'iqiyi', 'prime video', 'hbo', 'crunchyroll',
  'tinder', 'bumble', 'bigo', 'tiktok', 'likee', 'discord', 'chatgpt', 'openai', 'canva', 'adobe', 'microsoft', 'office', 'vpn',
  'nordvpn', 'expressvpn', 'airalo', 'esim', 'airbnb', 'skype', 'twitch', 'kick', 'onlyfans', 'patreon', 'deezer', 'apple music',
  'telegram', 'whatsapp', 'linkedin', 'duolingo', 'grammarly', 'udemy', 'coursera', 'mango live', 'hago', 'michat', 'starmaker'];
const KW_PC = ['valorant', 'league of legends', 'riot', 'battle.net', 'blizzard', 'ea play', 'ea app', 'origin', 'epic games',
  'point blank', 'lost saga', 'dota', 'counter-strike', 'cs2', 'world of warcraft', 'overwatch', 'diablo', 'hearthstone',
  'apex legends', 'fortnite', 'minecraft', 'roblox', 'final fantasy xiv', 'black desert', 'lost ark', 'path of exile',
  'warframe', 'guild wars', 'elder scrolls', 'runescape', 'albion', 'perfect world', 'ragnarok online', 'seal online',
  'crossfire', 'lineage', 'maplestory', 'tera', 'war thunder', 'world of tanks', 'world of warships', 'naraka', 'pubg pc', 'pubg: battlegrounds'];
const KW_RPG = ['genshin', 'honkai', 'zenless', 'wuthering', 'tower of fantasy', 'ragnarok', 'afk', 'summoners war', 'epic seven',
  'arknights', 'blue archive', 'nikke', 'fate/grand order', 'fgo', 'dragon ball', 'one piece', 'naruto', 'bleach', 'solo leveling',
  'eternal return', 'lineage', 'black clover', 'seven deadly sins', 'punishing gray raven', 'reverse: 1999', 'reverse 1999',
  'love and deepspace', 'infinity nikki', 'snowbreak', 'aether gazer', 'girls frontline', 'azur lane', 'uma musume', 'marvel',
  'star rail', 'diablo immortal', 'mir4', 'night crows', 'odin', 'rf online', 'toram', 'cookie run', 'dislyte', 'raid shadow', 'lords mobile'];

/**
 * Tag kategori toko dari nama game dan kategori Sancay. Kategori Sancay
 * ("Game" / "Layanan Lainnya") tidak konsisten, jadi kata kunci nama lebih
 * didahulukan. Admin bisa mengganti tag di CMS (kolom store_tags).
 */
export function storeTags(name: unknown, sancayCategory: unknown = null, productCount = 0): StoreTag[] {
  const n = normText(name);
  const tags = new Set<StoreTag>();
  if (has(n, KW_KONSOL)) tags.add('konsol');
  if (has(n, KW_APLIKASI)) tags.add('aplikasi');
  if (has(n, KW_VOUCHER) && !tags.has('aplikasi')) tags.add('voucher');
  if (has(n, KW_RPG)) tags.add('rpg');
  if (has(n, KW_PC)) tags.add('pc');
  const sancayGame = normText(sancayCategory) === 'game';
  // Game satuan (satu nominal, judul tanpa kata mata uang) di "Layanan Lainnya"
  // biasanya kode game PC (contoh "7 Days to Die").
  if (!tags.size && !sancayGame && productCount === 1) tags.add('pc');
  if (!tags.has('voucher') && !tags.has('aplikasi') && !tags.has('konsol') && !tags.has('pc')) {
    if (sancayGame || tags.has('rpg') || !tags.size) tags.add(sancayGame || tags.has('rpg') ? 'mobile' : 'lainnya');
  }
  if (tags.has('pc') && tags.has('voucher') && !has(n, ['steam', 'battle.net', 'riot'])) tags.delete('pc');
  return STORE_TAGS.filter((t) => tags.has(t));
}

// ─── Game populer di Indonesia ───────────────────────────────────────────────
// Urutan = prioritas (1 paling populer). Sumber dan tanggal pemeriksaan ada di
// docs/TOPUP-KATALOG-INVENTARIS.md §4. Dicocokkan ke judul dasar (familyKey
// tanpa region), jadi "Mobile Legends (Indonesia)" dan "(ID)" sama-sama kena.
// Perbarui daftar ini bila tren berubah; penjualan nyata toko (topup_report)
// lebih diutamakan begitu datanya cukup.
export const POPULAR_ID: { rank: number; match: string[] }[] = [
  { rank: 1, match: ['mobile legends', 'mobile legends bang bang', 'mobile legends: bang bang', 'mlbb'] },
  { rank: 2, match: ['garena free fire', 'free fire', 'free fire max'] },
  { rank: 3, match: ['pubg mobile', 'pubgm'] },
  { rank: 4, match: ['roblox'] },
  { rank: 5, match: ['honor of kings'] },
  { rank: 6, match: ['genshin impact'] },
  { rank: 7, match: ['valorant'] },
  { rank: 8, match: ['ea sports fc mobile', 'fc mobile', 'fifa mobile', 'ea fc mobile'] },
  { rank: 9, match: ['efootball', 'efootball 2025', 'efootball 2026'] },
  { rank: 10, match: ['call of duty mobile', 'cod mobile', 'call of duty: mobile'] },
  { rank: 11, match: ['higgs domino', 'higgs dominos', 'higgs domino island', 'higgs games island'] },
  { rank: 12, match: ['honkai: star rail', 'honkai star rail'] },
  { rank: 13, match: ['brawl stars'] },
  { rank: 14, match: ['clash of clans'] },
  { rank: 15, match: ['last war', 'last war: survival', 'last war survival game'] },
  { rank: 16, match: ['whiteout survival'] },
  { rank: 17, match: ['zenless zone zero'] },
  { rank: 18, match: ['wuthering waves'] },
  { rank: 19, match: ['league of legends', 'league of legends: wild rift', 'wild rift'] },
  { rank: 20, match: ['point blank', 'point blank beyond limits'] },
  { rank: 21, match: ['steam wallet', 'steam'] },
  { rank: 22, match: ['google play', 'google play gift card'] },
  { rank: 23, match: ['magic chess', 'magic chess: go go', 'magic chess go go'] },
  { rank: 24, match: ['blood strike'] },
  { rank: 25, match: ['delta force'] },
  { rank: 26, match: ['ragnarok m', 'ragnarok x', 'ragnarok origin', 'ragnarok m: classic'] },
  { rank: 27, match: ['clash royale'] },
  { rank: 28, match: ['candy crush saga'] },
  { rank: 29, match: ['8 ball pool'] },
  { rank: 30, match: ['arena breakout'] },
];

/** Peringkat populer (1 = teratas) atau null. Dicocokkan ke judul dasar tanpa region. */
export function popularRank(name: unknown): number | null {
  const fam = familyKey(name);
  const base = fam.replace(/\s*\(.*$/, '').trim();
  // Hanya cocok persis: "Mobile Legends: Adventure" adalah game lain, bukan MLBB.
  for (const p of POPULAR_ID) if (p.match.includes(base)) return p.rank;
  return null;
}

// ─── Saran Gabung Pack ───────────────────────────────────────────────────────

export interface GameLite {
  slug: string; name: string; sancay_pack?: string | null; fields?: unknown;
  merge_into?: string | null; group_name?: string | null; active?: boolean; product_count?: number;
}

export interface FamilyPlan { key: string; root: string; members: string[]; skipped: { slug: string; reason: string }[] }

/**
 * Susun keluarga Gabung Pack dari game di toko: kunci keluarga sama, isian
 * akun sama. Induk (root) = game yang sudah jadi induk, lalu yang aktif, lalu
 * yang punya nominal terbanyak, lalu slug terkecil (aturan tetap, hasil sama
 * setiap dijalankan). Game dalam grup region (group_name) dilewati supaya
 * pengaturan grup admin tidak berubah diam-diam.
 */
export function planFamilies(games: GameLite[]): FamilyPlan[] {
  const byKey = new Map<string, GameLite[]>();
  for (const g of games) {
    if (!g?.slug) continue;
    const k = familyKey(g.name);
    if (!k) continue;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(g);
  }
  const plans: FamilyPlan[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    const roots = new Set(list.filter((g) => list.some((x) => x.merge_into === g.slug)).map((g) => g.slug));
    const order = [...list].sort((a, b) =>
      Number(roots.has(b.slug)) - Number(roots.has(a.slug))
      || Number(Boolean(b.active)) - Number(Boolean(a.active))
      || (b.product_count ?? 0) - (a.product_count ?? 0)
      || a.slug.localeCompare(b.slug));
    const root = order.find((g) => !g.merge_into || g.merge_into === g.slug) ?? order[0];
    const members: string[] = [];
    const skipped: { slug: string; reason: string }[] = [];
    for (const g of order) {
      if (g.slug === root.slug) continue;
      if (g.merge_into === root.slug) { members.push(g.slug); continue; }
      if (g.merge_into) { skipped.push({ slug: g.slug, reason: 'sudah digabung ke game lain' }); continue; }
      if (roots.has(g.slug)) { skipped.push({ slug: g.slug, reason: 'menjadi induk game lain' }); continue; }
      if ((g.group_name ?? '').trim() || (root.group_name ?? '').trim()) { skipped.push({ slug: g.slug, reason: 'masuk Grup Game' }); continue; }
      if (!sameFields(g.fields, root.fields)) { skipped.push({ slug: g.slug, reason: 'isian akun berbeda' }); continue; }
      members.push(g.slug);
    }
    if (members.length || skipped.length) plans.push({ key, root: root.slug, members, skipped });
  }
  return plans.sort((a, b) => a.key.localeCompare(b.key));
}

// ─── Pilih sumber nominal (sama dengan topup_dedupe di SQL) ────────────────────

export interface SourceItem { id: number; key: string; active: boolean; gone: boolean; in_stock: boolean; cost: number }

/**
 * Pemenang per kunci di satu keluarga: yang aktif dan masih ada di Sancay,
 * ada stok dulu, modal termurah, id terkecil. Mengembalikan peta id → id
 * pemenang (null = dirinya sendiri pemenang atau tidak ikut bersaing).
 * Fungsi ini cermin aturan SQL topup_dedupe supaya bisa dites di Node.
 */
export function pickSources(items: SourceItem[]): Map<number, number | null> {
  const win = new Map<string, SourceItem>();
  const better = (a: SourceItem, b: SourceItem) =>
    Number(b.in_stock) - Number(a.in_stock) || a.cost - b.cost || a.id - b.id;
  for (const it of items) {
    if (!it.active || it.gone) continue;
    const cur = win.get(it.key);
    if (!cur || better(it, cur) < 0) win.set(it.key, it);
  }
  const out = new Map<number, number | null>();
  for (const it of items) {
    const w = it.active && !it.gone ? win.get(it.key) : undefined;
    out.set(it.id, w && w.id !== it.id ? w.id : null);
  }
  return out;
}
