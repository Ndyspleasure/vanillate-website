# Rancangan: pencatatan supplier luar, kalibrasi saldo, dan dana marketplace

Status: isi rancangan disetujui pemilik 2026-12-27 (lacak saldo supplier **dan** dana
marketplace, bonus review ikut dicatat). Rincian bertanda **[usulan]** adalah pilihan
Claude yang masih bisa dikoreksi.

## Tujuan

Owner menjual di marketplace (VCGamers, itemku, Eragim) dan kadang memenuhi pesanan
lewat supplier selain Sancay (contoh RierBux): top up saldo supplier, beli item, kirim.
Transaksi itu belum tercatat, jadi laba di Laporan belum lengkap. Hasil yang dicari:
semua transaksi tercatat, laba benar, dan selisih uang ketahuan.

**Bukan tujuan:** tersambung otomatis ke supplier atau marketplace, menyimpan password
supplier, mengganti Order Manual Sancay, atau pembukuan pajak.
**Kegagalan yang harus dihindari:** pesanan dobel, riwayat berubah diam-diam, laba
terlihat lebih besar dari kenyataan, tombol yang menghabiskan kuota database.

## Yang dilihat owner (grup Top Up, khusus owner)

1. **Supplier** `/admin/topup/supplier`: saldo tiap supplier, nilai rupiahnya, modal
   rata-rata per koin, kapan terakhir dicocokkan, dan riwayat. Tombol: Catat top up,
   Catat bonus, Kalibrasi, Batalkan catatan terakhir.
2. **Pesanan Luar** `/admin/topup/luar`: formulir dan daftar pesanan di luar Sancay.
3. **Dana Marketplace** `/admin/topup/dana`: Ditahan, Bisa dicairkan, Sudah cair.
4. **Laporan** (halaman lama): Sancay dan luar Sancay digabung, rincian per supplier
   dan per marketplace. Admin lain tetap bisa membaca laporan agregat.

## Aturan

- **Modal rata-rata bergerak.** Top up menambah koin dan rupiah yang dibayar (termasuk
  biaya QRIS). Pesanan mengurangi koin dan nilai sebesar rata-rata saat itu, dibulatkan
  ke rupiah. Saldo habis = seluruh sisa nilai ikut keluar.
- **Bonus** (review, promo, cashback, lainnya) menambah koin dengan nilai Rp0, jadi
  modal per koin turun untuk pesanan **berikutnya**. Laba pesanan lama tidak berubah.
  Bonus boleh ditautkan ke pesanan asalnya. Bonus top up sudah termasuk di koin yang
  masuk saat Catat top up, jangan dicatat lagi.
- **Kalibrasi:** owner mengetik saldo asli. Sama = dicatat "cocok". Lebih = bonus atau
  koreksi (Rp0). Kurang = catat pesanan yang lupa, atau koreksi yang menjadi kerugian
  sebesar modal rata-rata. Saldo di layar yang sudah basi ditolak.
- **Riwayat hanya bertambah.** Salah ketik diperbaiki dengan membatalkan catatan
  terakhir (baris pembalik). Catatan pesanan dibatalkan lewat Pesanan Luar.
- **Pesanan luar batal:** koin kembali (nilai kembali sebesar modal pesanan) atau koin
  hangus (modalnya menjadi kerugian). Pesanan yang dananya sudah cair tidak bisa dibatalkan.
- **Anti dobel:** satu kunci formulir, satu nomor pesanan per marketplace, dan satu
  nomor pesanan per supplier, kecuali pesanan lama sudah batal. Pesanan supplier yang
  kedaluwarsa atau belum dibayar tidak dicatat.
- **Saldo tidak boleh minus.** Koin kurang = pesanan ditolak dengan arahan mencatat top
  up atau kalibrasi lebih dulu.
- **Dana marketplace** mencakup pesanan luar dan Order Manual Sancay yang berhasil dan
  dijual lewat platform. Perkiraan diterima = harga jual dikurangi fee. Tanggal bisa
  dicairkan = tanggal pesanan + lama tahan platform. Eragim diisi 14 hari dari contoh
  pemilik (27 Des ke 10 Jan), platform lain dikosongkan ("tanggal belum diatur") sampai
  owner mengisinya. Tanggal per pesanan bisa diubah.
- **Pencairan [usulan]:** centang satu atau beberapa pesanan dari satu platform lalu isi
  uang yang benar-benar diterima, karena penarikan biasanya sekaligus dan Eragim
  memotong Rp3.000 per penarikan. Selisihnya masuk Laporan.
- **Laba akhir** = laba pesanan + selisih pencairan − kerugian koreksi − modal hangus.
  Kerugian dihitung pada tanggal kejadiannya. Laporan menampilkan tiap bagian.

Contoh acuan (dipakai tes): top up Rp151.057 = 151.050 RC, pesanan 27.800 RC bermodal
Rp27.801, sisa 123.250 RC, bonus review 100 RC, saldo 123.350 RC cocok dengan layar supplier.
Pesanan 27.800 RC berikutnya bermodal Rp27.779.

## Batasan

- Proyek CMS, hanya PostgreSQL di `supabase/`, aditif dan idempoten, dengan rollback dan tes.
- Tulis hanya lewat RPC `SECURITY DEFINER` yang memeriksa `is_owner()`. Tabel RLS, tanpa
  hak tulis dari browser, dibaca owner saja. Tidak ada secret, jadi tidak perlu Edge Function.
- Tanpa polling dan cron. Baca saat halaman dibuka, daftar maks. 100 baris, laporan agregat.
- Nama atau username pembeli tidak diminta. Teks tampilan tanpa tanda pisah.

## Pendekatan yang dipertimbangkan

1. **Buku per supplier terpisah dari `topup_orders` (dipilih).** Pesanan luar tidak punya
   ID akun, produk Sancay, atau pengiriman. Alur toko dan Sancay tidak tersentuh.
2. Memasukkan ke `topup_orders`: satu daftar, tetapi kolom wajib harus diisi palsu dan
   pesanan bisa ikut terkirim ke Sancay lewat alur kirim ulang.
3. Spreadsheet: tanpa pengembangan, tetapi tidak menyatu dengan Laporan dan rawan dobel.
