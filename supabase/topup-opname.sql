-- ════════════════════════════════════════════════════════════════════════════
--  Vanillate Store — Opname & Daftar Member Pembeli (khusus owner CMS)
--  Skema aditif & idempoten. Bergantung pada supabase/topup.sql dan is_owner().
--  Rollback: supabase/topup-opname-rollback.sql
--  Tes:      supabase/tests/topup-opname.test.sql
--
--  Tiga RPC baca sesuai permintaan (tanpa polling, tanpa tabel baru):
--    1. topup_buyer_opname()         — ringkasan saldo pembeli & cek kecocokan
--                                      antara topup_credit_ledger dan topup_orders.
--    2. topup_buyer_list(...)        — daftar member pembeli per email (cari,
--                                      saring, halaman 30 baris).
--    3. topup_buyer_detail(p_email)  — rincian saldo, mutasi ledger, pesanan,
--                                      dan temuan selisih untuk satu email.
-- ════════════════════════════════════════════════════════════════════════════

create index if not exists topup_orders_email_lower_idx
  on public.topup_orders (lower(btrim(contact_email)), created_at desc)
  where contact_email is not null;

-- ─── 1. Cek opname saldo member pembeli ─────────────────────────────────────
create or replace function public.topup_buyer_opname()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_totals jsonb;
  v_mismatches jsonb;
  v_mismatch_count integer;
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;

  with emails as (
    select lower(btrim(contact_email)) as email
      from public.topup_orders
     where contact_email is not null and btrim(contact_email) <> ''
    union
    select email from public.topup_credit_ledger
  ),
  balances as (
    select email, sum(amount)::bigint as bal
      from public.topup_credit_ledger
     group by email
  ),
  verified as (
    select distinct lower(btrim(email)) as email
      from auth.users
     where email is not null and email_confirmed_at is not null
  ),
  need_ref as (
    select count(*)::integer as cnt,
           coalesce(sum(total + credit_used), 0)::bigint as amt
      from public.topup_orders
     where status = 'failed'
       and paid_at is not null
       and total + credit_used > 0
       and coalesce(sn, '') not like 'SANDBOX-%'
  )
  select jsonb_build_object(
    'buyers', (select count(*)::integer from emails),
    'verified_buyers', (select count(*)::integer from emails e join verified v on v.email = e.email),
    'credit_holders', (select count(*)::integer from balances where bal > 0),
    'credit_outstanding', coalesce((select sum(bal) from balances), 0),
    'credit_in', coalesce((select sum(amount) from public.topup_credit_ledger where amount > 0), 0),
    'credit_out', coalesce((select sum(-amount) from public.topup_credit_ledger where amount < 0), 0),
    'ledger_entries', (select count(*)::integer from public.topup_credit_ledger),
    'need_refund_count', (select cnt from need_ref),
    'need_refund_amount', (select amt from need_ref)
  ) into v_totals;

  with ledger_by_inv as (
    select invoice,
           coalesce(sum(amount) filter (where kind = 'spend'), 0)::bigint as spend_amt,
           coalesce(sum(amount) filter (where kind = 'return'), 0)::bigint as return_amt,
           coalesce(sum(amount) filter (where kind = 'refund'), 0)::bigint as refund_amt,
           coalesce(sum(amount) filter (where kind = 'late'), 0)::bigint as late_amt
      from public.topup_credit_ledger
     where invoice is not null
     group by invoice
  ),
  ledger_by_wd as (
    select withdrawal_id,
           coalesce(sum(amount) filter (where kind = 'withdraw_hold'), 0)::bigint as hold_amt,
           coalesce(sum(amount) filter (where kind = 'withdraw_refund'), 0)::bigint as refund_amt
      from public.topup_credit_ledger
     where withdrawal_id is not null
     group by withdrawal_id
  ),
  raw_mismatches as (
    -- 1. Saldo negatif untuk sebuah email
    select 'negative_balance'::text as code,
           email,
           null::text as invoice,
           0::bigint as expected,
           sum(amount)::bigint as actual,
           'Total saldo di buku saldo bernilai negatif.'::text as detail
      from public.topup_credit_ledger
     group by email
    having sum(amount) < 0

    union all

    -- 2. Pemakaian saldo di pesanan tidak cocok dengan baris spend di buku saldo
    select 'missing_spend'::text as code,
           lower(btrim(o.contact_email)) as email,
           o.invoice,
           (-o.credit_used)::bigint as expected,
           coalesce(l.spend_amt, 0)::bigint as actual,
           'Pemakaian saldo di pesanan tidak cocok dengan catatan spend.'::text as detail
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where (o.credit_used > 0 or coalesce(l.spend_amt, 0) <> 0)
       and coalesce(l.spend_amt, 0) <> -o.credit_used

    union all

    -- 3. Pesanan kedaluwarsa atau refund transfer yang memakai saldo tetapi belum ada baris return
    select 'missing_return'::text as code,
           lower(btrim(o.contact_email)) as email,
           o.invoice,
           o.credit_used::bigint as expected,
           coalesce(l.return_amt, 0)::bigint as actual,
           'Bagian saldo yang dipakai belum tercatat kembali di buku saldo.'::text as detail
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where o.credit_used > 0
       and (
         o.status = 'expired'
         or (o.status in ('failed', 'refunded') and o.refund_choice = 'transfer')
       )
       and coalesce(l.return_amt, 0) <> o.credit_used

    union all

    -- 4. Pesanan refunded ke saldo tidak cocok dengan total kredit masuk (refund + return + late)
    select 'missing_refund_credit'::text as code,
           lower(btrim(o.contact_email)) as email,
           o.invoice,
           (o.total + o.credit_used)::bigint as expected,
           (coalesce(l.refund_amt, 0) + coalesce(l.return_amt, 0) + coalesce(l.late_amt, 0))::bigint as actual,
           'Pengembalian dana ke saldo tidak cocok dengan nominal pesanan.'::text as detail
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where o.status = 'refunded'
       and o.refund_choice = 'credit'
       and o.paid_at is not null
       and (o.total + o.credit_used) > 0
       and (coalesce(l.refund_amt, 0) + coalesce(l.return_amt, 0) + coalesce(l.late_amt, 0)) <> (o.total + o.credit_used)

    union all

    -- 5. Email di buku saldo berbeda dengan email pesanan
    select 'email_mismatch'::text as code,
           l.email,
           l.invoice,
           0::bigint as expected,
           l.amount::bigint as actual,
           'Email pada buku saldo berbeda dari email pesanan.'::text as detail
      from public.topup_credit_ledger l
      join public.topup_orders o on o.invoice = l.invoice
     where l.invoice is not null
       and (o.contact_email is null or l.email <> lower(btrim(o.contact_email)))

    union all

    -- 6. Penarikan saldo belum tercatat hold di buku saldo
    select 'missing_withdraw_hold'::text as code,
           w.email,
           w.ref as invoice,
           (-w.amount)::bigint as expected,
           coalesce(lw.hold_amt, 0)::bigint as actual,
           'Penarikan saldo tidak cocok dengan catatan withdraw_hold di buku saldo.'::text as detail
      from public.topup_credit_withdrawals w
      left join ledger_by_wd lw on lw.withdrawal_id = w.id
     where coalesce(lw.hold_amt, 0) <> -w.amount

    union all

    -- 7. Penarikan ditolak/dibatalkan belum mengembalikan saldo, atau penarikan aktif/berhasil punya refund
    select 'missing_withdraw_refund'::text as code,
           w.email,
           w.ref as invoice,
           (case when w.status in ('rejected', 'cancelled') then w.amount else 0 end)::bigint as expected,
           coalesce(lw.refund_amt, 0)::bigint as actual,
           'Catatan pengembalian saldo penarikan tidak cocok dengan status penarikan.'::text as detail
      from public.topup_credit_withdrawals w
      left join ledger_by_wd lw on lw.withdrawal_id = w.id
     where coalesce(lw.refund_amt, 0) <> (case when w.status in ('rejected', 'cancelled') then w.amount else 0 end)
  )
  select count(*)::integer,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'code', m.code,
             'email', m.email,
             'invoice', m.invoice,
             'expected', m.expected,
             'actual', m.actual,
             'detail', m.detail
           ) order by m.code, m.email, m.invoice)
             from (select * from raw_mismatches order by code, email, invoice limit 100) m
         ), '[]'::jsonb)
    into v_mismatch_count, v_mismatches
    from raw_mismatches;

  return jsonb_build_object(
    'ok', v_mismatch_count = 0,
    'checked_at', now(),
    'totals', v_totals,
    'mismatch_count', v_mismatch_count,
    'mismatches', v_mismatches
  );
end;
$$;

-- ─── 2. Daftar member pembeli (cari, saring, halaman 30 baris) ──────────────
create or replace function public.topup_buyer_list(
  p_search text default null,
  p_filter text default 'all',
  p_page integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_filter text := coalesce(nullif(btrim(p_filter), ''), 'all');
  v_page integer := greatest(0, coalesce(p_page, 0));
  v_q text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_like text;
  v_total integer;
  v_rows jsonb;
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;
  if v_filter not in ('all', 'credit', 'verified', 'need_refund') then
    raise exception 'saringan tidak valid';
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  with ord as (
    select lower(btrim(contact_email)) as email,
           count(*)::integer as orders_count,
           count(*) filter (where status = 'success' and coalesce(sn, '') not like 'SANDBOX-%')::integer as success_count,
           coalesce(sum(total + credit_used) filter (where status = 'success' and coalesce(sn, '') not like 'SANDBOX-%'), 0)::bigint as total_spent,
           coalesce(sum(credit_used) filter (where status = 'success' and coalesce(sn, '') not like 'SANDBOX-%'), 0)::bigint as credit_used_total,
           count(*) filter (where status = 'failed' and paid_at is not null and total + credit_used > 0 and coalesce(sn, '') not like 'SANDBOX-%')::integer as need_refund_count,
           max(created_at) as last_order_at
      from public.topup_orders
     where contact_email is not null and btrim(contact_email) <> ''
     group by lower(btrim(contact_email))
  ),
  led as (
    select email,
           coalesce(sum(amount), 0)::bigint as balance,
           count(*)::integer as ledger_count,
           max(created_at) as last_ledger_at
      from public.topup_credit_ledger
     group by email
  ),
  verified as (
    select distinct lower(btrim(email)) as email
      from auth.users
     where email is not null and email_confirmed_at is not null
  ),
  merged as (
    select coalesce(o.email, l.email) as email,
           (v.email is not null) as verified,
           coalesce(l.balance, 0)::bigint as balance,
           coalesce(o.orders_count, 0)::integer as orders_count,
           coalesce(o.success_count, 0)::integer as success_count,
           coalesce(o.total_spent, 0)::bigint as total_spent,
           coalesce(o.credit_used_total, 0)::bigint as credit_used_total,
           coalesce(o.need_refund_count, 0)::integer as need_refund_count,
           coalesce(l.ledger_count, 0)::integer as ledger_count,
           greatest(o.last_order_at, l.last_ledger_at) as last_activity
      from ord o
      full outer join led l on l.email = o.email
      left join verified v on v.email = coalesce(o.email, l.email)
  ),
  filtered as (
    select *
      from merged
     where (v_like is null or email like v_like escape '\')
       and (
         v_filter = 'all'
         or (v_filter = 'credit' and balance <> 0)
         or (v_filter = 'verified' and verified)
         or (v_filter = 'need_refund' and need_refund_count > 0)
       )
  ),
  paged as (
    select *,
           row_number() over (
             order by
               case when v_filter = 'credit' then balance else 0 end desc,
               last_activity desc nulls last,
               email asc
           ) as rn
      from filtered
     order by
       case when v_filter = 'credit' then balance else 0 end desc,
       last_activity desc nulls last,
       email asc
     offset v_page * 30
     limit 30
  )
  select (select count(*)::integer from filtered),
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'email', p.email,
             'verified', p.verified,
             'balance', p.balance,
             'orders_count', p.orders_count,
             'success_count', p.success_count,
             'total_spent', p.total_spent,
             'credit_used_total', p.credit_used_total,
             'need_refund_count', p.need_refund_count,
             'ledger_count', p.ledger_count,
             'last_activity', p.last_activity
           ) order by p.rn) from paged p
         ), '[]'::jsonb)
    into v_total, v_rows;

  return jsonb_build_object(
    'rows', v_rows,
    'total_match', v_total,
    'page', v_page,
    'has_more', (v_page + 1) * 30 < v_total
  );
end;
$$;

-- ─── 3. Rincian satu member pembeli (saldo, buku saldo, pesanan, selisih) ───
create or replace function public.topup_buyer_detail(p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_verified boolean;
  v_summary jsonb;
  v_ledger jsonb;
  v_orders jsonb;
  v_mismatches jsonb;
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;
  if v_email = '' or char_length(v_email) > 120 then
    raise exception 'email tidak valid';
  end if;

  select exists(
    select 1 from auth.users
     where email is not null and lower(btrim(email)) = v_email and email_confirmed_at is not null
  ) into v_verified;

  select jsonb_build_object(
    'email', v_email,
    'verified', v_verified,
    'balance', coalesce((select sum(amount)::bigint from public.topup_credit_ledger where email = v_email), 0),
    'credit_in', coalesce((select sum(amount)::bigint from public.topup_credit_ledger where email = v_email and amount > 0), 0),
    'credit_out', coalesce((select sum(-amount)::bigint from public.topup_credit_ledger where email = v_email and amount < 0), 0),
    'ledger_count', (select count(*)::integer from public.topup_credit_ledger where email = v_email),
    'orders_count', (select count(*)::integer from public.topup_orders where lower(btrim(contact_email)) = v_email),
    'success_count', (select count(*)::integer from public.topup_orders where lower(btrim(contact_email)) = v_email and status = 'success' and coalesce(sn, '') not like 'SANDBOX-%'),
    'total_spent', coalesce((select sum(total + credit_used)::bigint from public.topup_orders where lower(btrim(contact_email)) = v_email and status = 'success' and coalesce(sn, '') not like 'SANDBOX-%'), 0),
    'need_refund_count', (select count(*)::integer from public.topup_orders where lower(btrim(contact_email)) = v_email and status = 'failed' and paid_at is not null and total + credit_used > 0 and coalesce(sn, '') not like 'SANDBOX-%')
  ) into v_summary;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'kind', l.kind,
    'amount', l.amount,
    'invoice', coalesce(l.invoice, w.ref),
    'note', l.note,
    'created_at', l.created_at
  ) order by l.id desc), '[]'::jsonb)
    into v_ledger
    from (
      select * from public.topup_credit_ledger
       where email = v_email
       order by id desc
       limit 50
    ) l
    left join public.topup_credit_withdrawals w on w.id = l.withdrawal_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'invoice', o.invoice,
    'game_name', o.game_name,
    'product_name', o.product_name,
    'target', o.target,
    'total', o.total,
    'credit_used', o.credit_used,
    'status', o.status,
    'refund_choice', o.refund_choice,
    'manual', o.manual,
    'paid_at', o.paid_at,
    'created_at', o.created_at
  ) order by o.created_at desc), '[]'::jsonb)
    into v_orders
    from (
      select * from public.topup_orders
       where lower(btrim(contact_email)) = v_email
       order by created_at desc
       limit 30
    ) o;

  with ledger_by_inv as (
    select invoice,
           coalesce(sum(amount) filter (where kind = 'spend'), 0)::bigint as spend_amt,
           coalesce(sum(amount) filter (where kind = 'return'), 0)::bigint as return_amt,
           coalesce(sum(amount) filter (where kind = 'refund'), 0)::bigint as refund_amt,
           coalesce(sum(amount) filter (where kind = 'late'), 0)::bigint as late_amt
      from public.topup_credit_ledger
     where invoice is not null
       and (email = v_email
            or invoice in (select invoice from public.topup_orders where lower(btrim(contact_email)) = v_email))
     group by invoice
  ),
  ledger_by_wd as (
    select withdrawal_id,
           coalesce(sum(amount) filter (where kind = 'withdraw_hold'), 0)::bigint as hold_amt,
           coalesce(sum(amount) filter (where kind = 'withdraw_refund'), 0)::bigint as refund_amt
      from public.topup_credit_ledger
     where withdrawal_id is not null and email = v_email
     group by withdrawal_id
  ),
  m as (
    select 'negative_balance'::text as code, null::text as invoice, 0::bigint as expected, sum(amount)::bigint as actual,
           'Total saldo di buku saldo bernilai negatif.'::text as detail
      from public.topup_credit_ledger
     where email = v_email
    having sum(amount) < 0

    union all

    select 'missing_spend', o.invoice, (-o.credit_used)::bigint, coalesce(l.spend_amt, 0)::bigint,
           'Pemakaian saldo di pesanan tidak cocok dengan catatan spend.'
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where lower(btrim(o.contact_email)) = v_email
       and (o.credit_used > 0 or coalesce(l.spend_amt, 0) <> 0)
       and coalesce(l.spend_amt, 0) <> -o.credit_used

    union all

    select 'missing_return', o.invoice, o.credit_used::bigint, coalesce(l.return_amt, 0)::bigint,
           'Bagian saldo yang dipakai belum tercatat kembali di buku saldo.'
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where lower(btrim(o.contact_email)) = v_email
       and o.credit_used > 0
       and (
         o.status = 'expired'
         or (o.status in ('failed', 'refunded') and o.refund_choice = 'transfer')
       )
       and coalesce(l.return_amt, 0) <> o.credit_used

    union all

    select 'missing_refund_credit', o.invoice, (o.total + o.credit_used)::bigint,
           (coalesce(l.refund_amt, 0) + coalesce(l.return_amt, 0) + coalesce(l.late_amt, 0))::bigint,
           'Pengembalian dana ke saldo tidak cocok dengan nominal pesanan.'
      from public.topup_orders o
      left join ledger_by_inv l on l.invoice = o.invoice
     where lower(btrim(o.contact_email)) = v_email
       and o.status = 'refunded'
       and o.refund_choice = 'credit'
       and o.paid_at is not null
       and (o.total + o.credit_used) > 0
       and (coalesce(l.refund_amt, 0) + coalesce(l.return_amt, 0) + coalesce(l.late_amt, 0)) <> (o.total + o.credit_used)

    union all

    select 'email_mismatch', l.invoice, 0::bigint, l.amount::bigint,
           'Email pada buku saldo berbeda dari email pesanan.'
      from public.topup_credit_ledger l
      join public.topup_orders o on o.invoice = l.invoice
     where l.invoice is not null
       and (l.email = v_email or lower(btrim(o.contact_email)) = v_email)
       and (o.contact_email is null or l.email <> lower(btrim(o.contact_email)))

    union all

    select 'missing_withdraw_hold', w.ref, (-w.amount)::bigint, coalesce(lw.hold_amt, 0)::bigint,
           'Penarikan saldo tidak cocok dengan catatan withdraw_hold di buku saldo.'
      from public.topup_credit_withdrawals w
      left join ledger_by_wd lw on lw.withdrawal_id = w.id
     where w.email = v_email and coalesce(lw.hold_amt, 0) <> -w.amount

    union all

    select 'missing_withdraw_refund', w.ref,
           (case when w.status in ('rejected', 'cancelled') then w.amount else 0 end)::bigint,
           coalesce(lw.refund_amt, 0)::bigint,
           'Catatan pengembalian saldo penarikan tidak cocok dengan status penarikan.'
      from public.topup_credit_withdrawals w
      left join ledger_by_wd lw on lw.withdrawal_id = w.id
     where w.email = v_email
       and coalesce(lw.refund_amt, 0) <> (case when w.status in ('rejected', 'cancelled') then w.amount else 0 end)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', code, 'invoice', invoice, 'expected', expected, 'actual', actual, 'detail', detail
  ) order by code, invoice), '[]'::jsonb)
    into v_mismatches
    from m;

  return jsonb_build_object(
    'summary', v_summary,
    'ledger', v_ledger,
    'orders', v_orders,
    'mismatches', v_mismatches
  );
end;
$$;

revoke execute on function public.topup_buyer_opname() from public, anon;
grant execute on function public.topup_buyer_opname() to authenticated;

revoke execute on function public.topup_buyer_list(text, text, integer) from public, anon;
grant execute on function public.topup_buyer_list(text, text, integer) to authenticated;

revoke execute on function public.topup_buyer_detail(text) from public, anon;
grant execute on function public.topup_buyer_detail(text) to authenticated;
