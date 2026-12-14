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

## 4. Tes

`supabase/tests/topup.test.sql` (refund ke saldo, tanpa ganda, append-only,
bayar penuh dan sebagian, kedaluwarsa, bayar terlambat, pilihan transfer,
batas akses, laporan) serta `tests/topup-logic.test.ts` dan
`tests/topup-service.test.ts`.
