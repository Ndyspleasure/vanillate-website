-- ════════════════════════════════════════════════════════════════════════════
--  Top Up Vanillate (vanillate.id/topup). Acuan: docs/TOPUP.md.
--
--  Data toko di proyek CMS (bukan data pemain bot):
--  • topup_settings  : satu baris (sakelar toko, markup bawaan, biaya bayar)
--  • topup_games     : game yang DIJUAL (dipilih admin dari katalog Sancay)
--  • topup_products  : nominal per game, modal (cost) dan harga jual (price)
--  • topup_vouchers  : kode promo
--  • topup_banners, topup_flash_sales, topup_flash_items : promo beranda (docs/TOPUP-PROMO.md)
--  • topup_orders    : pesanan pembeli (invoice = ref_id Sancay = merchantOrderId Duitku)
--  • topup_events    : jejak audit per pesanan (dihapus setelah 180 hari)
--
--  Semua tabel RLS. Pembeli TIDAK membaca tabel: katalog lewat RPC
--  topup_catalog()/topup_game() (tanpa modal), pesanan lewat Edge Function
--  `topup` (kunci invoice) atau topup_my_orders() (login Google). Perubahan
--  status pesanan hanya lewat fungsi khusus service_role (Edge Function).
--  Admin CMS membaca semua; editor mengubah katalog, setelan, dan voucher.
--
--  Aditif & idempoten. Terapkan lewat Supabase MCP `apply_migration`.
--  Rollback: supabase/topup-rollback.sql. Tes: supabase/tests/topup.test.sql.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Tabel ──────────────────────────────────────────────────────────────────

create table if not exists public.topup_settings (
  id             integer primary key default 1 check (id = 1),
  enabled        boolean not null default false,
  markup_pct     numeric(6,2) not null default 5 check (markup_pct between 0 and 300),
  markup_flat    integer not null default 0 check (markup_flat between 0 and 1000000),
  round_to       integer not null default 100 check (round_to between 1 and 10000),
  fee_by_buyer   boolean not null default true,
  pay_expiry_min integer not null default 60 check (pay_expiry_min between 10 and 1440),
  notice         text check (notice is null or char_length(notice) <= 300),
  last_sync_at   timestamptz,
  updated_at     timestamptz not null default now()
);
insert into public.topup_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.topup_games (
  slug           text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  sancay_id      integer,
  name           text not null check (char_length(name) between 1 and 120),
  category       text,
  publisher      text,
  image          text check (image is null or image ~ '^https://'),
  fields         jsonb not null default '[]'::jsonb,
  custom_methods boolean not null default false,
  nickname_code  text check (nickname_code is null or nickname_code ~ '^[a-z0-9-]{1,60}$'),
  active         boolean not null default false,
  popular        boolean not null default false,
  sort           integer not null default 0,
  markup_pct     numeric(6,2) check (markup_pct is null or markup_pct between 0 and 300),
  markup_flat    integer check (markup_flat is null or markup_flat between 0 and 1000000),
  note           text check (note is null or char_length(note) <= 500),
  synced_at      timestamptz,
  created_at     timestamptz not null default now()
);

create table if not exists public.topup_products (
  id             integer primary key,                 -- product_id Sancay
  game_slug      text not null references public.topup_games (slug) on delete cascade,
  code           text,
  name           text not null,
  denom_label    text,
  description    text,
  cost           integer not null check (cost > 0),   -- modal (harga Sancay sesuai tier)
  price          integer not null check (price > 0),  -- harga jual hasil markup
  price_override integer check (price_override is null or price_override > 0),
  in_stock       boolean not null default true,
  active         boolean not null default true,
  gone           boolean not null default false,      -- hilang dari katalog Sancay
  sort           integer not null default 0,
  synced_at      timestamptz not null default now()
);
create index if not exists topup_products_game_idx on public.topup_products (game_slug, cost);

create table if not exists public.topup_vouchers (
  code         text primary key check (code ~ '^[A-Z0-9]{3,24}$'),
  kind         text not null check (kind in ('percent', 'flat')),
  value        integer not null check (value > 0),
  max_discount integer check (max_discount is null or max_discount > 0),
  min_amount   integer not null default 0 check (min_amount >= 0),
  quota        integer check (quota is null or quota >= 0),
  used         integer not null default 0 check (used >= 0),
  game_slug    text references public.topup_games (slug) on delete set null,
  active       boolean not null default true,
  starts_at    timestamptz,
  ends_at      timestamptz,
  note         text check (note is null or char_length(note) <= 200),
  created_at   timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100)
);

create table if not exists public.topup_orders (
  invoice          text primary key check (invoice ~ '^VT[0-9]{6}[A-Z0-9]{8}$'),
  lookup_key       text not null,
  user_id          uuid references auth.users (id) on delete set null,
  game_slug        text not null,
  game_name        text not null,
  product_id       integer not null,
  product_name     text not null,
  target           text not null check (char_length(target) between 1 and 64),
  zone             text check (zone is null or char_length(zone) <= 32),
  nickname         text check (nickname is null or char_length(nickname) <= 64),
  contact_email    text,
  contact_wa       text,
  cost             integer not null,               -- modal saat checkout (max_price ke Sancay)
  cost_actual      integer,                        -- harga yang benar-benar dipotong Sancay
  price            integer not null,               -- harga jual
  discount         integer not null default 0,
  fee              integer not null default 0,     -- biaya Duitku
  total            integer not null,               -- yang dibayar pembeli
  voucher_code     text,
  pay_method       text not null,
  pay_name         text,
  pay_ref          text,
  pay_url          text,
  pay_code         text,
  qr_string        text,
  pay_expires_at   timestamptz,
  status           text not null default 'unpaid'
                     check (status in ('unpaid','paid','processing','success','failed','expired','refunded')),
  sancay_ref       text,
  sn               text,
  error_code       text,
  message          text,                           -- catatan internal (admin)
  public_message   text,                           -- teks untuk pembeli
  dispatch_attempts integer not null default 0,
  last_dispatch_at timestamptz,
  last_check_at    timestamptz,
  notified_at      timestamptz,
  refund_note      text,
  paid_at          timestamptz,
  done_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists topup_orders_recent_idx on public.topup_orders (created_at desc);
create index if not exists topup_orders_status_idx on public.topup_orders (status, created_at desc);
create index if not exists topup_orders_user_idx   on public.topup_orders (user_id, created_at desc) where user_id is not null;
create index if not exists topup_orders_guest_email_idx on public.topup_orders (lower(contact_email), created_at desc) where user_id is null and contact_email is not null;
create index if not exists topup_orders_sancay_idx on public.topup_orders (sancay_ref) where sancay_ref is not null;

create table if not exists public.topup_events (
  id         bigint generated always as identity primary key,
  invoice    text,
  kind       text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists topup_events_invoice_idx on public.topup_events (invoice, id desc);
create index if not exists topup_events_created_idx on public.topup_events (created_at);

-- ─── Saldo pembeli (docs/TOPUP-SALDO.md) ────────────────────────────────────
-- Saldo hanya berasal dari pengembalian dana (pesanan gagal) dan pembayaran
-- yang masuk setelah pesanan bersaldo kedaluwarsa. Tidak bisa diisi sendiri dan
-- tidak bisa ditarik: kredit toko, bukan dompet. Pemiliknya = email pesanan.
alter table public.topup_orders add column if not exists credit_used integer not null default 0;
alter table public.topup_orders add column if not exists refund_choice text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_orders_credit_used_check') then
    alter table public.topup_orders add constraint topup_orders_credit_used_check check (credit_used >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'topup_orders_refund_choice_check') then
    alter table public.topup_orders add constraint topup_orders_refund_choice_check
      check (refund_choice is null or refund_choice in ('credit', 'transfer'));
  end if;
end $$;

-- Buku saldo: hanya tambah baris (append-only). Saldo = jumlah amount per email.
--   refund +  pesanan gagal dijadikan saldo (sekali per pesanan)
--   spend  -  saldo dipakai saat checkout (sekali per pesanan)
--   return +  saldo yang dipakai dikembalikan (pesanan batal, kedaluwarsa, atau refund transfer)
--   late   +  pembayaran masuk setelah pesanan bersaldo kedaluwarsa
create table if not exists public.topup_credit_ledger (
  id         bigint generated always as identity primary key,
  email      text not null check (email = lower(email) and char_length(email) between 3 and 120),
  amount     integer not null check (amount <> 0),
  kind       text not null check (kind in ('refund', 'spend', 'return', 'late')),
  invoice    text not null references public.topup_orders (invoice) on delete restrict,
  note       text check (note is null or char_length(note) <= 300),
  actor      uuid,
  created_at timestamptz not null default now(),
  check ((kind = 'spend') = (amount < 0))
);
create index if not exists topup_credit_email_idx on public.topup_credit_ledger (email, id desc);
create unique index if not exists topup_credit_once_idx on public.topup_credit_ledger (invoice, kind);

create or replace function public.topup_credit_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'buku saldo hanya bisa ditambah';
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'topup_credit_append_only'
                   and tgrelid = 'public.topup_credit_ledger'::regclass) then
    create trigger topup_credit_append_only before update or delete on public.topup_credit_ledger
      for each row execute function public.topup_credit_append_only();
  end if;
end $$;

-- ─── Banner & Flash Sale (docs/TOPUP-PROMO.md) ──────────────────────────────
-- Diatur dari CMS (/admin/topup/banner, /admin/topup/flashsale), dibaca pembeli
-- lewat topup_catalog() yang memang sudah dipanggil sekali saat beranda dibuka:
-- tidak ada query tambahan untuk pengunjung. Harga flash sale ditegakkan di
-- topup_order_create (bukan dari browser), kuota diklaim atomik seperti voucher.
create table if not exists public.topup_banners (
  id         bigint generated always as identity primary key,
  title      text not null check (char_length(title) between 1 and 80),
  subtitle   text check (subtitle is null or char_length(subtitle) <= 160),
  image      text check (image is null or (char_length(image) <= 500 and image ~ '^https://')),
  link       text check (link is null or (char_length(link) <= 300 and link ~ '^(/([^/].*)?|https://\S+)$')),
  cta_label  text check (cta_label is null or char_length(cta_label) <= 30),
  theme      text not null default 'amber' check (theme in ('amber', 'teal', 'violet', 'rose', 'ink')),
  active     boolean not null default true,
  starts_at  timestamptz,
  ends_at    timestamptz,
  sort       integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);

create table if not exists public.topup_flash_sales (
  id         bigint generated always as identity primary key,
  title      text not null check (char_length(title) between 1 and 60),
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '31 days')
);

create table if not exists public.topup_flash_items (
  id         bigint generated always as identity primary key,
  sale_id    bigint not null references public.topup_flash_sales (id) on delete cascade,
  product_id integer not null references public.topup_products (id) on delete cascade,
  price      integer not null check (price > 0),
  quota      integer check (quota is null or quota > 0),
  sold       integer not null default 0 check (sold >= 0),
  sort       integer not null default 0,
  created_at timestamptz not null default now(),
  unique (sale_id, product_id)
);
create index if not exists topup_flash_items_product_idx on public.topup_flash_items (product_id);

-- Item flash sale yang dipakai pesanan (tanpa FK: riwayat pesanan tetap utuh bila item dihapus).
alter table public.topup_orders add column if not exists flash_item_id bigint;
-- Pack Sancay (penyedia berbeda untuk game yang sama). Hanya untuk CMS: tabel
-- ini tidak bisa dibaca publik dan RPC katalog tidak menyertakannya.
alter table public.topup_games add column if not exists sancay_pack text
  check (sancay_pack is null or sancay_pack ~ '^[0-9]{1,3}$');
-- Batas pemakaian voucher per pembeli (docs/TOPUP.md §3a). Kosong = tanpa batas.
-- Pembeli dikenali dari akun login, email, atau ID game (yang mana pun cocok).
alter table public.topup_vouchers add column if not exists per_user_limit integer
  check (per_user_limit is null or per_user_limit > 0);
-- Untuk menghitung pemakaian per pembeli dan statistik voucher tanpa memindai semua pesanan.
-- Deskripsi voucher untuk pembeli (Detail voucher di halaman beli, lewat Edge
-- Function `topup` aksi voucher). Berbeda dari `note`, yang tidak ditampilkan.
alter table public.topup_vouchers add column if not exists description text
  check (description is null or char_length(description) <= 300);
create index if not exists topup_orders_voucher_idx on public.topup_orders (voucher_code, created_at desc)
  where voucher_code is not null;
-- Grup game (docs/TOPUP.md §3b): beberapa game Sancay (Free Fire Indonesia,
-- Free Fire Brazil, ...) tampil sebagai SATU kartu di katalog dan pembeli memilih
-- variannya di halaman beli. Diatur admin di /admin/topup/katalog. Game dengan
-- group_name sama (tanpa membedakan huruf besar kecil) masuk satu grup;
-- variant_label = nama pendek di tombol pilihan (contoh "Indonesia").
alter table public.topup_games add column if not exists group_name text
  check (group_name is null or char_length(group_name) between 1 and 60);
alter table public.topup_games add column if not exists variant_label text
  check (variant_label is null or char_length(variant_label) between 1 and 40);
-- Nominal kembar otomatis (docs/TOPUP.md §3c): Sancay kadang punya dua kode
-- untuk nominal yang sama persis (contoh "MOBILE LEGENDS 12 Diamond") dengan
-- modal berbeda. dup_of = id nominal kembar yang dijual; terisi berarti nominal
-- ini disembunyikan otomatis. Terpisah dari `active` (pilihan admin) supaya
-- pilihan admin tidak pernah ditimpa. Diisi ulang oleh topup_dedupe().
alter table public.topup_products add column if not exists dup_of integer;

-- Katalog besar (docs/TOPUP-KATALOG-BESAR.md).
-- Gabung Pack: game sumber menunjuk game induk lewat merge_into. Nominal semua
-- anggota keluarga tampil di halaman induk dan bersaing lewat kunci pencocokan
-- (topup_dedupe). Pesanan tetap memakai ID produk Sancay asli; game sumber
-- tidak tampil sendiri di katalog.
alter table public.topup_games add column if not exists merge_into text;

-- Saldo Sancay Vault terakhir yang diketahui (docs/TOPUP.md §3d). Diisi Edge Function
-- saat checkout (dibaca tepat sebelum pesanan dibuat) dan saat admin membuka
-- /admin/topup. topup_game() memakainya selama 30 menit untuk menandai nominal yang
-- modalnya melebihi saldo sebagai stok habis. Tanpa polling: hanya diperbarui saat
-- ada checkout atau admin membuka halaman.
alter table public.topup_settings add column if not exists vault_balance bigint;
alter table public.topup_settings add column if not exists vault_balance_at timestamptz;

-- Order manual owner dari CMS (docs/TOPUP.md §3j): dibayar langsung ke owner, tanpa
-- payment gateway. manual_request = kunci satu formulir, supaya klik ganda atau
-- ulangan jaringan tidak pernah membuat pesanan kedua.
alter table public.topup_orders add column if not exists manual boolean not null default false;
alter table public.topup_orders add column if not exists manual_by uuid;
alter table public.topup_orders add column if not exists manual_by_name text;
alter table public.topup_orders add column if not exists manual_note text;
alter table public.topup_orders add column if not exists manual_request uuid;
create unique index if not exists topup_orders_manual_request_idx
  on public.topup_orders (manual_request) where manual_request is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_games_merge_into_fkey') then
    alter table public.topup_games add constraint topup_games_merge_into_fkey
      foreign key (merge_into) references public.topup_games (slug) on update cascade on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'topup_games_merge_into_check') then
    alter table public.topup_games add constraint topup_games_merge_into_check check (merge_into is null or merge_into <> slug);
  end if;
end $$;
create index if not exists topup_games_merge_into_idx on public.topup_games (merge_into) where merge_into is not null;
-- Harga "mulai dari" keluarga, dihitung saat katalog berubah (bukan saat pembeli membuka toko).
alter table public.topup_games add column if not exists from_price integer;
-- Kategori toko (mobile, pc, konsol, rpg, voucher, aplikasi, lainnya). Diisi
-- otomatis saat impor; tags_locked = admin mengubahnya, impor tidak menimpa.
alter table public.topup_games add column if not exists store_tags text[] not null default '{}';
alter table public.topup_games add column if not exists tags_locked boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_games_store_tags_check') then
    alter table public.topup_games add constraint topup_games_store_tags_check
      check (store_tags <@ array['mobile','pc','konsol','rpg','voucher','aplikasi','lainnya']::text[] and cardinality(store_tags) <= 4);
  end if;
end $$;
-- Peringkat populer Indonesia (1 = teratas, catalog.ts POPULAR_ID). Null = tidak di daftar.
alter table public.topup_games add column if not exists popular_rank smallint;
-- Kunci pencocokan nominal lintas pack (catalog.ts matchKey). match_ok false =
-- pembacaan tidak yakin, nominal itu tidak pernah digabung dengan pack lain
-- sampai admin mengisi match_override. match_override = keputusan admin
-- (samakan dengan kunci lain untuk menggabung, isi unik untuk memisah).
alter table public.topup_products add column if not exists match_key text;
alter table public.topup_products add column if not exists match_ok boolean;
alter table public.topup_products add column if not exists match_override text
  check (match_override is null or char_length(match_override) between 1 and 200);

-- ─── RLS & hak akses ────────────────────────────────────────────────────────

alter table public.topup_settings enable row level security;
alter table public.topup_games    enable row level security;
alter table public.topup_products enable row level security;
alter table public.topup_vouchers enable row level security;
alter table public.topup_orders   enable row level security;
alter table public.topup_events   enable row level security;
alter table public.topup_credit_ledger enable row level security;
alter table public.topup_banners     enable row level security;
alter table public.topup_flash_sales enable row level security;
alter table public.topup_flash_items enable row level security;

revoke all on public.topup_settings, public.topup_games, public.topup_products,
              public.topup_vouchers, public.topup_orders, public.topup_events
  from anon, authenticated;
grant select on public.topup_settings, public.topup_games, public.topup_products,
                public.topup_vouchers, public.topup_orders, public.topup_events
  to authenticated;
grant update (enabled, markup_pct, markup_flat, round_to, fee_by_buyer, pay_expiry_min, notice, updated_at)
  on public.topup_settings to authenticated;
grant update (nickname_code, active, popular, sort, markup_pct, markup_flat, note, name, image, group_name, variant_label,
              store_tags, tags_locked)
  on public.topup_games to authenticated;
grant delete on public.topup_games to authenticated;
grant update (price_override, active, sort, match_override) on public.topup_products to authenticated;
grant insert, update, delete on public.topup_vouchers to authenticated;
grant all on public.topup_settings, public.topup_games, public.topup_products,
             public.topup_vouchers, public.topup_orders, public.topup_events to service_role;
revoke all on public.topup_credit_ledger from anon, authenticated;
grant select on public.topup_credit_ledger to authenticated;
grant select, insert on public.topup_credit_ledger to service_role;
revoke all on public.topup_banners, public.topup_flash_sales, public.topup_flash_items from anon, authenticated;
grant select, insert, delete on public.topup_banners, public.topup_flash_sales, public.topup_flash_items to authenticated;
grant update (title, subtitle, image, link, cta_label, theme, active, starts_at, ends_at, sort, updated_at)
  on public.topup_banners to authenticated;
grant update (title, starts_at, ends_at, active) on public.topup_flash_sales to authenticated;
grant update (price, quota, sort) on public.topup_flash_items to authenticated;
grant all on public.topup_banners, public.topup_flash_sales, public.topup_flash_items to service_role;

do $$
declare t text;
begin
  foreach t in array array['topup_settings','topup_games','topup_products','topup_vouchers','topup_orders','topup_events','topup_credit_ledger',
                          'topup_banners','topup_flash_sales','topup_flash_items'] loop
    execute format('drop policy if exists "admin baca %1$s" on public.%1$I', t);
    execute format('create policy "admin baca %1$s" on public.%1$I for select to authenticated using (public.is_admin())', t);
  end loop;
  foreach t in array array['topup_settings','topup_games','topup_products','topup_vouchers',
                          'topup_banners','topup_flash_sales','topup_flash_items'] loop
    execute format('drop policy if exists "editor ubah %1$s" on public.%1$I', t);
    execute format('create policy "editor ubah %1$s" on public.%1$I for update to authenticated using (public.is_admin_editor()) with check (public.is_admin_editor())', t);
  end loop;
end $$;

drop policy if exists "editor hapus topup_games" on public.topup_games;
create policy "editor hapus topup_games" on public.topup_games
  for delete to authenticated using (public.is_admin_editor());
drop policy if exists "editor tambah topup_vouchers" on public.topup_vouchers;
create policy "editor tambah topup_vouchers" on public.topup_vouchers
  for insert to authenticated with check (public.is_admin_editor());
drop policy if exists "editor hapus topup_vouchers" on public.topup_vouchers;
create policy "editor hapus topup_vouchers" on public.topup_vouchers
  for delete to authenticated using (public.is_admin_editor() and used = 0);
do $$
declare t text;
begin
  foreach t in array array['topup_banners','topup_flash_sales','topup_flash_items'] loop
    execute format('drop policy if exists "editor tambah %1$s" on public.%1$I', t);
    execute format('create policy "editor tambah %1$s" on public.%1$I for insert to authenticated with check (public.is_admin_editor())', t);
  end loop;
end $$;
drop policy if exists "editor hapus topup_banners" on public.topup_banners;
create policy "editor hapus topup_banners" on public.topup_banners
  for delete to authenticated using (public.is_admin_editor());
-- Item yang sudah terjual tidak bisa dihapus (riwayat kuota); matikan acaranya saja.
drop policy if exists "editor hapus topup_flash_items" on public.topup_flash_items;
create policy "editor hapus topup_flash_items" on public.topup_flash_items
  for delete to authenticated using (public.is_admin_editor() and sold = 0);
drop policy if exists "editor hapus topup_flash_sales" on public.topup_flash_sales;
create policy "editor hapus topup_flash_sales" on public.topup_flash_sales
  for delete to authenticated using (public.is_admin_editor()
    and not exists (select 1 from public.topup_flash_items i where i.sale_id = topup_flash_sales.id and i.sold > 0));

-- ─── Katalog publik (tanpa modal) ───────────────────────────────────────────

-- Induk Gabung Pack sebuah game (dirinya sendiri bila tidak digabung).
create or replace function public.topup_root(p_slug text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(g.merge_into, g.slug) from public.topup_games g where g.slug = p_slug;
$$;

-- Item flash sale yang berlaku sekarang untuk satu produk: acara aktif dan sedang
-- berjalan, kuota masih ada, dan memang lebih murah dari harga normal.
create or replace function public.topup_flash_pick(p_product integer)
returns public.topup_flash_items
language sql
stable
security definer
set search_path = ''
as $$
  select i.* from public.topup_flash_items i
    join public.topup_flash_sales s on s.id = i.sale_id
    join public.topup_products p on p.id = i.product_id
   where i.product_id = p_product and s.active and s.starts_at <= now() and s.ends_at > now()
     and (i.quota is null or i.sold < i.quota)
     and i.price < coalesce(p.price_override, p.price)
   order by i.price, i.id
   limit 1;
$$;

-- Harga jual saat ini (flash sale bila ada), tidak pernah di bawah modal.
create or replace function public.topup_price_now(p_product integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(coalesce((public.topup_flash_pick(p.id)).price, coalesce(p.price_override, p.price)), p.cost)
    from public.topup_products p where p.id = p_product;
$$;

create or replace function public.topup_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', s.enabled,
    'notice', s.notice,
    'games', case when s.enabled then coalesce((
      select jsonb_agg(jsonb_build_object(
               'slug', g.slug, 'name', g.name, 'category', g.category, 'publisher', g.publisher,
               'image', g.image, 'popular', g.popular or g.popular_rank is not null,
               'tags', to_jsonb(g.store_tags),
               'group', nullif(btrim(g.group_name), ''), 'variant', nullif(btrim(g.variant_label), ''),
               -- Harga mulai dari: cache keluarga (topup_refresh_price) dan flash sale
               -- yang sedang berjalan. Flash item sedikit, jadi tidak membebani katalog besar.
               'from_price', case when fl.price is null then g.from_price
                                  else least(coalesce(g.from_price, fl.price), fl.price) end)
             order by g.popular desc, g.popular_rank nulls last, g.sort, g.name)
      from public.topup_games g
      left join (select coalesce(fg.merge_into, fg.slug) as root, min(greatest(i.price, p.cost)) as price
                   from public.topup_flash_items i
                   join public.topup_flash_sales fs on fs.id = i.sale_id
                   join public.topup_products p on p.id = i.product_id
                   join public.topup_games fg on fg.slug = p.game_slug
                  where fs.active and fs.starts_at <= now() and fs.ends_at > now()
                    and (i.quota is null or i.sold < i.quota)
                    and p.active and p.dup_of is null and not p.gone and p.in_stock
                    and i.price < coalesce(p.price_override, p.price)
                  group by 1) fl on fl.root = g.slug
      where g.active and g.merge_into is null), '[]'::jsonb) else '[]'::jsonb end,
    -- Banner tampil juga saat toko ditutup (misalnya pengumuman pembukaan). Maks. 8.
    'banners', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'subtitle', b.subtitle, 'image', b.image,
                                          'link', b.link, 'cta_label', b.cta_label, 'theme', b.theme) order by b.sort, b.id)
        from (select * from public.topup_banners
               where active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())
               order by sort, id limit 8) b), '[]'::jsonb),
    -- Satu acara flash sale: yang sedang berjalan, atau yang dimulai dalam 2 hari.
    'flash', case when s.enabled then (
      select jsonb_build_object(
               'id', fs.id, 'title', fs.title, 'starts_at', fs.starts_at, 'ends_at', fs.ends_at,
               'live', fs.starts_at <= now(),
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'product_id', p.id, 'game_slug', g.slug, 'game_name', g.name, 'image', g.image,
                          'name', coalesce(p.denom_label, p.name),
                          'price', greatest(i.price, p.cost),
                          'normal_price', greatest(coalesce(p.price_override, p.price), p.cost),
                          'quota', i.quota, 'sold', i.sold) order by i.sort, i.id)
                   from public.topup_flash_items i
                   join public.topup_products p on p.id = i.product_id
                   join public.topup_games sg on sg.slug = p.game_slug
                   join public.topup_games g on g.slug = coalesce(sg.merge_into, sg.slug)
                  where i.sale_id = fs.id and p.active and p.dup_of is null and not p.gone and p.in_stock and g.active
                    and i.price < coalesce(p.price_override, p.price)), '[]'::jsonb))
        from public.topup_flash_sales fs
       where fs.active and fs.ends_at > now() and fs.starts_at <= now() + interval '2 days'
         -- Lewati acara yang tidak punya nominal untuk ditampilkan (semua mati,
         -- stok habis, atau tidak lebih murah), supaya acara lain yang berjalan tetap tampil.
         and exists (select 1 from public.topup_flash_items i
                       join public.topup_products p on p.id = i.product_id
                       join public.topup_games sg on sg.slug = p.game_slug
                       join public.topup_games g on g.slug = coalesce(sg.merge_into, sg.slug)
                      where i.sale_id = fs.id and p.active and p.dup_of is null and not p.gone and p.in_stock and g.active
                        and i.price < coalesce(p.price_override, p.price))
       order by (fs.starts_at <= now()) desc, fs.starts_at, fs.ends_at
       limit 1) end)
  from public.topup_settings s where s.id = 1;
$$;

create or replace function public.topup_game(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when not s.enabled or g.slug is null then null else jsonb_build_object(
    'slug', g.slug, 'name', g.name, 'category', g.category, 'publisher', g.publisher, 'image', g.image,
    'fields', g.fields, 'note', g.note,
    'nickname', g.nickname_code is not null
                or exists (select 1 from public.topup_games f where f.merge_into = g.slug and f.nickname_code is not null),
    'notice', s.notice, 'fee_by_buyer', s.fee_by_buyer,
    -- Grup game: varian lain yang aktif (termasuk game ini) untuk tombol pilihan.
    'group', nullif(btrim(g.group_name), ''),
    'variants', case when nullif(btrim(g.group_name), '') is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('slug', v.slug, 'name', v.name,
               'label', coalesce(nullif(btrim(v.variant_label), ''), v.name))
             order by v.sort, v.name)
        from public.topup_games v
       where v.active and lower(btrim(v.group_name)) = lower(btrim(g.group_name))), '[]'::jsonb) end,
    -- Game sumber Gabung Pack membuka halaman induknya (tautan lama tetap jalan).
    'merged_from', case when p_slug <> g.slug then p_slug end,
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'name', x.name, 'denom_label', x.denom_label, 'description', x.description,
               'price', greatest(coalesce(x.flash_price, x.normal), x.cost),
               -- Modal di atas saldo Vault terakhir (dibaca maks. 30 menit lalu) = stok habis.
               'in_stock', x.in_stock and not coalesce(s.vault_balance_at > now() - interval '30 minutes'
                                                      and x.cost > s.vault_balance, false),
               'normal_price', case when x.flash_price is not null then greatest(x.normal, x.cost) end,
               'flash', case when x.flash_price is not null then jsonb_build_object(
                          'ends_at', x.flash_ends, 'left', case when x.quota is null then null else greatest(0, x.quota - x.sold) end) end)
             order by x.sort, greatest(x.normal, x.cost))
      from (select p.*, coalesce(p.price_override, p.price) as normal,
                   f.price as flash_price, f.quota, f.sold,
                   (select fs.ends_at from public.topup_flash_sales fs where fs.id = f.sale_id) as flash_ends
              from public.topup_products p
              left join lateral public.topup_flash_pick(p.id) f on true
             where p.game_slug in (select f.slug from public.topup_games f where f.slug = g.slug or f.merge_into = g.slug)
               and p.active and p.dup_of is null and not p.gone) x), '[]'::jsonb)
  ) end
  from public.topup_settings s
  left join public.topup_games g on g.slug = public.topup_root(p_slug) and g.active
  where s.id = 1;
$$;

-- ─── Pesanan (khusus service_role / Edge Function) ──────────────────────────

create or replace function public.topup_log(p_invoice text, p_kind text, p_detail jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.topup_events (invoice, kind, detail) values (p_invoice, left(p_kind, 40), coalesce(p_detail, '{}'::jsonb));
$$;

-- ─── Saldo: fungsi bantu (khusus service_role) ──────────────────────────────

create or replace function public.topup_credit_balance(p_email text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0)::integer from public.topup_credit_ledger where email = lower(p_email);
$$;

-- Kunci per email selama transaksi supaya dua checkout bersamaan tidak memakai saldo yang sama.
create or replace function public.topup_credit_lock(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('topup_credit:' || lower(p_email), 0));
$$;

-- Kembalikan saldo yang dipakai sebuah pesanan (sekali per pesanan).
create or replace function public.topup_credit_return(o public.topup_orders, p_note text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.topup_credit_ledger (email, amount, kind, invoice, note)
  select lower(o.contact_email), o.credit_used, 'return', o.invoice, left(p_note, 300)
   where o.credit_used > 0 and o.contact_email is not null
  on conflict (invoice, kind) do nothing;
$$;

-- Simpan saldo Vault terakhir (khusus service_role: checkout dan /admin/topup).
create or replace function public.topup_vault_balance_set(p_balance bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.topup_settings set vault_balance = greatest(0, p_balance), vault_balance_at = now() where id = 1;
$$;

-- Buat pesanan: harga dari database (bukan dari browser), voucher diklaim atomik.
-- p: invoice, lookup_key, user_id, product_id, target, zone, nickname, email, wa, method, voucher
create or replace function public.topup_order_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.topup_settings;
  pr public.topup_products;
  g public.topup_games;
  v public.topup_vouchers;
  fi public.topup_flash_items;
  v_price integer;
  v_disc integer := 0;
  v_code text := nullif(upper(trim(p->>'voucher')), '');
  -- credit_email diisi Edge Function dari akun Google yang terverifikasi, bukan dari browser.
  v_email text := nullif(lower(trim(p->>'credit_email')), '');
  v_credit integer := 0;
  v_paid boolean := false;
  o public.topup_orders;
begin
  select * into s from public.topup_settings where id = 1;
  if not coalesce(s.enabled, false) then
    return jsonb_build_object('ok', false, 'error', 'Toko top up sedang ditutup sementara.');
  end if;
  select * into pr from public.topup_products where id = (p->>'product_id')::integer;
  if pr.id is null or not pr.active or pr.dup_of is not null or pr.gone then
    return jsonb_build_object('ok', false, 'error', 'Nominal ini tidak tersedia.');
  end if;
  if not pr.in_stock then
    return jsonb_build_object('ok', false, 'error', 'Stok nominal ini sedang habis.');
  end if;
  -- Saldo Vault dibaca Edge Function tepat sebelum pesanan dibuat. Simpan untuk katalog,
  -- lalu tolak nominal yang modalnya melebihi saldo sebelum voucher, saldo pembeli, atau
  -- tagihan dipakai: pesanan itu tidak akan bisa dikirim. Tanpa angka (relay tidak
  -- terjangkau) pesanan tetap jalan; pengiriman dicoba ulang otomatis seperti biasa.
  if (p->>'vault_balance') ~ '^[0-9]{1,15}$' then
    perform public.topup_vault_balance_set((p->>'vault_balance')::bigint);
    if pr.cost > (p->>'vault_balance')::bigint then
      return jsonb_build_object('ok', false, 'vault_short', true,
        'error', 'Nominal ini sedang tidak tersedia. Pilih nominal lain atau coba lagi nanti.');
    end if;
  end if;
  -- Gabung Pack: game pesanan = induk keluarga (yang dibuka pembeli dan diaktifkan admin).
  select * into g from public.topup_games where slug = public.topup_root(pr.game_slug);
  if g.slug is null or not g.active or g.merge_into is not null then
    return jsonb_build_object('ok', false, 'error', 'Game ini tidak tersedia.');
  end if;
  if g.fields @> '[{"name":"zone","required":true}]'::jsonb and nullif(p->>'zone', '') is null then
    return jsonb_build_object('ok', false, 'error', 'Server atau zone wajib diisi untuk game ini.');
  end if;
  v_price := coalesce(pr.price_override, pr.price);
  fi := public.topup_flash_pick(pr.id);
  if fi.id is not null then v_price := fi.price; end if;
  if v_price < pr.cost then v_price := pr.cost; end if;
  -- Harga yang dilihat pembeli harus sama dengan harga sekarang (flash sale bisa
  -- dimulai, berakhir, atau habis kuotanya di antara keduanya).
  if (p->>'expect_price') is not null and (p->>'expect_price') ~ '^[0-9]{1,9}$'
     and (p->>'expect_price')::integer <> v_price then
    return jsonb_build_object('ok', false, 'error', 'Harga nominal ini baru saja berubah. Periksa harga terbaru lalu coba lagi.', 'price_changed', true);
  end if;
  if v_code is not null then
    update public.topup_vouchers t set used = t.used + 1
     where t.code = v_code and t.active
       and (t.quota is null or t.used < t.quota)
       and (t.starts_at is null or t.starts_at <= now())
       and (t.ends_at is null or t.ends_at >= now())
       and (t.game_slug is null or t.game_slug = g.slug)
       and v_price >= t.min_amount
    returning * into v;
    if v.code is null then
      return jsonb_build_object('ok', false, 'error', 'Voucher tidak berlaku untuk pesanan ini.');
    end if;
    -- Batas per pembeli dihitung SETELAH baris voucher terkunci oleh UPDATE di atas:
    -- checkout bersamaan dengan voucher yang sama menunggu kunci itu, jadi hitungan
    -- ini sudah melihat pesanan dari transaksi sebelumnya. Pesanan yang batal
    -- sebelum dibayar tidak dihitung (voucher-nya juga sudah dikembalikan).
    if v.per_user_limit is not null and (
         select count(*) from public.topup_orders t
          where t.voucher_code = v.code
            and not (t.status in ('failed', 'expired') and t.paid_at is null)
            and ((nullif(p->>'user_id', '') is not null and t.user_id = nullif(p->>'user_id', '')::uuid)
              or (t.contact_email is not null and lower(t.contact_email) in (nullif(lower(trim(p->>'email')), ''), v_email))
              or (t.game_slug = g.slug and t.target = p->>'target'
                  and coalesce(t.zone, '') = coalesce(nullif(p->>'zone', ''), '')))
       ) >= v.per_user_limit then
      update public.topup_vouchers set used = used - 1 where code = v.code;
      return jsonb_build_object('ok', false, 'error',
        format('Voucher ini hanya bisa dipakai %s kali per pembeli, dan batasmu sudah habis.', v.per_user_limit));
    end if;
    v_disc := case when v.kind = 'percent' then floor(v_price * v.value / 100.0)::integer else v.value end;
    if v.max_discount is not null then v_disc := least(v_disc, v.max_discount); end if;
    v_disc := greatest(0, least(v_disc, v_price - pr.cost));
    if v_disc = 0 then
      update public.topup_vouchers set used = used - 1 where code = v.code;
      return jsonb_build_object('ok', false, 'error', 'Voucher tidak memberi potongan untuk produk ini.');
    end if;
  end if;

  -- Kuota flash diklaim SETELAH voucher: urutan kunci baris selalu voucher lalu
  -- item flash (sama dengan topup_release_voucher dan topup_order_mark_paid),
  -- supaya checkout dan pembatalan yang berjalan bersamaan tidak saling deadlock.
  if fi.id is not null then
    update public.topup_flash_items t set sold = t.sold + 1
     where t.id = fi.id and (t.quota is null or t.sold < t.quota)
    returning * into fi;
    if fi.id is null then
      if v.code is not null then update public.topup_vouchers set used = used - 1 where code = v.code; end if;
      return jsonb_build_object('ok', false, 'error', 'Kuota flash sale nominal ini baru saja habis. Periksa harga terbaru lalu coba lagi.', 'price_changed', true);
    end if;
  end if;

  -- Saldo: dipakai sebanyak mungkin sampai menutup harga. Sisa dibayar seperti biasa.
  if coalesce((p->>'use_credit')::boolean, false) and v_email is not null then
    perform public.topup_credit_lock(v_email);
    v_credit := greatest(0, least(public.topup_credit_balance(v_email), v_price - v_disc));
  end if;
  v_paid := v_credit > 0 and v_credit = v_price - v_disc;
  if not v_paid and nullif(p->>'method', '') is null then
    if v.code is not null then update public.topup_vouchers set used = used - 1 where code = v.code; end if;
    if fi.id is not null then update public.topup_flash_items set sold = greatest(0, sold - 1) where id = fi.id; end if;
    return jsonb_build_object('ok', false, 'error', 'Pilih metode pembayaran.');
  end if;

  insert into public.topup_orders (
    invoice, lookup_key, user_id, game_slug, game_name, product_id, product_name,
    target, zone, nickname, contact_email, contact_wa, cost, price, discount, total,
    voucher_code, pay_method, pay_name, pay_expires_at, credit_used, status, paid_at, flash_item_id)
  values (
    p->>'invoice', p->>'lookup_key', nullif(p->>'user_id', '')::uuid, g.slug, g.name, pr.id,
    coalesce(pr.denom_label, pr.name),
    p->>'target', nullif(p->>'zone', ''), nullif(p->>'nickname', ''),
    case when v_credit > 0 then v_email else nullif(lower(trim(p->>'email')), '') end,
    nullif(p->>'wa', ''), pr.cost, v_price, v_disc, v_price - v_disc - v_credit,
    v.code,
    case when v_paid then 'SALDO' else p->>'method' end,
    case when v_paid then 'Saldo Vanillate Store' end,
    case when v_paid then null else now() + make_interval(mins => s.pay_expiry_min) end,
    v_credit,
    case when v_paid then 'paid' else 'unpaid' end,
    case when v_paid then now() end,
    fi.id)
  returning * into o;
  if v_credit > 0 then
    insert into public.topup_credit_ledger (email, amount, kind, invoice)
    values (v_email, -v_credit, 'spend', o.invoice);
  end if;
  perform public.topup_log(o.invoice, 'created', jsonb_build_object('product', pr.id, 'price', v_price, 'discount', v_disc, 'credit', v_credit, 'flash', fi.id));
  return jsonb_build_object('ok', true, 'invoice', o.invoice, 'subtotal', o.total, 'cost', o.cost,
                            'fee_by_buyer', s.fee_by_buyer, 'expiry_min', s.pay_expiry_min,
                            'product_name', o.product_name, 'game_name', o.game_name,
                            'credit_used', v_credit, 'paid', v_paid);
end;
$$;

-- Lepas voucher dan kuota flash sale sekali saja (pesanan batal sebelum dibayar).
create or replace function public.topup_release_voucher(o public.topup_orders)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.topup_vouchers set used = greatest(0, used - 1) where code = o.voucher_code;
  update public.topup_flash_items set sold = greatest(0, sold - 1) where id = o.flash_item_id;
$$;

-- Simpan tagihan Duitku. Hanya untuk pesanan unpaid yang belum punya tagihan.
create or replace function public.topup_order_set_payment(
  p_invoice text, p_fee integer, p_total integer, p_pay_name text, p_ref text,
  p_url text, p_code text, p_qr text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topup_orders
     set fee = greatest(0, p_fee), total = p_total, pay_name = p_pay_name, pay_ref = p_ref,
         pay_url = p_url, pay_code = p_code, qr_string = p_qr, updated_at = now()
   where invoice = p_invoice and status = 'unpaid' and pay_ref is null;
  return found;
end;
$$;

-- Batalkan pesanan unpaid (tagihan gagal dibuat atau kedaluwarsa). Voucher dikembalikan.
create or replace function public.topup_order_cancel(p_invoice text, p_status text, p_public text, p_note text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders;
begin
  if p_status not in ('failed', 'expired') then raise exception 'status tidak valid'; end if;
  update public.topup_orders
     set status = p_status, public_message = p_public, message = coalesce(p_note, message),
         done_at = now(), updated_at = now()
   where invoice = p_invoice and status = 'unpaid'
  returning * into o;
  if o.invoice is null then return false; end if;
  perform public.topup_release_voucher(o);
  perform public.topup_credit_return(o, 'Pesanan batal sebelum dibayar');
  perform public.topup_log(p_invoice, p_status, jsonb_build_object('note', p_note));
  return true;
end;
$$;

-- Order manual owner: langsung lunas dengan uang yang diterima (boleh 0). Tidak
-- bergantung sakelar toko, voucher, atau flash sale. Peran owner dicek di Edge
-- Function topup-admin; fungsi ini hanya untuk service_role.
create or replace function public.topup_order_create_manual(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pr public.topup_products;
  g public.topup_games;
  o public.topup_orders;
  v_received integer := (p->>'received')::integer;
  v_vault bigint := (p->>'vault_balance')::bigint;
  v_platform text;
  v_fee integer := 0;
begin
  if (p->>'request_id') is null or (p->>'actor') is null or (p->>'expect_cost') is null
     or v_vault is null or v_received is null or v_received < 0 then
    raise exception 'data order manual tidak lengkap';
  end if;
  -- Satu order manual pada satu waktu: cek ulangan dan kembar di bawah selalu melihat order sebelumnya.
  perform pg_advisory_xact_lock(hashtext('topup_order_manual'));
  select * into o from public.topup_orders where manual_request = (p->>'request_id')::uuid;
  if o.invoice is not null then
    return jsonb_build_object('ok', true, 'repeat', true, 'invoice', o.invoice);
  end if;
  perform public.topup_vault_balance_set(v_vault);
  if (p->>'platform_id') is not null then
    select name into v_platform from public.topup_platforms
     where id = (p->>'platform_id')::integer and active and fee_pct is not null;
    if v_platform is null then
      return jsonb_build_object('ok', false, 'error', 'Platform ini tidak aktif atau fee-nya belum diatur. Muat ulang halaman.');
    end if;
    v_fee := coalesce((p->>'fee')::integer, -1);
    if v_fee < 0 or v_fee > v_received then
      return jsonb_build_object('ok', false, 'error', 'Fee platform tidak boleh melebihi harga jual.');
    end if;
  end if;
  select * into pr from public.topup_products where id = (p->>'product_id')::integer;
  if pr.id is null or not pr.active or pr.dup_of is not null or pr.gone then
    return jsonb_build_object('ok', false, 'error', 'Nominal ini tidak tersedia.');
  end if;
  select * into g from public.topup_games where slug = public.topup_root(pr.game_slug);
  -- allow_hidden = dipilih owner dari Cari di semua pack (docs/TOPUP.md §3k). Kode
  -- lisensi dan pack 10 tetap tidak dijual (keputusan pemilik).
  if g.slug is null or g.merge_into is not null
     or (not g.active and (not coalesce((p->>'allow_hidden')::boolean, false)
         or coalesce(g.category, '') in ('Game Keys', 'Software') or g.sancay_pack is not distinct from '10')) then
    return jsonb_build_object('ok', false, 'error', 'Game ini tidak aktif di katalog.');
  end if;
  if not pr.in_stock then
    return jsonb_build_object('ok', false, 'error', 'Stok nominal ini sedang habis.');
  end if;
  if pr.cost > (p->>'expect_cost')::integer then
    return jsonb_build_object('ok', false, 'cost_changed', true, 'cost', pr.cost,
      'error', 'Modal nominal ini baru saja naik. Order belum dibuat. Periksa angka terbaru lalu coba lagi.');
  end if;
  if pr.cost > v_vault then
    return jsonb_build_object('ok', false, 'error', 'Saldo Vault tidak cukup untuk nominal ini. Order belum dibuat.');
  end if;
  if g.fields @> '[{"name":"zone","required":true}]'::jsonb and nullif(p->>'zone', '') is null then
    return jsonb_build_object('ok', false, 'error', 'Server atau zone wajib diisi untuk game ini.');
  end if;
  if not coalesce((p->>'confirm_duplicate')::boolean, false) then
    select * into o from public.topup_orders t
     where t.product_id = pr.id and t.target = p->>'target'
       and coalesce(t.zone, '') = coalesce(p->>'zone', '')
       and t.status in ('paid', 'processing', 'success')
       and t.created_at > now() - interval '30 minutes'
     order by t.created_at desc limit 1;
    if o.invoice is not null then
      return jsonb_build_object('ok', false, 'duplicate', o.invoice,
        'error', format('ID dan nominal yang sama baru saja diproses di pesanan %s.', o.invoice));
    end if;
  end if;
  insert into public.topup_orders (
    invoice, lookup_key, game_slug, game_name, product_id, product_name, target, zone, nickname,
    contact_email, cost, price, fee, total, pay_method, pay_name, status, paid_at,
    manual, manual_by, manual_by_name, manual_note, manual_request)
  values (
    p->>'invoice', p->>'lookup_key', g.slug, g.name, pr.id, coalesce(pr.denom_label, pr.name),
    p->>'target', nullif(p->>'zone', ''), nullif(p->>'nickname', ''),
    nullif(lower(trim(p->>'email')), ''), pr.cost, v_received, v_fee, v_received, 'MANUAL', coalesce(v_platform, 'Pembayaran langsung'), 'paid', now(),
    true, (p->>'actor')::uuid, left(p->>'actor_name', 120), nullif(left(trim(p->>'note'), 300), ''), (p->>'request_id')::uuid)
  returning * into o;
  perform public.topup_log(o.invoice, 'manual_created', jsonb_build_object(
    'actor', p->>'actor', 'by', o.manual_by_name, 'received', v_received, 'cost', pr.cost,
    'platform', v_platform, 'fee', v_fee));
  return jsonb_build_object('ok', true, 'repeat', false, 'invoice', o.invoice,
                            'game_name', o.game_name, 'product_name', o.product_name);
end;
$$;

-- Batalkan order manual yang belum masuk ke Sancay. Pemanggil sudah memastikan ke
-- Sancay bahwa pesanan tidak ada; p_last_dispatch menolak pembatalan bila ada
-- pengiriman baru sejak pemeriksaan itu.
create or replace function public.topup_order_cancel_manual(p_invoice text, p_last_dispatch timestamptz, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topup_orders
     set status = 'failed', error_code = 'CANCELLED', message = 'Dibatalkan owner sebelum masuk ke Sancay',
         public_message = 'Pesanan dibatalkan. Hubungi admin tempat kamu memesan untuk pengembalian dana.',
         done_at = now(), updated_at = now()
   where invoice = p_invoice and manual and status = 'paid'
     and last_dispatch_at is not distinct from p_last_dispatch
     and (last_dispatch_at is null or last_dispatch_at < now() - interval '60 seconds');
  if not found then return false; end if;
  perform public.topup_log(p_invoice, 'manual_cancelled', jsonb_build_object('actor', p_actor));
  return true;
end;
$$;

-- Tandai lunas. Hanya sekali (unpaid/expired → paid) dan hanya bila nominal cukup.
create or replace function public.topup_order_mark_paid(p_invoice text, p_amount integer, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders;
begin
  -- Pesanan bersaldo yang kedaluwarsa lalu tetap dibayar: saldonya sudah
  -- dikembalikan, jadi pembayaran ini dijadikan saldo juga (tidak diproses).
  update public.topup_orders
     set status = 'refunded', refund_choice = 'credit', paid_at = now(), updated_at = now(),
         pay_ref = coalesce(pay_ref, p_ref), refund_note = 'Pembayaran masuk setelah batas waktu, dijadikan saldo',
         public_message = 'Pembayaran masuk setelah batas waktu. Dananya sudah menjadi saldo Vanillate Store untuk email pesanan ini.'
   where invoice = p_invoice and status = 'expired' and credit_used > 0 and p_amount >= total
     and contact_email is not null
  returning * into o;
  if o.invoice is not null then
    insert into public.topup_credit_ledger (email, amount, kind, invoice, note)
    values (lower(o.contact_email), o.total, 'late', o.invoice, 'Pembayaran masuk setelah batas waktu')
    on conflict (invoice, kind) do nothing;
    perform public.topup_log(p_invoice, 'late_credit', jsonb_build_object('amount', p_amount, 'ref', p_ref));
    return null;
  end if;

  update public.topup_orders
     set status = 'paid', paid_at = now(), updated_at = now(), pay_ref = coalesce(pay_ref, p_ref)
   where invoice = p_invoice and status in ('unpaid', 'expired') and p_amount >= total
  returning * into o;
  if o.invoice is null then return null; end if;
  -- Pesanan kedaluwarsa yang ternyata dibayar: voucher diklaim ulang tanpa batas kuota.
  if o.voucher_code is not null and o.done_at is not null then
    update public.topup_vouchers set used = used + 1 where code = o.voucher_code;
  end if;
  if o.flash_item_id is not null and o.done_at is not null then
    update public.topup_flash_items set sold = sold + 1 where id = o.flash_item_id;
  end if;
  update public.topup_orders set done_at = null where invoice = o.invoice;
  perform public.topup_log(p_invoice, 'paid', jsonb_build_object('amount', p_amount, 'ref', p_ref));
  return to_jsonb(o) - 'lookup_key';
end;
$$;

-- Kunci kirim ke Sancay: satu pengiriman per 30 detik per pesanan (idempoten di Sancay via ref_id).
create or replace function public.topup_order_claim_dispatch(p_invoice text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders;
begin
  update public.topup_orders
     set dispatch_attempts = dispatch_attempts + 1, last_dispatch_at = now(), updated_at = now()
   where invoice = p_invoice and status in ('paid', 'processing')
     and (last_dispatch_at is null or last_dispatch_at < now() - interval '30 seconds')
     and dispatch_attempts < 20
  returning * into o;
  return case when o.invoice is null then null else to_jsonb(o) - 'lookup_key' end;
end;
$$;

-- Kirim ulang manual oleh admin: hitungan percobaan otomatis (maks. 20) dinolkan
-- supaya pesanan lunas yang macet (relay mati, saldo Sancay habis) bisa diproses
-- lagi setelah masalahnya beres. Kunci 30 detik tetap berlaku.
create or replace function public.topup_order_reset_dispatch(p_invoice text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topup_orders set dispatch_attempts = 0, updated_at = now()
   where invoice = p_invoice and status in ('paid', 'processing');
  return found;
end;
$$;

-- Batas cek status ke Sancay: satu kali per 30 detik per pesanan.
create or replace function public.topup_order_claim_check(p_invoice text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topup_orders set last_check_at = now()
   where invoice = p_invoice and (last_check_at is null or last_check_at < now() - interval '30 seconds');
  return found;
end;
$$;

-- Terapkan hasil Sancay. Status final tidak pernah ditimpa. Kembalikan { order, became_final }.
create or replace function public.topup_order_apply(
  p_invoice text, p_status text, p_sancay_ref text, p_sn text, p_error_code text,
  p_message text, p_public text, p_cost_actual integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.topup_orders;
  final boolean := p_status in ('success', 'failed');
begin
  if p_status not in ('processing', 'success', 'failed', 'paid') then raise exception 'status tidak valid'; end if;
  update public.topup_orders
     set status = p_status,
         sancay_ref = coalesce(p_sancay_ref, sancay_ref),
         sn = coalesce(nullif(p_sn, ''), sn),
         error_code = p_error_code,
         message = left(p_message, 500),
         public_message = case when manual and p_status = 'failed'
           then 'Pesanan gagal diproses. Hubungi admin tempat kamu memesan untuk pengembalian dana.'
           else left(p_public, 300) end,
         cost_actual = coalesce(p_cost_actual, cost_actual),
         done_at = case when final then now() else done_at end,
         updated_at = now()
   where invoice = p_invoice and status in ('paid', 'processing')
  returning * into o;
  if o.invoice is null then
    select * into o from public.topup_orders where invoice = p_invoice;
    return jsonb_build_object('order', to_jsonb(o), 'became_final', false);
  end if;
  perform public.topup_log(p_invoice, p_status, jsonb_build_object('ref', p_sancay_ref, 'error', p_error_code));
  -- Dibayar penuh dengan saldo lalu gagal: saldo langsung kembali, tanpa perlu memilih.
  if p_status = 'failed' and o.total = 0 and o.credit_used > 0 then
    perform public.topup_order_refund_credit(o.invoice, null, 'Otomatis: dibayar penuh dengan saldo');
    select * into o from public.topup_orders where invoice = p_invoice;
  end if;
  -- Hasil hanya untuk service_role: kunci invoice ikut untuk tautan di email pembeli.
  return jsonb_build_object('order', to_jsonb(o), 'became_final', final);
end;
$$;

-- Tandai notifikasi terkirim (sekali).
create or replace function public.topup_order_claim_notify(p_invoice text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.topup_orders set notified_at = now()
   where invoice = p_invoice and notified_at is null and status in ('success', 'failed', 'refunded');
  return found;
end;
$$;

-- Admin (owner) mencatat dana sudah dikembalikan di luar sistem (transfer manual).
-- Bagian yang dibayar dengan saldo dikembalikan ke saldo (sekali).
create or replace function public.topup_order_refund(p_invoice text, p_note text, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders;
begin
  update public.topup_orders
     set status = 'refunded', refund_note = left(p_note, 300), updated_at = now(),
         refund_choice = coalesce(refund_choice, 'transfer'),
         public_message = 'Dana pesanan ini sudah dikembalikan.'
   where invoice = p_invoice and status = 'failed'
  returning * into o;
  if o.invoice is null then return false; end if;
  perform public.topup_credit_return(o, 'Bagian saldo dikembalikan, sisanya ditransfer');
  perform public.topup_log(p_invoice, 'refunded', jsonb_build_object('actor', p_actor, 'note', left(p_note, 300)));
  return true;
end;
$$;

-- Jadikan pesanan gagal (sudah dibayar) sebagai saldo untuk email pesanan.
-- Pembeli memilihnya di halaman invoice (p_actor null) atau owner dari CMS.
create or replace function public.topup_order_refund_credit(p_invoice text, p_actor uuid default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders; v_amount integer;
begin
  select * into o from public.topup_orders where invoice = p_invoice for update;
  if o.invoice is null or o.status <> 'failed' then
    return jsonb_build_object('ok', false, 'error', 'Hanya pesanan gagal yang bisa dijadikan saldo.');
  end if;
  if o.paid_at is null then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini belum dibayar, jadi tidak ada dana yang dikembalikan.');
  end if;
  -- Order manual dibayar langsung ke owner: hanya owner yang tahu dananya sudah dikembalikan atau belum.
  if o.manual and p_actor is null then
    return jsonb_build_object('ok', false, 'error', 'Pengembalian dana pesanan ini diurus admin tempat kamu memesan.');
  end if;
  if o.contact_email is null then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini tidak punya email, jadi dana dikembalikan lewat transfer. Hubungi bantuan.');
  end if;
  if o.refund_choice = 'transfer' and p_actor is null then
    return jsonb_build_object('ok', false, 'error', 'Kamu sudah memilih transfer. Hubungi bantuan bila ingin mengubahnya.');
  end if;
  v_amount := o.total + o.credit_used
            - coalesce((select sum(amount) from public.topup_credit_ledger where invoice = o.invoice and kind = 'return'), 0);
  if v_amount > 0 then
    insert into public.topup_credit_ledger (email, amount, kind, invoice, note, actor)
    values (lower(o.contact_email), v_amount, 'refund', o.invoice, left(p_note, 300), p_actor);
  end if;
  update public.topup_orders
     set status = 'refunded', refund_choice = 'credit', updated_at = now(),
         refund_note = left(coalesce(p_note, 'Dijadikan saldo oleh pembeli'), 300),
         public_message = 'Dana pesanan ini sudah menjadi saldo Vanillate Store untuk email pesanan. Masuk dengan Google memakai email yang sama untuk memakainya.'
   where invoice = o.invoice;
  perform public.topup_log(o.invoice, 'refund_credit', jsonb_build_object('actor', p_actor, 'amount', v_amount));
  return jsonb_build_object('ok', true, 'amount', v_amount);
end;
$$;

-- Pembeli memilih pengembalian lewat transfer (sekali). Bagian saldo langsung kembali.
create or replace function public.topup_order_choose_transfer(p_invoice text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o public.topup_orders;
begin
  update public.topup_orders
     set refund_choice = 'transfer', updated_at = now(),
         public_message = 'Kamu memilih pengembalian lewat transfer. Hubungi bantuan dengan nomor invoice ini dan rekening atau e-wallet tujuan.'
   where invoice = p_invoice and status = 'failed' and paid_at is not null and refund_choice is null and total > 0 and not manual
  returning * into o;
  if o.invoice is null then
    return jsonb_build_object('ok', false, 'error', 'Pilihan pengembalian dana untuk pesanan ini sudah dibuat atau tidak tersedia.');
  end if;
  perform public.topup_credit_return(o, 'Bagian saldo dikembalikan, sisanya ditransfer');
  perform public.topup_log(o.invoice, 'refund_transfer_chosen', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

-- Pesanan unpaid lewat waktu → expired (pg_cron harian + dipanggil malas oleh Edge Function).
create or replace function public.topup_expire_unpaid()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer := 0; o public.topup_orders;
begin
  for o in
    update public.topup_orders
       set status = 'expired', done_at = now(), updated_at = now(),
           public_message = 'Batas waktu pembayaran sudah lewat.'
     where status = 'unpaid' and pay_expires_at < now() - interval '15 minutes'
    returning *
  loop
    perform public.topup_release_voucher(o);
    perform public.topup_credit_return(o, 'Pesanan kedaluwarsa');
    n := n + 1;
  end loop;
  delete from public.topup_events where created_at < now() - interval '180 days';
  return n;
end;
$$;

-- Nominal kembar (docs/TOPUP.md §3c) dan Gabung Pack (docs/TOPUP-KATALOG-BESAR.md).
-- Dihitung per KELUARGA: induk + semua game yang merge_into-nya induk itu.
-- Kunci nominal:
--   1. match_override (keputusan admin) bila diisi;
--   2. match_key bila pembacaannya yakin (match_ok), sehingga "56 Diamond" dari
--      pack 16 dan "51 + 5 Diamonds" dari pack 1 bersaing;
--   3. selain itu nama nominal DI DALAM game-nya sendiri (perilaku lama), jadi
--      nominal yang tidak terbaca yakin tidak pernah digabung lintas pack.
-- Di antara nominal yang dipilih admin (active) dan masih ada di Sancay, yang
-- dijual: ada stok dulu, lalu modal termurah, lalu id terkecil. Yang lain
-- mendapat dup_of. Satu UPDATE per keluarga, lalu harga "mulai dari" induk
-- disegarkan. Mengembalikan jumlah nominal yang berubah.
create or replace function public.topup_dedupe(p_slug text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer; v_root text := coalesce(public.topup_root(p_slug), p_slug);
begin
  with fam as (
    select f.slug from public.topup_games f where f.slug = v_root or f.merge_into = v_root
    union select p_slug
  ), k as (
    select p.id,
           case when p.active and not p.gone then
             first_value(p.id) over (
               partition by p.active and not p.gone,
                            -- Kunci manual dan kunci otomatis yang yakin berbagi ruang nama:
                            -- kunci manual "diamond:86" bersaing dengan "diamond:86" otomatis.
                            case when p.match_override is not null then 'k:' || p.match_override
                                 when p.match_key is not null and coalesce(p.match_ok, false) then 'k:' || p.match_key
                                 else 'n:' || p.game_slug || ':' || lower(regexp_replace(btrim(coalesce(p.denom_label, p.name)), '\s+', ' ', 'g'))
                            end
               order by p.in_stock desc, p.cost, p.id)
           end as menang
      from public.topup_products p
     where p.game_slug in (select slug from fam)
  )
  update public.topup_products t
     set dup_of = case when k.menang is null or k.menang = t.id then null else k.menang end
    from k
   where t.id = k.id
     and t.dup_of is distinct from case when k.menang is null or k.menang = t.id then null else k.menang end;
  get diagnostics n = row_count;
  perform public.topup_refresh_price(v_root);
  return n;
end;
$$;

-- Harga "mulai dari" satu keluarga, disimpan di induk (dan dikosongkan di
-- anggota). Dipanggil setiap katalog berubah, bukan saat pembeli membuka toko.
-- Flash sale tidak dihitung di sini; katalog menambahkannya sendiri.
create or replace function public.topup_refresh_price(p_root text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.topup_games g
     set from_price = x.price
    from (select (select min(greatest(coalesce(p.price_override, p.price), p.cost))
                    from public.topup_products p
                   where p.game_slug in (select f.slug from public.topup_games f where f.slug = p_root or f.merge_into = p_root)
                     and p.active and p.dup_of is null and not p.gone and p.in_stock) as price) x
   where g.slug = p_root and g.from_price is distinct from x.price;
  update public.topup_games set from_price = null where merge_into = p_root and from_price is not null;
$$;

-- Admin menyalakan atau mematikan nominal di CMS: hitung ulang kembarannya.
create or replace function public.topup_products_dedupe_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.topup_dedupe(new.game_slug);
  return null;
end;
$$;
drop trigger if exists topup_products_dedupe on public.topup_products;
create trigger topup_products_dedupe
  after update of active, match_override, price_override on public.topup_products
  for each row when (old.active is distinct from new.active
                     or old.match_override is distinct from new.match_override
                     or old.price_override is distinct from new.price_override)
  execute function public.topup_products_dedupe_trg();

-- Sinkron katalog satu game dari Sancay. Pilihan admin (active, markup, override) tidak ditimpa.
create or replace function public.topup_sync_apply(p_game jsonb, p_products jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := p_game->>'slug'; n integer;
  v_new integer; v_cost integer; v_stock integer; v_gone integer;
begin
  -- Laporan perubahan (untuk antrean sinkron): dihitung sebelum ditulis.
  select count(*) filter (where t.id is null),
         count(*) filter (where t.id is not null and t.cost is distinct from (x->>'cost')::integer),
         count(*) filter (where t.id is not null and t.in_stock is distinct from coalesce((x->>'in_stock')::boolean, true))
    into v_new, v_cost, v_stock
    from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) x
    left join public.topup_products t on t.id = (x->>'id')::integer;
  insert into public.topup_games (slug, sancay_id, name, category, publisher, image, fields, custom_methods, sancay_pack, synced_at)
  values (v_slug, nullif(p_game->>'sancay_id', '')::integer, p_game->>'name', p_game->>'category',
          p_game->>'publisher', p_game->>'image', coalesce(p_game->'fields', '[]'::jsonb),
          coalesce((p_game->>'custom_methods')::boolean, false),
          case when p_game->>'sancay_pack' ~ '^[0-9]{1,3}$' then p_game->>'sancay_pack' end, now())
  on conflict (slug) do update
     set sancay_id = excluded.sancay_id, category = excluded.category, publisher = excluded.publisher,
         fields = excluded.fields, custom_methods = excluded.custom_methods, synced_at = now(),
         image = coalesce(public.topup_games.image, excluded.image),
         -- Sinkron tanpa info pack tidak menghapus pack yang sudah tercatat.
         sancay_pack = coalesce(excluded.sancay_pack, public.topup_games.sancay_pack);

  insert into public.topup_products (id, game_slug, code, name, denom_label, description, cost, price, in_stock, gone, synced_at,
                                     match_key, match_ok)
  select (x->>'id')::integer, v_slug, x->>'code', x->>'name', x->>'denom_label', x->>'description',
         (x->>'cost')::integer, (x->>'price')::integer, coalesce((x->>'in_stock')::boolean, true), false, now(),
         left(nullif(x->>'match_key', ''), 200), (x->>'match_ok')::boolean
    from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) x
  on conflict (id) do update
     set game_slug = excluded.game_slug, code = excluded.code, name = excluded.name,
         denom_label = excluded.denom_label, description = excluded.description,
         cost = excluded.cost, price = excluded.price, in_stock = excluded.in_stock,
         gone = false, synced_at = now(),
         -- Pengirim lama tanpa kunci tidak menghapus kunci yang sudah ada.
         match_key = coalesce(excluded.match_key, public.topup_products.match_key),
         match_ok = coalesce(excluded.match_ok, public.topup_products.match_ok);
  get diagnostics n = row_count;

  update public.topup_products set gone = true
   where game_slug = v_slug and not gone
     and id not in (select (x->>'id')::integer from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) x);
  get diagnostics v_gone = row_count;
  perform public.topup_dedupe(v_slug);
  update public.topup_settings set last_sync_at = now() where id = 1;
  return jsonb_build_object('slug', v_slug, 'products', n,
                            'new', v_new, 'cost_changed', v_cost, 'stock_changed', v_stock, 'gone', v_gone);
end;
$$;

-- Ubah harga beberapa produk dari webhook price.update (hanya produk yang sudah ada).
create or replace function public.topup_price_apply(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  update public.topup_products t
     set cost = (x->>'cost')::integer, price = (x->>'price')::integer, synced_at = now()
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
   where t.id = (x->>'id')::integer and (x->>'cost')::integer > 0 and (x->>'price')::integer >= (x->>'cost')::integer;
  get diagnostics n = row_count;
  -- Modal berubah bisa mengubah kembaran termurah.
  perform public.topup_dedupe(g.game_slug)
     from (select distinct t.game_slug from public.topup_products t
            join jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x on t.id = (x->>'id')::integer) g;
  return n;
end;
$$;

-- ─── Untuk pembeli yang login (riwayat) ─────────────────────────────────────

-- Riwayat pesanan pembeli yang login: cocok berdasarkan user_id atau pesanan tamu
-- (user_id IS NULL) dengan contact_email yang sama dengan email akun terverifikasi.
create or replace function public.topup_my_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;
  select lower(u.email) into v_email
    from auth.users u
   where u.id = v_uid
     and u.email is not null
     and u.email_confirmed_at is not null;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'invoice', o.invoice, 'key', o.lookup_key, 'status', o.status, 'game_name', o.game_name,
             'product_name', o.product_name, 'target', o.target, 'zone', o.zone, 'total', o.total,
             'created_at', o.created_at, 'credit_used', o.credit_used,
             -- Untuk tombol di halaman Transaksi. buy_again: toko buka, game aktif,
             -- dan nominal yang sama masih dijual (Beli lagi). Bila tidak,
             -- game_active dan game_category dipakai tombol Cari produk serupa.
             'game_slug', coalesce(g.slug, o.game_slug), 'game_image', g.image, 'product_id', o.product_id,
             'game_category', g.category, 'game_tags', to_jsonb(g.store_tags),
             'game_active', coalesce(st.enabled and g.active, false),
             'buy_again', coalesce(st.enabled and g.active and p.active and p.dup_of is null and not p.gone and p.in_stock, false))
             order by o.created_at desc), '[]'::jsonb)
    from (
      select * from (
        (select * from public.topup_orders
          where user_id = v_uid
          order by created_at desc limit 100)
        union all
        (select * from public.topup_orders
          where v_email is not null
            and user_id is null
            and lower(contact_email) = v_email
          order by created_at desc limit 100)
      ) u
      order by created_at desc limit 100
    ) o
    left join public.topup_games g on g.slug = public.topup_root(o.game_slug)
    left join public.topup_products p on p.id = o.product_id
    left join public.topup_settings st on st.id = 1
  );
end;
$$;

-- Saldo pembeli yang login: milik email akun Google yang terverifikasi.
create or replace function public.topup_my_credit()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_email text;
begin
  select lower(u.email) into v_email from auth.users u
   where u.id = auth.uid() and auth.uid() is not null and u.email is not null and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('email', null, 'balance', 0, 'history', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'email', v_email,
    'balance', public.topup_credit_balance(v_email),
    'history', coalesce((select jsonb_agg(jsonb_build_object('kind', l.kind, 'amount', l.amount, 'invoice', l.invoice,
                                                             'created_at', l.created_at) order by l.id desc)
                           from (select * from public.topup_credit_ledger where email = v_email
                                  order by id desc limit 20) l), '[]'::jsonb));
end;
$$;

-- Halaman Transaksi: riwayat dan saldo dalam SATU panggilan.
create or replace function public.topup_my_account()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('orders', public.topup_my_orders(), 'credit', public.topup_my_credit());
$$;

-- ─── Fee platform untuk Order Manual (docs/TOPUP.md §3l) ────────────────────
-- Fee NULL = belum diatur owner, jadi platform belum bisa dipilih. Dinonaktifkan,
-- tidak dihapus. Nama dan nominal fee disalin ke pesanan, jadi mengubah tarif
-- tidak mengubah laba pesanan lama.
create table if not exists public.topup_platforms (
  id         integer generated always as identity primary key,
  name       text not null check (char_length(btrim(name)) between 2 and 40),
  fee_pct    numeric(5,2) check (fee_pct between 0 and 90),
  fee_flat   integer not null default 0 check (fee_flat between 0 and 1000000),
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
create unique index if not exists topup_platforms_name_idx on public.topup_platforms (lower(btrim(name)));
-- Tarif awal = fee penjual kategori Top Up di halaman resmi tiap platform, dilihat
-- 2026-12-26 (tautan di docs/TOPUP.md §3l). Sesudah itu diubah owner di CMS.
insert into public.topup_platforms (name, fee_pct)
select v.n, v.pct from (values ('VCGamers', 4), ('itemku', 5), ('Eragim', 3)) v(n, pct)
 where not exists (select 1 from public.topup_platforms);
alter table public.topup_platforms enable row level security;
revoke all on public.topup_platforms from anon, authenticated;
grant select on public.topup_platforms to authenticated;
grant insert (name, fee_pct, fee_flat, active), update (name, fee_pct, fee_flat, active, updated_at)
  on public.topup_platforms to authenticated;
grant all on public.topup_platforms to service_role;
-- Kolom lama tahan dana milik supabase/topup-supplier.sql (§3m): haknya ikut tercabut di atas.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'topup_platforms' and column_name = 'hold_days') then
    execute 'grant insert (hold_days), update (hold_days) on public.topup_platforms to authenticated';
  end if;
end $$;
drop policy if exists "admin baca topup_platforms" on public.topup_platforms;
create policy "admin baca topup_platforms" on public.topup_platforms for select to authenticated using (public.is_admin());
drop policy if exists "owner tambah topup_platforms" on public.topup_platforms;
create policy "owner tambah topup_platforms" on public.topup_platforms for insert to authenticated with check (public.is_owner());
drop policy if exists "owner ubah topup_platforms" on public.topup_platforms;
create policy "owner ubah topup_platforms" on public.topup_platforms
  for update to authenticated using (public.is_owner()) with check (public.is_owner());

-- ─── Laporan admin (agregat) ────────────────────────────────────────────────

create or replace function public.topup_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'rentang tanggal tidak valid'; end if;
  with o as (
    select *, (created_at at time zone 'Asia/Jakarta')::date as d
      from public.topup_orders
     where created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
       and created_at <  ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
       and coalesce(sn, '') not like 'SANDBOX-%'  -- simulasi Sancay, bukan penjualan
  ), ok as (
    select *, total + credit_used - fee - coalesce(cost_actual, cost) as profit from o where status = 'success'
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'orders', count(*),
        'success', count(*) filter (where status = 'success'),
        'failed', count(*) filter (where status in ('failed', 'refunded')),
        'unpaid', count(*) filter (where status in ('unpaid', 'expired')),
        'pending', count(*) filter (where status in ('paid', 'processing')),
        'need_refund', count(*) filter (where status = 'failed' and paid_at is not null and total + credit_used > 0),
        -- Saldo semua pembeli saat ini (bukan per rentang tanggal): kewajiban toko.
        'credit_outstanding', (select coalesce(sum(amount), 0) from public.topup_credit_ledger)) from o),
    'money', (select jsonb_build_object(
        'revenue', coalesce(sum(total + credit_used), 0), 'credit_used', coalesce(sum(credit_used), 0), 'fee', coalesce(sum(fee), 0),
        'cost', coalesce(sum(coalesce(cost_actual, cost)), 0), 'discount', coalesce(sum(discount), 0),
        'profit', coalesce(sum(profit), 0)) from ok),
    'by_day', coalesce((select jsonb_agg(x order by x->>'d') from (
        select jsonb_build_object('d', d, 'orders', count(*), 'revenue', sum(total + credit_used), 'profit', sum(profit)) x
          from ok group by d) q), '[]'::jsonb),
    'by_game', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('game', game_name, 'orders', count(*), 'revenue', sum(total + credit_used), 'profit', sum(profit)) x
          from ok group by game_name) q), '[]'::jsonb))
  into r;
  return r;
end;
$$;

-- Statistik voucher untuk CMS (/admin/topup/voucher): agregat per kode, tanpa
-- data pembeli. Satu query saat halaman dibuka, memakai topup_orders_voucher_idx.
create or replace function public.topup_voucher_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  with o as (
    select *, (status in ('failed', 'expired') and paid_at is null) as batal
      from public.topup_orders where voucher_code is not null
  )
  select coalesce(jsonb_agg(x), '[]'::jsonb) into r from (
    select jsonb_build_object(
      'code', voucher_code,
      'claimed', count(*) filter (where not batal),
      'success', count(*) filter (where status = 'success'),
      'pending', count(*) filter (where status in ('unpaid', 'paid', 'processing')),
      'failed', count(*) filter (where status in ('failed', 'refunded') and paid_at is not null),
      'cancelled', count(*) filter (where batal),
      'buyers', count(distinct coalesce(user_id::text, lower(contact_email), game_slug || ':' || target)) filter (where not batal),
      'discount', coalesce(sum(discount) filter (where status = 'success'), 0),
      'revenue', coalesce(sum(total + credit_used) filter (where status = 'success'), 0),
      'last_at', max(created_at) filter (where not batal)) x
    from o group by voucher_code) q;
  return r;
end;
$$;

-- ─── Dua payment gateway: rute per metode (docs/TOPUP-PEMBAYARAN.md) ─────────
--
-- Setiap metode yang dilihat pembeli (QRIS, BCA VA, DANA, ...) tampil SATU kali.
-- Kolom mode memilih gateway: 'auto' = yang biayanya paling murah untuk nominal
-- pesanan itu, 'duitku' / 'midtrans' = dikunci, 'off' = disembunyikan.
-- Biaya Duitku diambil langsung dari API getpaymentmethod (tidak disimpan).
-- Midtrans tidak punya API biaya, jadi tarifnya diisi admin dari dashboard atau
-- kontrak Midtrans; selama mt_fee_checked_at kosong, Midtrans tidak dipakai.

create table if not exists public.topup_pay_methods (
  code              text primary key check (code ~ '^[A-Z][A-Z0-9_]{1,23}$'),
  name              text not null check (char_length(name) between 1 and 60),
  kind              text not null default 'other' check (kind in ('qris', 'va', 'ewallet', 'retail', 'other')),
  sort              integer not null default 100,
  mode              text not null default 'auto' check (mode in ('auto', 'duitku', 'midtrans', 'doku', 'off')),
  duitku_codes      text[] not null default '{}'
                      check (cardinality(duitku_codes) <= 8 and array_to_string(duitku_codes, ',') ~ '^([A-Z0-9]{2,4}(,[A-Z0-9]{2,4})*)?$'),
  midtrans_code     text check (midtrans_code is null or midtrans_code ~ '^[a-z][a-z0-9_]{1,31}$'),
  mt_fee_pct        numeric(5,2) not null default 0 check (mt_fee_pct between 0 and 20),
  mt_fee_flat       integer not null default 0 check (mt_fee_flat between 0 and 100000),
  mt_min            integer not null default 0 check (mt_min between 0 and 10000000),
  mt_fee_checked_at timestamptz,
  updated_at        timestamptz not null default now()
);

alter table public.topup_orders add column if not exists pay_gateway text not null default 'duitku';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_orders_pay_gateway_check') then
    alter table public.topup_orders add constraint topup_orders_pay_gateway_check check (pay_gateway in ('duitku', 'midtrans', 'doku'));
  end if;
end $$;

-- Isi awal (hanya bila belum ada; pilihan admin tidak pernah ditimpa). Kode Duitku
-- dari dokumentasi Duitku, kode Midtrans = nilai enabled_payments Snap. Periksa di
-- sandbox dan ubah di CMS bila ada yang berbeda.
insert into public.topup_pay_methods (code, name, kind, sort, duitku_codes, midtrans_code) values
  ('QRIS',        'QRIS',               'qris',    10, '{SP,NQ,DQ,GQ,SQ}', 'other_qris'),
  ('BCA_VA',      'BCA Virtual Account', 'va',     20, '{BC}', 'bca_va'),
  ('BRI_VA',      'BRI Virtual Account', 'va',     21, '{BR}', 'bri_va'),
  ('BNI_VA',      'BNI Virtual Account', 'va',     22, '{I1}', 'bni_va'),
  ('MANDIRI_VA',  'Mandiri Virtual Account', 'va', 23, '{M2}', 'echannel'),
  ('PERMATA_VA',  'Permata Virtual Account', 'va', 24, '{BT}', 'permata_va'),
  ('CIMB_VA',     'CIMB Niaga Virtual Account', 'va', 25, '{B1}', 'cimb_va'),
  ('BSI_VA',      'BSI Virtual Account', 'va',     26, '{BV}', 'bsi_va'),
  ('DANAMON_VA',  'Danamon Virtual Account', 'va', 27, '{DM}', 'danamon_va'),
  ('MAYBANK_VA',  'Maybank Virtual Account', 'va', 28, '{VA}', null),
  ('ATM_BERSAMA', 'ATM Bersama',         'va',     29, '{A1}', null),
  ('GOPAY',       'GoPay',               'ewallet', 40, '{}',   'gopay'),
  ('SHOPEEPAY',   'ShopeePay',           'ewallet', 41, '{SA}', 'shopeepay'),
  ('DANA',        'DANA',                'ewallet', 42, '{DA}', 'dana'),
  ('OVO',         'OVO',                 'ewallet', 43, '{OV}', 'ovo'),
  ('LINKAJA',     'LinkAja',             'ewallet', 44, '{LA,LF}', null),
  ('ALFAMART',    'Alfamart',            'retail',  60, '{FT}', 'alfamart'),
  ('INDOMARET',   'Indomaret',           'retail',  61, '{IR}', 'indomaret')
on conflict (code) do nothing;

-- Gateway ketiga: DOKU Checkout (keputusan pemilik 2026-12-16). Sama seperti
-- Midtrans, DOKU tidak punya API biaya: tarif diisi admin, dan selama
-- doku_fee_checked_at kosong DOKU tidak dipakai untuk metode itu. Constraint mode
-- dan pay_gateway diperlebar (nilai lama tetap sah, tidak ada baris yang diubah).
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'topup_pay_methods_mode_check'
              and pg_get_constraintdef(oid) not like '%doku%') then
    alter table public.topup_pay_methods drop constraint topup_pay_methods_mode_check;
    alter table public.topup_pay_methods add constraint topup_pay_methods_mode_check
      check (mode in ('auto', 'duitku', 'midtrans', 'doku', 'off'));
  end if;
  if exists (select 1 from pg_constraint where conname = 'topup_orders_pay_gateway_check'
              and pg_get_constraintdef(oid) not like '%doku%') then
    alter table public.topup_orders drop constraint topup_orders_pay_gateway_check;
    alter table public.topup_orders add constraint topup_orders_pay_gateway_check
      check (pay_gateway in ('duitku', 'midtrans', 'doku'));
  end if;
  -- Kolom DOKU dan isi awal kode payment_method_types dijalankan sekali, saat
  -- kolom ditambahkan, supaya kode yang dikosongkan admin tidak terisi lagi.
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'topup_pay_methods' and column_name = 'doku_code') then
    alter table public.topup_pay_methods
      add column doku_code text check (doku_code is null or doku_code ~ '^[A-Z][A-Za-z0-9_]{1,47}$'),
      add column doku_fee_pct numeric(5,2) not null default 0 check (doku_fee_pct between 0 and 20),
      add column doku_fee_flat integer not null default 0 check (doku_fee_flat between 0 and 100000),
      add column doku_min integer not null default 0 check (doku_min between 0 and 10000000),
      add column doku_fee_checked_at timestamptz;
    update public.topup_pay_methods m set doku_code = v.dc
      from (values
        ('QRIS', 'QRIS'),
        ('BCA_VA', 'VIRTUAL_ACCOUNT_BCA'),
        ('BRI_VA', 'VIRTUAL_ACCOUNT_BRI'),
        ('BNI_VA', 'VIRTUAL_ACCOUNT_BNI'),
        ('MANDIRI_VA', 'VIRTUAL_ACCOUNT_BANK_MANDIRI'),
        ('PERMATA_VA', 'VIRTUAL_ACCOUNT_BANK_PERMATA'),
        ('CIMB_VA', 'VIRTUAL_ACCOUNT_BANK_CIMB'),
        ('BSI_VA', 'VIRTUAL_ACCOUNT_BANK_SYARIAH_MANDIRI'),
        ('DANAMON_VA', 'VIRTUAL_ACCOUNT_BANK_DANAMON'),
        ('SHOPEEPAY', 'EMONEY_SHOPEE_PAY'),
        ('DANA', 'EMONEY_DANA'),
        ('OVO', 'EMONEY_OVO'),
        ('LINKAJA', 'EMONEY_LINKAJA'),
        ('ALFAMART', 'ONLINE_TO_OFFLINE_ALFA'),
        ('INDOMARET', 'ONLINE_TO_OFFLINE_INDOMARET')
      ) as v(code, dc)
     where m.code = v.code;
  end if;
end $$;

-- Gateway keempat: iPaymu (permintaan pemilik 2026-12-23), dipanggil lewat relay
-- VPS. Aturan tarif sama dengan DOKU: tidak dipakai selama ip_fee_checked_at kosong.
-- Kode = 'metode:channel' iPaymu. Isi awal sekali saja, tidak ada mode yang diubah.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'topup_pay_methods_mode_check'
              and pg_get_constraintdef(oid) not like '%ipaymu%') then
    alter table public.topup_pay_methods drop constraint topup_pay_methods_mode_check;
    alter table public.topup_pay_methods add constraint topup_pay_methods_mode_check
      check (mode in ('auto', 'duitku', 'midtrans', 'doku', 'ipaymu', 'off'));
  end if;
  if exists (select 1 from pg_constraint where conname = 'topup_orders_pay_gateway_check'
              and pg_get_constraintdef(oid) not like '%ipaymu%') then
    alter table public.topup_orders drop constraint topup_orders_pay_gateway_check;
    alter table public.topup_orders add constraint topup_orders_pay_gateway_check
      check (pay_gateway in ('duitku', 'midtrans', 'doku', 'ipaymu'));
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'topup_pay_methods' and column_name = 'ip_code') then
    alter table public.topup_pay_methods
      add column ip_code text check (ip_code is null or ip_code ~ '^(va|cstore|qris|ewallet):[a-z][a-z0-9_]{1,19}$'),
      add column ip_fee_pct numeric(5,2) not null default 0 check (ip_fee_pct between 0 and 20),
      add column ip_fee_flat integer not null default 0 check (ip_fee_flat between 0 and 100000),
      add column ip_min integer not null default 0 check (ip_min between 0 and 10000000),
      add column ip_fee_checked_at timestamptz;
    update public.topup_pay_methods m set ip_code = v.ic
      from (values
        ('QRIS', 'qris:mpm'),
        ('BCA_VA', 'va:bca'),
        ('BRI_VA', 'va:bri'),
        ('BNI_VA', 'va:bni'),
        ('MANDIRI_VA', 'va:mandiri'),
        ('PERMATA_VA', 'va:permata'),
        ('CIMB_VA', 'va:cimb'),
        ('BSI_VA', 'va:bsi'),
        ('DANAMON_VA', 'va:danamon'),
        ('SHOPEEPAY', 'ewallet:shopeepay'),
        ('DANA', 'ewallet:dana'),
        ('ALFAMART', 'cstore:alfamart'),
        ('INDOMARET', 'cstore:indomaret')
      ) as v(code, ic)
     where m.code = v.code;
  end if;
end $$;

-- DOKU Direct API SNAP (VA langsung di invoice, docs/TOPUP-PEMBAYARAN.md §DOKU SNAP).
-- Kosong = metode tetap lewat DOKU Checkout. Diisi admin dari data DOKU.
alter table public.topup_pay_methods
  add column if not exists doku_snap_channel text,
  add column if not exists doku_snap_psid text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_pay_methods_doku_snap_check') then
    alter table public.topup_pay_methods add constraint topup_pay_methods_doku_snap_check check (
      (doku_snap_channel is null or doku_snap_channel ~ '^VIRTUAL_ACCOUNT_[A-Z0-9_]{2,40}$')
      and (doku_snap_psid is null or doku_snap_psid ~ '^[0-9]{1,8}$'));
  end if;
end $$;

-- Batas bayar per metode (menit). NULL = ikut topup_settings.pay_expiry_min.
-- Batas dari gateway (mis. QRIS iPaymu 5 menit) diterapkan di logic.ts payExpiryMin.
alter table public.topup_pay_methods
  add column if not exists expiry_min integer check (expiry_min is null or expiry_min between 5 and 1440);

alter table public.topup_pay_methods enable row level security;
revoke all on public.topup_pay_methods from anon, authenticated;
grant select, insert, delete on public.topup_pay_methods to authenticated;
grant update (name, kind, sort, mode, duitku_codes, midtrans_code, mt_fee_pct, mt_fee_flat, mt_min, mt_fee_checked_at,
              doku_code, doku_fee_pct, doku_fee_flat, doku_min, doku_fee_checked_at,
              doku_snap_channel, doku_snap_psid,
              ip_code, ip_fee_pct, ip_fee_flat, ip_min, ip_fee_checked_at, expiry_min, updated_at)
  on public.topup_pay_methods to authenticated;
grant all on public.topup_pay_methods to service_role;
drop policy if exists "admin baca topup_pay_methods" on public.topup_pay_methods;
create policy "admin baca topup_pay_methods" on public.topup_pay_methods
  for select to authenticated using (public.is_admin());
drop policy if exists "editor ubah topup_pay_methods" on public.topup_pay_methods;
create policy "editor ubah topup_pay_methods" on public.topup_pay_methods
  for update to authenticated using (public.is_admin_editor()) with check (public.is_admin_editor());
drop policy if exists "editor tambah topup_pay_methods" on public.topup_pay_methods;
create policy "editor tambah topup_pay_methods" on public.topup_pay_methods
  for insert to authenticated with check (public.is_admin_editor());
drop policy if exists "editor hapus topup_pay_methods" on public.topup_pay_methods;
create policy "editor hapus topup_pay_methods" on public.topup_pay_methods
  for delete to authenticated using (public.is_admin_editor());

-- Catat gateway pesanan SEBELUM tagihan dibuat di gateway itu, supaya kabar lunas
-- yang datang sangat cepat tetap dicocokkan ke gateway yang benar. Hanya untuk
-- pesanan unpaid yang belum punya tagihan: satu pesanan = satu tagihan di satu gateway.
create or replace function public.topup_order_set_gateway(p_invoice text, p_gateway text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_gateway not in ('duitku', 'midtrans', 'doku', 'ipaymu') then raise exception 'gateway tidak valid'; end if;
  update public.topup_orders set pay_gateway = p_gateway, updated_at = now()
   where invoice = p_invoice and status = 'unpaid' and pay_ref is null;
  return found;
end;
$$;

-- Batas bayar pesanan mengikuti metode yang dipilih. Dipanggil sebelum tagihan
-- dibuat, hanya bila berbeda dari batas bawaan toko. Dihitung dari created_at,
-- jadi memanggilnya dua kali tidak memperpanjang waktu.
create or replace function public.topup_order_set_expiry(p_invoice text, p_minutes integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_minutes is null or p_minutes not between 5 and 1440 then raise exception 'batas bayar tidak valid'; end if;
  update public.topup_orders set pay_expires_at = created_at + make_interval(mins => p_minutes), updated_at = now()
   where invoice = p_invoice and status = 'unpaid' and pay_ref is null;
  return found;
end;
$$;

-- ─── Katalog besar: Gabung Pack, katalog Sancay, antrean tugas admin ────────
-- Rancangan dan biaya: docs/TOPUP-KATALOG-BESAR.md. Tidak ada cron atau
-- polling baru: tugas berjalan karena INSERT ke topup_admin_jobs (pg_net ke
-- Edge Function topup-jobs), dan tugas besar dipecah menjadi tugas berantai.

-- Tanda isian akun (target/zone wajib atau tidak) dan mode akun. Dua game
-- hanya boleh digabung bila tandanya sama, supaya formulir pembeli tidak berubah.
create or replace function public.topup_fields_sig(p_fields jsonb, p_custom boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_custom, false)::text || '|' || coalesce((
    select string_agg((f->>'name') || ':' || coalesce((f->>'required')::boolean, false)::text, ',' order by f->>'name')
      from jsonb_array_elements(case when jsonb_typeof(p_fields) = 'array' then p_fields else '[]'::jsonb end) f
     where f->>'name' in ('target', 'zone')), '');
$$;

-- Hitung ulang harga jual nominal satu game dengan markup game induknya
-- (rumus sama dengan sellPrice di logic.ts: modal + persen + tetap, dibulatkan
-- ke atas, tidak di bawah modal). Dipanggil saat game masuk atau keluar dari
-- Gabung Pack supaya harga tidak memakai markup lama sampai sinkron berikutnya.
-- price_override admin tidak disentuh.
create or replace function public.topup_reprice(p_slug text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pct numeric; v_flat numeric; v_round integer; n integer;
begin
  select coalesce(r.markup_pct, s.markup_pct, 0), coalesce(r.markup_flat, s.markup_flat, 0), greatest(1, coalesce(s.round_to, 100))
    into v_pct, v_flat, v_round
    from public.topup_games g
    join public.topup_games r on r.slug = coalesce(g.merge_into, g.slug)
    left join public.topup_settings s on s.id = 1
   where g.slug = p_slug;
  if v_round is null then return 0; end if;
  update public.topup_products p
     set price = greatest(p.cost, (ceil((p.cost * (1 + greatest(0, v_pct) / 100) + greatest(0, v_flat)) / v_round) * v_round)::integer)
   where p.game_slug = p_slug and p.cost > 0
     and p.price is distinct from greatest(p.cost, (ceil((p.cost * (1 + greatest(0, v_pct) / 100) + greatest(0, v_flat)) / v_round) * v_round)::integer);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Gabungkan game anggota ke induk. Dipakai antrean (service_role) dan CMS
-- (lewat topup_merge, editor). Anggota yang tidak sah dilewati dengan alasan.
-- Induk boleh masuk Grup Game (varian yang tampil, misalnya Free Fire Indonesia):
-- pack cadangan wilayah yang sama ditempel ke varian itu untuk menambah nominal
-- dan stok cadangan. Anggota tetap wajib di luar grup, supaya satu grup tidak
-- pernah kehilangan varian diam-diam. Gabung Pack otomatis (planFamilies)
-- tetap melewati game dalam grup; penempelan ke grup selalu dipilih admin.
create or replace function public.topup_merge_apply(p_root text, p_members text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.topup_games;
  m public.topup_games;
  v_slug text;
  v_merged text[] := '{}';
  v_skip jsonb := '[]'::jsonb;
begin
  select * into r from public.topup_games where slug = p_root for update;
  if r.slug is null then return jsonb_build_object('ok', false, 'error', 'Game induk tidak ditemukan.'); end if;
  if r.merge_into is not null then return jsonb_build_object('ok', false, 'error', 'Game induk sudah digabung ke game lain.'); end if;
  foreach v_slug in array coalesce(p_members, '{}') loop
    select * into m from public.topup_games where slug = v_slug for update;
    if m.slug is null then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'tidak ditemukan');
    elsif m.slug = r.slug then
      null;
    elsif m.merge_into = r.slug then
      null;
    elsif m.merge_into is not null then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'sudah digabung ke game lain');
    elsif exists (select 1 from public.topup_games x where x.merge_into = m.slug) then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'menjadi induk game lain');
    elsif nullif(btrim(m.group_name), '') is not null then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'masuk Grup Game');
    elsif public.topup_fields_sig(m.fields, m.custom_methods) <> public.topup_fields_sig(r.fields, r.custom_methods) then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'isian akun berbeda');
    else
      update public.topup_games set merge_into = r.slug, from_price = null where slug = m.slug;
      perform public.topup_reprice(m.slug);
      v_merged := v_merged || m.slug;
    end if;
  end loop;
  perform public.topup_dedupe(r.slug);
  return jsonb_build_object('ok', true, 'root', r.slug, 'merged', to_jsonb(v_merged), 'skipped', v_skip);
end;
$$;

-- Pisahkan anggota dari induknya. Slug induk = pisahkan semua anggota. Game
-- yang dipisah kembali ke keadaan aktif atau matinya sendiri (bawaan impor: mati).
create or replace function public.topup_split_apply(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_root text := public.topup_root(p_slug); v_out text[];
begin
  if v_root is null then return jsonb_build_object('ok', false, 'error', 'Game tidak ditemukan.'); end if;
  with u as (
    update public.topup_games set merge_into = null
     where merge_into = v_root and (p_slug = v_root or slug = p_slug)
    returning slug
  ) select coalesce(array_agg(slug order by slug), '{}') into v_out from u;
  perform public.topup_reprice(x) from unnest(v_out) x;
  perform public.topup_dedupe(v_root);
  perform public.topup_dedupe(x) from unnest(v_out) x;
  return jsonb_build_object('ok', true, 'root', v_root, 'split', to_jsonb(v_out));
end;
$$;

-- Menghapus game dari toko tidak boleh meninggalkan keluarga yang rusak
-- (dup_of menunjuk nominal yang ikut terhapus, from_price kosong). Induk yang
-- dihapus: anggotanya dipisah dulu dan dihitung ulang sebagai game mandiri.
-- Anggota yang dihapus: keluarga induknya dihitung ulang sesudahnya.
create or replace function public.topup_games_family_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare x text;
begin
  if tg_when = 'BEFORE' then
    for x in update public.topup_games set merge_into = null where merge_into = old.slug returning slug loop
      perform public.topup_reprice(x);
      perform public.topup_dedupe(x);
    end loop;
    return old;
  end if;
  if old.merge_into is not null and exists (select 1 from public.topup_games where slug = old.merge_into) then
    perform public.topup_dedupe(old.merge_into);
  end if;
  return null;
end;
$$;
drop trigger if exists topup_games_family_delete_before on public.topup_games;
create trigger topup_games_family_delete_before
  before delete on public.topup_games
  for each row execute function public.topup_games_family_delete();
drop trigger if exists topup_games_family_delete_after on public.topup_games;
create trigger topup_games_family_delete_after
  after delete on public.topup_games
  for each row execute function public.topup_games_family_delete();

create or replace function public.topup_merge(p_root text, p_members text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  return public.topup_merge_apply(p_root, p_members);
end;
$$;

create or replace function public.topup_split(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  return public.topup_split_apply(p_slug);
end;
$$;

-- Kategori toko dan peringkat populer dari impor (catalog.ts). Kategori yang
-- sudah diubah admin (tags_locked) tidak ditimpa.
create or replace function public.topup_games_meta_apply(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  update public.topup_games g
     set store_tags = case when g.tags_locked then g.store_tags else coalesce(x.tags, g.store_tags) end,
         popular_rank = x.rank
    from (select e->>'slug' as slug,
                 (select array_agg(t) from jsonb_array_elements_text(e->'store_tags') t
                   where t in ('mobile','pc','konsol','rpg','voucher','aplikasi','lainnya')) as tags,
                 case when (e->>'popular_rank') ~ '^[0-9]{1,3}$' then (e->>'popular_rank')::smallint end as rank
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e) x
   where g.slug = x.slug
     and (g.popular_rank is distinct from x.rank
          or (not g.tags_locked and x.tags is not null and g.store_tags is distinct from x.tags[1:4]));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Daftar game Sancay dari pemindaian katalog (antrean catalog_scan). Hanya
-- ringkasan per game untuk laporan cakupan; nominal tetap di topup_products
-- setelah diimpor. Tidak dibaca pembeli.
create table if not exists public.topup_sancay_catalog (
  slug         text primary key,
  name         text not null,
  category     text,
  publisher    text,
  image        text,
  pack         text,
  locked       boolean not null default false,
  from_price   integer,
  denom_count  integer,
  family_key   text,
  popular_rank smallint,
  store_tags   text[] not null default '{}',
  scan_id      bigint,
  seen_at      timestamptz not null default now()
);
create index if not exists topup_sancay_catalog_family_idx on public.topup_sancay_catalog (family_key);
-- Hasil impor per game: root_id tugas impor terakhir yang mencobanya dan
-- alasannya bila gagal (game itu tidak dicoba lagi di rantai yang sama).
alter table public.topup_sancay_catalog add column if not exists import_root bigint;
alter table public.topup_sancay_catalog add column if not exists import_error text;
alter table public.topup_sancay_catalog enable row level security;
revoke all on public.topup_sancay_catalog from anon, authenticated;
grant select on public.topup_sancay_catalog to authenticated;
grant all on public.topup_sancay_catalog to service_role;
drop policy if exists "admin baca topup_sancay_catalog" on public.topup_sancay_catalog;
create policy "admin baca topup_sancay_catalog" on public.topup_sancay_catalog
  for select to authenticated using (public.is_admin());

create or replace function public.topup_sancay_catalog_upsert(p_rows jsonb, p_scan bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  insert into public.topup_sancay_catalog as c (slug, name, category, publisher, image, pack, locked, from_price,
                                                denom_count, family_key, popular_rank, store_tags, scan_id, seen_at)
  select left(e->>'slug', 100), left(coalesce(e->>'name', e->>'slug'), 120), left(e->>'category', 40),
         left(e->>'publisher', 80), case when e->>'image' ~ '^https://' then left(e->>'image', 500) end,
         case when e->>'pack' ~ '^[0-9]{1,3}$' then e->>'pack' end,
         coalesce((e->>'locked')::boolean, false),
         case when e->>'from_price' ~ '^[0-9]{1,9}$' then (e->>'from_price')::integer end,
         case when e->>'denom_count' ~ '^[0-9]{1,6}$' then (e->>'denom_count')::integer end,
         left(e->>'family_key', 160),
         case when e->>'popular_rank' ~ '^[0-9]{1,3}$' then (e->>'popular_rank')::smallint end,
         coalesce((select array_agg(t) from jsonb_array_elements_text(e->'store_tags') t
                    where t in ('mobile','pc','konsol','rpg','voucher','aplikasi','lainnya')), '{}'),
         p_scan, now()
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
   where e->>'slug' ~ '^[a-z0-9][a-z0-9-]{0,99}$'
  on conflict (slug) do update
     set name = excluded.name, category = excluded.category, publisher = excluded.publisher,
         image = coalesce(excluded.image, c.image), pack = coalesce(excluded.pack, c.pack), locked = excluded.locked,
         from_price = excluded.from_price, denom_count = excluded.denom_count, family_key = excluded.family_key,
         popular_rank = excluded.popular_rank, store_tags = excluded.store_tags,
         scan_id = excluded.scan_id, seen_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Antrean tugas admin katalog. Hanya tugas katalog; uang (refund, saldo),
-- membuka toko, dan menyalakan game tetap di tangan admin lewat CMS.
create table if not exists public.topup_admin_jobs (
  id          bigint generated always as identity primary key,
  type        text not null check (type in ('catalog_scan', 'search', 'preview', 'add_game', 'import', 'sync', 'sync_all', 'auto_merge')),
  params      jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object' and octet_length(params::text) <= 4000),
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'error', 'cancelled')),
  result      jsonb,
  error       text,
  parent_id   bigint references public.topup_admin_jobs (id) on delete set null,
  root_id     bigint,
  attempts    integer not null default 0,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);
create index if not exists topup_admin_jobs_created_idx on public.topup_admin_jobs (created_at desc);
create index if not exists topup_admin_jobs_root_idx on public.topup_admin_jobs (root_id);
create index if not exists topup_admin_jobs_open_idx on public.topup_admin_jobs (status) where status in ('queued', 'running');
alter table public.topup_admin_jobs enable row level security;
revoke all on public.topup_admin_jobs from anon, authenticated;
grant select on public.topup_admin_jobs to authenticated;
grant insert (type, params) on public.topup_admin_jobs to authenticated;
grant all on public.topup_admin_jobs to service_role;
drop policy if exists "admin baca topup_admin_jobs" on public.topup_admin_jobs;
create policy "admin baca topup_admin_jobs" on public.topup_admin_jobs
  for select to authenticated using (public.is_admin());
drop policy if exists "editor tambah topup_admin_jobs" on public.topup_admin_jobs;
create policy "editor tambah topup_admin_jobs" on public.topup_admin_jobs
  for insert to authenticated with check (public.is_admin_editor());

-- Pagar sebelum tugas masuk: pembuat dari JWT, tugas berantai hanya dari
-- service_role, batas per jam, satu tugas besar sekaligus, dan bersih-bersih
-- tugas lama (> 30 hari) saat admin membuat tugas baru (tanpa cron).
create or replace function public.topup_admin_jobs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  new.status := 'queued'; new.result := null; new.error := null; new.attempts := 0;
  new.started_at := null; new.finished_at := null; new.created_at := now();
  if v_uid is not null then
    -- Dari CMS (JWT admin): selalu tugas baru, bukan rantai.
    new.created_by := v_uid; new.parent_id := null;
    if (select count(*) from public.topup_admin_jobs
         where created_by = v_uid and parent_id is null and created_at > now() - interval '1 hour') >= 30 then
      raise exception 'Batas 30 tugas per jam tercapai. Coba lagi nanti.' using errcode = 'P0001';
    end if;
  end if;
  if new.parent_id is null then
    -- Tugas baru dari CMS atau langsung lewat SQL (pemilik): satu tugas besar sekaligus.
    new.root_id := null;
    if new.type in ('catalog_scan', 'import', 'sync_all', 'auto_merge') and exists (
         select 1 from public.topup_admin_jobs
          where type in ('catalog_scan', 'import', 'sync_all', 'auto_merge') and status in ('queued', 'running')
            and created_at > now() - interval '30 minutes') then
      raise exception 'Masih ada tugas katalog besar yang berjalan. Tunggu sampai selesai.' using errcode = 'P0001';
    end if;
    delete from public.topup_admin_jobs where created_at < now() - interval '30 days';
  else
    select coalesce(j.root_id, j.id) into new.root_id from public.topup_admin_jobs j where j.id = new.parent_id;
  end if;
  -- Rem darurat: rantai yang tak berhenti tidak bisa menghabiskan kuota.
  if (select count(*) from public.topup_admin_jobs where created_at > now() - interval '1 hour') >= 600 then
    new.status := 'error';
    new.error := 'Batas 600 tugas per jam tercapai. Lanjutkan dengan tombol Ulangi setelah satu jam.';
    new.finished_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists topup_admin_jobs_guard on public.topup_admin_jobs;
create trigger topup_admin_jobs_guard
  before insert on public.topup_admin_jobs
  for each row execute function public.topup_admin_jobs_guard();

-- Kirim tugas ke Edge Function topup-jobs lewat pg_net. Rahasia diambil dari
-- Vault (topup_jobs_secret), sama dengan secret TOPUP_JOBS_SECRET di Edge
-- Function. Tanpa pg_net atau rahasia, tugas ditandai gagal dengan penjelasan.
create or replace function public.topup_job_dispatch(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_url constant text := 'https://lvfwopnvvqncopvathop.supabase.co/functions/v1/topup-jobs';
begin
  if to_regnamespace('net') is null or to_regnamespace('vault') is null then
    update public.topup_admin_jobs set status = 'error', finished_at = now(),
           error = 'Antrean belum disiapkan: ekstensi pg_net atau Vault tidak tersedia.'
     where id = p_id and status = 'queued';
    return false;
  end if;
  begin
    execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'topup_jobs_secret' limit 1$q$ into v_secret;
  exception when others then v_secret := null;
  end;
  if v_secret is null then
    update public.topup_admin_jobs set status = 'error', finished_at = now(),
           error = 'Antrean belum disiapkan: rahasia topup_jobs_secret belum ada di Vault.'
     where id = p_id and status = 'queued';
    return false;
  end if;
  execute $q$select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 5000)$q$
    using v_url,
          jsonb_build_object('Content-Type', 'application/json', 'x-jobs-secret', v_secret),
          jsonb_build_object('job', p_id);
  return true;
end;
$$;

create or replace function public.topup_admin_jobs_dispatch_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'queued' then perform public.topup_job_dispatch(new.id); end if;
  return null;
end;
$$;
drop trigger if exists topup_admin_jobs_dispatch on public.topup_admin_jobs;
create trigger topup_admin_jobs_dispatch
  after insert on public.topup_admin_jobs
  for each row execute function public.topup_admin_jobs_dispatch_trg();

-- Edge Function mengambil tugas (sekali saja) dan menutupnya.
create or replace function public.topup_job_claim(p_id bigint)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  update public.topup_admin_jobs set status = 'running', started_at = now(), attempts = attempts + 1
   where id = p_id and status = 'queued'
  returning jsonb_build_object('id', id, 'type', type, 'params', params, 'root_id', coalesce(root_id, id),
                               'parent_id', parent_id, 'created_by', created_by);
$$;

create or replace function public.topup_job_finish(p_id bigint, p_ok boolean, p_result jsonb, p_error text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  update public.topup_admin_jobs
     set status = case when p_ok then 'done' else 'error' end,
         result = case when octet_length(coalesce(p_result, 'null'::jsonb)::text) <= 200000 then p_result
                       else jsonb_build_object('truncated', true) end,
         error = left(p_error, 500), finished_at = now()
   where id = p_id and status = 'running'
  returning true;
$$;

-- Tugas berikut dalam satu rantai (dari Edge Function). Rantai berhenti bila
-- tugas induknya dibatalkan admin.
create or replace function public.topup_job_enqueue(p_parent bigint, p_type text, p_params jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_root bigint; v_id bigint;
begin
  select coalesce(j.root_id, j.id) into v_root from public.topup_admin_jobs j where j.id = p_parent;
  if v_root is null or exists (select 1 from public.topup_admin_jobs r where r.id = v_root and r.status = 'cancelled') then
    return null;
  end if;
  insert into public.topup_admin_jobs (type, params, parent_id) values (p_type, coalesce(p_params, '{}'::jsonb), p_parent)
  returning id into v_id;
  return v_id;
end;
$$;

-- Game Sancay berikut yang belum ada di toko untuk rantai impor p_root.
-- Game terkunci di Sancay dan yang sudah dicoba di rantai ini dilewati.
create or replace function public.topup_import_next(p_root bigint, p_limit integer, p_popular_only boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'pack', c.pack, 'name', c.name, 'category', c.category))
                        from (select * from public.topup_sancay_catalog c
                               where not c.locked and c.import_root is distinct from p_root
                                 and (not p_popular_only or c.popular_rank is not null)
                                 and not exists (select 1 from public.topup_games g where g.slug = c.slug)
                               order by c.popular_rank nulls last, c.slug
                               limit least(greatest(p_limit, 1), 25)) c), '[]'::jsonb),
    'left', (select count(*) from public.topup_sancay_catalog c
              where not c.locked and c.import_root is distinct from p_root
                and (not p_popular_only or c.popular_rank is not null)
                and not exists (select 1 from public.topup_games g where g.slug = c.slug)));
$$;

create or replace function public.topup_import_mark(p_slug text, p_root bigint, p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.topup_sancay_catalog set import_root = p_root, import_error = left(p_error, 300) where slug = p_slug;
$$;

-- Bahan rencana Gabung Pack otomatis (catalog.ts planFamilies): semua game
-- dengan jumlah nominal yang masih ada di Sancay.
create or replace function public.topup_family_candidates()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'slug', g.slug, 'name', g.name, 'sancay_pack', g.sancay_pack, 'fields', g.fields,
           'merge_into', g.merge_into, 'group_name', g.group_name, 'active', g.active,
           'product_count', (select count(*) from public.topup_products p where p.game_slug = g.slug and not p.gone))
         order by g.slug), '[]'::jsonb)
    from public.topup_games g;
$$;

-- Ulangi tugas yang gagal, atau yang macet (antre > 2 menit / berjalan > 10 menit).
create or replace function public.topup_job_retry(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare j public.topup_admin_jobs;
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  update public.topup_admin_jobs set status = 'queued', error = null, finished_at = null, started_at = null
   where id = p_id
     and (status = 'error'
          or (status = 'queued' and created_at < now() - interval '2 minutes')
          or (status = 'running' and started_at < now() - interval '10 minutes'))
  returning * into j;
  if j.id is null then return jsonb_build_object('ok', false, 'error', 'Tugas ini tidak perlu diulang.'); end if;
  perform public.topup_job_dispatch(j.id);
  return jsonb_build_object('ok', true, 'id', j.id);
end;
$$;

create or replace function public.topup_job_cancel(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  -- Membatalkan tugas induk juga menghentikan rantainya: tugas berikut
  -- memeriksa induknya sebelum berjalan (topup-jobs).
  -- Induk selalu ditandai batal (walau langkah pertamanya sudah selesai),
  -- karena topup_job_enqueue memeriksa status induk sebelum menambah langkah.
  update public.topup_admin_jobs set status = 'cancelled', finished_at = coalesce(finished_at, now())
   where (id = p_id and ((parent_id is null and status <> 'cancelled') or status in ('queued', 'running', 'error')))
      or (root_id = p_id and status in ('queued', 'running', 'error'));
  return found;
end;
$$;

-- ─── CMS katalog besar (dibaca sesuai permintaan, per halaman) ──────────────

-- Daftar game untuk CMS dengan saringan dan halaman di server (katalog ribuan
-- game tidak dimuat sekaligus). Maks. 100 baris per halaman.
create or replace function public.topup_admin_games(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p->>'q', '')), '');
  v_tag text := nullif(p->>'tag', '');
  v_status text := coalesce(nullif(p->>'status', ''), 'all');
  v_per integer := least(100, greatest(1, coalesce(case when p->>'per' ~ '^[0-9]{1,3}$' then (p->>'per')::integer end, 50)));
  v_page integer := greatest(1, coalesce(case when p->>'page' ~ '^[0-9]{1,5}$' then (p->>'page')::integer end, 1));
  v_sort text := coalesce(nullif(p->>'sort', ''), 'popular');
  v_pop boolean := coalesce((p->>'popular')::boolean, false);
  v_total integer;
  v_rows jsonb;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  with base as (
    select g.*,
           (select jsonb_build_object(
                     'products', count(*),
                     'sold', count(*) filter (where pr.active and pr.dup_of is null and not pr.gone),
                     'dup', count(*) filter (where pr.dup_of is not null),
                     'review', count(*) filter (where pr.active and not pr.gone and pr.match_ok is false and pr.match_override is null),
                     'out', count(*) filter (where pr.active and not pr.gone and pr.dup_of is null and not pr.in_stock),
                     'gone', count(*) filter (where pr.gone))
              from public.topup_products pr where pr.game_slug = g.slug) as stat,
           (select count(*) from public.topup_games m where m.merge_into = g.slug) as members
      from public.topup_games g
     where (v_q is null or g.name ilike '%' || v_q || '%' or g.slug ilike '%' || v_q || '%')
       and (v_tag is null or v_tag = any (g.store_tags))
       and (not v_pop or g.popular or g.popular_rank is not null)
  ), f as (
    select * from base b
     where case v_status
             when 'active' then b.active and b.merge_into is null
             when 'inactive' then not b.active and b.merge_into is null
             when 'merged' then b.merge_into is not null
             when 'roots' then b.members > 0
             when 'review' then (b.stat->>'review')::integer > 0
             when 'nostock' then (b.stat->>'sold')::integer > 0 and (b.stat->>'out')::integer >= (b.stat->>'sold')::integer
             when 'empty' then (b.stat->>'sold')::integer = 0
             else true end
  )
  , o as (
    select f.*,
           case v_sort when 'new' then -extract(epoch from f.created_at)
                       when 'products' then -(f.stat->>'products')::numeric
                       when 'name' then 0
                       else (case when f.active and f.merge_into is null then 0 else 1 end) end as o1,
           case when v_sort = 'popular' then coalesce(f.popular_rank, 999) else 0 end as o2,
           lower(f.name) as o3
      from f
  ), pg as (
    select * from o order by o1, o2, o3, slug limit v_per offset (v_page - 1) * v_per
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(jsonb_build_object(
                    'slug', x.slug, 'name', x.name, 'category', x.category, 'publisher', x.publisher, 'image', x.image,
                    'pack', x.sancay_pack, 'active', x.active, 'popular', x.popular, 'popular_rank', x.popular_rank,
                    'store_tags', to_jsonb(x.store_tags), 'tags_locked', x.tags_locked,
                    'merge_into', x.merge_into, 'members', x.members,
                    'group_name', x.group_name, 'variant_label', x.variant_label,
                    'from_price', x.from_price, 'markup_pct', x.markup_pct, 'markup_flat', x.markup_flat,
                    'nickname_code', x.nickname_code, 'note', x.note, 'sort', x.sort, 'fields', x.fields,
                    'synced_at', x.synced_at, 'created_at', x.created_at, 'stat', x.stat)
                    order by x.o1, x.o2, x.o3, x.slug) from pg x), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'page', v_page, 'per', v_per, 'rows', v_rows);
end;
$$;

-- Perbandingan satu keluarga Gabung Pack: anggota dan semua nominalnya
-- (kunci, modal, stok, mana yang dijual). Dibuka admin satu per satu.
create or replace function public.topup_admin_family(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_root text := public.topup_root(p_slug);
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  if v_root is null then return null; end if;
  return jsonb_build_object(
    'root', v_root,
    'games', coalesce((
      select jsonb_agg(jsonb_build_object('slug', g.slug, 'name', g.name, 'pack', g.sancay_pack, 'active', g.active,
                                          'root', g.slug = v_root, 'fields', g.fields, 'synced_at', g.synced_at)
                       order by g.slug = v_root desc, g.slug)
        from public.topup_games g where g.slug = v_root or g.merge_into = v_root), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'game_slug', p.game_slug, 'name', p.name, 'denom_label', p.denom_label,
               'cost', p.cost, 'price', p.price, 'price_override', p.price_override,
               'in_stock', p.in_stock, 'active', p.active, 'gone', p.gone, 'dup_of', p.dup_of,
               'match_key', p.match_key, 'match_ok', p.match_ok, 'match_override', p.match_override, 'sort', p.sort)
             order by coalesce(p.match_override, p.match_key, lower(coalesce(p.denom_label, p.name))), p.in_stock desc, p.cost, p.id)
        from public.topup_products p
       where p.game_slug in (select g.slug from public.topup_games g where g.slug = v_root or g.merge_into = v_root)), '[]'::jsonb));
end;
$$;

-- Cari satu nominal di semua pack yang tersimpan, termasuk game yang disembunyikan
-- (Order Manual, docs/TOPUP.md §3k). p.games = grup potongan nama game, p.num =
-- jumlah, p.words = potongan nama nominal. Satu game yang cocok membawa seluruh
-- keluarga Gabung Pack-nya. Saran gabungan selalu dari satu keluarga dan satu
-- satuan, jadi region dan isian akunnya sama. Hanya pemenang dedupe yang tampil.
-- Tanpa nominal: hanya daftar game per pack beserta jumlah nominalnya (n). Isi satu
-- game diambil dengan p.slug (maks. 300 nominal termurah, total = jumlah semuanya).
create or replace function public.topup_admin_deep_search(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_num bigint := case when p->>'num' ~ '^[0-9]{1,9}$' then (p->>'num')::bigint end;
  v_words text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(p->'words') x), '{}');
  v_slug text := nullif(p->>'slug', '');
  v_roots text[];
  v_games jsonb;
  v_total integer;
  v_out jsonb;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  if v_slug is null and coalesce(jsonb_array_length(p->'games'), 0) = 0 then
    raise exception 'isi nama game';
  end if;
  select array_agg(distinct r.slug) into v_roots
    from public.topup_games g
    join public.topup_games r on r.slug = coalesce(g.merge_into, g.slug)
   cross join lateral (select ' ' || regexp_replace(lower(concat_ws(' ', g.name, r.group_name, r.variant_label)), '[^a-z0-9]+', ' ', 'g') || ' ' as t) n
   where coalesce(r.category, '') not in ('Game Keys', 'Software') and r.sancay_pack is distinct from '10'
     and (v_slug is null or g.slug = v_slug)
     and not exists (select 1 from jsonb_array_elements(case when v_slug is null then p->'games' else '[]'::jsonb end) grp
                      where not exists (select 1 from jsonb_array_elements_text(grp) a where strpos(n.t, a) > 0));
  select count(*), coalesce(jsonb_agg(jsonb_build_object('slug', g.slug, 'name', g.name, 'pack', g.sancay_pack,
                                                        'root', coalesce(g.merge_into, g.slug), 'synced_at', g.synced_at) order by g.slug), '[]'::jsonb)
    into v_total, v_games
    from public.topup_games g where coalesce(g.merge_into, g.slug) = any (v_roots);
  if v_total > 300 then
    return jsonb_build_object('too_many', v_total, 'games', '[]'::jsonb, 'exact', '[]'::jsonb, 'near', '[]'::jsonb, 'combos', '[]'::jsonb);
  end if;

  if v_slug is null and v_num is null and v_words = '{}' then
    select coalesce(jsonb_agg(jsonb_build_object('slug', g.slug, 'name', g.name, 'pack', g.sancay_pack, 'root', r.slug,
             'synced_at', g.synced_at, 'root_active', r.active, 'variant', r.variant_label,
             'n', c.n, 'n_stock', c.n_stock, 'min_cost', c.min_cost) order by g.slug), '[]'::jsonb)
      into v_games
      from public.topup_games g
      join public.topup_games r on r.slug = coalesce(g.merge_into, g.slug)
     cross join lateral (select count(*) as n, count(*) filter (where p1.in_stock) as n_stock,
                                min(p1.cost) filter (where p1.in_stock) as min_cost
                           from public.topup_products p1
                          where p1.game_slug = g.slug and p1.active and not p1.gone and p1.dup_of is null) c
     where r.slug = any (v_roots);
    return jsonb_build_object('games', v_games, 'exact', '[]'::jsonb, 'near', '[]'::jsonb, 'combos', '[]'::jsonb);
  end if;

  with b as materialized (
    select p1.id, p1.in_stock, p1.cost, r.active, r.slug as root, k.m[1] as unit, k.m[2]::bigint as amount, l.t,
           jsonb_build_object(
             'id', p1.id, 'name', p1.name, 'denom_label', p1.denom_label, 'cost', p1.cost, 'price', p1.price,
             'price_override', p1.price_override, 'in_stock', p1.in_stock, 'unit', k.m[1], 'amount', k.m[2]::bigint,
             'yakin', k.m is not null or v_num is null, 'game_slug', g.slug, 'game_name', g.name, 'pack', g.sancay_pack,
             'synced_at', p1.synced_at, 'root', r.slug, 'root_name', r.name, 'variant', r.variant_label,
             'root_active', r.active, 'note', r.note, 'fields', r.fields) as j
      from public.topup_games g
      join public.topup_games r on r.slug = coalesce(g.merge_into, g.slug)
      join public.topup_products p1 on p1.game_slug = g.slug
     cross join lateral (select regexp_match(coalesce(p1.match_override, case when p1.match_ok then p1.match_key end),
                                             '^([a-z][a-z0-9 .''-]*):([0-9]{1,9})$') as m) k
     cross join lateral (select ' ' || regexp_replace(regexp_replace(lower(concat_ws(' ', nullif(p1.denom_label, ''), p1.name, k.m[1])),
                                             '([0-9])[.,](?=[0-9]{3}([^0-9]|$))', '\1', 'g'), '[^a-z0-9]+', ' ', 'g') || ' ' as t) l
     where r.slug = any (v_roots) and (v_slug is null or g.slug = v_slug)
       and p1.active and not p1.gone and p1.dup_of is null
       and not exists (select 1 from unnest(v_words) w where strpos(l.t, w) = 0)
  ), ex as (
    -- Nama yang tidak terbaca pasti tetap ditampilkan bila memuat angkanya, dengan yakin = false.
    select * from b where v_num is null or amount = v_num or (amount is null and strpos(t, ' ' || v_num || ' ') > 0)
     order by in_stock desc, (amount is null and v_num is not null), cost, id
     limit case when v_slug is null then 60 else 300 end
  ), dekat as (
    select distinct on (root, unit, amount > v_num) * from b
     where in_stock and amount <> v_num and amount between v_num / 3 and v_num * 3
     order by root, unit, amount > v_num, abs(amount - v_num), cost
  ), dekat12 as (
    select * from dekat order by active desc, abs(amount - v_num), cost, id limit 12
  ), gab as (
    select distinct on (x.root, x.unit) x.active, x.cost + y.cost as cost, jsonb_build_array(x.j, y.j) as j
      from b x join b y on y.root = x.root and y.unit = x.unit and y.amount = v_num - x.amount and y.amount <= x.amount
     where x.in_stock and y.in_stock and x.amount > 0 and y.amount > 0
       and not exists (select 1 from b e where e.root = x.root and e.unit = x.unit and e.amount = v_num and e.in_stock)
     order by x.root, x.unit, x.cost + y.cost, x.id
  ), gab10 as (
    select * from gab order by active desc, cost limit 10
  )
  select jsonb_build_object(
    'total', (select count(*) from b),
    'exact', coalesce((select jsonb_agg(j order by in_stock desc, (amount is null and v_num is not null), cost, id) from ex), '[]'::jsonb),
    'near', coalesce((select jsonb_agg(j order by active desc, abs(amount - v_num), cost, id) from dekat12), '[]'::jsonb),
    'combos', coalesce((select jsonb_agg(j order by active desc, cost) from gab10), '[]'::jsonb))
    into v_out;
  return v_out || jsonb_build_object('games', v_games);
end;
$$;

-- Ringkasan cakupan katalog untuk CMS: isi toko, isi Sancay (hasil pemindaian
-- terakhir), game populer, dan game Sancay yang belum diimpor.
create or replace function public.topup_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_scan bigint := (select max(scan_id) from public.topup_sancay_catalog);
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  return jsonb_build_object(
    'store', (select jsonb_build_object(
                'games', count(*),
                'active', count(*) filter (where g.active and g.merge_into is null),
                'merged', count(*) filter (where g.merge_into is not null),
                'roots', count(*) filter (where exists (select 1 from public.topup_games m where m.merge_into = g.slug)))
                from public.topup_games g),
    'products', (select jsonb_build_object(
                   'total', count(*),
                   'sold', count(*) filter (where p.active and p.dup_of is null and not p.gone),
                   'dup', count(*) filter (where p.dup_of is not null),
                   'review', count(*) filter (where p.active and not p.gone and p.match_ok is false and p.match_override is null),
                   'out', count(*) filter (where p.active and not p.gone and not p.in_stock),
                   'gone', count(*) filter (where p.gone))
                   from public.topup_products p),
    'sancay', (select jsonb_build_object(
                 'games', count(*),
                 'last_scan', v_scan,
                 'seen_last_scan', count(*) filter (where c.scan_id = v_scan),
                 'scanned_at', max(c.seen_at),
                 'locked', count(*) filter (where c.locked),
                 'imported', count(*) filter (where exists (select 1 from public.topup_games g where g.slug = c.slug)),
                 'failed', count(*) filter (where c.import_error is not null
                                              and not exists (select 1 from public.topup_games g where g.slug = c.slug)),
                 'families', count(distinct c.family_key))
                 from public.topup_sancay_catalog c),
    'popular', coalesce((
      select jsonb_agg(jsonb_build_object('rank', r.rank, 'name', r.name, 'sancay', r.sancay, 'imported', r.imported, 'active', r.active)
                       order by r.rank)
        from (select coalesce(c.popular_rank, g.popular_rank) as rank,
                     min(coalesce(g.name, c.name)) as name,
                     count(distinct c.slug) as sancay,
                     count(distinct g.slug) as imported,
                     count(distinct g.slug) filter (where g.active or exists (
                       select 1 from public.topup_games r2 where r2.slug = g.merge_into and r2.active)) as active
                from public.topup_sancay_catalog c
                full join public.topup_games g on g.slug = c.slug
               where coalesce(c.popular_rank, g.popular_rank) is not null
               group by 1) r), '[]'::jsonb),
    'not_imported', coalesce((
      select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'pack', c.pack, 'locked', c.locked,
                                          'category', c.category, 'popular_rank', c.popular_rank, 'denom_count', c.denom_count,
                                          'import_error', c.import_error)
                       order by c.popular_rank nulls last, c.name)
        from (select * from public.topup_sancay_catalog c
               where not exists (select 1 from public.topup_games g where g.slug = c.slug)
               order by c.popular_rank nulls last, c.name limit 50) c), '[]'::jsonb));
end;
$$;

revoke execute on function public.topup_merge(text, text[]) from public, anon;
grant execute on function public.topup_merge(text, text[]) to authenticated, service_role;
revoke execute on function public.topup_split(text) from public, anon;
grant execute on function public.topup_split(text) to authenticated, service_role;
revoke execute on function public.topup_job_retry(bigint) from public, anon;
grant execute on function public.topup_job_retry(bigint) to authenticated;
revoke execute on function public.topup_job_cancel(bigint) from public, anon;
grant execute on function public.topup_job_cancel(bigint) to authenticated;
revoke execute on function public.topup_admin_games(jsonb) from public, anon;
grant execute on function public.topup_admin_games(jsonb) to authenticated;
revoke execute on function public.topup_admin_family(text) from public, anon;
grant execute on function public.topup_admin_family(text) to authenticated;
revoke execute on function public.topup_admin_deep_search(jsonb) from public, anon;
grant execute on function public.topup_admin_deep_search(jsonb) to authenticated;
revoke execute on function public.topup_admin_overview() from public, anon;
grant execute on function public.topup_admin_overview() to authenticated;
revoke execute on function public.topup_root(text) from public, anon;
grant execute on function public.topup_root(text) to authenticated, service_role;


-- ─── Hak eksekusi fungsi ────────────────────────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array[
    'public.topup_log(text, text, jsonb)',
    'public.topup_order_create(jsonb)',
    'public.topup_release_voucher(public.topup_orders)',
    'public.topup_flash_pick(integer)',
    'public.topup_price_now(integer)',
    'public.topup_order_set_payment(text, integer, integer, text, text, text, text, text)',
    'public.topup_order_set_gateway(text, text)',
    'public.topup_order_set_expiry(text, integer)',
    'public.topup_order_cancel(text, text, text, text)',
    'public.topup_order_mark_paid(text, integer, text)',
    'public.topup_order_claim_dispatch(text)',
    'public.topup_order_reset_dispatch(text)',
    'public.topup_order_claim_check(text)',
    'public.topup_order_apply(text, text, text, text, text, text, text, integer)',
    'public.topup_order_claim_notify(text)',
    'public.topup_order_create_manual(jsonb)',
    'public.topup_order_cancel_manual(text, timestamptz, uuid)',
    'public.topup_order_refund(text, text, uuid)',
    'public.topup_order_refund_credit(text, uuid, text)',
    'public.topup_order_choose_transfer(text)',
    'public.topup_credit_balance(text)',
    'public.topup_vault_balance_set(bigint)',
    'public.topup_credit_lock(text)',
    'public.topup_credit_return(public.topup_orders, text)',
    'public.topup_credit_append_only()',
    'public.topup_expire_unpaid()',
    'public.topup_sync_apply(jsonb, jsonb)',
    'public.topup_price_apply(jsonb)',
    'public.topup_dedupe(text)',
    'public.topup_products_dedupe_trg()',
    'public.topup_refresh_price(text)',
    'public.topup_reprice(text)',
    'public.topup_games_family_delete()',
    'public.topup_fields_sig(jsonb, boolean)',
    'public.topup_merge_apply(text, text[])',
    'public.topup_split_apply(text)',
    'public.topup_games_meta_apply(jsonb)',
    'public.topup_sancay_catalog_upsert(jsonb, bigint)',
    'public.topup_admin_jobs_guard()',
    'public.topup_job_dispatch(bigint)',
    'public.topup_admin_jobs_dispatch_trg()',
    'public.topup_job_claim(bigint)',
    'public.topup_job_finish(bigint, boolean, jsonb, text)',
    'public.topup_job_enqueue(bigint, text, jsonb)',
    'public.topup_import_next(bigint, integer, boolean)',
    'public.topup_import_mark(text, bigint, text)',
    'public.topup_family_candidates()'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Tandai nominal kembar yang sudah ada (idempoten: hanya baris yang berubah ditulis).
select public.topup_dedupe(slug) from public.topup_games;

revoke execute on function public.topup_catalog() from public;
revoke execute on function public.topup_game(text) from public;
grant execute on function public.topup_catalog() to anon, authenticated, service_role;
grant execute on function public.topup_game(text) to anon, authenticated, service_role;
revoke execute on function public.topup_my_orders() from public, anon;
grant execute on function public.topup_my_orders() to authenticated;
revoke execute on function public.topup_my_credit() from public, anon;
grant execute on function public.topup_my_credit() to authenticated;
revoke execute on function public.topup_my_account() from public, anon;
grant execute on function public.topup_my_account() to authenticated;
revoke execute on function public.topup_report(date, date) from public, anon;
grant execute on function public.topup_report(date, date) to authenticated;
revoke execute on function public.topup_voucher_stats() from public, anon;
grant execute on function public.topup_voucher_stats() to authenticated;

-- ─── Jadwal harian (bila pg_cron ada): kedaluwarsakan unpaid + bersihkan audit ─

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $sql$select cron.schedule('topup-expire-daily', '41 18 * * *', 'select public.topup_expire_unpaid()')$sql$;
  end if;
end $$;
