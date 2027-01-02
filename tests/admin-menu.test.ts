import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminMenu, jejak, semuaHalaman, simpulAktif } from '../src/lib/admin-menu.ts';

test('kunci menu unik dan semua halaman punya href', () => {
  const kunci: string[] = [];
  const kumpul = (daftar: typeof adminMenu) => {
    for (const n of daftar) {
      kunci.push(n.key);
      if (n.items) {
        assert.ok(n.items.length > 0, `kategori ${n.key} kosong`);
        kumpul(n.items);
      } else {
        assert.ok(n.href, `halaman ${n.key} tanpa href`);
      }
    }
  };
  kumpul(adminMenu);
  assert.equal(new Set(kunci).size, kunci.length);
});

test('semua halaman lama tetap ada dengan href yang sama', () => {
  // Halaman ber-tab: kategori dengan `page`; halaman biasa: `href`.
  const semua = (d: typeof adminMenu): typeof adminMenu => d.flatMap((n) => [n, ...semua(n.items ?? [])]);
  const href = new Map(semua(adminMenu).map((n) => [n.key, n.href ?? n.page]));
  const lama: Record<string, string> = {
    'dev-home': '/admin/developer', kontrol: '/admin/kontrol',
    'dev-server': '/admin/developer/kontrol-server', games: '/admin/games',
    pemain: '/admin/pemain', kata: '/admin/kata',
    promo: '/admin/promo', 'dev-broadcast': '/admin/developer/broadcast',
    'dev-polling': '/admin/developer/polling', 'dev-event': '/admin/developer/event',
    'dev-tutorial': '/admin/developer/tutorial', 'dev-campaign': '/admin/developer/campaign',
    'dev-sosial': '/admin/developer/sosial', 'dev-share': '/admin/developer/share-server',
    showcase: '/admin/showcase', 'dev-tahu': '/admin/developer/tahu-bulat',
    'dev-story': '/admin/developer/story', 'dev-error': '/admin/developer/error',
    'dev-autoheal': '/admin/developer/autoheal', operasi: '/admin/operasi',
    ringkasan: '/admin/dashboard', blog: '/admin/blog', faq: '/admin/faq',
    produk: '/admin/produk', statistik: '/admin/statistik', logs: '/admin/logs',
    server: '/admin/server', team: '/admin/team', 'halaman-home': '/admin/halaman/home', 'partnership-overview': '/admin/partnership',
    'partnership-settings': '/admin/partnership/settings', 'blog-review': '/admin/blog/peninjauan',
    'hub-server': '/admin/server-hub',
    konten: '/admin/konten', 'after-dark': '/admin/after-dark',
  };
  for (const [key, h] of Object.entries(lama)) assert.equal(href.get(key), h, key);
});

test('jejak konsisten: bot per produk, komunikasi terpusat, konten di satu grup', () => {
  assert.deepEqual(jejak(adminMenu, 'activity').map((n) => n.label), ['Bot', 'Vanillate.ID', 'Vanillate Activity']);
  assert.equal(jejak(adminMenu, 'activity').at(-1)?.href, '/admin/activity');
  assert.deepEqual(jejak(adminMenu, 'kata').map((n) => n.label), ['Bot', 'Vanillate.ID', 'Kamus Sambung Kata']);
  assert.deepEqual(jejak(adminMenu, 'dev-server').map((n) => n.label), ['Bot', 'Vanillate.ID', 'Kontrol Server']);
  assert.deepEqual(jejak(adminMenu, 'kontrol').map((n) => n.label), ['Bot', 'Vanillate.ID', 'Konfigurasi Bot']);
  assert.deepEqual(jejak(adminMenu, 'ringkasan').map((n) => n.label), ['Dashboard']);
  assert.deepEqual(jejak(adminMenu, 'partnership-orders').map((n) => n.key), ['grup-partnership', 'partnership-orders']);
  assert.equal(jejak(adminMenu, 'dev-broadcast')[0].key, 'grup-komunikasi');
  assert.equal(jejak(adminMenu, 'partnership-broadcast')[0].key, 'grup-komunikasi');
  assert.equal(jejak(adminMenu, 'produk')[0].key, 'grup-konten');
  assert.deepEqual(jejak(adminMenu, 'topup-katalog').map((n) => n.key), ['grup-topup', 'topup-katalog']);
  for (const [key, h] of [['topup-supplier', '/admin/topup/supplier'], ['topup-luar', '/admin/topup/luar'], ['topup-dana', '/admin/topup/dana']]) {
    assert.deepEqual(jejak(adminMenu, key).map((n) => n.key), ['grup-topup', key]);
    assert.equal(jejak(adminMenu, key).at(-1)?.href, h);
  }
  // Tiap marketplace punya kelompok sendiri (pemilik, 2026-12-31).
  for (const [grup, key, h] of [['eragim', 'topup-eragim', 'eragim'], ['eragim', 'topup-eragim-akun', 'eragim-akun'], ['eragim', 'topup-eragim-harga', 'eragim-harga'], ['eragim', 'topup-eragim-push', 'eragim-push'], ['eragim', 'topup-vcgamers', 'vcgamers'], ['eragim', 'topup-komputer-vcgamers', 'komputer-vcgamers'], ['gamemarket', 'topup-gamemarket', 'gamemarket'], ['gamemarket', 'topup-gamemarket-listing', 'gamemarket-listing']]) {
    assert.deepEqual(jejak(adminMenu, key).map((n) => n.key), ['grup-topup', `marketplace-${grup}`, key]);
    assert.equal(jejak(adminMenu, key).at(-1)?.href, `/admin/topup/${h}`);
  }
  assert.equal(jejak(adminMenu, 'topup-batas').at(-1)?.href, '/admin/topup/batas-belanja');
  assert.equal(jejak(adminMenu, 'topup-opname').at(-1)?.href, '/admin/topup/opname');
  assert.equal(jejak(adminMenu, 'topup-pencairan').at(-1)?.href, '/admin/topup/pencairan');
  assert.deepEqual(jejak(adminMenu, 'tidak-ada'), []);
  assert.deepEqual(jejak(adminMenu, undefined), []);
});

test('satu halaman hanya punya satu kategori dan navigasi maksimum empat tingkat termasuk tab', () => {
  const urls: string[] = [];
  const walk = (nodes: typeof adminMenu, depth = 1) => {
    assert.ok(depth <= 4, `kedalaman menu ${depth}`);
    for (const n of nodes) {
      if (n.page || (n.href && !n.tab)) urls.push(n.page ?? n.href!);
      if (n.items) walk(n.items, depth + 1);
    }
  };
  walk(adminMenu);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.includes('/admin/bots'));
  assert.equal(adminMenu.length, 9);
});

test('simpulAktif menandai seluruh leluhur', () => {
  const bot = adminMenu.find((n) => n.key === 'grup-bot')!;
  assert.ok(simpulAktif(bot, 'kata'));
  assert.ok(simpulAktif(bot.items!.find((n) => n.key === 'bot-vanillate')!, 'kata'));
  assert.ok(!simpulAktif(bot.items![0], 'kata'));
});

test('pencarian: indeks memuat semua halaman dengan jalur lengkap', async () => {
  const { indeksPencarian } = await import('../src/lib/admin-menu.ts');
  const indeks = indeksPencarian(adminMenu);
  const kategoriTab = (d: typeof adminMenu): number => d.reduce((n, x) => n + (x.page ? 1 : 0) + kategoriTab(x.items ?? []), 0);
  assert.equal(indeks.length, semuaHalaman(adminMenu).length + kategoriTab(adminMenu));
  const kata = indeks.find((e) => e.node.key === 'kata')!;
  assert.deepEqual(kata.jalur, ['Bot', 'Vanillate.ID', 'Kamus Sambung Kata']);
});

test('pencarian: semua kata harus cocok, urutan bebas, tanpa beda huruf besar', async () => {
  const { indeksPencarian, cocokPencarian } = await import('../src/lib/admin-menu.ts');
  const cari = (q: string) => indeksPencarian(adminMenu).filter((e) => cocokPencarian(e.teks, q)).map((e) => e.node.key);
  assert.ok(cari('KAMUS').includes('kata'));
  assert.ok(cari('bot kamus').includes('kata'));
  assert.ok(cari('kamus bot').includes('kata'));
  assert.deepEqual(cari('workspace'), []); // dikelola dari Discord, bukan dari CMS
  assert.ok(cari('/admin/pemain').includes('pemain'));
  assert.deepEqual(cari('zzzxxx'), []);
  assert.deepEqual(cari('   '), []);
});

test('sub-menu tab: id sama dengan data-tab / tabSection di sumber halaman', async () => {
  const { readFileSync } = await import('node:fs');
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const halaman: Record<string, string> = {
    'dev-home': 'developer/index', 'dev-tahu': 'developer/tahu-bulat', 'dev-story': 'developer/story',
    'dev-event': 'developer/event', 'hub-server': 'server-hub', 'dev-server': 'developer/kontrol-server',
    'dev-error': 'developer/error', 'dev-autoheal': 'developer/autoheal', 'blog-review': 'blog/peninjauan',
    'blog-pengaturan': 'blog/pengaturan', pemain: 'pemain', kata: 'kata', operasi: 'operasi',
    'partnership-settings': 'partnership/settings', operasi: 'operasi',
  };
  const semua = (d: typeof adminMenu): typeof adminMenu => d.flatMap((n) => [n, ...semua(n.items ?? [])]);
  for (const [key, berkas] of Object.entries(halaman)) {
    const node = semua(adminMenu).find((n) => n.key === key)!;
    assert.ok(node?.page, `${key} bukan kategori tab`);
    const src = readFileSync(new URL(`../src/pages/admin/${berkas}.astro`, import.meta.url), 'utf8');
    const ada = new Set<string>([
      ...[...src.matchAll(/tabSection\('([^']+)'/g)].map((m) => slug(m[1])),
      ...[...src.matchAll(/data-tab="([a-z0-9-]+)"/g)].map((m) => m[1]),
      ...[...src.matchAll(/\btab\('([a-z0-9-]+)',/g)].map((m) => m[1]),
      ...[...src.matchAll(/bagian\('([a-z0-9-]+)',/g)].map((m) => m[1]),
    ]);
    // Operasi: tab per kategori dibentuk dari registry aksi (label kategori jadi id).
    if (key === 'operasi') {
      const reg = readFileSync(new URL('../src/lib/dev-panel/actions.ts', import.meta.url), 'utf8');
      for (const m of reg.matchAll(/key: '[a-z]+', label: '([^']+)', icon:/g)) ada.add(slug(m[1]));
    }
    for (const anak of node.items!) assert.ok(ada.has(anak.tab!), `${key}: tab "${anak.tab}" tidak ada di ${berkas}`);
  }
});
