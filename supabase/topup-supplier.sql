-- ════════════════════════════════════════════════════════════════════════════
--  Supplier luar Sancay, kalibrasi saldo, dan dana marketplace.
--  Acuan: docs/TOPUP.md §3m. Proyek CMS, dipasang setelah supabase/topup.sql.
--
--  • topup_suppliers       : saldo koin tiap supplier dan nilai rupiahnya
--  • topup_supplier_ledger : buku saldo, hanya bisa ditambah
--  • topup_outside_orders  : pesanan yang dipenuhi lewat supplier luar
--  • topup_payouts, topup_funds : dana marketplace sampai cair
--
--  Sancay (kolom auto) memakai buku yang sama, 1 saldo = Rp1. Pesanannya dicatat
--  trigger topup_orders dan tidak pernah menghalangi pesanan. Laba pesanan Sancay
--  tetap dari topup_orders, jadi buku ini hanya untuk saldo dan biaya top up.
--
--  Supplier bayar langsung (kolom direct, contoh Mobapay) tidak punya saldo dan tidak
--  memakai buku: modal pesanan = rupiah yang dibayar, disimpan di kolom coins.
--
--  Modal supplier lain memakai rata-rata bergerak: value / coins saat pesanan dicatat. Tulis
--  hanya lewat RPC yang memeriksa is_owner(); browser tidak punya hak tulis. Satu pengecualian:
--  topup_outside_bot, hanya untuk service_role (bot Eragim di VPS).
--  Aditif dan idempoten. Rollback: supabase/topup-supplier-rollback.sql.
--  Tes: supabase/tests/topup-supplier.test.sql.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Buku saldo supplier ────────────────────────────────────────────────────

create table if not exists public.topup_suppliers (
  id         integer generated always as identity primary key,
  name       text not null check (char_length(btrim(name)) between 2 and 40),
  unit       text not null check (char_length(btrim(unit)) between 1 and 12),
  active     boolean not null default true,
  coins      numeric(16,2) not null default 0 check (coins >= 0),
  value      bigint not null default 0 check (value >= 0),  -- rupiah yang masih tertanam di saldo
  checked_at timestamptz,                                    -- terakhir dicocokkan dengan saldo asli
  created_at timestamptz not null default now()
);
create unique index if not exists topup_suppliers_name_idx on public.topup_suppliers (lower(btrim(name)));

--   topup        +koin +rupiah yang dibayar     order         -koin -modal rata-rata
--   order_return kebalikan order                bonus         +koin Rp0
--   correction   selisih kalibrasi              check         saldo cocok (0, 0)
--   void         kebalikan catatan salah ketik
create table if not exists public.topup_supplier_ledger (
  id          bigint generated always as identity primary key,
  supplier_id integer not null references public.topup_suppliers (id) on delete restrict,
  kind        text not null check (kind in ('topup', 'order', 'order_return', 'bonus', 'correction', 'check', 'void')),
  coins       numeric(16,2) not null,
  value       bigint not null,
  reason      text check (reason in ('review', 'promo', 'cashback', 'lainnya')),
  note        text check (char_length(note) <= 300),
  order_id    bigint,
  reverses    bigint references public.topup_supplier_ledger (id),
  request_id  uuid not null,
  occurred_at timestamptz not null default now(),
  actor       uuid,
  created_at  timestamptz not null default now()
);
create unique index if not exists topup_supplier_ledger_request_idx on public.topup_supplier_ledger (request_id);
create unique index if not exists topup_supplier_ledger_reverses_idx on public.topup_supplier_ledger (reverses) where reverses is not null;
create index if not exists topup_supplier_ledger_supplier_idx on public.topup_supplier_ledger (supplier_id, id desc);
create index if not exists topup_supplier_ledger_loss_idx on public.topup_supplier_ledger (occurred_at) where kind = 'correction';

-- Sancay: saldo tercatat boleh minus (top up lupa dicatat), supplier lain tidak.
alter table public.topup_suppliers add column if not exists auto boolean not null default false;
alter table public.topup_suppliers add column if not exists direct boolean not null default false;
create unique index if not exists topup_suppliers_auto_idx on public.topup_suppliers (auto) where auto;
alter table public.topup_supplier_ledger add column if not exists invoice text references public.topup_orders (invoice);
create index if not exists topup_supplier_ledger_invoice_idx on public.topup_supplier_ledger (invoice) where invoice is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_suppliers_saldo_check') then
    alter table public.topup_suppliers
      add constraint topup_suppliers_saldo_check check (auto or (coins >= 0 and value >= 0)),
      drop constraint topup_suppliers_coins_check, drop constraint topup_suppliers_value_check;
  end if;
end $$;

create or replace function public.topup_supplier_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'buku supplier hanya bisa ditambah';
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'topup_supplier_append_only'
                   and tgrelid = 'public.topup_supplier_ledger'::regclass) then
    create trigger topup_supplier_append_only before update or delete on public.topup_supplier_ledger
      for each row execute function public.topup_supplier_append_only();
  end if;
end $$;

-- Satu-satunya penulis buku dan saldo. Hanya dipanggil fungsi di berkas ini.
create or replace function public.topup_supplier_post(p_supplier integer, p_kind text, p_coins numeric, p_value bigint, p jsonb)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  update public.topup_suppliers set coins = coins + p_coins, value = value + p_value where id = p_supplier;
  if not found then raise exception 'supplier tidak ditemukan'; end if;
  insert into public.topup_supplier_ledger (supplier_id, kind, coins, value, reason, note, order_id, invoice, reverses, request_id, occurred_at, actor)
  values (p_supplier, p_kind, p_coins, p_value, p->>'reason', nullif(left(btrim(p->>'note'), 300), ''),
          (p->>'order_id')::bigint, p->>'invoice', (p->>'reverses')::bigint, (p->>'request_id')::uuid,
          coalesce((p->>'occurred_at')::timestamptz, now()), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Nilai rupiah yang ikut keluar bersama koin. Saldo habis membawa seluruh sisa nilai.
create or replace function public.topup_supplier_value_out(s public.topup_suppliers, p_coins numeric)
returns bigint language sql immutable set search_path = '' as $$
  select case when s.auto then round(p_coins)::bigint
              when p_coins >= s.coins then s.value
              else least(s.value, round(s.value * p_coins / s.coins)::bigint) end;
$$;

create or replace function public.topup_supplier_guard()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'khusus owner' using errcode = '42501'; end if;
end;
$$;

-- Pemeriksaan bersama untuk catatan baru: kunci formulir dan waktu kejadian. Null = lolos.
create or replace function public.topup_supplier_input_error(p jsonb)
returns text language plpgsql stable set search_path = '' as $$
declare v_at timestamptz := (p->>'occurred_at')::timestamptz;
begin
  if (p->>'request_id') is null then return 'Kunci formulir tidak ada. Muat ulang halaman.'; end if;
  if v_at > now() + interval '10 minutes' then return 'Waktunya belum terjadi. Periksa tanggal dan jamnya.'; end if;
  if v_at < timestamptz '2020-01-01' then return 'Tanggalnya terlalu lama. Periksa lagi.'; end if;
  return null;
end;
$$;

-- p_unit NULL = supplier bayar langsung, tanpa saldo. Jenisnya terkunci setelah ada catatan.
create or replace function public.topup_supplier_save(p_id integer, p_name text, p_unit text, p_active boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id integer; n text := btrim(coalesce(p_name, '')); u text := btrim(coalesce(p_unit, 'Rp')); v_direct boolean := p_unit is null;
begin
  perform public.topup_supplier_guard();
  if char_length(n) not between 2 and 40 then return jsonb_build_object('ok', false, 'error', 'Isi nama supplier, 2 sampai 40 huruf.'); end if;
  if char_length(u) not between 1 and 12 then return jsonb_build_object('ok', false, 'error', 'Isi nama saldo, misalnya RC, paling banyak 12 huruf.'); end if;
  if p_id is null then
    insert into public.topup_suppliers (name, unit, active, direct) values (n, u, coalesce(p_active, true), v_direct) returning id into v_id;
  else
    perform 1 from public.topup_suppliers where id = p_id for update;
    if exists (select 1 from public.topup_suppliers where id = p_id and not auto and direct <> v_direct)
       and (exists (select 1 from public.topup_supplier_ledger where supplier_id = p_id) or exists (select 1 from public.topup_outside_orders where supplier_id = p_id)) then
      return jsonb_build_object('ok', false, 'error', 'Cara bayar tidak bisa diubah karena supplier ini sudah punya catatan. Tambahkan supplier baru.');
    end if;
    update public.topup_suppliers set name = n, unit = u, active = coalesce(p_active, true), direct = v_direct where id = p_id and not auto returning id into v_id;
    if v_id is null then return jsonb_build_object('ok', false, 'error', 'Supplier tidak ditemukan. Muat ulang halaman.'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'Supplier dengan nama itu sudah ada.');
end;
$$;

create or replace function public.topup_supplier_topup(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.topup_suppliers; v_id bigint; e text; v_coins numeric := round((p->>'coins')::numeric, 2); v_paid bigint := (p->>'paid')::bigint;
begin
  perform public.topup_supplier_guard();
  e := public.topup_supplier_input_error(p);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into s from public.topup_suppliers where id = (p->>'supplier_id')::integer for update;
  if s.id is null or not s.active then return jsonb_build_object('ok', false, 'error', 'Supplier tidak aktif. Muat ulang halaman.'); end if;
  if s.direct then return jsonb_build_object('ok', false, 'error', 'Supplier ini dibayar langsung, jadi tidak punya saldo.'); end if;
  select id into v_id from public.topup_supplier_ledger where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if v_paid is null or v_paid not between 0 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi rupiah yang dibayar.'); end if;
  if v_coins is null or v_coins not between 0.01 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi saldo yang masuk, lebih dari 0.'); end if;
  v_id := public.topup_supplier_post(s.id, 'topup', v_coins, v_paid, p - 'reason' - 'order_id' - 'invoice' - 'reverses');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.topup_supplier_bonus(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.topup_suppliers; v_id bigint; e text; v_coins numeric := round((p->>'coins')::numeric, 2);
begin
  perform public.topup_supplier_guard();
  e := public.topup_supplier_input_error(p);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into s from public.topup_suppliers where id = (p->>'supplier_id')::integer for update;
  if s.id is null or not s.active then return jsonb_build_object('ok', false, 'error', 'Supplier tidak aktif. Muat ulang halaman.'); end if;
  if s.direct then return jsonb_build_object('ok', false, 'error', 'Supplier ini dibayar langsung, jadi tidak punya saldo.'); end if;
  select id into v_id from public.topup_supplier_ledger where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if v_coins is null or v_coins not between 0.01 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi jumlah bonus, lebih dari 0.'); end if;
  if coalesce(p->>'reason', '') not in ('review', 'promo', 'cashback', 'lainnya') then
    return jsonb_build_object('ok', false, 'error', 'Pilih alasan bonus.');
  end if;
  if (p->>'order_id') is not null and not exists (
    select 1 from public.topup_outside_orders where id = (p->>'order_id')::bigint and supplier_id = s.id) then
    return jsonb_build_object('ok', false, 'error', 'Pesanan asal bonus tidak ditemukan di supplier ini.');
  end if;
  v_id := public.topup_supplier_post(s.id, 'bonus', v_coins, 0, p - 'invoice' - 'reverses');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- Kalibrasi: actual = saldo asli di supplier, expect = saldo yang tampil di layar owner.
create or replace function public.topup_supplier_calibrate(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.topup_suppliers; v_id bigint; e text; v_diff numeric;
  v_actual numeric := round((p->>'actual')::numeric, 2);
  v_action text := coalesce(p->>'action', '');
begin
  perform public.topup_supplier_guard();
  p := p - 'occurred_at' - 'order_id' - 'invoice' - 'reverses';
  e := public.topup_supplier_input_error(p);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into s from public.topup_suppliers where id = (p->>'supplier_id')::integer for update;
  if s.id is null or not s.active then return jsonb_build_object('ok', false, 'error', 'Supplier tidak aktif. Muat ulang halaman.'); end if;
  if s.direct then return jsonb_build_object('ok', false, 'error', 'Supplier ini dibayar langsung, jadi tidak punya saldo.'); end if;
  select id into v_id from public.topup_supplier_ledger where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if v_actual is null or v_actual not between 0 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi saldo asli di supplier.'); end if;
  if (p->>'expect')::numeric is distinct from s.coins then
    return jsonb_build_object('ok', false, 'stale', true, 'error', 'Saldo tercatat baru saja berubah. Periksa selisihnya lagi.');
  end if;
  v_diff := v_actual - s.coins;
  if v_action = 'check' then
    if v_diff <> 0 then return jsonb_build_object('ok', false, 'error', 'Saldo belum cocok. Pilih penyebab selisihnya.'); end if;
    v_id := public.topup_supplier_post(s.id, 'check', 0, 0, p - 'reason');
  elsif v_action = 'bonus' then
    if v_diff <= 0 then return jsonb_build_object('ok', false, 'error', 'Bonus hanya untuk saldo asli yang lebih besar dari catatan.'); end if;
    if coalesce(p->>'reason', '') not in ('review', 'promo', 'cashback', 'lainnya') then
      return jsonb_build_object('ok', false, 'error', 'Pilih alasan bonus.');
    end if;
    v_id := public.topup_supplier_post(s.id, 'bonus', v_diff, 0, p);
  elsif v_action = 'correction' then
    if v_diff = 0 then return jsonb_build_object('ok', false, 'error', 'Saldo sudah cocok, tidak perlu koreksi.'); end if;
    v_id := public.topup_supplier_post(s.id, 'correction', v_diff,
      case when v_diff < 0 then -public.topup_supplier_value_out(s, -v_diff) else 0 end, p - 'reason');
  else
    return jsonb_build_object('ok', false, 'error', 'Pilih penyebab selisihnya.');
  end if;
  update public.topup_suppliers set checked_at = now() where id = s.id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- Salah ketik: hanya catatan terakhir yang masih berlaku. Pesanan yang sudah
-- dibatalkan dengan koin kembali tidak menghalangi, karena pengaruhnya nol.
create or replace function public.topup_supplier_void(p_ledger bigint, p_request uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.topup_supplier_ledger; v_last bigint; v_id bigint;
begin
  perform public.topup_supplier_guard();
  if p_request is null then return jsonb_build_object('ok', false, 'error', 'Kunci formulir tidak ada. Muat ulang halaman.'); end if;
  select * into l from public.topup_supplier_ledger where id = p_ledger;
  if l.id is null then return jsonb_build_object('ok', false, 'error', 'Catatan tidak ditemukan.'); end if;
  perform 1 from public.topup_suppliers where id = l.supplier_id for update;
  select id into v_id from public.topup_supplier_ledger where request_id = p_request;
  if v_id is not null then
    if exists (select 1 from public.topup_supplier_ledger where id = v_id and reverses = l.id) then
      return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id);
    end if;
    return jsonb_build_object('ok', false, 'error', 'Kunci formulir sudah dipakai catatan lain. Muat ulang halaman.');
  end if;
  if l.kind not in ('topup', 'bonus', 'correction') then
    return jsonb_build_object('ok', false, 'error', 'Catatan ini tidak bisa dibatalkan di sini. Pesanan dibatalkan lewat Pesanan Luar.');
  end if;
  if exists (select 1 from public.topup_supplier_ledger where reverses = l.id) then
    return jsonb_build_object('ok', false, 'error', 'Catatan ini sudah dibatalkan.');
  end if;
  -- Sancay tidak memakai rata-rata, jadi urutan tidak berpengaruh. Saldo awal tetap.
  if (select auto from public.topup_suppliers where id = l.supplier_id) then
    if l.id = (select min(id) from public.topup_supplier_ledger where supplier_id = l.supplier_id) then
      return jsonb_build_object('ok', false, 'error', 'Saldo awal tidak bisa dibatalkan. Pakai Kalibrasi bila saldonya berbeda.');
    end if;
  else
    select max(x.id) into v_last from public.topup_supplier_ledger x
     where x.supplier_id = l.supplier_id and x.kind in ('topup', 'bonus', 'correction', 'order')
       and not exists (select 1 from public.topup_supplier_ledger r where r.reverses = x.id);
    if v_last <> l.id then
      return jsonb_build_object('ok', false, 'error', 'Hanya catatan terakhir yang bisa dibatalkan. Untuk yang lebih lama, pakai Kalibrasi.');
    end if;
  end if;
  v_id := public.topup_supplier_post(l.supplier_id, 'void', -l.coins, -l.value,
    jsonb_build_object('request_id', p_request, 'reverses', l.id, 'occurred_at', l.occurred_at));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- ─── Sancay otomatis ────────────────────────────────────────────────────────
-- Menyamakan buku dengan satu pesanan: diproses atau berhasil = terpotong sebesar
-- harga Sancay, selain itu = tidak. Aman dipanggil berulang.
create or replace function public.topup_sancay_book(p_invoice text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_supplier integer; o public.topup_orders; l public.topup_supplier_ledger; v_cost bigint;
begin
  select id into v_supplier from public.topup_suppliers where auto for update;
  if v_supplier is null then return; end if;
  select * into o from public.topup_orders where invoice = p_invoice;
  v_cost := case when o.status in ('processing', 'success') then coalesce(o.cost_actual, o.cost) else 0 end;
  select * into l from public.topup_supplier_ledger x
   where x.invoice = p_invoice and x.kind = 'order' and not exists (select 1 from public.topup_supplier_ledger r where r.reverses = x.id);
  if coalesce(-l.coins, 0) = v_cost then return; end if;
  if l.id is not null then
    perform public.topup_supplier_post(v_supplier, 'order_return', -l.coins, -l.value,
      jsonb_build_object('invoice', p_invoice, 'reverses', l.id, 'request_id', gen_random_uuid()));
  end if;
  if v_cost > 0 then
    perform public.topup_supplier_post(v_supplier, 'order', -v_cost, -v_cost, jsonb_build_object('invoice', p_invoice,
      'request_id', gen_random_uuid(), 'occurred_at', coalesce(o.last_dispatch_at, o.paid_at, o.created_at)));
  end if;
end;
$$;

-- Pencatatan tidak boleh menggagalkan pesanan yang sudah dibayar: kesalahan masuk
-- jejak pesanan, dan selisihnya terlihat saat Kalibrasi.
create or replace function public.topup_sancay_track()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.topup_sancay_book(new.invoice);
  return null;
exception when others then
  perform public.topup_log(new.invoice, 'supplier_failed', jsonb_build_object('error', left(sqlerrm, 200)));
  return null;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'topup_sancay_track' and tgrelid = 'public.topup_orders'::regclass) then
    create trigger topup_sancay_track after update of status, cost_actual on public.topup_orders for each row
      when (old.status is distinct from new.status or old.cost_actual is distinct from new.cost_actual)
      execute function public.topup_sancay_track();
  end if;
end $$;

-- Menyambungkan Sancay sekali. Pesanan lama ikut dicatat, lalu saldo awal dihitung
-- mundur supaya saldo tercatat sama dengan p_actual (saldo asli saat ini).
create or replace function public.topup_supplier_sancay_start(p_actual bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id integer; v_used bigint; v_first timestamptz; o record;
begin
  perform public.topup_supplier_guard();
  if p_actual is null or p_actual not between 0 and 1000000000 then
    return jsonb_build_object('ok', false, 'error', 'Saldo Sancay belum terbaca. Coba lagi.');
  end if;
  lock table public.topup_orders in share row exclusive mode;
  insert into public.topup_suppliers (name, unit, auto) values ('Sancay', 'Rp', true) returning id into v_id;
  select coalesce(sum(coalesce(cost_actual, cost)), 0), min(created_at) into v_used, v_first
    from public.topup_orders where status in ('processing', 'success');
  perform public.topup_supplier_post(v_id, 'topup', p_actual + v_used, p_actual + v_used, jsonb_build_object(
    'request_id', gen_random_uuid(), 'note', 'Saldo awal, dihitung dari saldo asli', 'occurred_at', least(v_first, now())));
  for o in select invoice from public.topup_orders where status in ('processing', 'success') order by created_at loop
    perform public.topup_sancay_book(o.invoice);
  end loop;
  update public.topup_suppliers set checked_at = now() where id = v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'Supplier Sancay sudah ada. Muat ulang halaman.');
end;
$$;

-- ─── Pesanan luar Sancay ────────────────────────────────────────────────────
-- Nama platform, fee, dan modal disalin saat dicatat, jadi perubahan tarif, nama,
-- atau rata-rata sesudahnya tidak mengubah laba lama.
create table if not exists public.topup_outside_orders (
  id             bigint generated always as identity primary key,
  supplier_id    integer not null references public.topup_suppliers (id) on delete restrict,
  supplier_ref   text check (char_length(supplier_ref) between 1 and 80),
  platform_id    integer references public.topup_platforms (id) on delete set null,
  platform_name  text,                          -- null = langsung ke pembeli
  platform_ref   text check (char_length(platform_ref) between 1 and 80),
  game           text not null check (char_length(game) between 1 and 80),
  product        text not null check (char_length(product) between 1 and 120),
  sale           bigint not null check (sale >= 0),
  fee            bigint not null default 0 check (fee >= 0),
  coins          numeric(16,2) not null check (coins > 0),
  cost           bigint not null check (cost >= 0),
  status         text not null default 'success' check (status in ('success', 'cancelled')),
  coins_returned boolean,
  cancelled_at   timestamptz,
  note           text check (char_length(note) <= 300),
  request_id     uuid not null unique,
  occurred_at    timestamptz not null default now(),
  actor          uuid,
  created_at     timestamptz not null default now(),
  check (fee <= sale),
  check ((status = 'cancelled') = (cancelled_at is not null and coins_returned is not null))
);
create index if not exists topup_outside_orders_time_idx on public.topup_outside_orders (occurred_at desc);
create index if not exists topup_outside_orders_cancel_idx on public.topup_outside_orders (cancelled_at) where status = 'cancelled';
create unique index if not exists topup_outside_orders_platform_idx
  on public.topup_outside_orders (platform_id, lower(platform_ref)) where status = 'success' and platform_ref is not null;
create unique index if not exists topup_outside_orders_supplier_idx
  on public.topup_outside_orders (supplier_id, lower(supplier_ref)) where status = 'success' and supplier_ref is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_supplier_ledger_order_fk') then
    alter table public.topup_supplier_ledger add constraint topup_supplier_ledger_order_fk
      foreign key (order_id) references public.topup_outside_orders (id);
  end if;
end $$;

-- Data akun (ID, username, server, zone, atau tag, bebas per game) dan nama pengguna untuk bukti kirim dan invoice, semuanya opsional. Hanya dibaca owner (RLS).
alter table public.topup_outside_orders add column if not exists target text check (char_length(target) <= 120);
alter table public.topup_outside_orders add column if not exists nickname text check (char_length(nickname) <= 80);
alter table public.topup_outside_orders add column if not exists done_at timestamptz;
alter table public.topup_outside_orders add column if not exists buyer_paid_at timestamptz; -- saat pembeli membayar di marketplace, bukan saat owner membayar supplier
alter table public.topup_outside_orders add column if not exists supplier_paid_at timestamptz; -- untuk bukti pembelian supplier
-- Pembelian kelipatan ("2x"). sale, fee, coins, dan cost tetap TOTAL semua barang, jadi laporan dan dana tidak berubah.
alter table public.topup_outside_orders add column if not exists qty integer not null default 1 check (qty between 1 and 999);

-- Harga jual harus terbagi rata, supaya harga per barang di invoice selalu rupiah bulat. Null = lolos.
create or replace function public.topup_outside_qty_error(p_qty numeric, p_sale bigint)
returns text language sql immutable set search_path = '' as $$
  select case when p_qty is null or p_qty not between 1 and 999 or p_qty <> trunc(p_qty) then 'Isi jumlah barang dari 1 sampai 999.'
              when p_sale % p_qty <> 0 then 'Harga jual total harus bisa dibagi rata ke setiap barang.' end;
$$;

-- Pemeriksaan bersama saat mencatat dan melengkapi. Null = lolos.
create or replace function public.topup_outside_info_error(p jsonb, p_ordered timestamptz)
returns text language plpgsql stable set search_path = '' as $$
declare v_done timestamptz := nullif(p->>'done_at', '')::timestamptz; v_paid timestamptz := nullif(p->>'buyer_paid_at', '')::timestamptz;
  v_sup timestamptz := nullif(p->>'supplier_paid_at', '')::timestamptz;
begin
  if char_length(btrim(p->>'target')) > 120 then return 'Data akun paling banyak 120 huruf.'; end if;
  if char_length(btrim(p->>'nickname')) > 80 then return 'Nama pengguna paling banyak 80 huruf.'; end if;
  if v_done > now() + interval '10 minutes' then return 'Waktu terkirim belum terjadi. Periksa tanggal dan jamnya.'; end if;
  if v_paid > now() + interval '10 minutes' then return 'Waktu dibayar pembeli belum terjadi. Periksa tanggal dan jamnya.'; end if;
  if v_paid < date_trunc('minute', p_ordered) then return 'Waktu dibayar pembeli tidak boleh sebelum waktu pesanan.'; end if;
  if v_sup > now() + interval '10 minutes' then return 'Waktu bayar ke supplier belum terjadi. Periksa tanggal dan jamnya.'; end if;
  if v_done < v_sup then return 'Waktu terkirim tidak boleh sebelum waktu bayar ke supplier.'; end if;
  if v_done < v_paid then return 'Waktu terkirim tidak boleh sebelum waktu dibayar pembeli.'; end if;
  if v_done < date_trunc('minute', p_ordered) then return 'Waktu terkirim tidak boleh sebelum waktu pesanan.'; end if;
  return null;
end;
$$;

-- Isi pencatatan, dipakai topup_outside_create (owner) dan topup_outside_bot (bot Eragim).
-- Tidak memeriksa peran, jadi tidak boleh dipanggil dari browser.
create or replace function public.topup_outside_insert(p jsonb, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.topup_suppliers; o public.topup_outside_orders; pf public.topup_platforms; e text; v_id bigint; v_cost bigint;
  v_coins numeric := round((p->>'coins')::numeric, 2);
  v_sale bigint := (p->>'sale')::bigint;
  v_qty numeric := coalesce((p->>'qty')::numeric, 1);
  v_fee bigint := coalesce((p->>'fee')::bigint, 0);
  v_sref text := nullif(btrim(p->>'supplier_ref'), '');
  v_pref text := nullif(btrim(p->>'platform_ref'), '');
  v_game text := btrim(coalesce(p->>'game', ''));
  v_product text := btrim(coalesce(p->>'product', ''));
begin
  e := public.topup_supplier_input_error(p);
  e := coalesce(e, public.topup_outside_info_error(p, coalesce((p->>'occurred_at')::timestamptz, now())));
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into s from public.topup_suppliers where id = (p->>'supplier_id')::integer for update;
  if s.id is null or not s.active then return jsonb_build_object('ok', false, 'error', 'Supplier tidak aktif. Muat ulang halaman.'); end if;
  if s.auto then return jsonb_build_object('ok', false, 'error', 'Pesanan Sancay tercatat otomatis. Buat lewat Order Manual.'); end if;
  select * into o from public.topup_outside_orders where request_id = (p->>'request_id')::uuid;
  if o.id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', o.id, 'cost', o.cost); end if;

  if char_length(v_game) not between 1 and 80 then return jsonb_build_object('ok', false, 'error', 'Isi nama game, paling banyak 80 huruf.'); end if;
  if char_length(v_product) not between 1 and 120 then return jsonb_build_object('ok', false, 'error', 'Isi nama produk, paling banyak 120 huruf.'); end if;
  if char_length(v_sref) > 80 or char_length(v_pref) > 80 then return jsonb_build_object('ok', false, 'error', 'Nomor pesanan paling banyak 80 huruf.'); end if;
  if v_sale is null or v_sale not between 0 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi harga jual. Tulis 0 bila gratis.'); end if;
  e := public.topup_outside_qty_error(v_qty, v_sale);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if s.direct then v_coins := round(v_coins); end if;
  if v_coins is null or v_coins not between 0.01 and 1000000000 then
    return jsonb_build_object('ok', false, 'error', case when s.direct then 'Isi rupiah yang dibayar ke supplier, lebih dari 0.' else 'Isi saldo supplier yang terpakai, lebih dari 0.' end);
  end if;
  if (p->>'platform_id') is not null then
    select * into pf from public.topup_platforms where id = (p->>'platform_id')::integer and active;
    if pf.id is null then return jsonb_build_object('ok', false, 'error', 'Marketplace ini tidak aktif. Muat ulang halaman.'); end if;
    if v_pref is null then return jsonb_build_object('ok', false, 'error', 'Isi nomor pesanan marketplace, supaya tidak tercatat dua kali.'); end if;
    if v_fee not between 0 and v_sale then return jsonb_build_object('ok', false, 'error', 'Fee tidak boleh melebihi harga jual.'); end if;
  else
    v_fee := 0;
    v_pref := null;
  end if;
  if exists (select 1 from public.topup_outside_orders where status = 'success' and platform_id = pf.id and lower(platform_ref) = lower(v_pref)) then
    return jsonb_build_object('ok', false, 'error', format('Pesanan %s di %s sudah tercatat.', v_pref, pf.name));
  end if;
  if exists (select 1 from public.topup_outside_orders where status = 'success' and supplier_id = s.id and lower(supplier_ref) = lower(v_sref)) then
    return jsonb_build_object('ok', false, 'error', format('Pesanan %s di %s sudah tercatat.', v_sref, s.name));
  end if;
  if not s.direct and v_coins > s.coins then
    return jsonb_build_object('ok', false, 'error', format('Saldo %s yang tercatat tidak cukup. Catat top up yang belum masuk atau lakukan Kalibrasi dulu.', s.name));
  end if;

  v_cost := case when s.direct then v_coins::bigint else public.topup_supplier_value_out(s, v_coins) end;
  insert into public.topup_outside_orders (supplier_id, supplier_ref, platform_id, platform_name, platform_ref, game, product,
    qty, sale, fee, coins, cost, target, nickname, done_at, buyer_paid_at, supplier_paid_at, note, request_id, occurred_at, actor)
  values (s.id, v_sref, pf.id, pf.name, v_pref, v_game, v_product, v_qty::integer, v_sale, v_fee, v_coins, v_cost,
    nullif(btrim(p->>'target'), ''), nullif(btrim(p->>'nickname'), ''),
    nullif(p->>'done_at', '')::timestamptz, nullif(p->>'buyer_paid_at', '')::timestamptz, nullif(p->>'supplier_paid_at', '')::timestamptz,
    nullif(left(btrim(p->>'note'), 300), ''), (p->>'request_id')::uuid, coalesce((p->>'occurred_at')::timestamptz, now()), p_actor)
  returning id into v_id;
  if not s.direct then
    perform public.topup_supplier_post(s.id, 'order', -v_coins, -v_cost,
      jsonb_build_object('order_id', v_id, 'request_id', p->>'request_id', 'occurred_at', p->>'occurred_at'));
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'cost', v_cost);
-- Dua supplier bisa dicatat bersamaan untuk nomor marketplace yang sama: indeks unik yang memutuskan.
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'Pesanan ini sudah tercatat. Muat ulang halaman untuk melihatnya.');
end;
$$;

create or replace function public.topup_outside_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.topup_supplier_guard();
  return public.topup_outside_insert(p, auth.uid());
end;
$$;

-- Dipanggil proses bot Eragim di VPS (service_role) setelah pesanannya selesai. Supplier dan
-- marketplace dikunci di sini. Nomor yang sudah dicatat owner dianggap selesai, bukan galat.
create or replace function public.topup_outside_bot(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_sup integer; v_plat integer; v_id bigint;
begin
  select id into v_sup from public.topup_suppliers where lower(btrim(name)) = 'rierbux' and not auto and not direct;
  select id into v_plat from public.topup_platforms where lower(btrim(name)) = 'eragim';
  if v_sup is null then return jsonb_build_object('ok', false, 'error', 'Supplier RierBux tidak ada di halaman Supplier.'); end if;
  if v_plat is null then return jsonb_build_object('ok', false, 'error', 'Marketplace Eragim tidak ada di Order Manual.'); end if;
  select id into v_id from public.topup_outside_orders
    where status = 'success' and platform_id = v_plat and lower(platform_ref) = lower(btrim(p->>'platform_ref'));
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  return public.topup_outside_insert(p || jsonb_build_object('supplier_id', v_sup, 'platform_id', v_plat, 'game', 'Roblox', 'note', 'Dicatat bot Eragim'), null);
end;
$$;

-- Sama dengan topup_outside_bot, untuk pesanan yang dibeli bot di VCGamers. Terpisah supaya bot versi
-- mana pun tidak bisa memotong saldo supplier yang salah.
create or replace function public.topup_outside_bot_vcgamers(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_sup integer; v_plat integer; v_id bigint;
begin
  select id into v_sup from public.topup_suppliers where lower(btrim(name)) in ('vcgamers mitra', 'vcgamers') and not auto and not direct order by id limit 1;
  select id into v_plat from public.topup_platforms where lower(btrim(name)) = 'eragim';
  if v_sup is null then return jsonb_build_object('ok', false, 'error', 'Supplier VCGamers Mitra tidak ada di halaman Supplier.'); end if;
  if v_plat is null then return jsonb_build_object('ok', false, 'error', 'Marketplace Eragim tidak ada di Order Manual.'); end if;
  select id into v_id from public.topup_outside_orders
    where status = 'success' and platform_id = v_plat and lower(platform_ref) = lower(btrim(p->>'platform_ref'));
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  return public.topup_outside_insert(p || jsonb_build_object('supplier_id', v_sup, 'platform_id', v_plat, 'note', 'Dicatat bot Eragim'), null);
end;
$$;

-- Melengkapi data pembeli dan mengoreksi jam. Uang, saldo, dan nomor invoice tidak ikut berubah: nomor itu
-- memuat tanggal WIB, jadi waktu pesanan hanya bisa diganti di hari yang sama. Tanpa occurred_at = tetap.
create or replace function public.topup_outside_details(p_id bigint, p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.topup_outside_orders; e text; v_at timestamptz; v_qty numeric;
begin
  perform public.topup_supplier_guard();
  select * into o from public.topup_outside_orders where id = p_id for update;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.'); end if;
  if o.status <> 'success' then return jsonb_build_object('ok', false, 'error', 'Pesanan ini sudah dibatalkan.'); end if;
  v_at := case when p ? 'occurred_at' then nullif(p->>'occurred_at', '')::timestamptz else o.occurred_at end;
  if v_at is null then return jsonb_build_object('ok', false, 'error', 'Isi waktu pesanan.'); end if;
  if (v_at at time zone 'Asia/Jakarta')::date <> (o.occurred_at at time zone 'Asia/Jakarta')::date then
    return jsonb_build_object('ok', false, 'error', 'Tanggal pesanan tidak bisa diganti karena dipakai di nomor invoice. Yang bisa dikoreksi hanya jamnya.');
  end if;
  if v_at > now() + interval '10 minutes' then return jsonb_build_object('ok', false, 'error', 'Waktu pesanan belum terjadi. Periksa jamnya.'); end if;
  v_qty := case when p ? 'qty' then nullif(p->>'qty', '')::numeric else o.qty end;
  e := coalesce(public.topup_outside_info_error(p, v_at), public.topup_outside_qty_error(v_qty, o.sale));
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  update public.topup_outside_orders
     set qty = v_qty::integer, target = nullif(btrim(p->>'target'), ''), nickname = nullif(btrim(p->>'nickname'), ''),
         supplier_paid_at = nullif(p->>'supplier_paid_at', '')::timestamptz,
         occurred_at = v_at, buyer_paid_at = nullif(p->>'buyer_paid_at', '')::timestamptz, done_at = nullif(p->>'done_at', '')::timestamptz
   where id = o.id;
  return jsonb_build_object('ok', true, 'id', o.id);
end;
$$;

-- p_coins_returned: true = supplier mengembalikan saldo, false = hangus (modal menjadi kerugian).
create or replace function public.topup_outside_cancel(p_id bigint, p_coins_returned boolean, p_note text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.topup_outside_orders;
begin
  perform public.topup_supplier_guard();
  if p_coins_returned is null then return jsonb_build_object('ok', false, 'error', 'Pilih apakah saldo supplier kembali atau hangus.'); end if;
  perform pg_advisory_xact_lock(hashtext('topup_payout'));
  select * into o from public.topup_outside_orders where id = p_id for update;
  if o.id is null then return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.'); end if;
  if o.status <> 'success' then return jsonb_build_object('ok', false, 'error', 'Pesanan ini sudah dibatalkan.'); end if;
  if exists (select 1 from public.topup_funds where order_id = o.id and payout_id is not null) then
    return jsonb_build_object('ok', false, 'error', 'Dana pesanan ini sudah dicatat cair. Batalkan pencairannya dulu di Dana Marketplace.');
  end if;
  update public.topup_outside_orders
     set status = 'cancelled', coins_returned = p_coins_returned, cancelled_at = now(),
         note = nullif(left(concat_ws('. ', note, nullif(btrim(p_note), '')), 300), '')
   where id = o.id;
  if p_coins_returned and not (select direct from public.topup_suppliers where id = o.supplier_id) then
    perform public.topup_supplier_post(o.supplier_id, 'order_return', o.coins, o.cost, jsonb_build_object('order_id', o.id,
      'request_id', gen_random_uuid(),
      'reverses', (select id from public.topup_supplier_ledger where order_id = o.id and kind = 'order')));
  end if;
  return jsonb_build_object('ok', true, 'id', o.id);
end;
$$;

-- ─── Dana marketplace sampai cair ───────────────────────────────────────────
-- Lama dana ditahan per platform, dalam hari sejak pesanan. NULL = belum diatur.
-- Eragim 14 hari dari contoh pemilik (27 Des 2026 ke 10 Jan 2027).
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'topup_platforms' and column_name = 'hold_days') then
    alter table public.topup_platforms add column hold_days smallint check (hold_days between 0 and 90);
    update public.topup_platforms set hold_days = 14 where lower(btrim(name)) = 'eragim';
  end if;
end $$;
grant insert (hold_days), update (hold_days) on public.topup_platforms to authenticated;
create index if not exists topup_orders_manual_ok_idx on public.topup_orders (created_at) where manual and status = 'success';

-- Setiap nama yang pernah dipakai platform. Order Manual Sancay hanya menyimpan
-- nama, jadi tabel ini menjaga lama tahan dan pencairannya setelah platform diganti
-- nama. Nama lama tidak bisa dipakai platform lain.
create table if not exists public.topup_platform_names (
  name_key    text primary key,
  platform_id integer not null references public.topup_platforms (id) on delete cascade
);
insert into public.topup_platform_names (name_key, platform_id)
  select lower(btrim(name)), id from public.topup_platforms on conflict (name_key) do nothing;
create or replace function public.topup_platform_name_keep()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.topup_platform_names (name_key, platform_id) values (lower(btrim(new.name)), new.id) on conflict (name_key) do nothing;
  if not exists (select 1 from public.topup_platform_names where name_key = lower(btrim(new.name)) and platform_id = new.id) then
    raise exception 'nama ini pernah dipakai platform lain' using errcode = '23505';
  end if;
  return null;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'topup_platform_name_keep' and tgrelid = 'public.topup_platforms'::regclass) then
    create trigger topup_platform_name_keep after insert or update of name on public.topup_platforms
      for each row execute function public.topup_platform_name_keep();
  end if;
end $$;

-- Satu pencairan = satu penarikan, bisa berisi banyak pesanan dari satu platform.
create table if not exists public.topup_payouts (
  id            bigint generated always as identity primary key,
  platform_name text not null,
  expected      bigint not null check (expected >= 0),
  received      bigint not null check (received >= 0),
  received_on   date not null,
  note          text check (char_length(note) <= 300),
  request_id    uuid not null unique,
  voided_at     timestamptz,
  actor         uuid,
  created_at    timestamptz not null default now()
);
create index if not exists topup_payouts_date_idx on public.topup_payouts (received_on);

-- Baris dibuat hanya bila tanggalnya diubah atau dananya dicairkan.
-- key: 'L' + id pesanan luar, atau nomor invoice Order Manual Sancay.
create table if not exists public.topup_funds (
  key          text primary key,
  order_id     bigint unique references public.topup_outside_orders (id),
  invoice      text unique references public.topup_orders (invoice),
  available_on date,
  payout_id    bigint references public.topup_payouts (id),
  check ((order_id is null) <> (invoice is null))
);
create index if not exists topup_funds_payout_idx on public.topup_funds (payout_id) where payout_id is not null;

-- Semua pesanan berhasil yang dijual lewat marketplace, dari kedua sumber.
create or replace function public.topup_funds_all()
returns table (key text, order_id bigint, invoice text, platform text, ref text, product text, expected bigint,
               sold_at timestamptz, available_on date, payout_id bigint)
language sql stable security definer set search_path = '' as $$
  with semua as (
    select 'L' || o.id as key, o.id as order_id, null::text as invoice, coalesce(p.name, o.platform_name) as platform, o.platform_ref as ref,
           o.game || ', ' || o.product || case when o.qty > 1 then format(' (%sx)', o.qty) else '' end as product, o.sale - o.fee as expected, o.occurred_at as sold_at, p.hold_days
      from public.topup_outside_orders o left join public.topup_platforms p on p.id = o.platform_id
     where o.status = 'success' and o.platform_name is not null and o.sale > o.fee
    union all
    select t.invoice, null, t.invoice, coalesce(p.name, t.pay_name), t.manual_note, t.game_name || ', ' || t.product_name,
           (t.total - t.fee)::bigint, t.created_at, p.hold_days
      from public.topup_orders t
      left join public.topup_platform_names n on n.name_key = lower(btrim(t.pay_name))
      left join public.topup_platforms p on p.id = n.platform_id
     where t.manual and t.status = 'success' and t.pay_name <> 'Pembayaran langsung' and t.total > t.fee
  )
  select s.key, s.order_id, s.invoice, s.platform, s.ref, s.product, s.expected, s.sold_at,
         coalesce(f.available_on, (s.sold_at at time zone 'Asia/Jakarta')::date + s.hold_days), f.payout_id
    from semua s left join public.topup_funds f on f.key = s.key;
$$;

-- p_search: sebagian nama platform, nomor pesanan, atau produk, supaya data di luar
-- 100 baris pertama tetap terjangkau. Total tidak ikut disaring.
create or replace function public.topup_funds_list(p_state text, p_search text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_cari text := lower(left(btrim(coalesce(p_search, '')), 100)); v_today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform public.topup_supplier_guard();
  if p_state not in ('held', 'ready', 'paid') then raise exception 'status dana tidak dikenal'; end if;
  with d as materialized (
    select a.*, case when a.payout_id is not null then 'paid' when a.available_on <= v_today then 'ready' else 'held' end as state
      from public.topup_funds_all() a
  ), cocok as materialized (
    select * from d where state = p_state
      and (v_cari = '' or strpos(lower(concat_ws(' ', platform, ref, invoice, product)), v_cari) > 0)
  )
  select jsonb_build_object(
    'match', (select count(*) from cocok),
    'rows', coalesce((select jsonb_agg(to_jsonb(q) - 'order_id' - 'invoice' order by q.available_on nulls last, q.sold_at, q.key) from (
       select * from cocok order by available_on nulls last, sold_at, key limit 100) q), '[]'::jsonb),
    'totals', (select jsonb_build_object(
       'held', jsonb_build_object('count', count(*) filter (where state = 'held'), 'expected', coalesce(sum(expected) filter (where state = 'held'), 0)),
       'ready', jsonb_build_object('count', count(*) filter (where state = 'ready'), 'expected', coalesce(sum(expected) filter (where state = 'ready'), 0)),
       'paid', jsonb_build_object('count', count(*) filter (where state = 'paid'),
          'expected', (select coalesce(sum(expected), 0) from public.topup_payouts where voided_at is null),
          'received', (select coalesce(sum(received), 0) from public.topup_payouts where voided_at is null))) from d),
    'payouts', case when p_state = 'paid' then coalesce((
       select jsonb_agg(jsonb_build_object('id', y.id, 'platform', y.platform_name, 'expected', y.expected, 'received', y.received,
                'received_on', y.received_on, 'note', y.note,
                'count', (select count(*) from public.topup_funds f where f.payout_id = y.id),
                'refs', (select jsonb_agg(coalesce(d.ref, d.key)) from d where d.payout_id = y.id)) order by y.received_on desc, y.id desc)
         from (select * from public.topup_payouts o where voided_at is null
                 and (v_cari = '' or exists (select 1 from cocok c where c.payout_id = o.id)) order by received_on desc, id desc limit 100) y), '[]'::jsonb) else '[]'::jsonb end)
  into r;
  return r;
end;
$$;

-- p_date NULL = kembali ke tanggal otomatis (tanggal pesanan + lama tahan).
create or replace function public.topup_funds_date(p_key text, p_date date)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  perform public.topup_supplier_guard();
  perform pg_advisory_xact_lock(hashtext('topup_payout'));
  if p_date not between date '2020-01-01' and (now()::date + 730) then
    return jsonb_build_object('ok', false, 'error', 'Tanggalnya tidak masuk akal. Periksa lagi.');
  end if;
  select * into a from public.topup_funds_all() x where x.key = p_key;
  if a.key is null then return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan. Muat ulang halaman.'); end if;
  if a.payout_id is not null then return jsonb_build_object('ok', false, 'error', 'Dana pesanan ini sudah cair.'); end if;
  insert into public.topup_funds (key, order_id, invoice, available_on) values (a.key, a.order_id, a.invoice, p_date)
    on conflict (key) do update set available_on = excluded.available_on;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.topup_payout_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_keys text[]; v_id bigint; n integer; v_paid integer; v_platforms integer; v_platform text; v_expected bigint;
  v_received bigint := (p->>'received')::bigint;
  v_on date := coalesce((p->>'received_on')::date, (now() at time zone 'Asia/Jakarta')::date);
begin
  perform public.topup_supplier_guard();
  if (p->>'request_id') is null then return jsonb_build_object('ok', false, 'error', 'Kunci formulir tidak ada. Muat ulang halaman.'); end if;
  -- Satu pencairan pada satu waktu, supaya pesanan yang sama tidak cair dua kali.
  perform pg_advisory_xact_lock(hashtext('topup_payout'));
  select id into v_id from public.topup_payouts where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  select array_agg(distinct k) into v_keys from jsonb_array_elements_text(coalesce(p->'keys', '[]'::jsonb)) k;
  if v_keys is null then return jsonb_build_object('ok', false, 'error', 'Pilih pesanan yang dananya cair.'); end if;
  if v_received is null or v_received not between 0 and 10000000000 then return jsonb_build_object('ok', false, 'error', 'Isi uang yang benar-benar diterima.'); end if;
  if v_on not between date '2020-01-01' and (now() at time zone 'Asia/Jakarta')::date then
    return jsonb_build_object('ok', false, 'error', 'Tanggal diterima tidak boleh di masa depan.');
  end if;
  select count(*), count(a.payout_id), count(distinct a.platform), min(a.platform), sum(a.expected)
    into n, v_paid, v_platforms, v_platform, v_expected
    from public.topup_funds_all() a where a.key = any (v_keys);
  if n <> cardinality(v_keys) then return jsonb_build_object('ok', false, 'error', 'Ada pesanan yang tidak ditemukan atau sudah dibatalkan. Muat ulang halaman.'); end if;
  if v_paid > 0 then return jsonb_build_object('ok', false, 'error', 'Ada pesanan yang dananya sudah dicatat cair. Muat ulang halaman.'); end if;
  if v_platforms > 1 then return jsonb_build_object('ok', false, 'error', 'Satu pencairan hanya untuk satu marketplace.'); end if;
  insert into public.topup_payouts (platform_name, expected, received, received_on, note, request_id, actor)
  values (v_platform, v_expected, v_received, v_on, nullif(left(btrim(p->>'note'), 300), ''), (p->>'request_id')::uuid, auth.uid())
  returning id into v_id;
  insert into public.topup_funds (key, order_id, invoice, payout_id)
  select a.key, a.order_id, a.invoice, v_id from public.topup_funds_all() a where a.key = any (v_keys)
    on conflict (key) do update set payout_id = excluded.payout_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'expected', v_expected, 'diff', v_received - v_expected);
end;
$$;

create or replace function public.topup_payout_void(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.topup_supplier_guard();
  perform pg_advisory_xact_lock(hashtext('topup_payout'));
  update public.topup_payouts set voided_at = now() where id = p_id and voided_at is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'Pencairan ini tidak ditemukan atau sudah dibatalkan.'); end if;
  update public.topup_funds set payout_id = null where payout_id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ─── Laporan admin (agregat, tanpa baris pesanan) ───────────────────────────
-- Melengkapi topup_report. totals sampai by_game hanya pesanan luar; by_supplier
-- dan by_platform juga memuat pesanan Sancay yang berhasil (rumus laba sama).
create or replace function public.topup_outside_report(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_from timestamptz; v_to timestamptz;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'rentang tanggal tidak valid'; end if;
  v_from := p_from::timestamp at time zone 'Asia/Jakarta';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';
  with o as (
    select x.*, x.sale - x.fee - x.cost as profit, (x.occurred_at at time zone 'Asia/Jakarta')::date as d, s.name as supplier
      from public.topup_outside_orders x join public.topup_suppliers s on s.id = x.supplier_id
     where x.occurred_at >= v_from and x.occurred_at < v_to
  ), ok as (
    select * from o where status = 'success'
  ), semua as (
    select supplier, coalesce(platform_name, 'Langsung ke pembeli') as platform, sale as revenue, profit from ok
    union all
    select 'Sancay', case when not manual then 'Toko' when pay_name = 'Pembayaran langsung' then 'Langsung ke pembeli' else coalesce(pay_name, 'Toko') end,
           total + credit_used, total + credit_used - fee - coalesce(cost_actual, cost)
      from public.topup_orders where status = 'success' and created_at >= v_from and created_at < v_to
       and coalesce(sn, '') not like 'SANDBOX-%'  -- simulasi Sancay, bukan penjualan
  )
  select jsonb_build_object(
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from public.topup_suppliers where not auto), '[]'::jsonb),
    'totals', (select jsonb_build_object('orders', count(*), 'success', count(*) filter (where status = 'success'),
                 'cancelled', count(*) filter (where status = 'cancelled')) from o),
    'money', (select jsonb_build_object('revenue', coalesce(sum(sale), 0), 'fee', coalesce(sum(fee), 0),
                 'cost', coalesce(sum(cost), 0), 'profit', coalesce(sum(profit), 0)) from ok),
    'adjust', jsonb_build_object(
      'payout_diff', (select coalesce(sum(received - expected), 0) from public.topup_payouts
                       where voided_at is null and received_on between p_from and p_to),
      'correction_loss', (select coalesce(-sum(l.value), 0) from public.topup_supplier_ledger l
                           where l.kind = 'correction' and l.occurred_at >= v_from and l.occurred_at < v_to
                             and not exists (select 1 from public.topup_supplier_ledger b where b.reverses = l.id)),
      -- Top up Sancay: saldo masuk (dan bonus) dikurangi rupiah yang dibayar. Saldo awal selalu 0.
      'topup_diff', (select coalesce(sum(l.coins - l.value), 0)::bigint from public.topup_supplier_ledger l
                       join public.topup_suppliers s on s.id = l.supplier_id and s.auto
                      where l.kind in ('topup', 'bonus') and l.occurred_at >= v_from and l.occurred_at < v_to
                        and not exists (select 1 from public.topup_supplier_ledger b where b.reverses = l.id)),
      'cancel_loss', (select coalesce(sum(cost), 0) from public.topup_outside_orders
                       where status = 'cancelled' and not coins_returned and cancelled_at >= v_from and cancelled_at < v_to)),
    'by_day', coalesce((select jsonb_agg(x order by x->>'d') from (
        select jsonb_build_object('d', d, 'orders', count(*), 'revenue', sum(sale), 'profit', sum(profit)) x from ok group by d) q), '[]'::jsonb),
    'by_game', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('game', game, 'orders', count(*), 'revenue', sum(sale), 'profit', sum(profit)) x from ok group by game) q), '[]'::jsonb),
    'by_supplier', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('name', supplier, 'orders', count(*), 'revenue', sum(revenue), 'profit', sum(profit)) x from semua group by supplier) q), '[]'::jsonb),
    'by_platform', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('name', platform, 'orders', count(*), 'revenue', sum(revenue), 'profit', sum(profit)) x from semua group by platform) q), '[]'::jsonb))
  into r;
  return r;
end;
$$;

-- Laporan satu supplier, untuk saringan di halaman Laporan. p_supplier NULL (atau id
-- supplier auto) = Sancay. Selisih pencairan tidak ikut, karena milik marketplace.
create or replace function public.topup_supplier_report(p_from date, p_to date, p_supplier integer)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb; v_from timestamptz; v_to timestamptz;
  v_auto integer := (select id from public.topup_suppliers where auto);
  v_id integer := coalesce(p_supplier, v_auto);
  v_sancay boolean := p_supplier is null or p_supplier is not distinct from v_auto;
begin
  if not public.is_admin() then raise exception 'khusus admin' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'rentang tanggal tidak valid'; end if;
  v_from := p_from::timestamp at time zone 'Asia/Jakarta';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';
  with o as (
    select game, coalesce(platform_name, 'Langsung ke pembeli') as platform, status, sale as revenue, fee, cost, occurred_at as at
      from public.topup_outside_orders where not v_sancay and supplier_id = v_id and occurred_at >= v_from and occurred_at < v_to
    union all
    select game_name, case when not manual then 'Toko' when pay_name = 'Pembayaran langsung' then 'Langsung ke pembeli' else coalesce(pay_name, 'Toko') end,
           status, total + credit_used, fee, coalesce(cost_actual, cost), created_at
      from public.topup_orders where v_sancay and created_at >= v_from and created_at < v_to
       and coalesce(sn, '') not like 'SANDBOX-%'  -- simulasi Sancay, bukan penjualan
  ), ok as (
    select *, revenue - fee - cost as profit, (at at time zone 'Asia/Jakarta')::date as d from o where status = 'success'
  ), buku as (
    select l.* from public.topup_supplier_ledger l
     where l.supplier_id = v_id and l.occurred_at >= v_from and l.occurred_at < v_to
       and not exists (select 1 from public.topup_supplier_ledger b where b.reverses = l.id)
  )
  select jsonb_build_object(
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from public.topup_suppliers where not auto), '[]'::jsonb),
    'totals', (select jsonb_build_object('success', count(*) filter (where status = 'success'),
                 'failed', count(*) filter (where status in ('failed', 'refunded', 'cancelled'))) from o),
    'money', (select jsonb_build_object('revenue', coalesce(sum(revenue), 0), 'fee', coalesce(sum(fee), 0),
                 'cost', coalesce(sum(cost), 0), 'profit', coalesce(sum(profit), 0)) from ok),
    'adjust', jsonb_build_object(
      'topup_diff', (select case when v_sancay then coalesce(sum(coins - value), 0)::bigint else 0 end from buku where kind in ('topup', 'bonus')),
      'correction_loss', (select coalesce(-sum(value), 0) from buku where kind = 'correction'),
      'cancel_loss', (select coalesce(sum(cost), 0) from public.topup_outside_orders
                       where supplier_id = v_id and status = 'cancelled' and not coins_returned and cancelled_at >= v_from and cancelled_at < v_to)),
    'by_day', coalesce((select jsonb_agg(x order by x->>'d') from (
        select jsonb_build_object('d', d, 'orders', count(*), 'revenue', sum(revenue), 'profit', sum(profit)) x from ok group by d) q), '[]'::jsonb),
    'by_game', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('game', game, 'orders', count(*), 'revenue', sum(revenue), 'profit', sum(profit)) x from ok group by game) q), '[]'::jsonb),
    'by_platform', coalesce((select jsonb_agg(x order by (x->>'revenue')::bigint desc) from (
        select jsonb_build_object('name', platform, 'orders', count(*), 'revenue', sum(revenue), 'profit', sum(profit)) x from ok group by platform) q), '[]'::jsonb))
  into r;
  return r;
end;
$$;

-- ─── Hak akses ──────────────────────────────────────────────────────────────

do $$
declare t text; f text;
begin
  foreach t in array array['topup_suppliers', 'topup_supplier_ledger', 'topup_outside_orders', 'topup_payouts', 'topup_funds'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'owner baca ' || t) then
      execute format('create policy %I on public.%I for select to authenticated using (public.is_owner())', 'owner baca ' || t, t);
    end if;
  end loop;
  -- Hanya dibaca fungsi di berkas ini.
  alter table public.topup_platform_names enable row level security;
  revoke all on public.topup_platform_names from anon, authenticated;
  grant all on public.topup_platform_names to service_role;
  foreach f in array array[
    'topup_supplier_append_only()', 'topup_supplier_post(integer, text, numeric, bigint, jsonb)',
    'topup_supplier_value_out(public.topup_suppliers, numeric)', 'topup_supplier_guard()', 'topup_supplier_input_error(jsonb)', 'topup_outside_info_error(jsonb, timestamptz)', 'topup_outside_qty_error(numeric, bigint)',
    'topup_sancay_book(text)', 'topup_sancay_track()', 'topup_funds_all()', 'topup_platform_name_keep()',
    'topup_outside_insert(jsonb, uuid)', 'topup_outside_bot(jsonb)', 'topup_outside_bot_vcgamers(jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  grant execute on function public.topup_outside_bot(jsonb) to service_role;
  grant execute on function public.topup_outside_bot_vcgamers(jsonb) to service_role;
  foreach f in array array[
    'topup_supplier_save(integer, text, text, boolean)', 'topup_supplier_topup(jsonb)', 'topup_supplier_bonus(jsonb)',
    'topup_supplier_calibrate(jsonb)', 'topup_supplier_void(bigint, uuid)', 'topup_supplier_sancay_start(bigint)',
    'topup_outside_create(jsonb)', 'topup_outside_cancel(bigint, boolean, text)', 'topup_outside_details(bigint, jsonb)',
    'topup_funds_list(text, text)', 'topup_funds_date(text, date)', 'topup_payout_create(jsonb)', 'topup_payout_void(bigint)', 'topup_outside_report(date, date)',
    'topup_supplier_report(date, date, integer)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Supplier VCGamers Mitra (keputusan pemilik 2026-12-31), saldo awal 0. Tidak dibuat lagi bila namanya
-- sudah diganti owner tetapi masih memuat VCGamers. Saldonya diisi owner di halaman Supplier.
insert into public.topup_suppliers (name, unit)
select 'VCGamers Mitra', 'Rp' where not exists (select 1 from public.topup_suppliers where name ilike '%vcgamers%');
