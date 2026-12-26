# Tiga kategori vanillate.id

Keputusan pemilik **2026-12-24**. Sebelumnya semua halaman memakai header dan
footer Vanillate Store, termasuk yang tidak berhubungan dengan top up.

| Kategori | Halaman depan | Halaman lain | Logo | Akhiran judul |
|---|---|---|---|---|
| **Store** | `/` | `/topup/*`, `/support` | Vanillate Store | Vanillate Store |
| **Discord** | `/discord` | `/discord/bantuan`, `/discord/fitur`, `/discord/panduan`, `/discord/dashboard`, `/discord/pembaruan`, `/discord/ketentuan`, `/discord/ketentuan-matchmaking` | Vanillate Studio | Vanillate.ID |
| **Studio** | `/studio` | `/studio/produk`, `/studio/pengurus`, `/studio/kerja-sama`, `/studio/panduan`, `/studio/bantuan`, serta `/blog` dan `/privacy` | Vanillate Studio | Vanillate Studio |

## Alamat yang pindah

Satu sumber: `src/data/moved.ts`. Pemilik memilih pengalihan dari website
sendiri (tanpa Cloudflare dan tanpa Supabase).

| Alamat lama | Alamat baru |
|---|---|
| `/dashboard`, `/dashboard/server` | `/discord/dashboard`, `/discord/dashboard/server` |
| `/products/vanillateID` | `/discord/fitur` |
| `/faq/vanillate-id` dan isinya | `/discord/panduan` |
| `/changelog` | `/discord/pembaruan` |
| `/terms` | `/discord/ketentuan` |
| `/terms-matchmaking` | `/discord/ketentuan-matchmaking` |
| `/products` dan isinya | `/studio/produk` |
| `/faq` dan isinya (selain bot) | `/studio/panduan` |
| `/team` | `/studio/pengurus` |
| `/founder/andi-kurniawan`, `/studio/founder` (profil dihapus 2026-12-26) | `/studio` |
| `/partnership` dan isinya (termasuk `masuk`, `dashboard`) | `/studio/kerja-sama` |

- **Alamat lama jangan dihapus**: dipakai kode bot, footer pesan bot yang sudah
  terkirim, Discord Developer Portal, dan Google. `RedirectStub` meneruskan
  query dan anchor (`?code=` login, `?id=` server, `#wallet`).
- Login Discord tetap kembali ke `/dashboard/`, alamat yang terdaftar di Redirect
  URLs Supabase, lalu diteruskan. Boleh diganti setelah
  `https://vanillate.id/discord/dashboard/` didaftarkan di sana.
- Slug FAQ dan produk di CMS tidak berubah. `url()` menerjemahkan tautan lama,
  termasuk yang ditulis di CMS dan artikel blog, saat build.
- `/topup`, `/support`, `/privacy`, `/chat`, dan `/blog` tidak pindah. Berkas
  (misalnya `/founder/andi-kurniawan.png`) juga tidak.
- Alamat baru yang lebih khusus ditulis di atas awalan umumnya di `MOVED`.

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
- Statis, nol query tambahan. Tes: `tests/sections.test.ts`, `tests/moved.test.ts`.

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
  `/discord/fitur` supaya isinya tidak dobel.

### Aturan pengindeksan (audit 2026-12-24)

- Tautan internal selalu lewat `url()`: halaman diberi garis miring penutup.
  Tanpa itu setiap tautan kena redirect 301 GitHub Pages.
- Sitemap memakai `inSitemap()` di `src/data/moved.ts`, dicocokkan per ruas.
  Halaman `noindex` baru wajib didaftarkan di sana. Jangan memakai
  `includes('/dashboard')`: itu pernah membuang sebuah artikel blog.
- Tag yang hanya dipakai satu artikel tampil sebagai teks, tidak ditautkan
  (454 dari 556 halaman tag). Halamannya tetap ada dan tetap `noindex`.
- `/chat`, `/blog/masuk`, dashboard, dan halaman transaksi sengaja `noindex`.

## Dokumen hukum

| Dokumen | Berlaku untuk |
|---|---|
| `/topup/ketentuan`, `/topup/refund` | Pembelian top up saja |
| `/discord/ketentuan` | Bot, Dashboard, Wallet, aplikasi web. Top up dikecualikan |
| `/privacy` | Semua layanan, satu dokumen. Data pembeli di `#data-pembeli` (Indonesia) |

- Data baru yang disimpan atau dikirim ke pihak lain **wajib** ditulis di
  `/privacy` lebih dulu.
- Mengubah aturan Wallet di `/discord/ketentuan` bisa butuh persetujuan ulang pemain
  (`TERMS_VERSION` di repo bot). Perubahan 2026-12-24 tidak menyentuhnya.

Belum selesai:

- Terjemahan lengkap `/discord/ketentuan` dan bagian Inggris `/privacy` (baru ringkasan).
- Batas waktu penyelesaian keluhan dan nama penanggung jawab usaha di
  `/topup/kontak` dan `/topup/ketentuan#keluhan` (menunggu pemilik).
- Teks hukum belum ditinjau penasihat hukum.
