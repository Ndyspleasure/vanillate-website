# Dua payment gateway: Duitku dan Midtrans

Keputusan pemilik 2026-12-15: Vanillate Store memakai **dua gateway sekaligus**.
Setiap metode yang dilihat pembeli (QRIS, BCA VA, DANA, dst.) tampil **satu
kali**, lewat gateway yang **biayanya paling murah**. Biaya ditanggung pembeli,
dan setiap pilihan metode menampilkan total yang dibayar.

## 1. Cara kerja

```
Pembeli pilih nominal ─▶ topup {action:'methods', amount}
                          │  rute CMS (topup_pay_methods, cache 60 dtk)
                          │  Duitku getpaymentmethod(amount) (cache 5 mnt per nominal)
                          │  tarif Midtrans dari CMS (tanpa panggilan API)
                          ▼
                 resolveRoutes(): satu baris per metode, gateway termurah
                          ▼
Pembeli bayar ─▶ checkout: hitung ulang di server ─▶ topup_order_set_gateway
                          ─▶ Duitku /v2/inquiry  ATAU  Midtrans Snap (enabled_payments = 1 metode)
Lunas ─▶ topup-webhook: callback Duitku (form) / notifikasi Midtrans (JSON)
                          ─▶ handlePaid(invoice, gateway): gateway harus sama dengan pesanan,
                             status dicek ulang langsung ke gateway, lalu mark_paid sekali
```

- **Biaya Duitku** diambil langsung dari API `getpaymentmethod` untuk nominal
  pesanan, jadi selalu mengikuti harga terbaru Duitku.
- **Biaya Midtrans**: Midtrans tidak punya API biaya (MDR mengikuti tarif publik
  atau kontrak akun). Admin mengisi tarifnya (persen + biaya tetap + minimal) di
  `/admin/topup/pembayaran`, disalin dari dashboard atau kontrak Midtrans.
  Selama tarif belum disimpan (`mt_fee_checked_at` kosong), Midtrans **tidak
  dipakai** untuk metode itu, supaya tidak ada biaya tebakan. Tarif yang lebih
  dari 90 hari tidak dicek diberi peringatan.
- Rumus biaya Midtrans: `ceil(nominal × persen / 100) + biaya tetap`, dihitung
  dari subtotal, sama seperti Duitku menghitung `totalFee`.

## 2. Mode per metode

| Mode | Arti |
|---|---|
| Otomatis (termurah) | Bawaan. Gateway dipilih per pesanan dari biaya untuk nominal itu. Metode yang memenuhi batas minimal didahulukan; seri = Duitku |
| Selalu Duitku / Selalu Midtrans | Dikunci. Bila gateway itu tidak tersedia, metode tidak tampil |
| Matikan | Tidak tampil ke pembeli |

Biaya tetap (VA) dan biaya persen (QRIS, e-wallet) bisa saling menyalip
tergantung nominal, jadi mode **Otomatis** biasanya paling hemat. Tombol bulk di
CMS: **Semua otomatis** dan **Kunci ke termurah di nominal ini**.

Satu metode bisa punya beberapa kode Duitku (QRIS: `SP`, `NQ`, `DQ`, `GQ`,
`SQ`); yang termurah dan aktif di akun Duitku dipakai. Metode aktif di Duitku
yang belum dipetakan ditampilkan di CMS setelah **Bandingkan biaya**.

## 3. Tidak ada pembayaran ganda

- Satu pesanan = **satu tagihan di satu gateway**. Gateway dicatat
  (`topup_orders.pay_gateway`) **sebelum** tagihan dibuat dan tidak bisa
  berubah setelah ada tagihan (`topup_order_set_gateway`).
- Kabar lunas dari gateway yang bukan milik pesanan diabaikan (`wrong_gateway`).
- Notifikasi dan callback tidak dipercaya: status lunas selalu dicek ulang ke
  gateway (Duitku `transactionStatus`, Midtrans `GET /v2/{order_id}/status`),
  lalu `topup_order_mark_paid` (sekali jalan, nominal harus cukup).
- Pembayaran yang masuk setelah pesanan kedaluwarsa tetap mengikuti aturan
  `docs/TOPUP-SALDO.md`.

## 4. Midtrans

- Snap: `POST https://app(.sandbox).midtrans.com/snap/v1/transactions`, header
  `Authorization: Basic base64(ServerKey + ':')`. `order_id` = invoice,
  `gross_amount` = total, satu item seharga total, `enabled_payments` berisi
  satu kode (pembeli langsung ke metode itu), `expiry` mengikuti batas bayar
  toko, `callbacks.finish` = halaman invoice. Pembeli diarahkan ke
  `redirect_url` (tombol bayar di invoice).
- Notifikasi: `signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)`.
  Lunas = `settlement`, atau `capture` yang tidak ditolak FDS.
- Kode `enabled_payments` bawaan: `other_qris`, `bca_va`, `bri_va`, `bni_va`,
  `echannel` (Mandiri), `permata_va`, `cimb_va`, `gopay`, `shopeepay`, `dana`,
  `alfamart`, `indomaret`. Daftar lengkapnya tidak tercantum utuh di halaman
  dokumentasi yang dibaca saat membangun, jadi **cek di sandbox** dan ubah di CMS
  bila ada yang ditolak (Snap mengembalikan galat, pesanan dibatalkan dengan
  pesan jelas, catatan admin berisi pesan Midtrans).

## 5. Setup (pemilik)

1. Terapkan `supabase/topup.sql` (aditif, idempoten; menambah
   `topup_pay_methods`, kolom `topup_orders.pay_gateway`, fungsi
   `topup_order_set_gateway`). Isi awal 18 metode tidak menimpa pilihan admin.
2. Secret Edge Function: `MIDTRANS_SERVER_KEY` dan `MIDTRANS_SANDBOX=1`
   (sandbox) atau `0` (produksi). Server Key sandbox dan produksi berbeda.
3. Dashboard Midtrans › Settings › Configuration › **Payment Notification URL**:
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook`
   (sama dengan callback Duitku). Aktifkan metode yang ingin dipakai.
4. Deploy ulang `topup`, `topup-admin`, `topup-webhook`.
5. `/admin/topup/pembayaran`: isi tarif Midtrans per metode, klik **Bandingkan
   biaya**, pilih mode. Uji sandbox satu QRIS lewat Midtrans dan satu VA lewat
   Duitku sampai pesanan lunas dan terkirim.

Tanpa `MIDTRANS_SERVER_KEY`, toko berjalan dengan Duitku saja seperti sebelumnya.
Tanpa Duitku, toko berjalan dengan Midtrans saja. Bila Duitku tidak menjawab saat
pembeli membuka daftar metode, metode yang tarif Midtrans-nya sudah diisi tetap
tampil.

## 6. Biaya sumber daya

- Daftar metode: 1 SELECT rute + 1 SELECT setelan per 60 detik per instance,
  1 panggilan Duitku per nominal per 5 menit (sama seperti sebelumnya). Midtrans
  tidak dipanggil.
- Checkout: +1 RPC kecil (`topup_order_set_gateway`).
- Kabar lunas: +1 SELECT (`pay_gateway`).
- CMS: dibaca saat halaman dibuka; **Bandingkan biaya** = 1 panggilan Duitku per klik.
- Tanpa polling dan tanpa cron baru.

## 7. Kode

| Berkas | Isi |
|---|---|
| `supabase/topup.sql` | `topup_pay_methods`, `topup_orders.pay_gateway`, `topup_order_set_gateway` (tes di `supabase/tests/topup.test.sql`) |
| `supabase/functions/_shared/topup/logic.ts` | Midtrans (URL, auth, SHA512, parse notifikasi), `routeCandidates`, `pickCandidate`, `resolveRoutes`, `midtransFee` |
| `supabase/functions/_shared/topup/service.ts` | `loadRoutes`, `resolvePayment`, `midtransStatus`, checkout dua gateway, `handlePaid(invoice, gateway)` |
| `supabase/functions/topup-admin/index.ts` | aksi `pay_preview` (viewer): biaya kedua gateway per metode untuk satu nominal |
| `src/pages/admin/topup/pembayaran.astro` · `src/lib/topup/payment.ts` | Halaman CMS dan modelnya |
| `tests/topup-payment.test.ts` · `tests/topup-service.test.ts` | Tes logika dan alur |
