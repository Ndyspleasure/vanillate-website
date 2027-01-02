# Saldo Vanillate Store (store credit)

Keputusan pemilik 2026-12-14:

1. Saldo adalah **pilihan pembeli**. Pesanan `failed` yang sudah dibayar
   menampilkan dua tombol di halaman invoice: **Jadikan saldo** (seketika) atau
   **Transfer** (manual oleh tim, seperti dulu).
2. Saldo **tidak kedaluwarsa**.
3. **Email wajib** di setiap pesanan. Email pesanan adalah identitas saldo.

## 1. Aturan

- Saldo hanya lahir dari pengembalian dana. Tidak ada isi saldo, tarik tunai,
  atau pindah ke email lain.
- Memakai saldo butuh login Google dengan email yang sama (email Google yang
  terverifikasi; `auth.users.email_confirmed_at`). Edge Function `topup`
  mengirim email itu ke RPC, jadi pembeli tidak bisa memakai saldo email orang
  lain. Pembeli dengan email non-Google bisa menerima saldo tetapi belum bisa
  memakainya (kemungkinan lanjutan: OTP email).
- Saldo menutup sebagian atau seluruh harga. Bila seluruhnya, pesanan langsung
  `paid` dengan metode `SALDO` dan dikirim tanpa gerbang pembayaran.
- Pesanan yang memakai saldo lalu `expired` atau dibatalkan: saldo kembali
  utuh (`return`). Bila gerbang pembayaran ternyata melunasi pesanan yang sudah
  kedaluwarsa, uangnya masuk saldo (`late`) dan pesanan menjadi `refunded`.
- Pesanan `failed` yang seluruhnya dibayar saldo otomatis kembali ke saldo.
- Bagian yang dibayar dengan saldo selalu kembali menjadi saldo, juga saat
  pembeli memilih transfer (transfer hanya untuk bagian uang).
- Pilihan tidak bisa diubah. Owner tetap bisa menekan **Jadikan saldo pembeli**
  di `/admin/topup` (misalnya pembeli berubah pikiran lewat bantuan).

## 2. Data (proyek CMS, `supabase/topup.sql`)

| Objek | Isi |
|---|---|
| `topup_orders.credit_used` | Rupiah yang dibayar dengan saldo. `total` = sisa yang dibayar lewat gerbang |
| `topup_orders.refund_choice` | `credit`, `transfer`, atau kosong |
| `topup_credit_ledger` | Buku saldo **append-only** (trigger menolak UPDATE/DELETE). `kind`: `refund` (+), `spend` (−), `return` (+), `late` (+). Unik per `(invoice, kind)`, jadi tidak ada pengembalian ganda |
| `topup_credit_balance(email)` | Saldo = `SUM(amount)` per email (indeks `email, id desc`) |
| `topup_credit_lock(email)` | Advisory lock per email selama transaksi, mencegah saldo dipakai dua kali bersamaan |
| `topup_order_refund_credit` · `topup_order_choose_transfer` | Pilihan pembeli (lewat Edge Function `topup`, aksi `refund`, butuh kunci invoice) dan aksi owner (`topup-admin`, `refund_credit`) |
| `topup_my_account()` | Satu RPC untuk halaman Transaksi: pesanan + saldo + 20 riwayat saldo terakhir |

RLS: ledger hanya dibaca admin CMS; pembeli membaca saldonya lewat
`topup_my_credit()` (SECURITY DEFINER, email dari `auth.users`). Semua fungsi
tulis hanya `service_role`.

Laporan (`topup_report`): omzet dan laba memasukkan `credit_used`;
`credit_outstanding` = total saldo semua pembeli (kewajiban toko).

## 3. Biaya sumber daya

- Baris ledger hanya ditulis saat ada pengembalian atau pemakaian saldo
  (jarang). Saldo dihitung `SUM` atas indeks per email, bukan disimpan ganda.
- Halaman Transaksi tetap **satu RPC** per kunjungan (`topup_my_account`
  menggantikan `topup_my_orders`).
- Halaman beli menambah satu RPC ringan (`topup_my_credit`) hanya untuk pembeli
  yang sudah login. Tanpa polling.
- Laporan menambah satu `SUM` atas ledger.

## 4. Opname member pembeli, pesanan batal ke saldo, & penarikan saldo (WD)

- **Opname Member (`/admin/topup/opname`)**: halaman khusus owner untuk
  mencocokkan buku saldo (`topup_credit_ledger`) dengan pesanan (`topup_orders`)
  dan penarikan (`topup_credit_withdrawals`), menelusuri daftar member pembeli
  per email, serta melihat rincian mutasi dan pesanan per email
  (`supabase/topup-opname.sql`, baca sesuai permintaan, tanpa polling).
- **Pesanan dibatalkan masuk ke saldo pembelian**: pembatalan order manual
  ber-email (`topup_order_cancel_manual`) atau pembatalan pesanan lunas dari CMS
  (`topup_order_cancel_to_credit`) langsung memasukkan dana pesanan ke saldo
  pembelian pembeli.
- **Penarikan saldo pembeli (`/topup/tarik/` dan `/admin/topup/pencairan`)**:
  pembeli yang login Google dapat mengajukan penarikan saldo (minimal Rp10.000)
  ke 7 rekening yang didukung Penarikan Saldo Vani (`BCA`, `BRI` 15 digit,
  `BNI`, `Mandiri`, `SeaBank`, `DANA`, `ShopeePay`). Saldo langsung ditahan di
  buku saldo (`withdraw_hold`), kembali otomatis bila dibatalkan pembeli atau
  ditolak owner (`withdraw_refund`). Skema: `supabase/topup-withdraw.sql`.

## 5. Tes

`supabase/tests/topup.test.sql`, `supabase/tests/topup-withdraw.test.sql`,
`supabase/tests/topup-opname.test.sql`, serta `tests/topup-logic.test.ts`,
`tests/topup-service.test.ts`, `tests/topup-opname.test.ts`, dan
`tests/topup-withdraw.test.ts`.
