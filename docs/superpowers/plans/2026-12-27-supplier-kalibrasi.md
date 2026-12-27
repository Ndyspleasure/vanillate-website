# Supplier, Kalibrasi, dan Dana Marketplace: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mencatat pesanan di luar Sancay, saldo tiap supplier, dan dana marketplace sampai cair, lalu menggabungkannya di Laporan.

**Architecture:** Buku append-only per supplier dengan modal rata-rata bergerak, ditulis hanya lewat RPC khusus owner di proyek CMS. Tiga halaman Astro memanggil RPC itu langsung. Laporan memanggil RPC agregat kedua dan menggabungkan hasilnya di browser, sehingga `topup_report` tidak berubah.

**Tech Stack:** PostgreSQL (Supabase, RLS), Astro 4, TypeScript, `node --test`, psql.

**Spec:** `docs/superpowers/specs/2026-12-27-supplier-kalibrasi-design.md`

## Global Constraints

- SQL aditif dan idempoten, tanpa `DROP TABLE` di migrasi, dengan rollback dan tes.
- Setiap RPC tulis: `security definer`, `set search_path = ''`, tolak bila bukan `public.is_owner()` dengan errcode `42501`, `revoke` dari `public, anon`.
- Semua tabel baru RLS, `select` untuk `is_owner()`, tanpa hak tulis `authenticated`.
- Kesalahan yang bisa diperbaiki owner dibalas `{ok:false, error}`; sukses `{ok:true, ...}`.
- Koin `numeric(16,2)`, rupiah `bigint`, tanggal memakai `Asia/Jakarta`.
- Teks tampilan bahasa Indonesia tanpa `—`, `–`, ` - `. Teks bebas di `innerHTML` lewat `esc()`.
- Tanpa polling, cron, atau Edge Function baru. Daftar maks. 100 baris.
- Jangan menerapkan migrasi ke produksi sebelum pemilik menyetujui PR.

## Review Focus

1. Klik ganda atau koneksi putus saat menyimpan: kunci formulir yang sama tidak membuat catatan kedua (Tugas 1, 2, 3).
2. Dua tab memakai saldo yang sama: baris supplier dikunci, saldo tidak minus (Tugas 1).
3. Pesanan dicatat mundur, misalnya kemarin malam WIB: masuk hari yang benar di laporan (Tugas 4).
4. Angka gaya Indonesia, `151.057` atau `27.800,50`: dibaca benar, bukan 151,057 (Tugas 5).
5. Platform diganti nama setelah ada pesanan: dana lama tetap tampil dan bisa dicairkan (Tugas 3).

## Berkas

| Berkas | Tanggung jawab |
|---|---|
| `supabase/topup-supplier.sql`, `-rollback.sql` | Tabel, RLS, RPC, laporan |
| `supabase/tests/topup-supplier.test.sql` | Tes SQL, dipanggil `scripts/test-guild-dashboard-sql.sh` |
| `src/lib/topup/supplier.ts`, `tests/topup-supplier.test.ts` | Angka, laba pratinjau, selisih, gabungan laporan |
| `src/pages/admin/topup/{supplier,luar,dana}.astro` | Tiga halaman owner |
| `src/pages/admin/topup/laporan.astro`, `src/lib/admin-menu.ts` | Laporan gabungan, menu |
| `docs/TOPUP.md` §3m, `CLAUDE.md` | Dokumentasi |

### Task 1: Buku saldo supplier

**Files:** Create `supabase/topup-supplier.sql`, `supabase/topup-supplier-rollback.sql`, `supabase/tests/topup-supplier.test.sql`; Modify `scripts/test-guild-dashboard-sql.sh` (jalankan setelah `topup-katalog.test.sql`).

**Interfaces, Produces:**
- `topup_suppliers(id, name unik tanpa beda huruf besar, unit, active, coins, value, checked_at)`, `coins >= 0`, `value >= 0`.
- `topup_supplier_ledger(id, supplier_id, kind, coins, value, reason, note, order_id, reverses, request_id unik, occurred_at, actor, created_at)`; `kind in ('topup','order','order_return','bonus','correction','check','void')`; trigger menolak update dan delete.
- `topup_supplier_save(p_id int, p_name text, p_unit text, p_active boolean) returns jsonb`
- `topup_supplier_post(p_supplier int, p_kind text, p_coins numeric, p_value bigint, p jsonb) returns bigint`: internal, `for update` pada supplier, satu-satunya penulis ledger dan saldo, tidak bisa dipanggil browser.
- `topup_supplier_topup(p jsonb)`: `{supplier_id, paid, coins, occurred_at, note, request_id}`
- `topup_supplier_bonus(p jsonb)`: `{supplier_id, coins, reason: review|promo|cashback|lainnya, order_id?, occurred_at, note, request_id}`
- `topup_supplier_calibrate(p jsonb)`: `{supplier_id, actual, expect, action: check|bonus|correction, reason?, note, request_id}`
- `topup_supplier_void(p_ledger bigint, p_request uuid)`: hanya catatan terakhir supplier, berjenis topup, bonus, atau correction.

- [ ] **Step 1: Tulis tes gagal** `buku supplier`, dengan pernyataan:
  - topup 151057 / 151050 lalu bonus 100: `coins = 151150`, `value = 151057`.
  - `request_id` yang sama dua kali: satu baris ledger, balasan `repeat = true`.
  - calibrate `actual = 151150, action = check`: baris `check` 0 koin dan `checked_at` terisi; `check` saat saldo berbeda ditolak.
  - calibrate `actual = 151050, action = correction`: `coins = -100`, `value = -round(100 * 151057 / 151150.0)` yaitu `-100`.
  - `expect` berbeda dari saldo tersimpan: `ok = false`; `bonus` saat saldo asli lebih kecil: `ok = false`.
  - koreksi sampai 0 koin: `value = 0`.
  - void baris bukan terakhir ditolak; void baris terakhir mengembalikan `coins` dan `value` persis; void dua kali ditolak.
  - update dan delete ledger ditolak; editor dan pembeli mendapat `insufficient_privilege` di setiap RPC dan nol baris saat membaca tabel; `topup_supplier_post` ditolak untuk owner lewat `authenticated`.
- [ ] **Step 2:** Run `npm run test:sql`. Expected: gagal karena `supabase/topup-supplier.sql` belum ada.
- [ ] **Step 3: Implementasi.** Nilai keluar: `case when p_coins = coins then value else least(value, round(value * p_coins / coins)) end`.
- [ ] **Step 4:** Run `npm run test:sql`. Expected: `LULUS: buku supplier`, tanpa `GAGAL`.
- [ ] **Step 5:** Commit `Top Up: buku saldo supplier`.

### Task 2: Pesanan luar

**Files:** Modify ketiga berkas SQL Tugas 1.

**Interfaces, Consumes:** `topup_supplier_post`. **Produces:**
- `topup_outside_orders(id, supplier_id, supplier_ref, platform_id null, platform_name, platform_ref, game, product, sale, fee, coins, cost, status 'success'|'cancelled', coins_returned, cancelled_at, note, request_id unik, occurred_at, actor, created_at)`.
- `topup_outside_create(p jsonb)` dan `topup_outside_cancel(p_id bigint, p_coins_returned boolean, p_note text)`.

- [ ] **Step 1: Tulis tes gagal** `pesanan luar`:
  - Contoh acuan: setelah topup 151057/151050, pesanan 27800 koin, jual 32000, fee 960: `cost = 27801`, saldo 123250 koin bernilai 123256. Bonus 100 lalu pesanan kedua 27800: `cost = 27779`.
  - Koin melebihi saldo: `ok = false`, saldo tetap.
  - Nomor marketplace sama (beda huruf besar dan spasi) pada platform sama ditolak, begitu juga nomor supplier sama; setelah yang lama dibatalkan, diterima.
  - `request_id` sama: satu pesanan. Fee lebih besar dari harga jual ditolak. Tanpa platform, `fee = 0`.
  - Batal dengan koin kembali: koin dan nilai naik sebesar `coins` dan `cost`. Batal tanpa koin kembali: saldo tetap. Batal kedua kali: `ok = false`.
- [ ] **Step 2:** Run `npm run test:sql`. Expected: gagal, `topup_outside_create` tidak ada.
- [ ] **Step 3: Implementasi**, dengan indeks unik parsial `where status = 'success'` untuk kedua nomor pesanan (`lower(btrim(...))`).
- [ ] **Step 4:** Run `npm run test:sql`. Expected: `LULUS: pesanan luar`.
- [ ] **Step 5:** Commit `Top Up: pesanan luar Sancay`.

### Task 3: Dana marketplace

**Files:** Modify ketiga berkas SQL.

**Interfaces, Produces:**
- Kolom `topup_platforms.hold_days smallint null check (0..90)`; Eragim diisi 14 hanya saat kolom baru dibuat; hak insert dan update kolom ini untuk owner.
- `topup_payouts(id, platform_name, expected, received, received_on date, note, request_id unik, voided_at, actor, created_at)`.
- `topup_funds(order_id unik null, invoice unik null, available_on, payout_id)`, tepat satu acuan terisi, dibuat saat tanggal diubah atau dana dicairkan.
- `topup_funds_list(p_state text) returns jsonb`: `held|ready|paid`, maks. 100 baris `{key, platform, ref, product, expected, available_on, state, payout_id}` dan total per status. `key` = `L<id>` atau invoice.
- `topup_funds_date(p_key text, p_date date)`, `topup_payout_create(p jsonb)` `{keys[], received, received_on, note, request_id}`, `topup_payout_void(p_id bigint)`.

- [ ] **Step 1: Tulis tes gagal** `dana marketplace`:
  - Pesanan Eragim 27 Des 2026 13.17 WIB: `available_on = 2027-01-10`, `expected = 32000 - 960 = 31040`.
  - Order Manual Sancay sukses dengan `pay_name = 'Eragim'` ikut; status `failed` dan `Pembayaran langsung` tidak ikut.
  - `hold_days` kosong: `available_on` null dan `state = 'held'`.
  - Dua pesanan cair dengan `received = expected - 3000`: keduanya `paid`, selisih -3000. Kunci yang sudah cair, campuran platform, dan kunci tidak dikenal ditolak tanpa perubahan. `request_id` sama: satu pencairan.
  - Void pencairan mengembalikan kedua pesanan ke daftar. `topup_outside_cancel` pada pesanan yang sudah cair: `ok = false`.
  - Platform diganti nama: pesanan lama tetap terdaftar dengan nama lama dan bisa dicairkan.
- [ ] **Step 2:** Run `npm run test:sql`. Expected: gagal, `topup_funds_list` tidak ada.
- [ ] **Step 3: Implementasi.** Ambil kunci `pg_advisory_xact_lock(hashtext('topup_payout'))` di create, void, dan `topup_outside_cancel`.
- [ ] **Step 4:** Run `npm run test:sql`. Expected: `LULUS: dana marketplace`.
- [ ] **Step 5:** Commit `Top Up: dana marketplace sampai cair`.

### Task 4: Laporan agregat

**Files:** Modify ketiga berkas SQL.

**Interfaces, Produces:** `topup_outside_report(p_from date, p_to date) returns jsonb`, `is_admin()`, batas 400 hari seperti `topup_report`:
`{totals:{orders,success,cancelled}, money:{revenue,fee,cost,profit}, adjust:{payout_diff,correction_loss,cancel_loss}, by_day:[{d,orders,revenue,profit}], by_game:[{game,...}], by_supplier:[{name,orders,revenue,profit}], by_platform:[{name,orders,revenue,profit}]}`.
`totals` sampai `by_game` hanya pesanan luar. `by_supplier` dan `by_platform` juga memuat pesanan Sancay sukses (supplier `Sancay`; platform `pay_name` untuk order manual, `Toko` untuk lainnya).

- [ ] **Step 1: Tulis tes gagal** `laporan luar`:
  - Pesanan acuan: `profit = 32000 - 960 - 27801 = 3239`.
  - Pesanan 26 Des 23.30 WIB masuk `2026-12-26`, dan 27 Des 00.30 WIB masuk `2026-12-27`.
  - `payout_diff = -3000`, koreksi yang di-void tidak dihitung, `cancel_loss` = modal pesanan batal tanpa koin kembali pada tanggal batal.
  - Viewer bisa membaca, pembeli `insufficient_privilege`. Jumlah `by_supplier.revenue` = omzet `topup_report` + omzet luar.
  - Migrasi dua kali, rollback, lalu pasang ulang berhasil.
- [ ] **Step 2:** Run `npm run test:sql`. Expected: gagal, `topup_outside_report` tidak ada.
- [ ] **Step 3: Implementasi** memakai rumus laba Sancay yang sama dengan `topup_report`.
- [ ] **Step 4:** Run `npm run test:sql`. Expected: `LULUS: laporan luar`.
- [ ] **Step 5:** Commit `Top Up: laporan supplier dan marketplace`.

### Task 5: Hitungan di browser

**Files:** Create `src/lib/topup/supplier.ts`, `tests/topup-supplier.test.ts`; Modify `package.json` (tambahkan tes ke skrip `test`).

**Interfaces, Produces:**
```ts
export function angka(teks: string, desimal?: 0 | 2): number | null;
export function modalKoin(saldo: { coins: number; value: number }, koin: number): number | null; // null = saldo kurang
export function selisih(tercatat: number, asli: number): { arah: 'cocok' | 'lebih' | 'kurang'; koin: number };
export function gabungLaporan(sancay: any, luar: any): { totals; money; adjust; by_day; by_game; by_supplier; by_platform; laba_akhir: number };
```

- [ ] **Step 1: Tulis tes gagal:**
```ts
assert.equal(angka('151.057'), 151057);
assert.equal(angka('Rp 151.057'), 151057);
assert.equal(angka('27.800,50', 2), 27800.5);
assert.equal(angka('27.800,50'), null);
assert.equal(angka('-5'), null);
assert.equal(angka(''), null);
assert.equal(modalKoin({ coins: 151050, value: 151057 }, 27800), 27801);
assert.equal(modalKoin({ coins: 100, value: 99 }, 100), 99);
assert.equal(modalKoin({ coins: 100, value: 99 }, 101), null);
assert.deepEqual(selisih(123250, 123350), { arah: 'lebih', koin: 100 });
```
  Tambah satu tes `gabungLaporan`: tanggal dan game yang sama dijumlahkan, `laba_akhir = laba Sancay + laba luar + payout_diff - correction_loss - cancel_loss`.
- [ ] **Step 2:** Run `node --experimental-strip-types --test tests/topup-supplier.test.ts`. Expected: FAIL, modul tidak ditemukan.
- [ ] **Step 3: Implementasi** keempat fungsi murni.
- [ ] **Step 4:** Run perintah yang sama. Expected: PASS.
- [ ] **Step 5:** Commit `Top Up: hitungan supplier`.

### Task 6: Halaman Supplier dan Pesanan Luar

**Files:** Create `src/pages/admin/topup/supplier.astro`, `src/pages/admin/topup/luar.astro`; Modify `src/lib/admin-menu.ts`, `tests/admin-menu.test.ts`.

**Interfaces, Consumes:** RPC Tugas 1 dan 2, `angka`, `modalKoin`, `selisih`, `feePlatform` dari `src/lib/topup/manual.ts`. **Produces:** kunci menu `topup-supplier`, `topup-luar`.

- [ ] **Step 1: Tulis tes gagal** di `admin-menu.test.ts`: kedua kunci berada di `grup-topup` dengan href `/admin/topup/supplier` dan `/admin/topup/luar`.
- [ ] **Step 2:** Run `node --experimental-strip-types --test tests/admin-menu.test.ts`. Expected: FAIL.
- [ ] **Step 3: Halaman Supplier:** kartu saldo, formulir top up, bonus, kalibrasi, 50 riwayat terakhir. Kalibrasi menampilkan selisih sebelum menyimpan dan hanya pilihan yang sah; bila kurang, tampil tautan "Catat pesanan yang lupa". Bukan owner melihat kalimat penjelasan seperti Order Manual.
- [ ] **Step 4: Halaman Pesanan Luar:** pilihan supplier dan platform, fee otomatis yang bisa dikoreksi, pratinjau modal dan laba saat mengetik, 100 pesanan terakhir, batal dengan pilihan koin kembali atau hangus. `request_id` dibuat sekali per formulir dan diganti hanya setelah sukses.
- [ ] **Step 5:** Run `npm test` dan `npm run build`. Expected: lulus. Buka kedua halaman dengan Playwright dan RPC tiruan pada lebar 390 dan 1280: tidak ada gulir samping, contoh acuan menampilkan modal Rp27.801.
- [ ] **Step 6:** Commit `Top Up: halaman Supplier dan Pesanan Luar`.

### Task 7: Dana Marketplace, Laporan, dokumentasi

**Files:** Create `src/pages/admin/topup/dana.astro`; Modify `laporan.astro`, `manual.astro` (kolom Lama tahan di Atur fee platform), `admin-menu.ts`, `tests/admin-menu.test.ts`, `docs/TOPUP.md`, `CLAUDE.md`.

**Interfaces, Consumes:** RPC Tugas 3 dan 4, `gabungLaporan`. **Produces:** kunci menu `topup-dana`.

- [ ] **Step 1: Tulis tes gagal** menu `topup-dana` ke `/admin/topup/dana`. Run tes menu. Expected: FAIL.
- [ ] **Step 2: Halaman Dana:** tiga tab status dengan total, ubah tanggal, centang pesanan satu platform, isi uang diterima, selisih tampil sebelum disimpan, batalkan pencairan.
- [ ] **Step 3: Laporan:** panggil kedua RPC bersamaan, tampilkan hasil `gabungLaporan`, tabel per supplier dan per marketplace, dan baris Laba pesanan, Selisih pencairan, Kerugian saldo, Laba akhir. Bila RPC kedua gagal, tampilkan laporan Sancay dengan keterangan bahwa pesanan luar belum terhitung.
- [ ] **Step 4: Dokumentasi** `docs/TOPUP.md` §3m (aturan, biaya, urutan pasang: `supabase/topup-supplier.sql` lalu website) dan satu baris acuan di `CLAUDE.md`.
- [ ] **Step 5:** Run `npm test`, `npm run test:sql`, `npm run build`. Expected: semua lulus. Periksa tampilan seperti Tugas 6.
- [ ] **Step 6:** Commit `Top Up: dana marketplace dan laporan gabungan`, buka PR dengan perkiraan biaya query, lalu tunggu persetujuan pemilik sebelum menerapkan migrasi.
