# Empat payment gateway: Duitku, Midtrans, DOKU, dan iPaymu

Keputusan pemilik 2026-12-15: Vanillate Store memakai **dua gateway sekaligus**.
Sejak 2026-12-16 pemilik menambahkan **DOKU Checkout** sebagai gateway ketiga
(§4a). Aturannya sama: DOKU hanya ikut bersaing untuk metode yang tarifnya sudah
diisi admin. Sejak 2026-12-23 **iPaymu** menjadi gateway keempat (§4c), dengan
aturan yang sama.
Setiap metode yang dilihat pembeli (QRIS, BCA VA, DANA, dst.) tampil **satu
kali**, lewat gateway yang **biayanya paling murah**. Biaya ditanggung pembeli,
dan setiap pilihan metode menampilkan total yang dibayar.

**Keadaan sekarang (keputusan pemilik 2027-01-02): semua metode yang didukung
dikunci ke Selalu Midtrans.** iPaymu menolak pesanan karena akunnya belum
terverifikasi. **Duitku, DOKU, dan iPaymu dinonaktifkan di semua metode**, jadi mode
Otomatis pun tidak memilihnya: `duitku_codes` dikosongkan, `doku_fee_checked_at` dan
`ip_fee_checked_at` dikosongkan. Kode dan tarif DOKU serta iPaymu tetap tersimpan.
Secret ketiganya tetap terpasang supaya kabar lunas pesanan lama masih diproses.
Ini setelan data (`topup_pay_methods`), bukan kode. Untuk memakai lagi: isi kode
Duitku (daftar awal di `supabase/topup.sql`), atau ubah lalu simpan tarif DOKU atau
iPaymu, kemudian ganti mode di `/admin/topup/pembayaran`.

| Metode | Kode Midtrans | Tarif yang diisi |
|---|---|---|
| QRIS | `other_qris` | 0,7% |
| GoPay, ShopeePay | `gopay`, `shopeepay` | 2% |
| DANA | `dana` | 1,67% (1,5% + PPN) |
| VA BCA, BRI, BNI, Mandiri, Permata, CIMB, BSI, Danamon | `bca_va`, `bri_va`, `bni_va`, `echannel`, `permata_va`, `cimb_va`, `bsi_va`, `danamon_va` | Rp4.440 (Rp4.000 + PPN) |
| Alfamart, Indomaret | `alfamart`, `indomaret` | Rp5.550 (Rp5.000 + PPN) |

Tarif disalin dari midtrans.com/id/biaya (2027-01-02) dengan PPN 11%. Midtrans
menulis bahwa tarif untuk perusahaan gaming dan produk digital **bisa berbeda**,
jadi cocokkan dengan dashboard atau kontrak akun. OVO, LinkAja, Maybank, dan ATM
Bersama tetap mati. ShopeePay, DANA, BSI, Danamon, dan gerai lewat halaman
Snap; QRIS, GoPay, dan VA lain tampil langsung di invoice (§4).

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
                          ─▶ Duitku /v2/inquiry  ATAU  Midtrans Core API /v2/charge (cadangan: Snap)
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
| Otomatis (termurah) | Bawaan. Gateway dipilih per pesanan dari biaya untuk nominal itu. Metode yang memenuhi batas minimal didahulukan; seri = Duitku, lalu Midtrans, lalu DOKU, lalu iPaymu |
| Selalu Duitku / Selalu Midtrans / Selalu DOKU / Selalu iPaymu | Dikunci. Bila gateway itu tidak tersedia, metode tidak tampil |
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

- **Bayar langsung di invoice** (keputusan pemilik 2026-12-28): GoPay, VA BCA, BNI, BRI,
  CIMB, Permata, dan Mandiri ditagih lewat Core API `POST /v2/charge`, tanpa halaman
  Midtrans. GoPay: `pay_url` = tautan aplikasi (tombol di HP), `qr_string` = alamat
  gambar QR dari Midtrans. VA: `pay_code`. Mandiri: `pay_code` = `kode perusahaan-kode bayar`.
  Butuh izin Server Key **Core API: Write**. `midtransCharge`, `midtransInstruction`,
  tampilan `src/lib/topup/midtrans.ts`.
- **QRIS langsung di invoice** (permintaan pemilik 2027-01-02): kode `other_qris` ditagih lewat
  `payment_type: qris`, `acquirer: gopay`. Bisa dipindai semua aplikasi bank dan e-wallet.
  `pay_url` = alamat gambar QR dari Midtrans. `qr_string` = isi QRIS bila Midtrans mengirimnya
  (digambar di browser, bisa disimpan), selain itu alamat gambar yang sama. Tampilan `qrisMidtrans`.
- Charge yang ditolak jelas (4xx, misalnya izin kunci kurang) turun ke Snap. Jawaban
  tidak pasti (timeout, 5xx, atau tidak lengkap) membatalkan pesanan, karena tagihannya
  bisa saja sudah terbit. Metode lain tetap lewat Snap.
- Cadangan notifikasi: halaman invoice yang terbuka mengecek status ke Midtrans paling
  sering sekali per 60 detik per pesanan (`recheckUnpaidSnap`, sama dengan iPaymu).
- Snap: `POST https://app(.sandbox).midtrans.com/snap/v1/transactions`, header
  `Authorization: Basic base64(ServerKey + ':')`. `order_id` = invoice,
  `gross_amount` = total, satu item seharga total, `enabled_payments` berisi
  satu kode (pembeli langsung ke metode itu), `expiry` mengikuti batas bayar
  toko, `callbacks.finish` = halaman invoice. Pembeli diarahkan ke
  `redirect_url` (tombol bayar di invoice).
- Notifikasi: `signature_key = SHA512(order_id + status_code + gross_amount + SignatureSecretKey)`.
  Sejak 2026-10-28 Midtrans memisahkan **Signature Secret Key** dari Server Key
  (docs.midtrans.com › Access Keys). Secret `MIDTRANS_SIGNATURE_KEY`; bila kosong
  dipakai Server Key. Salah kunci = notifikasi dijawab 401 dan pesanan tidak lunas.
  Lunas = `settlement`, atau `capture` yang tidak ditolak FDS.
- Kode `enabled_payments` bawaan: `other_qris`, `bca_va`, `bri_va`, `bni_va`,
  `echannel` (Mandiri), `permata_va`, `cimb_va`, `gopay`, `shopeepay`, `dana`,
  `alfamart`, `indomaret`. Daftar lengkapnya tidak tercantum utuh di halaman
  dokumentasi yang dibaca saat membangun, jadi **cek di sandbox** dan ubah di CMS
  bila ada yang ditolak (Snap mengembalikan galat, pesanan dibatalkan dengan
  pesan jelas, catatan admin berisi pesan Midtrans).

## 4a. DOKU Checkout

Acuan: developers.doku.com › Accept Payments › DOKU Checkout (Backend
Integration), Signature Component Non-SNAP, HTTP Notification, Check Status API.

- Buat tagihan: `POST https://api(-sandbox).doku.com/checkout/v1/payment`.
  Header `Client-Id`, `Request-Id` (UUID baru per permintaan),
  `Request-Timestamp` (ISO 8601 UTC tanpa milidetik), `Signature`.
- `Signature = "HMACSHA256=" + base64(HMAC-SHA256(SecretKey, komponen))`,
  komponen = baris `Client-Id:…`, `Request-Id:…`, `Request-Timestamp:…`,
  `Request-Target:<path>` dan, khusus POST, `Digest:<base64(SHA-256(body))>`,
  digabung `\n`. Body diserialisasi sekali supaya Digest sama dengan yang dikirim.
- Isi: `order.amount` = total, `order.invoice_number` = invoice (16 karakter),
  `order.callback_url` dan `callback_url_result` = halaman invoice,
  `payment.payment_method_types` berisi **satu** kode (pembeli langsung ke metode
  itu), `payment.payment_due_date` = batas bayar toko (menit), satu `line_items`
  seharga total, dan `additional_info.override_notification_url` = `topup-webhook`
  sehingga notifikasi pesanan ini tidak bergantung pada setelan per channel di Back
  Office. Pembeli diarahkan ke `response.payment.url`; `token_id` disimpan
  sebagai `pay_ref`.
- Notifikasi: POST JSON dengan header yang sama. Tanda tangan dihitung ulang
  dengan `Request-Target` = path URL notifikasi (`/functions/v1/topup-webhook`)
  dan Digest body mentah; `Client-Id` harus milik kita. Hanya
  `transaction.status = SUCCESS` yang diproses (panduan DOKU: FAILED di Checkout
  diabaikan), lalu status **dicek ulang** lewat
  `GET /orders/v1/status/{invoice}` (tanpa Digest) sebelum `mark_paid`. Bila
  cek status belum SUCCESS (DOKU meminta jeda sekitar 60 detik) atau tidak
  terjangkau, webhook menjawab **503** supaya DOKU mengirim ulang notifikasi;
  pesanan unpaid tidak dicek ulang di tempat lain.
- Tarif hanya dianggap dicek bila angkanya diubah lalu disimpan. Menyimpan baris
  untuk gateway lain tidak mengaktifkan tarif DOKU atau Midtrans yang belum
  disentuh (isi awal 0).
- Kode `payment_method_types` bawaan: `QRIS`, `VIRTUAL_ACCOUNT_BCA`,
  `VIRTUAL_ACCOUNT_BRI`, `VIRTUAL_ACCOUNT_BNI`, `VIRTUAL_ACCOUNT_BANK_MANDIRI`,
  `VIRTUAL_ACCOUNT_BANK_PERMATA`, `VIRTUAL_ACCOUNT_BANK_CIMB`,
  `VIRTUAL_ACCOUNT_BANK_SYARIAH_MANDIRI` (BSI), `VIRTUAL_ACCOUNT_BANK_DANAMON`,
  `EMONEY_SHOPEE_PAY`, `EMONEY_DANA`, `EMONEY_OVO`, `EMONEY_LINKAJA`,
  `ONLINE_TO_OFFLINE_ALFA`, `ONLINE_TO_OFFLINE_INDOMARET`. GoPay, Maybank VA, dan
  ATM Bersama tidak ada di daftar resmi DOKU Checkout, jadi kosong. Metode lain
  (mis. `JENIUS_PAY`, `VIRTUAL_ACCOUNT_BJB`) bisa ditambahkan di CMS.
- DOKU tidak punya API biaya. Tarif (persen + tetap + minimal) diisi admin dari
  DOKU Back Office atau kontrak; selama `doku_fee_checked_at` kosong DOKU tidak
  dipakai. Rumus biayanya sama dengan Midtrans.
- Belum diverifikasi di sandbox saat dibangun: apakah DOKU juga meminta header
  `Digest` (dokumentasi hanya menyebut empat header; Digest masuk ke tanda
  tangan) dan bentuk persis jawaban cek status (kode menerima objek langsung
  maupun dibungkus `response`). Uji satu pesanan sandbox sebelum produksi.

## 4b. DOKU Direct API SNAP (nomor VA langsung di invoice)

Permintaan pemilik 2026-12-18: nomor VA tampil langsung di halaman invoice kita
(seperti toko top up lain), bukan diarahkan ke halaman DOKU Checkout. Acuan:
developers.doku.com › Direct API › SNAP (Virtual Account, Get Token B2B, Check
Status SNAP, Signature Component SNAP) dan SDK resmi `doku-nodejs-library`
1.0.52. Kode: `supabase/functions/_shared/topup/doku-snap.ts`, tes
`tests/topup-doku-snap.test.ts` dan bagian SNAP di `tests/topup-service.test.ts`.

**Kapan dipakai.** Hanya untuk metode jenis VA yang kolom `doku_snap_channel`
dan `doku_snap_psid` keduanya diisi di `/admin/topup/pembayaran`, dan hanya bila
secret `DOKU_PRIVATE_KEY` terpasang. Selain itu metode tetap lewat DOKU
Checkout seperti §4a. Gerai (Alfamart, Indomaret) belum ikut SNAP: DOKU tidak
punya versi SNAP untuk gerai, jadi tetap Checkout.

**Alur.**
- Token B2B: `POST /authorization/v1/access-token/b2b`, header `X-CLIENT-KEY`
  (Client ID), `X-TIMESTAMP` (WIB dengan offset, mis. `2026-12-18T14:39:01+07:00`),
  `X-SIGNATURE = base64(SHA256withRSA(private key merchant, "ClientID|X-TIMESTAMP"))`,
  body `{"grantType":"client_credentials"}`. Token (900 detik) disimpan di memori
  fungsi dan diperbarui 60 detik sebelum habis. Tanpa tabel.
- Transaksi: header `Authorization: Bearer <token>`, `X-PARTNER-ID` (Client ID),
  `X-EXTERNAL-ID` (angka unik per hari), `X-TIMESTAMP`, `CHANNEL-ID: H2H`,
  `X-SIGNATURE = base64(HMAC-SHA512(Secret Key, "POST:<path>:<token>:<hex sha256 body>:<X-TIMESTAMP>"))`.
- Create VA (`/virtual-accounts/bi-snap-va/v1.1/transfer-va/create-va`):
  closed amount (`virtualAccountTrxType: "C"`), sekali pakai
  (`reusableStatus: false`), `trxId` = invoice, `expiredDate` = batas bayar toko.
  `customerNo` dibuat dari waktu dan angka acak sehingga nomor VA 16 digit
  (partnerServiceId tanpa spasi + customerNo). Nomor VA dari jawaban disimpan di
  `pay_code` (tampil dengan tombol Salin), `pay_url` kosong, `pay_ref =
  snapva:<partnerServiceId>:<customerNo>` untuk cek status.
- **DOKU menolak (4xx)**: pesanan otomatis memakai DOKU Checkout dan alasannya
  dikirim ke Discord, supaya salah isi channel atau partnerServiceId tidak
  menghentikan penjualan. **DOKU tidak terjangkau (5xx atau timeout)**: pesanan
  dibatalkan (VA mungkin sudah terbit, jadi tidak membuat tagihan kedua).
- Cek status: `POST /orders/v1.0/transfer-va/status`. Lunas bila
  `responseCode = 2002600`, `paidAmount` paling sedikit total tagihan, dan
  `paymentFlagReason` bukan Pending. Bila belum pasti, cek status Non-SNAP per
  invoice (§4a) tetap dicoba.
- Notifikasi pembayaran (`topup-webhook`, path apa pun di bawahnya, mis.
  `.../topup-webhook/v1.1/transfer-va/payment`): DOKU lebih dulu meminta token
  ke kita (header `X-CLIENT-KEY`, body `grantType`). Tanda tangannya diverifikasi
  dengan `DOKU_PUBLIC_KEY`, lalu kita menerbitkan token 900 detik tanpa tabel
  (`<kedaluwarsa>.<HMAC>`). Notifikasi diverifikasi (token + HMAC-SHA512), lalu
  status **dicek ulang** ke DOKU sebelum `mark_paid`. Jawaban sukses
  `responseCode 2002500`; belum terkonfirmasi dijawab 500 supaya DOKU mengirim
  ulang. Notifikasi yang tidak lolos verifikasi hanya memicu satu cek ulang
  (dibatasi 30 detik per pesanan) dan dijawab 401.
- Cadangan bila notifikasi tidak sampai: halaman invoice yang terbuka memicu cek
  status SNAP paling sering sekali per 60 detik per pesanan
  (`recheckUnpaidSnap`, satu UPDATE `last_check_at`). Tanpa polling di server.

**Biaya sumber daya.** Checkout SNAP sama dengan Checkout biasa (satu panggilan
ke DOKU, token di-cache). Database: dua kolom baru di `topup_pay_methods`, tidak
ada tabel baru. Cek ulang dari halaman invoice menambah paling banyak satu UPDATE
kecil per menit per pesanan SNAP yang belum lunas dan sedang dibuka pembeli.

**Setup (pemilik).**
1. Buat pasangan kunci RSA di komputer sendiri (jangan di chat):
   `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out doku_private.pem`
   lalu `openssl rsa -in doku_private.pem -pubout -out doku_public.pem`.
2. Unggah `doku_public.pem` ke DOKU Back Office (menu kunci SNAP di Integration
   atau sesuai arahan tim DOKU) dan unduh **public key DOKU**.
3. Supabase › Edge Functions › Secrets: `DOKU_PRIVATE_KEY` = isi
   `doku_private.pem`, `DOKU_PUBLIC_KEY` = public key DOKU (PEM, baris
   `-----BEGIN PUBLIC KEY-----`). PKCS#1 (`BEGIN RSA PRIVATE KEY`) juga diterima.
4. DOKU Back Office › Settings › Payment Settings › Virtual Account SNAP ›
   CONFIGURE tiap bank: URL notifikasi =
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook`.
   Bila diminta URL token, pakai URL yang sama.
5. `/admin/topup/pembayaran`: di baris VA, isi **SNAP VA** channel dan
   partnerServiceId (BIN 1 sampai 8 angka dari DOKU). Lalu buat satu pesanan
   kecil. Bila DOKU menolak, alasannya muncul di Discord dan pesanan tetap jalan
   lewat Checkout.

**Belum terverifikasi saat dibangun** (dokumentasi DOKU tidak konsisten):
- Nilai `channel` per bank. Halaman DOKU memakai `VIRTUAL_ACCOUNT_BRI`,
  `VIRTUAL_ACCOUNT_BNI`, `VIRTUAL_ACCOUNT_BSI`, `VIRTUAL_ACCOUNT_BANK_CIMB`, tetapi
  Permata dan Danamon muncul dalam dua bentuk (`VIRTUAL_ACCOUNT_PERMATA` atau
  `VIRTUAL_ACCOUNT_BANK_PERMATA`, `VIRTUAL_ACCOUNT_DANAMON` atau
  `VIRTUAL_ACCOUNT_BANK_DANAMON`). Konfirmasi ke DOKU.
- Sumber `partnerServiceId` (BIN) untuk akun ini, dan apakah DOKU mengganti
  `customerNo` untuk DGPC (kode memakai nomor dari jawaban bila ada).
- Kode jawaban notifikasi (`2002500` sesuai standar SNAP BI untuk layanan 25)
  dan apakah DOKU memakai alur token ke merchant. Cadangan cek ulang dari halaman
  invoice tetap menjaga pesanan lunas terdeteksi.

## 4c. iPaymu (lewat relay VPS)

Permintaan pemilik 2026-12-23, sekaligus syarat verifikasi akun iPaymu ("website
harus terintegrasi"). Acuan: docs.ipaymu.com (API v2: Signature, Direct Payment,
Check Transaction, Callback, IP & Domain Validation).

**Kenapa lewat relay.** Produksi iPaymu menolak panggilan dari IP yang tidak
terdaftar dan callback ke domain yang tidak terdaftar. Edge Function tidak punya
IP tetap, VPS punya. Jadi VA dan API key iPaymu **hanya** ada di `.env` VPS;
Supabase hanya menyimpan sakelar `IPAYMU_ENABLED`. Kode relay:
`topup/relay/ipaymu.js` di repo bot, `docs/topup-relay.md` §6.

```
checkout ─▶ relay /v1/ipaymu/payment ─▶ iPaymu POST /payment/direct
             nomor VA atau kode gerai tampil di invoice (pay_code);
             QRIS digambar di invoice (§4e), e-wallet memakai halaman iPaymu (pay_url)
lunas ─▶ iPaymu ─▶ https://topup-relay.vanillate.id/ipaymu/notify
             X-Signature diverifikasi, hanya nomor invoice yang diteruskan
          ─▶ topup-webhook (tanda tangan HMAC relay)
          ─▶ handlePaid: relay /v1/ipaymu/transaction memakai pay_ref
             (TransactionId), invoice dan nominal harus cocok ─▶ mark_paid sekali
```

- Lunas = status `1` (berhasil) atau `6` (berhasil, belum settlement). Status lain,
  termasuk `7` (escrow), belum dianggap lunas.
- `feeDirection: MERCHANT`: biaya sudah dihitung di total oleh toko, jadi pembeli
  membayar persis total di invoice.
- Kode CMS = `metode:channel`: `va:` bag, bca, bpd_bali, bni, cimb, mandiri, bmi,
  bri, bsi, permata, danamon, btn; `cstore:` alfamart, indomaret; `qris:mpm`;
  `ewallet:` dana, shopeepay. Isi awal mengisi 13 metode, tarif kosong.
- Masa bayar iPaymu dihitung per jam dan dibulatkan ke atas: BRI maksimal 2 jam, BSI
  3 jam. BCA (12 jam), Alfamart (24 jam), dan **QRIS (5 menit)** tidak bisa diatur.
  Batas di invoice mengikuti angka ini (§4d), jadi QRIS iPaymu selalu 5 menit.
- iPaymu mewajibkan nomor telepon. Bila pembeli tidak mengisi WhatsApp, nomor
  support toko yang dikirim (`STORE_PHONE`).
- **Pagar sandbox.** Pembayaran sandbox bisa disimulasikan siapa saja. Selama
  `IPAYMU_SANDBOX=1` dan Sancay sudah produksi, relay tidak pernah melaporkan
  pembayaran sebagai lunas. Kode bayar tetap terbit (cukup untuk peninjauan
  iPaymu), tetapi pesanan tidak dikirim ke Sancay.
- Gateway lain memakai pagar yang sama di Edge Function (keputusan pemilik 2026-12-27,
  `gatewaysAllowed` dan `handlePaid`): selama `DUITKU_SANDBOX`, `MIDTRANS_SANDBOX`, atau
  `DOKU_SANDBOX` belum `0` dan `/health` relay tidak menyatakan `sandbox: true`, gateway itu
  tidak tampil di toko dan kabar lunasnya diabaikan. Relay tidak terbaca = dianggap mode asli.
  Tanpa panggilan tambahan bila semua metode lewat iPaymu atau gateway produksi.
- Pesanan simulasi Sancay (`sn` berawalan `SANDBOX-`) tidak dihitung di Laporan.
- Cadangan callback: halaman invoice yang terbuka memicu cek status paling sering
  sekali per 60 detik per pesanan (`recheckUnpaidSnap`, sama dengan DOKU SNAP).

**Biaya sumber daya.** Tanpa tabel, cron, atau polling baru: lima kolom di
`topup_pay_methods`. Checkout dan kabar lunas masing-masing satu panggilan relay.

**Setup (pemilik).**
1. Dashboard iPaymu: unggah NPWP dan samakan Alamat Bisnis dengan "Lokasi usaha" di
   `/topup/kontak` (sumbernya `businessAddress` di `src/data/support.ts`).
2. Terapkan ulang `supabase/topup.sql`, lalu deploy ulang `topup`, `topup-admin`,
   dan `topup-webhook`.
3. VPS: isi `IPAYMU_VA`, `IPAYMU_API_KEY`, `IPAYMU_SANDBOX=1` di `.env`, Update &
   Restart, lalu `pm2 restart "vanillate topup"`.
   `https://topup-relay.vanillate.id/health` harus menampilkan
   `ipaymu.configured: true`.
4. Supabase › Edge Functions › Secrets: `IPAYMU_ENABLED=1`.
5. Untuk produksi: daftarkan IP VPS di my.ipaymu.com/ip dan domain `vanillate.id`
   (juga `topup-relay.vanillate.id` bila diminta terpisah) di my.ipaymu.com/domain,
   lalu ganti ke kunci produksi dan `IPAYMU_SANDBOX=0`.
6. `/admin/topup/pembayaran`: isi tarif iPaymu, pilih mode **Selalu iPaymu** di
   minimal satu VA, buat satu pesanan sampai nomor VA tampil di invoice.
7. Ajukan ulang verifikasi di my.ipaymu.com/verification.

**Belum terverifikasi saat dibangun** (belum ada kunci iPaymu):
- Tanda tangan callback memakai VA sebagai kunci. Urutan kunci JSON dan escape di
  dokumentasi tidak tegas, jadi relay mencoba semua bentuk yang sah.
- Nama kolom gambar QRIS di jawaban Direct Payment. Bila tidak ada tautan
  pembayaran, pesanan dibatalkan dengan pesan jelas.
- Apakah subdomain `topup-relay.vanillate.id` tercakup oleh pendaftaran `vanillate.id`.

## 4d. Batas bayar per metode

Kolom **Batas bayar** di `/admin/topup/pembayaran` (`topup_pay_methods.expiry_min`,
5 sampai 1440 menit). Kosong = ikut Batas bayar bawaan di `/admin/topup/katalog`.
`payExpiryMin` (logic.ts) memilih setelan metode, lalu memotongnya dengan batas
iPaymu (`IPAYMU_EXPIRY`) hanya bila pesanan itu lewat iPaymu. Angka yang sama
dipakai untuk invoice (`topup_order_set_expiry`) dan tagihan di gateway.

- iPaymu menghitung per jam, jadi kode bayar bisa hidup lebih lama daripada batas di
  invoice (BCA selalu 12 jam). Pembayaran yang masuk setelah batas tetap ditangani
  `topup_order_mark_paid`: diproses, atau menjadi saldo bila pesanan memakai saldo.
- Batas khusus tiap metode di Duitku, Midtrans, dan DOKU tidak dicatat di kode. Bila
  gateway memakai batasnya sendiri, isi angka yang sama di CMS.
- Biaya: satu kolom, dan satu RPC kecil per checkout hanya bila batasnya berbeda dari
  bawaan toko.
- Urutan pasang: skema database dulu, baru fungsi `topup`.

## 4e. QRIS langsung di invoice (khusus iPaymu)

Permintaan pemilik 2026-12-25: pembeli tidak perlu lagi membuka halaman iPaymu.

- `QrString` dari iPaymu sudah tersimpan di `topup_orders.qr_string`. Halaman
  invoice menggambarnya di browser (`src/lib/topup/qris.ts`, pustaka `uqr`). Isi QR
  tidak dikirim ke layanan pembuat QR.
- Tampil hanya bila `pay_url` milik `ipaymu.com`. QRIS Midtrans juga
  tampil di invoice (§4). QRIS lewat Duitku dan DOKU tetap memakai tombol **Buka halaman pembayaran**.
- Ada hitung mundur sampai `pay_expires_at` (5 menit). Setelah habis, QR hilang dan
  pembeli diarahkan membuat pesanan baru. Tautan ke halaman iPaymu tidak tampil di
  bawah QR (keputusan pemilik 2026-12-25), hanya di pesan waktu habis untuk
  perangkat yang jamnya tidak tepat, dan sebagai tombol bila QR gagal digambar.
- Biaya sumber daya: nol query dan nol panggilan API tambahan.

## 5. Setup (pemilik)

1. Terapkan `supabase/topup.sql` (aditif, idempoten; menambah
   `topup_pay_methods`, kolom `topup_orders.pay_gateway`, fungsi
   `topup_order_set_gateway`). Isi awal 18 metode tidak menimpa pilihan admin.
2. Dashboard Midtrans › Settings › Access Keys. Izin Server Key: Snap Checkout
   **Write**, Core API **Write** (tagihan langsung dan cek status), sisanya None, tanpa kedaluwarsa.
   Secret Edge Function: `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_KEY`
   (Signature Secret Key di halaman yang sama), dan `MIDTRANS_SANDBOX=1`
   (sandbox) atau `0` (produksi). Server Key sandbox dan produksi berbeda.
3. Dashboard Midtrans › Settings › Configuration › **Payment Notification URL**:
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook`
   (sama dengan callback Duitku). Aktifkan metode yang ingin dipakai.
4. Deploy ulang `topup`, `topup-admin`, `topup-webhook`.
5. `/admin/topup/pembayaran`: isi tarif Midtrans per metode, klik **Bandingkan
   biaya**, pilih mode. Uji sandbox satu QRIS lewat Midtrans dan satu VA lewat
   Duitku sampai pesanan lunas dan terkirim.

**DOKU** (opsional, gateway ketiga):

1. Terapkan ulang `supabase/topup.sql` (menambah kolom `doku_*`, mengisi kode
   DOKU sekali, memperlebar constraint `mode` dan `pay_gateway`).
2. Secret Edge Function: `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY` (DOKU Back Office ›
   Integration › API Keys) dan `DOKU_SANDBOX=1` (sandbox) atau `0` (produksi).
   Kunci sandbox dan produksi berbeda.
3. Aktifkan metode yang ingin dipakai di Back Office (Settings › Payment
   Settings). URL notifikasi dikirim per pesanan, tetapi boleh juga diisi
   `https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-webhook` di setiap
   channel sebagai cadangan.
4. Deploy ulang `topup`, `topup-admin`, `topup-webhook`.
5. `/admin/topup/pembayaran`: isi tarif DOKU per metode, **Bandingkan biaya**,
   uji satu pesanan sandbox sampai lunas dan terkirim.

Tanpa `MIDTRANS_SERVER_KEY`, toko berjalan dengan Duitku saja seperti sebelumnya.
Tanpa `DOKU_CLIENT_ID`/`DOKU_SECRET_KEY`, DOKU tidak dipakai.
Tanpa `IPAYMU_ENABLED=1`, iPaymu tidak dipakai.
Tanpa Duitku, toko berjalan dengan Midtrans saja. Bila Duitku tidak menjawab saat
pembeli membuka daftar metode, metode yang tarif Midtrans-nya sudah diisi tetap
tampil.

## 6. Biaya sumber daya

- Daftar metode: 1 SELECT rute + 1 SELECT setelan per 60 detik per instance,
  1 panggilan Duitku per nominal per 5 menit (sama seperti sebelumnya). Midtrans
  dan DOKU tidak dipanggil.
- Checkout: +1 RPC kecil (`topup_order_set_gateway`).
- Invoice Midtrans yang belum lunas dan sedang dibuka: 1 UPDATE kecil, 1 SELECT, dan 1 panggilan
  status Midtrans, paling sering per 60 detik.
- Kabar lunas: +1 SELECT (`pay_gateway`).
- CMS: dibaca saat halaman dibuka; **Bandingkan biaya** = 1 panggilan Duitku per klik.
- Tanpa polling dan tanpa cron baru.

## 7. Kode

| Berkas | Isi |
|---|---|
| `supabase/topup.sql` | `topup_pay_methods`, `topup_orders.pay_gateway`, `topup_order_set_gateway` (tes di `supabase/tests/topup.test.sql`) |
| `supabase/functions/_shared/topup/logic.ts` | Midtrans (URL, auth, SHA512, parse notifikasi), DOKU (`dokuHeaders`, `dokuSignature`, `verifyDokuNotification`, `dokuPaid`), `routeCandidates`, `pickCandidate`, `resolveRoutes`, `midtransFee` |
| `supabase/functions/_shared/topup/service.ts` | `loadRoutes`, `resolvePayment`, `midtransStatus`, `dokuStatus`, `ipaymuStatus`, checkout empat gateway, `handlePaid(invoice, gateway)` |
| `supabase/functions/topup-admin/index.ts` | aksi `pay_preview` (viewer): biaya kedua gateway per metode untuk satu nominal |
| `src/pages/admin/topup/pembayaran.astro` · `src/lib/topup/payment.ts` | Halaman CMS dan modelnya |
| `tests/topup-payment.test.ts` · `tests/topup-service.test.ts` | Tes logika dan alur |
