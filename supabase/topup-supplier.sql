-- ════════════════════════════════════════════════════════════════════════════
--  Supplier luar Sancay, kalibrasi saldo, dan dana marketplace.
--  Acuan: docs/TOPUP.md §3m. Proyek CMS, dipasang setelah supabase/topup.sql.
--
--  • topup_suppliers       : saldo koin tiap supplier dan nilai rupiahnya
--  • topup_supplier_ledger : buku saldo, hanya bisa ditambah
--  • topup_outside_orders  : pesanan yang dipenuhi lewat supplier luar
--  • topup_payouts, topup_funds : dana marketplace sampai cair
--
--  Modal memakai rata-rata bergerak: value / coins saat pesanan dicatat. Tulis
--  hanya lewat RPC yang memeriksa is_owner(); browser tidak punya hak tulis.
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
  insert into public.topup_supplier_ledger (supplier_id, kind, coins, value, reason, note, order_id, reverses, request_id, occurred_at, actor)
  values (p_supplier, p_kind, p_coins, p_value, p->>'reason', nullif(left(btrim(p->>'note'), 300), ''),
          (p->>'order_id')::bigint, (p->>'reverses')::bigint, (p->>'request_id')::uuid,
          coalesce((p->>'occurred_at')::timestamptz, now()), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Nilai rupiah yang ikut keluar bersama koin. Saldo habis membawa seluruh sisa nilai.
create or replace function public.topup_supplier_value_out(s public.topup_suppliers, p_coins numeric)
returns bigint language sql immutable set search_path = '' as $$
  select case when p_coins >= s.coins then s.value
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

create or replace function public.topup_supplier_save(p_id integer, p_name text, p_unit text, p_active boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id integer; n text := btrim(coalesce(p_name, '')); u text := btrim(coalesce(p_unit, ''));
begin
  perform public.topup_supplier_guard();
  if char_length(n) not between 2 and 40 then return jsonb_build_object('ok', false, 'error', 'Isi nama supplier, 2 sampai 40 huruf.'); end if;
  if char_length(u) not between 1 and 12 then return jsonb_build_object('ok', false, 'error', 'Isi nama saldo, misalnya RC, paling banyak 12 huruf.'); end if;
  if p_id is null then
    insert into public.topup_suppliers (name, unit, active) values (n, u, coalesce(p_active, true)) returning id into v_id;
  else
    update public.topup_suppliers set name = n, unit = u, active = coalesce(p_active, true) where id = p_id returning id into v_id;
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
  select id into v_id from public.topup_supplier_ledger where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if v_paid is null or v_paid not between 0 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi rupiah yang dibayar.'); end if;
  if v_coins is null or v_coins not between 0.01 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi saldo yang masuk, lebih dari 0.'); end if;
  v_id := public.topup_supplier_post(s.id, 'topup', v_coins, v_paid, p - 'reason' - 'order_id' - 'reverses');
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
  select id into v_id from public.topup_supplier_ledger where request_id = (p->>'request_id')::uuid;
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if v_coins is null or v_coins not between 0.01 and 1000000000 then return jsonb_build_object('ok', false, 'error', 'Isi jumlah bonus, lebih dari 0.'); end if;
  if coalesce(p->>'reason', '') not in ('review', 'promo', 'cashback', 'lainnya') then
    return jsonb_build_object('ok', false, 'error', 'Pilih alasan bonus.');
  end if;
  v_id := public.topup_supplier_post(s.id, 'bonus', v_coins, 0, p - 'reverses');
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
  p := p - 'occurred_at' - 'order_id' - 'reverses';
  e := public.topup_supplier_input_error(p);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into s from public.topup_suppliers where id = (p->>'supplier_id')::integer for update;
  if s.id is null or not s.active then return jsonb_build_object('ok', false, 'error', 'Supplier tidak aktif. Muat ulang halaman.'); end if;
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
  if v_id is not null then return jsonb_build_object('ok', true, 'repeat', true, 'id', v_id); end if;
  if l.kind not in ('topup', 'bonus', 'correction') then
    return jsonb_build_object('ok', false, 'error', 'Catatan ini tidak bisa dibatalkan di sini. Pesanan dibatalkan lewat Pesanan Luar.');
  end if;
  if exists (select 1 from public.topup_supplier_ledger where reverses = l.id) then
    return jsonb_build_object('ok', false, 'error', 'Catatan ini sudah dibatalkan.');
  end if;
  select max(x.id) into v_last from public.topup_supplier_ledger x
   where x.supplier_id = l.supplier_id and x.kind in ('topup', 'bonus', 'correction', 'order')
     and not exists (select 1 from public.topup_supplier_ledger r where r.reverses = x.id);
  if v_last <> l.id then
    return jsonb_build_object('ok', false, 'error', 'Hanya catatan terakhir yang bisa dibatalkan. Untuk yang lebih lama, pakai Kalibrasi.');
  end if;
  v_id := public.topup_supplier_post(l.supplier_id, 'void', -l.coins, -l.value,
    jsonb_build_object('request_id', p_request, 'reverses', l.id, 'occurred_at', l.occurred_at));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- ─── Hak akses ──────────────────────────────────────────────────────────────

do $$
declare t text; f text;
begin
  foreach t in array array['topup_suppliers', 'topup_supplier_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'owner baca ' || t) then
      execute format('create policy %I on public.%I for select to authenticated using (public.is_owner())', 'owner baca ' || t, t);
    end if;
  end loop;
  foreach f in array array[
    'topup_supplier_append_only()', 'topup_supplier_post(integer, text, numeric, bigint, jsonb)',
    'topup_supplier_value_out(public.topup_suppliers, numeric)', 'topup_supplier_guard()', 'topup_supplier_input_error(jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'topup_supplier_save(integer, text, text, boolean)', 'topup_supplier_topup(jsonb)', 'topup_supplier_bonus(jsonb)',
    'topup_supplier_calibrate(jsonb)', 'topup_supplier_void(bigint, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
