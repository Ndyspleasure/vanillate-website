#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
#  Tes skema Vanillate Dashboard di Postgres lokal sekali-pakai.
#
#    bash scripts/test-guild-dashboard-sql.sh      (atau: npm run test:sql)
#
#  Butuh binary PostgreSQL (initdb, pg_ctl, psql) — sudah ada di runner
#  ubuntu-latest GitHub Actions. Cluster dibuat di direktori sementara, dengan
#  socket Unix (tanpa port TCP), lalu dihapus setelah selesai.
#  Urutan: supabase-stub.sql → guild-dashboard-schema.sql (dua kali, untuk
#  membuktikan idempoten) → guild-dashboard.test.sql, lalu suite Panel
#  Developer: developer-panel-prereq.sql → developer-panel-schema.sql →
#  developer-panel-settings.sql → developer-panel.test.sql, lalu retensi log:
#  bot-logs-retention-prereq.sql → bot-logs-retention.sql (dua kali) →
#  bot-logs-retention.test.sql, lalu FAQ Bot: bot-faqs.sql (dua kali) →
#  bot-faqs.test.sql (memakai fixture & helper suite Panel Developer).
#  Lalu Share Server: share-server.test.sql (menjalankan
#  supabase/share-server.sql dua kali). Terakhir retensi salinan Pemantau
#  Kata-Kata: social-kata-retention.sql (dua kali) → social-kata-retention.test.sql.
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

PGBIN="${PGBIN:-}"
if [ -z "$PGBIN" ]; then
  if command -v pg_config >/dev/null 2>&1 && [ -x "$(pg_config --bindir)/initdb" ]; then
    PGBIN="$(pg_config --bindir)"
  else
    PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  fi
fi
if [ -z "$PGBIN" ] || [ ! -x "$PGBIN/initdb" ]; then
  echo "✗ initdb tidak ditemukan. Pasang PostgreSQL atau set PGBIN." >&2
  exit 1
fi

TMP="$(mktemp -d)"
chmod 777 "$TMP"

# initdb menolak jalan sebagai root → pakai user postgres bila perlu.
run() {
  if [ "$(id -u)" = "0" ]; then
    runuser -u postgres -- "$@"
  else
    "$@"
  fi
}

cleanup() {
  run "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

run "$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
run "$PGBIN/pg_ctl" -D "$TMP/data" -o "-k $TMP -c listen_addresses=''" -l "$TMP/pg.log" -w start >/dev/null

PSQL=("$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$TMP" -U postgres -d postgres)

for f in supabase/tests/supabase-stub.sql supabase/guild-dashboard-schema.sql supabase/guild-dashboard-schema.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done

run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/guild-dashboard.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL guild dashboard lulus."

# Suite kedua: Panel Developer (V3). Skema dijalankan sekali di sini; tesnya
# menjalankannya ulang untuk membuktikan idempoten & seed tidak menimpa nilai.
for f in supabase/tests/developer-panel-prereq.sql supabase/developer-panel-schema.sql supabase/developer-panel-settings.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/developer-panel.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Panel Developer lulus."

# Policy viewer read.* (HO-037): menjalankan supabase/bot-commands-viewer-read.sql dua
# kali (idempoten), memakai fixture suite Panel Developer, lalu rollback dan pasang lagi.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/bot-commands-viewer-read.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ //" | sed -E 's/^NOTICE:  //'
echo "✓ Tes SQL viewer read.* lulus."

# Suite ketiga: retensi log bot (bot_logs > 30 hari dihapus). Migrasi dijalankan
# dua kali untuk membuktikan idempoten (tanpa pg_cron → jadwal dilewati).
for f in supabase/tests/bot-logs-retention-prereq.sql supabase/bot-logs-retention.sql supabase/bot-logs-retention.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/bot-logs-retention.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL retensi log bot lulus."

# Suite keempat: FAQ Bot (bot_faqs). Migrasi dua kali → isi awal tidak berlipat.
for f in supabase/bot-faqs.sql supabase/bot-faqs.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/bot-faqs.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL FAQ Bot lulus."

# Suite kelima: 📣 Share Server (memakai skema & fixture guild dashboard di
# atas; tesnya menjalankan supabase/share-server.sql dua kali → idempoten).
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/share-server.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Share Server lulus."

# Suite keenam: retensi salinan ✍️ Pemantau Kata-Kata (bot_commands social.kata).
# Migrasi dua kali → idempoten (tanpa pg_cron → jadwal dilewati).
for f in supabase/social-kata-retention.sql supabase/social-kata-retention.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/social-kata-retention.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL retensi Pemantau Kata-Kata lulus."

# Suite Vani (Social AI): dua baris setelan di bot_settings (aditif, idempoten).
for f in supabase/social-ai.sql supabase/social-ai.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/social-ai.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL sakelar Vani lulus."

# Suite Vanillate Activity: satu baris setelan + kategori (aditif, idempoten, rollback).
for f in supabase/activity.sql supabase/activity.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/activity.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL sakelar Vanillate Activity lulus."

# Suite retensi statistik: ringkasan bot_stats per jam (prasyarat tabel →
# migrasi dua kali → tes). Tanpa pg_cron jadwal dilewati.
for f in supabase/tests/bot-stats-rollup-prereq.sql supabase/bot-stats-rollup.sql supabase/bot-stats-rollup.sql; do
  PGOPTIONS="-c client_min_messages=warning" run "${PSQL[@]}" -f "$ROOT/$f" >/dev/null
done
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/bot-stats-rollup.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL ringkasan statistik bot lulus."

# Suite ketujuh: sakelar kartu Partnership di /game dan /sosial. Tesnya membuat
# salinan minimal partnership_lobby, menjalankan migrasi dua kali (idempoten),
# lalu rollback.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/partnership-lobby-hubs.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL sakelar kartu Partnership lulus."

# Suite kedelapan: 🌐 Showcase Server (daftar server di website). Tesnya
# menjalankan supabase/showcase-servers.sql dua kali → idempoten.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/showcase-servers.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Showcase Server lulus."

# Suite Top Up Vanillate (docs/TOPUP.md): memakai admin_users suite Panel Developer;
# tesnya menjalankan supabase/topup.sql dua kali, rollback, lalu pasang ulang.
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Top Up lulus."

# Katalog besar Top Up (docs/TOPUP-KATALOG-BESAR.md): Gabung Pack, antrean tugas
# admin, RPC CMS per halaman, rollback fitur. Setelah suite Top Up (admin sama).
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup-katalog.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Katalog besar Top Up lulus."

# Supplier luar Sancay, kalibrasi saldo, dan dana marketplace (docs/TOPUP.md §3m).
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup-supplier.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Supplier Top Up lulus."

# Produk Store dari supplier luar Sancay (mis. RierBux).
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup-supplier-store.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Produk Store Supplier Luar lulus."

# Pesanan batal ke saldo pembelian & penarikan saldo pembeli (7 rekening Wallet).
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup-withdraw.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Batal ke Saldo & Penarikan Saldo lulus."

# Opname & daftar member pembeli Vanillate Store (khusus owner).
(cd "$ROOT" && run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/topup-opname.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /")
echo "✓ Tes SQL Opname Member Pembeli lulus."

# Suite kesembilan: Portal Partner (/partnership/masuk). Tesnya menjalankan
# supabase/partner-portal.sql dua kali (idempoten) lalu rollback.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/partner-portal.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Portal Partner lulus."

# Halaman Jasa Partnership (/partnership/jasa): supabase/partnership-jasa.sql
# dijalankan dua kali (idempoten) lalu rollback.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/partnership-jasa.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Partnership Jasa lulus."

# Pemantauan layanan partner (Lobby, Hosting Bot): supabase/partner-services.sql
# dijalankan dua kali (idempoten), pemeriksa harian, RLS, lalu rollback.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/partner-services.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Pemantauan Layanan Partner lulus."

# Suite kesepuluh: Portal Penulis Blog (/blog/masuk). Tesnya menjalankan
# supabase/blog-writers.sql dua kali (idempoten) lalu rollback.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/blog-writers.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL Portal Penulis Blog lulus."

# Kabar perubahan CMS ke bot (cms.changed): supabase/cms-ping.sql dua kali
# (idempoten) lalu rollback. Paling akhir karena memasang trigger lintas tabel.
run "${PSQL[@]}" -t -f "$ROOT/supabase/tests/cms-ping.test.sql" 2>&1 | grep -E "NOTICE|ERROR|GAGAL|LULUS|CONTEXT" | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +/  /"
echo "✓ Tes SQL kabar perubahan CMS lulus."
