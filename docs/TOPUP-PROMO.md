# Banner dan Flash Sale Vanillate Store

Permintaan pemilik 2026-12-14: banner beranda dan flash sale diatur dari CMS.
Cara kerja toko secara umum ada di `docs/TOPUP.md`, susunan beranda di
`docs/BERANDA-TOKO.md`.

## 1. Banner beranda (`/admin/topup/banner`)

- Tabel `topup_banners`: judul, keterangan, gambar, tautan, teks tombol,
  warna, urutan, jadwal tampil (`starts_at`, `ends_at`), aktif.
- **Banner bergambar** menampilkan gambar saja (judul menjadi teks alternatif).
  Ukuran yang disarankan 1500 x 500 (3:1), maks. 2 MB, PNG, JPG, atau WebP.
  Di ponsel banner dipotong menjadi 2:1 dari tengah. Gambar disimpan di bucket
  publik `product-media` folder `toko-banner/` (policy editor yang sudah ada),
  berkas lama dihapus saat gambar diganti atau banner dihapus.
- **Banner tanpa gambar** memakai judul, keterangan, tombol, dan salah satu
  dari lima warna (kuning, hijau tosca, ungu, merah muda, gelap).
- Tautan hanya `/...` (halaman situs ini, tidak boleh `//`) atau `https://...`;
  ditolak database (CHECK) selain itu, jadi `javascript:` tidak mungkin masuk.
  Tautan `https://` dibuka di tab baru.
- Tampil di bawah pita atas, di atas banner metode pembayaran, sebagai
  carousel geser (maks. 8, urut `sort` lalu `id`). Bergeser otomatis tiap 6
  detik di browser, berhenti saat disentuh atau `prefers-reduced-motion`.
  Banner tampil juga saat toko ditutup (bisa dipakai untuk pengumuman
  pembukaan). Tanpa banner, bagian ini tidak tampil.

## 2. Flash sale (`/admin/topup/flashsale`)

- `topup_flash_sales`: acara (nama, mulai, selesai, aktif; maks. 31 hari).
- `topup_flash_items`: nominal di acara itu, harga flash, kuota (kosong =
  tanpa batas), terjual. Satu nominal sekali per acara.
- **Harga ditegakkan database**, bukan browser:
  - `topup_flash_pick(product)` memilih item yang berlaku: acara aktif dan
    sedang berjalan, kuota masih ada, dan lebih murah dari harga normal. Bila
    satu nominal ada di dua acara yang berjalan, harga termurah yang dipakai.
  - `topup_price_now(product)` = harga flash atau normal, **tidak pernah di
    bawah modal**. Dipakai katalog, halaman beli, pratinjau voucher (Edge
    Function), dan checkout.
  - `topup_order_create` mengklaim kuota **atomik** (`sold + 1` dengan syarat
    kuota) seperti voucher, mencatat `topup_orders.flash_item_id`, dan
    mengembalikan kuota bila voucher ditolak atau metode bayar kosong.
  - Urutan kunci baris selalu **voucher lalu item flash** (checkout,
    pembatalan, bayar terlambat) supaya transaksi bersamaan tidak deadlock.
  - Pesanan yang batal atau kedaluwarsa sebelum dibayar mengembalikan kuota
    (`topup_release_voucher`). Pesanan kedaluwarsa yang tetap dibayar
    mengklaim ulang tanpa batas kuota (sama seperti voucher).
  - Pesanan gagal setelah dibayar tidak mengembalikan kuota (sama seperti
    voucher).
- **Harga yang dilihat pembeli dikunci.** Halaman beli mengirim
  `expect_price`. Bila harga sekarang berbeda (acara baru mulai, selesai, atau
  kuota habis), database menolak pesanan tanpa memakai kuota dan halaman beli
  memuat ulang daftar nominal. Pembeli tidak pernah membayar harga yang tidak
  ia lihat.
- Voucher tetap bisa dipakai di atas harga flash, tetap tidak membuat harga
  di bawah modal.
- Beranda menampilkan **satu acara**: yang sedang berjalan, atau yang dimulai
  dalam 2 hari, dan hanya acara yang punya nominal untuk ditampilkan (acara
  yang semua nominalnya mati atau stok habis dilewati) (kartu belum bisa diklik, hitung mundur "Mulai dalam"). Kartu
  menampilkan harga coret, persen hemat, dan sisa kuota; nominal yang habis
  tetap tampil dengan label Habis. Kartu membuka `/topup/beli/?g=<game>&p=<id>`
  dengan nominal itu langsung terpilih. Halaman beli menandai nominal flash
  sale (harga coret, sisa kuota).
- Editor tidak bisa mengubah `sold`. Item yang sudah terjual tidak bisa
  dihapus, acara yang punya item terjual juga tidak; matikan atau tekan
  "Akhiri sekarang".

## 3. Akses

Semua tabel RLS: admin CMS membaca, editor (owner/admin) menambah, mengubah
kolom tertentu, dan menghapus. Pengunjung tidak membaca tabel; data publik
hanya lewat `topup_catalog()` dan `topup_game()` tanpa modal.
`topup_flash_pick` dan `topup_price_now` khusus `service_role` (dan dipanggil
dari dalam fungsi `SECURITY DEFINER`).

## 4. Biaya sumber daya

- **Nol query tambahan untuk pengunjung.** Banner dan flash sale ikut di
  `topup_catalog()` yang sudah dipanggil sekali per kunjungan beranda;
  `loadCatalog()` di browser dibagi bersama katalog, banner, dan flash sale.
  Halaman beli tetap satu `topup_game()`.
- Hitung mundur dan geser banner berjalan di browser, tanpa polling. Saat
  acara dimulai di halaman yang terbuka, kartu aktif tanpa memuat data ulang.
- Tambahan kerja database per kunjungan: satu pencarian item flash per
  nominal aktif (indeks `topup_flash_items_product_idx`, tabel kecil).
- Gambar banner dilayani Storage (egress Storage, bukan database), dengan
  `cache-control` satu tahun karena nama berkas unik.
- CMS membaca sesuai permintaan saat halaman dibuka.

## 5. Kode dan tes

| Bagian | Berkas |
|---|---|
| Skema dan fungsi | `supabase/topup.sql` (bagian Banner & Flash Sale, `topup_order_create`, `topup_catalog`, `topup_game`) |
| Rollback | `supabase/topup-rollback.sql` |
| Tes SQL | `supabase/tests/topup.test.sql` (banner: jadwal dan tautan aman; flash: harga, kuota atomik, batal, terlambat, modal, jadwal; akses) |
| Edge Function | `_shared/topup/logic.ts` (`expect_price`), `service.ts`, `topup/index.ts` (pratinjau voucher memakai `topup_price_now`) |
| Beranda | `src/components/topup/StoreBanner.astro`, `StoreFlashSale.astro` |
| Halaman beli | `src/pages/topup/beli/index.astro` (tanda flash, `?p=`, `expect_price`) |
| CMS | `src/pages/admin/topup/banner.astro`, `flashsale.astro` |
