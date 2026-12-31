-- ════════════════════════════════════════════════════════════════════════════
--  Produk Vanillate Store dari supplier luar Sancay (contoh: RierBux).
--  Proyek CMS, dipasang setelah supabase/topup.sql dan supabase/topup-supplier.sql.
--
--  • topup_games.supplier_id      : NULL = Sancay, selain itu = id topup_suppliers
--  • topup_orders.supplier_id     : disalin dari game saat pesanan dibuat
--  • topup_products.supplier_coins: pemakaian koin supplier (opsional, bawaan = cost)
--  • topup_custom_product_id_seq  : ID nominal produk non-Sancay (>= 1.000.000.000)
--
--  Pesanan produk supplier luar TIDAK pernah mengecek saldo Vault Sancay, TIDAK
--  dikirim ke Sancay, dan TIDAK memotong buku Sancay. Penyelesaian pesanan
--  (processing / success / failed) dilakukan lewat topup_order_fulfill (owner /
--  service_role) yang sekaligus mencatat potongan saldo ke buku supplier asalnya.
--
--  Aditif & idempoten. Rollback: supabase/topup-supplier-store-rollback.sql.
--  Tes: supabase/tests/topup-supplier-store.test.sql.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Kolom & urutan ID ──────────────────────────────────────────────────────

alter table public.topup_games
  add column if not exists supplier_id integer references public.topup_suppliers (id) on delete restrict;
alter table public.topup_orders
  add column if not exists supplier_id integer references public.topup_suppliers (id) on delete set null;
alter table public.topup_products
  add column if not exists supplier_coins numeric(12,2);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'topup_products_supplier_coins_check') then
    alter table public.topup_products
      add constraint topup_products_supplier_coins_check check (supplier_coins is null or supplier_coins >= 0);
  end if;
end $$;

create index if not exists topup_games_supplier_idx
  on public.topup_games (supplier_id) where supplier_id is not null;
create index if not exists topup_orders_supplier_idx
  on public.topup_orders (supplier_id, created_at desc) where supplier_id is not null;

create sequence if not exists public.topup_custom_product_id_seq
  as integer start with 1000000000 increment by 1 no cycle;

-- ─── Katalog & halaman beli publik ──────────────────────────────────────────

create or replace function public.topup_game(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when not s.enabled or g.slug is null
                or (g.supplier_id is not null and not coalesce(sup.active, false)) then null
         else jsonb_build_object(
    'slug', g.slug, 'name', g.name, 'category', g.category, 'publisher', g.publisher, 'image', g.image,
    'fields', g.fields, 'note', g.note,
    'nickname', g.nickname_code is not null
                or exists (select 1 from public.topup_games f where f.merge_into = g.slug and f.nickname_code is not null),
    'notice', s.notice, 'fee_by_buyer', s.fee_by_buyer,
    'group', nullif(btrim(g.group_name), ''),
    'variants', case when nullif(btrim(g.group_name), '') is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('slug', v.slug, 'name', v.name,
               'label', coalesce(nullif(btrim(v.variant_label), ''), v.name))
             order by v.sort, v.name)
        from public.topup_games v
        left join public.topup_suppliers vs on vs.id = v.supplier_id
       where v.active and lower(btrim(v.group_name)) = lower(btrim(g.group_name))
         and (v.supplier_id is null or coalesce(vs.active, false))), '[]'::jsonb) end,
    'merged_from', case when p_slug <> g.slug then p_slug end,
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'name', x.name, 'denom_label', x.denom_label, 'description', x.description,
               'price', greatest(coalesce(x.flash_price, x.normal), x.cost),
               -- Batas saldo Vault hanya berlaku untuk game Sancay (supplier_id IS NULL).
               'in_stock', x.in_stock and (g.supplier_id is not null
                                           or not coalesce(s.vault_balance_at > now() - interval '30 minutes'
                                                           and x.cost > s.vault_balance, false)),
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
  left join public.topup_suppliers sup on sup.id = g.supplier_id
  where s.id = 1;
$$;

-- ─── Pembuatan pesanan (toko & manual) ──────────────────────────────────────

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
  sup public.topup_suppliers;
  v public.topup_vouchers;
  fi public.topup_flash_items;
  v_price integer;
  v_disc integer := 0;
  v_code text := nullif(upper(trim(p->>'voucher')), '');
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
  select * into g from public.topup_games where slug = public.topup_root(pr.game_slug);
  if g.slug is null or not g.active or g.merge_into is not null then
    return jsonb_build_object('ok', false, 'error', 'Game ini tidak tersedia.');
  end if;
  if g.supplier_id is not null then
    select * into sup from public.topup_suppliers where id = g.supplier_id;
    if sup.id is null or not sup.active then
      return jsonb_build_object('ok', false, 'error', 'Produk ini sedang tidak tersedia sementara.');
    end if;
  elsif (p->>'vault_balance') ~ '^[0-9]{1,15}$' then
    -- Saldo Vault hanya berlaku untuk produk Sancay (supplier_id IS NULL).
    perform public.topup_vault_balance_set((p->>'vault_balance')::bigint);
    if pr.cost > (p->>'vault_balance')::bigint then
      return jsonb_build_object('ok', false, 'vault_short', true,
        'error', 'Nominal ini sedang tidak tersedia. Pilih nominal lain atau coba lagi nanti.');
    end if;
  end if;
  if g.fields @> '[{"name":"zone","required":true}]'::jsonb and nullif(p->>'zone', '') is null then
    return jsonb_build_object('ok', false, 'error', 'Server atau zone wajib diisi untuk game ini.');
  end if;
  v_price := coalesce(pr.price_override, pr.price);
  fi := public.topup_flash_pick(pr.id);
  if fi.id is not null then v_price := fi.price; end if;
  if v_price < pr.cost then v_price := pr.cost; end if;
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

  if fi.id is not null then
    update public.topup_flash_items t set sold = t.sold + 1
     where t.id = fi.id and (t.quota is null or t.sold < t.quota)
    returning * into fi;
    if fi.id is null then
      if v.code is not null then update public.topup_vouchers set used = used - 1 where code = v.code; end if;
      return jsonb_build_object('ok', false, 'error', 'Kuota flash sale nominal ini baru saja habis. Periksa harga terbaru lalu coba lagi.', 'price_changed', true);
    end if;
  end if;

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
    voucher_code, pay_method, pay_name, pay_expires_at, credit_used, status, paid_at,
    flash_item_id, supplier_id)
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
    fi.id, g.supplier_id)
  returning * into o;
  if v_credit > 0 then
    insert into public.topup_credit_ledger (email, amount, kind, invoice)
    values (v_email, -v_credit, 'spend', o.invoice);
  end if;
  perform public.topup_log(o.invoice, 'created', jsonb_build_object(
    'product', pr.id, 'price', v_price, 'discount', v_disc, 'credit', v_credit, 'flash', fi.id, 'supplier', g.supplier_id));
  return jsonb_build_object('ok', true, 'invoice', o.invoice, 'subtotal', o.total, 'cost', o.cost,
                            'fee_by_buyer', s.fee_by_buyer, 'expiry_min', s.pay_expiry_min,
                            'product_name', o.product_name, 'game_name', o.game_name,
                            'credit_used', v_credit, 'paid', v_paid, 'supplier_id', o.supplier_id);
end;
$$;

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
  v_vault bigint := case when (p->>'vault_balance') ~ '^[0-9]{1,15}$' then (p->>'vault_balance')::bigint end;
  v_platform text;
  v_fee integer := 0;
begin
  if (p->>'request_id') is null or (p->>'actor') is null or (p->>'expect_cost') is null
     or v_received is null or v_received < 0 then
    raise exception 'data order manual tidak lengkap';
  end if;
  perform pg_advisory_xact_lock(hashtext('topup_order_manual'));
  select * into o from public.topup_orders where manual_request = (p->>'request_id')::uuid;
  if o.invoice is not null then
    return jsonb_build_object('ok', true, 'repeat', true, 'invoice', o.invoice);
  end if;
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
  if g.supplier_id is null then
    if v_vault is null then raise exception 'data order manual tidak lengkap'; end if;
    perform public.topup_vault_balance_set(v_vault);
    if pr.cost > v_vault then
      return jsonb_build_object('ok', false, 'error', 'Saldo Vault tidak cukup untuk nominal ini. Order belum dibuat.');
    end if;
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
    manual, manual_by, manual_by_name, manual_note, manual_request, supplier_id)
  values (
    p->>'invoice', p->>'lookup_key', g.slug, g.name, pr.id, coalesce(pr.denom_label, pr.name),
    p->>'target', nullif(p->>'zone', ''), nullif(p->>'nickname', ''),
    nullif(lower(trim(p->>'email')), ''), pr.cost, v_received, v_fee, v_received, 'MANUAL', coalesce(v_platform, 'Pembayaran langsung'), 'paid', now(),
    true, (p->>'actor')::uuid, left(p->>'actor_name', 120), nullif(left(trim(p->>'note'), 300), ''), (p->>'request_id')::uuid, g.supplier_id)
  returning * into o;
  perform public.topup_log(o.invoice, 'manual_created', jsonb_build_object(
    'actor', p->>'actor', 'by', o.manual_by_name, 'received', v_received, 'cost', pr.cost,
    'platform', v_platform, 'fee', v_fee, 'supplier', g.supplier_id));
  return jsonb_build_object('ok', true, 'repeat', false, 'invoice', o.invoice,
                            'game_name', o.game_name, 'product_name', o.product_name, 'supplier_id', o.supplier_id);
end;
$$;

-- ─── Buku Sancay & laporan per supplier ─────────────────────────────────────

-- Pesanan dengan supplier_id non-NULL (mis. RierBux) tidak pernah memotong buku Sancay.
create or replace function public.topup_sancay_book(p_invoice text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_supplier integer; o public.topup_orders; l public.topup_supplier_ledger; v_cost bigint;
begin
  select * into o from public.topup_orders where invoice = p_invoice;
  if o.invoice is null or o.supplier_id is not null then return; end if;
  select id into v_supplier from public.topup_suppliers where auto for update;
  if v_supplier is null then return; end if;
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

-- Laporan per supplier: pesanan toko dengan supplier_id ikut ke supplier-nya, bukan Sancay.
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
      from public.topup_orders
     where ((v_sancay and supplier_id is null) or (not v_sancay and supplier_id = v_id))
       and created_at >= v_from and created_at < v_to
       and coalesce(sn, '') not like 'SANDBOX-%'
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

-- ─── Penyelesaian pesanan supplier luar (service_role, dari topup-admin owner) ─

create or replace function public.topup_order_fulfill(
  p_invoice text, p_status text, p_ref text default null, p_sn text default null,
  p_cost_actual integer default null, p_coins numeric default null,
  p_message text default null, p_actor uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.topup_orders;
  s public.topup_suppliers;
  pr public.topup_products;
  v_coins numeric(16,2);
  v_cost integer;
  v_val bigint;
  v_applied jsonb;
  v_pub text;
begin
  if p_status not in ('processing', 'success', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'Status harus processing, success, atau failed.');
  end if;
  select * into o from public.topup_orders where invoice = p_invoice for update;
  if o.invoice is null then
    return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.');
  end if;
  if o.supplier_id is null then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini memakai Sancay, bukan supplier luar.');
  end if;
  if o.status not in ('paid', 'processing') then
    return jsonb_build_object('ok', false, 'error', 'Status pesanan ini sudah selesai atau belum dibayar.');
  end if;

  v_cost := p_cost_actual;
  if p_status = 'success' then
    select * into s from public.topup_suppliers where id = o.supplier_id for update;
    if s.id is null then
      return jsonb_build_object('ok', false, 'error', 'Supplier pesanan tidak ditemukan.');
    end if;
    select * into pr from public.topup_products where id = o.product_id;
    v_coins := coalesce(p_coins, pr.supplier_coins, o.cost::numeric);
    if v_coins < 0 then
      return jsonb_build_object('ok', false, 'error', 'Jumlah koin atau modal supplier tidak boleh negatif.');
    end if;
    if s.direct then
      v_cost := coalesce(p_cost_actual, round(v_coins)::integer, o.cost);
    elsif v_coins > 0 and not exists (
      select 1 from public.topup_supplier_ledger l
       where l.invoice = o.invoice and l.kind = 'order'
         and not exists (select 1 from public.topup_supplier_ledger r where r.reverses = l.id)
    ) then
      if v_coins > s.coins then
        return jsonb_build_object('ok', false, 'error',
          format('Saldo %s tercatat (%s %s) tidak cukup untuk %s %s. Catat top up saldo dulu di /admin/topup/supplier.',
            s.name, s.coins, s.unit, v_coins, s.unit));
      end if;
      v_val := public.topup_supplier_value_out(s, v_coins);
      perform public.topup_supplier_post(s.id, 'order', -v_coins, -v_val, jsonb_build_object(
        'invoice', o.invoice, 'request_id', gen_random_uuid(),
        'note', coalesce(nullif(left(btrim(p_ref), 120), ''), o.game_name || ' ' || o.product_name),
        'occurred_at', now()));
      v_cost := coalesce(p_cost_actual, v_val::integer);
    end if;
  end if;

  v_pub := case when p_status = 'failed'
    then coalesce(nullif(left(btrim(p_message), 300), ''), 'Pesanan gagal diproses. Pilih cara pengembalian dana di halaman pesanan.')
    else null end;

  v_applied := public.topup_order_apply(
    p_invoice, p_status, nullif(left(btrim(p_ref), 120), ''), nullif(left(btrim(p_sn), 200), ''),
    case when p_status = 'failed' then 'SUPPLIER_FAILED' else null end,
    nullif(left(btrim(p_message), 500), ''), v_pub, v_cost);

  perform public.topup_log(p_invoice, 'supplier_fulfill', jsonb_build_object(
    'actor', p_actor, 'supplier', o.supplier_id, 'status', p_status,
    'ref', nullif(left(btrim(p_ref), 120), ''), 'coins', v_coins, 'cost', v_cost));

  return jsonb_build_object(
    'ok', true,
    'order', v_applied->'order',
    'became_final', coalesce((v_applied->>'became_final')::boolean, false));
end;
$$;

-- ─── Proteksi Gabung Pack & daftar CMS ──────────────────────────────────────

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
  if r.supplier_id is not null then return jsonb_build_object('ok', false, 'error', 'Game supplier luar tidak memakai Gabung Pack Sancay.'); end if;
  if r.merge_into is not null then return jsonb_build_object('ok', false, 'error', 'Game induk sudah digabung ke game lain.'); end if;
  foreach v_slug in array coalesce(p_members, '{}') loop
    select * into m from public.topup_games where slug = v_slug for update;
    if m.slug is null then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'tidak ditemukan');
    elsif m.supplier_id is not null then
      v_skip := v_skip || jsonb_build_object('slug', v_slug, 'reason', 'bukan game Sancay');
    elsif m.slug = r.slug or m.merge_into = r.slug then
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
    from public.topup_games g
   where g.supplier_id is null;
$$;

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
           sup.name as supplier_name,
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
      left join public.topup_suppliers sup on sup.id = g.supplier_id
     where (v_q is null or g.name ilike '%' || v_q || '%' or g.slug ilike '%' || v_q || '%')
       and (v_tag is null or v_tag = any (g.store_tags))
       and (not v_pop or g.popular or g.popular_rank is not null)
  ), f as (
    select * from base b
     where case v_status
             when 'active' then b.active and b.merge_into is null
             when 'inactive' then not b.active and b.merge_into is null
             when 'supplier' then b.supplier_id is not null
             when 'merged' then b.merge_into is not null
             when 'roots' then b.members > 0
             when 'review' then (b.stat->>'review')::integer > 0
             when 'nostock' then (b.stat->>'sold')::integer > 0 and (b.stat->>'out')::integer >= (b.stat->>'sold')::integer
             when 'empty' then (b.stat->>'sold')::integer = 0
             else true end
  ), o as (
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
                    'pack', x.sancay_pack, 'supplier_id', x.supplier_id, 'supplier_name', x.supplier_name,
                    'active', x.active, 'popular', x.popular, 'popular_rank', x.popular_rank,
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
      select jsonb_agg(jsonb_build_object(
               'slug', g.slug, 'name', g.name, 'pack', g.sancay_pack,
               'supplier_id', g.supplier_id, 'supplier_name', sup.name, 'supplier_unit', sup.unit,
               'active', g.active, 'root', g.slug = v_root, 'fields', g.fields, 'synced_at', g.synced_at)
               order by g.slug = v_root desc, g.slug)
        from public.topup_games g
        left join public.topup_suppliers sup on sup.id = g.supplier_id
       where g.slug = v_root or g.merge_into = v_root), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'game_slug', p.game_slug, 'code', p.code, 'name', p.name, 'denom_label', p.denom_label,
               'cost', p.cost, 'supplier_coins', p.supplier_coins, 'price', p.price, 'price_override', p.price_override,
               'in_stock', p.in_stock, 'active', p.active, 'gone', p.gone, 'dup_of', p.dup_of,
               'match_key', p.match_key, 'match_ok', p.match_ok, 'match_override', p.match_override, 'sort', p.sort)
             order by p.sort, p.cost, p.id)
        from public.topup_products p
       where p.game_slug in (select g.slug from public.topup_games g where g.slug = v_root or g.merge_into = v_root)), '[]'::jsonb));
end;
$$;

-- ─── Kelola produk supplier luar dari CMS (editor) ──────────────────────────

create or replace function public.topup_custom_game_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p->>'slug', '')));
  v_name text := btrim(coalesce(p->>'name', ''));
  v_supplier_id integer := case when (p->>'supplier_id') ~ '^[0-9]{1,9}$' then (p->>'supplier_id')::integer end;
  v_sup public.topup_suppliers;
  v_existing public.topup_games;
  v_image text := nullif(btrim(coalesce(p->>'image', '')), '');
  v_fields jsonb := case when jsonb_typeof(p->'fields') = 'array' and jsonb_array_length(p->'fields') > 0
                         then p->'fields'
                         else '[{"name":"target","label":"Username","required":true}]'::jsonb end;
  v_tags text[] := coalesce(
    nullif(array(
      select t from jsonb_array_elements_text(coalesce(p->'store_tags', '[]'::jsonb)) t
       where t in ('mobile','pc','konsol','rpg','voucher','aplikasi','lainnya')
       limit 4
    ), '{}'::text[]),
    array['mobile']::text[]);
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{0,99}$' then return jsonb_build_object('ok', false, 'error', 'Slug hanya huruf kecil, angka, dan tanda hubung.'); end if;
  if char_length(v_name) not between 1 and 120 then return jsonb_build_object('ok', false, 'error', 'Nama game wajib 1 sampai 120 karakter.'); end if;
  if v_image is not null and v_image !~ '^https://' then return jsonb_build_object('ok', false, 'error', 'Alamat gambar harus diawali https://.'); end if;
  select * into v_sup from public.topup_suppliers where id = v_supplier_id and not auto;
  if v_sup.id is null then return jsonb_build_object('ok', false, 'error', 'Pilih supplier luar yang terdaftar di CMS.'); end if;
  select * into v_existing from public.topup_games where slug = v_slug;
  if v_existing.slug is not null and v_existing.supplier_id is null then
    return jsonb_build_object('ok', false, 'error', 'Slug ini sudah dipakai game Sancay.');
  end if;

  insert into public.topup_games (
    slug, name, supplier_id, category, publisher, image, fields, active, popular,
    group_name, variant_label, note, store_tags, tags_locked, synced_at)
  values (
    v_slug, v_name, v_sup.id,
    nullif(left(btrim(coalesce(p->>'category', 'Game')), 40), ''),
    nullif(left(btrim(coalesce(p->>'publisher', '')), 80), ''),
    v_image, v_fields, coalesce((p->>'active')::boolean, false), coalesce((p->>'popular')::boolean, false),
    nullif(left(btrim(coalesce(p->>'group_name', '')), 60), ''),
    nullif(left(btrim(coalesce(p->>'variant_label', '')), 40), ''),
    nullif(left(btrim(coalesce(p->>'note', '')), 500), ''),
    v_tags, true, now())
  on conflict (slug) do update set
    name = excluded.name,
    supplier_id = excluded.supplier_id,
    category = excluded.category,
    publisher = excluded.publisher,
    image = coalesce(excluded.image, public.topup_games.image),
    fields = excluded.fields,
    note = excluded.note,
    synced_at = now();

  perform public.topup_reprice(v_slug);
  perform public.topup_refresh_price(v_slug);
  return jsonb_build_object('ok', true, 'slug', v_slug, 'supplier_id', v_sup.id, 'supplier_name', v_sup.name);
end;
$$;

create or replace function public.topup_custom_product_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(p->>'game_slug', '')));
  g public.topup_games;
  s public.topup_settings;
  v_id integer := case when (p->>'id') ~ '^[0-9]{1,10}$' then (p->>'id')::integer end;
  v_name text := btrim(coalesce(p->>'name', ''));
  v_denom text := nullif(btrim(coalesce(p->>'denom_label', '')), '');
  v_code text := nullif(left(btrim(coalesce(p->>'code', '')), 60), '');
  v_cost integer := case when (p->>'cost') ~ '^[0-9]{1,9}$' then (p->>'cost')::integer end;
  v_coins numeric(12,2) := case when (p->>'supplier_coins') ~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' then (p->>'supplier_coins')::numeric(12,2) end;
  v_over integer := case when (p->>'price_override') ~ '^[0-9]{1,9}$' then (p->>'price_override')::integer end;
  v_sort integer := coalesce(case when (p->>'sort') ~ '^-?[0-9]{1,6}$' then (p->>'sort')::integer end, 0);
  v_pct numeric; v_flat numeric; v_round integer; v_price integer;
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  select * into g from public.topup_games where slug = v_slug;
  if g.slug is null or g.supplier_id is null then
    return jsonb_build_object('ok', false, 'error', 'Game bukan produk supplier luar.');
  end if;
  if char_length(v_name) not between 1 and 120 then
    return jsonb_build_object('ok', false, 'error', 'Nama nominal wajib diisi (maks. 120 karakter).');
  end if;
  if v_cost is null or v_cost <= 0 then
    return jsonb_build_object('ok', false, 'error', 'Modal harus lebih dari Rp0.');
  end if;
  select * into s from public.topup_settings where id = 1;
  v_pct := coalesce(g.markup_pct, s.markup_pct, 0);
  v_flat := coalesce(g.markup_flat, s.markup_flat, 0);
  v_round := greatest(1, coalesce(s.round_to, 100));
  v_price := greatest(v_cost, (ceil((v_cost * (1 + greatest(0, v_pct) / 100) + greatest(0, v_flat)) / v_round) * v_round)::integer);

  if v_id is null then
    v_id := nextval('public.topup_custom_product_id_seq')::integer;
    insert into public.topup_products (
      id, game_slug, code, name, denom_label, description, cost, supplier_coins,
      price, price_override, in_stock, active, gone, sort, synced_at)
    values (
      v_id, g.slug, v_code, v_name, coalesce(v_denom, v_name),
      nullif(left(btrim(coalesce(p->>'description', '')), 200), ''),
      v_cost, coalesce(v_coins, v_cost::numeric), v_price, v_over,
      coalesce((p->>'in_stock')::boolean, true), coalesce((p->>'active')::boolean, true),
      false, v_sort, now());
  else
    update public.topup_products
       set code = coalesce(v_code, code),
           name = v_name,
           denom_label = coalesce(v_denom, v_name),
           cost = v_cost,
           supplier_coins = coalesce(v_coins, v_cost::numeric),
           price = v_price,
           price_override = v_over,
           in_stock = coalesce((p->>'in_stock')::boolean, in_stock),
           active = coalesce((p->>'active')::boolean, active),
           sort = v_sort,
           synced_at = now()
     where id = v_id and game_slug = g.slug;
    if not found then return jsonb_build_object('ok', false, 'error', 'Nominal tidak ditemukan pada game ini.'); end if;
  end if;

  update public.topup_games set synced_at = now() where slug = g.slug;
  perform public.topup_dedupe(g.slug);
  perform public.topup_refresh_price(g.slug);
  return jsonb_build_object('ok', true, 'id', v_id, 'price', v_price);
end;
$$;

create or replace function public.topup_custom_product_delete(p_id integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_slug text;
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  select p.game_slug into v_slug
    from public.topup_products p
    join public.topup_games g on g.slug = p.game_slug
   where p.id = p_id and g.supplier_id is not null;
  if v_slug is null then return jsonb_build_object('ok', false, 'error', 'Nominal supplier luar tidak ditemukan.'); end if;
  delete from public.topup_products where id = p_id;
  perform public.topup_dedupe(v_slug);
  perform public.topup_refresh_price(v_slug);
  return jsonb_build_object('ok', true);
end;
$$;

-- Hitung ulang modal dan harga semua nominal berbasis jumlah (kode `robux:<jumlah>`) dari satu tarif per unit.
create or replace function public.topup_custom_reprice_rate(p_slug text, p_rate numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare g public.topup_games; v_updated integer;
begin
  if not public.is_admin_editor() then raise exception 'khusus editor' using errcode = '42501'; end if;
  if p_rate is null or p_rate <= 0 or p_rate > 100000 then
    return jsonb_build_object('ok', false, 'error', 'Tarif per unit tidak valid.');
  end if;
  select * into g from public.topup_games where slug = p_slug and supplier_id is not null;
  if g.slug is null then return jsonb_build_object('ok', false, 'error', 'Game supplier luar tidak ditemukan.'); end if;
  update public.topup_products
     set cost = greatest(1, ceil(substring(code from '^robux:([0-9]+)$')::numeric * p_rate)::integer),
         supplier_coins = round(substring(code from '^robux:([0-9]+)$')::numeric * p_rate, 2),
         synced_at = now()
   where game_slug = g.slug and code ~ '^robux:[0-9]+$';
  get diagnostics v_updated = row_count;
  perform public.topup_reprice(g.slug);
  perform public.topup_refresh_price(g.slug);
  update public.topup_games set synced_at = now() where slug = g.slug;
  return jsonb_build_object('ok', true, 'updated', v_updated);
end;
$$;

-- Sinkron otomatis kurs Rp/Robux dan status stok dari bot VPS (hanya service_role).
-- Hanya menulis baris yang modal, koin supplier, atau status stoknya benar-benar berubah.
create or replace function public.topup_custom_reprice_bot(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text := lower(btrim(coalesce(nullif(p->>'slug', ''), 'roblox-via-username')));
  v_rate numeric := case when (p->>'rate') ~ '^[0-9]+(\.[0-9]+)?$' then (p->>'rate')::numeric end;
  v_avail boolean := coalesce((p->>'available')::boolean, true);
  v_stock integer := case when (p->>'stock') ~ '^[0-9]{1,9}$' then (p->>'stock')::integer end;
  v_min integer := coalesce(case when (p->>'min_qty') ~ '^[0-9]{1,9}$' then greatest(1, (p->>'min_qty')::integer) end, 1);
  g public.topup_games;
  v_updated integer;
begin
  if v_rate is null or v_rate <= 0 or v_rate > 100000 then
    return jsonb_build_object('ok', false, 'error', 'Tarif per unit tidak valid.');
  end if;
  select * into g from public.topup_games where slug = v_slug and supplier_id is not null;
  if g.slug is null then
    return jsonb_build_object('ok', false, 'error', 'Game supplier luar tidak ditemukan.');
  end if;

  with calc as (
    select id,
           greatest(1, ceil(qty::numeric * v_rate)::integer) as new_cost,
           round(qty::numeric * v_rate, 2) as new_coins,
           (v_avail and qty >= v_min and (v_stock is null or qty <= v_stock)) as new_stock
      from (
        select id, substring(code from '^robux:([0-9]+)$')::integer as qty
          from public.topup_products
         where game_slug = g.slug and code ~ '^robux:[0-9]+$'
      ) q
  )
  update public.topup_products t
     set cost = c.new_cost,
         supplier_coins = c.new_coins,
         in_stock = c.new_stock,
         synced_at = now()
    from calc c
   where t.id = c.id
     and (t.cost is distinct from c.new_cost
       or t.supplier_coins is distinct from c.new_coins
       or t.in_stock is distinct from c.new_stock);

  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    perform public.topup_reprice(g.slug);
    perform public.topup_refresh_price(g.slug);
    update public.topup_games set synced_at = now() where slug = g.slug;
  end if;
  return jsonb_build_object('ok', true, 'slug', g.slug, 'updated', v_updated, 'changed', v_updated > 0);
end;
$$;

-- ─── Hak akses ──────────────────────────────────────────────────────────────

revoke execute on function public.topup_order_fulfill(text, text, text, text, integer, numeric, text, uuid) from public, anon, authenticated;
grant execute on function public.topup_order_fulfill(text, text, text, text, integer, numeric, text, uuid) to service_role;
revoke execute on function public.topup_custom_reprice_bot(jsonb) from public, anon, authenticated;
grant execute on function public.topup_custom_reprice_bot(jsonb) to service_role;

revoke execute on function public.topup_custom_game_save(jsonb) from public, anon;
grant execute on function public.topup_custom_game_save(jsonb) to authenticated;
revoke execute on function public.topup_custom_product_save(jsonb) from public, anon;
grant execute on function public.topup_custom_product_save(jsonb) to authenticated;
revoke execute on function public.topup_custom_product_delete(integer) from public, anon;
grant execute on function public.topup_custom_product_delete(integer) to authenticated;
revoke execute on function public.topup_custom_reprice_rate(text, numeric) from public, anon;
grant execute on function public.topup_custom_reprice_rate(text, numeric) to authenticated;

revoke execute on function public.topup_game(text) from public;
grant execute on function public.topup_game(text) to anon, authenticated, service_role;
revoke execute on function public.topup_order_create(jsonb) from public, anon, authenticated;
grant execute on function public.topup_order_create(jsonb) to service_role;
revoke execute on function public.topup_order_create_manual(jsonb) from public, anon, authenticated;
grant execute on function public.topup_order_create_manual(jsonb) to service_role;
revoke execute on function public.topup_sancay_book(text) from public, anon, authenticated;
grant execute on function public.topup_sancay_book(text) to service_role;
revoke execute on function public.topup_supplier_report(date, date, integer) from public, anon;
grant execute on function public.topup_supplier_report(date, date, integer) to authenticated;
revoke execute on function public.topup_merge_apply(text, text[]) from public, anon, authenticated;
grant execute on function public.topup_merge_apply(text, text[]) to service_role;
revoke execute on function public.topup_family_candidates() from public, anon, authenticated;
grant execute on function public.topup_family_candidates() to service_role;
revoke execute on function public.topup_admin_games(jsonb) from public, anon;
grant execute on function public.topup_admin_games(jsonb) to authenticated;
revoke execute on function public.topup_admin_family(text) from public, anon;
grant execute on function public.topup_admin_family(text) to authenticated;
