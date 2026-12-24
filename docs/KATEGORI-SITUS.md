# Tiga kategori vanillate.id

Keputusan pemilik **2026-12-24**. Sebelumnya semua halaman memakai header dan
footer Vanillate Store, termasuk yang tidak berhubungan dengan top up.

| Kategori | Halaman depan | Halaman lain | Logo | Akhiran judul |
|---|---|---|---|---|
| **Store** | `/` | `/topup/*`, `/support` | Vanillate Store | Vanillate Store |
| **Discord** | `/discord` | `/discord/bantuan`, `/products/vanillateID`, `/faq/vanillate-id`, `/dashboard`, `/changelog`, `/terms`, `/terms-matchmaking` | Vanillate Studio | Vanillate.ID |
| **Studio** | `/studio` | `/studio/bantuan`, semua yang lain: `/products`, `/team`, `/founder`, `/blog`, `/partnership`, `/privacy`, `/faq` | Vanillate Studio | Vanillate Studio |

Pilihan yang ditolak: subdomain (butuh hosting, login, dan pengalihan terpisah
tanpa keuntungan SEO) dan mengganti `/topup` menjadi `/store` (empat link toko
dipakai verifikasi payment gateway, `/topup/invoice` ada di email pembeli).

## Cara kerja

- `src/data/sections.ts` satu-satunya sumber: menu, tombol, footer, deskripsi,
  dan gambar pratinjau. `sectionFor(alamat)` menentukan kategori. Halaman baru
  yang tidak terdaftar otomatis masuk Studio; tambahkan awalannya di `PREFIX`
  bila milik Store atau Discord.
- **Footer**: tiga kolom per kategori, setiap kolom satu jenis tautan (isi, bantuan,
  ketentuan atau kerja sama). Pindah kategori hanya lewat baris Store, Discord,
  Studio di paling bawah. Menu, tombol, dan kolom Discord atau Studio tidak menaut ke top up
  (dijaga tes).
- Dibaca `Header.astro`, `Footer.astro`, `SectionLogo.astro`, dan `SEO.astro`.
- Teks footer dan deskripsi **toko** tetap dari CMS (tab Global). Teks Discord
  dan Studio ada di kode. Judul dan pembuka `/studio` dari tab "Studio (Tentang)".
- Statis, nol query tambahan. Tes: `tests/sections.test.ts`.

## Halaman bantuan

| Alamat | Isi |
|---|---|
| `/support` | Toko: lapor pesanan, FAQ toko. `#lainnya` tinggal mengarahkan ke dua halaman di bawah (tautan lama) |
| `/discord/bantuan` | `SupportWizard scope="discord"`: bot, Dashboard, komunitas |
| `/studio/bantuan` | `SupportWizard scope="studio"`: aplikasi web, website, lainnya. Tanpa kolom akun Discord |

Pilihan formulir di `src/data/support.ts` (`supportProducts`). Kolom `help` di
`sections.ts` menentukan tautan bantuan dari halaman FAQ dan produk.

## SEO

- Google hanya mendukung satu nama situs dan satu favicon per domain, jadi
  `WebSite` dan `og:site_name` memakai **"Vanillate"** di semua halaman.
- `Organization` = Vanillate Studio, dengan merek Vanillate Store dan Vanillate.ID.
- Gambar pratinjau: `og-store.png`, `og-discord.png`, `og-image.png` (Studio).
- `/about` dialihkan ke `/studio` (`RedirectStub`, GitHub Pages tidak punya 301).
- `/discord` adalah pintu masuk; rincian fitur dan daftar server tetap di
  `/products/vanillateID` supaya isinya tidak dobel.

## Dokumen hukum

| Dokumen | Berlaku untuk |
|---|---|
| `/topup/ketentuan`, `/topup/refund` | Pembelian top up saja |
| `/terms` | Bot, Dashboard, Wallet, aplikasi web. Top up dikecualikan |
| `/privacy` | Semua layanan, satu dokumen. Data pembeli di `#data-pembeli` (Indonesia) |

- Data baru yang disimpan atau dikirim ke pihak lain **wajib** ditulis di
  `/privacy` lebih dulu.
- Mengubah aturan Wallet di `/terms` bisa butuh persetujuan ulang pemain
  (`TERMS_VERSION` di repo bot). Perubahan 2026-12-24 tidak menyentuhnya.

Belum selesai:

- Terjemahan lengkap `/terms` dan bagian Inggris `/privacy` (baru ringkasan).
- Batas waktu penyelesaian keluhan dan nama penanggung jawab usaha di
  `/topup/kontak` dan `/topup/ketentuan#keluhan` (menunggu pemilik).
- Teks hukum belum ditinjau penasihat hukum.
