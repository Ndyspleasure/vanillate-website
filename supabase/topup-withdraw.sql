-- ════════════════════════════════════════════════════════════════════════════
--  Vanillate Store — Pesanan Dibatalkan ke Saldo & Penarikan Saldo (WD)
--  Skema aditif & idempoten. Bergantung pada supabase/topup.sql dan is_owner().
--  Rollback: supabase/topup-withdraw-rollback.sql
--  Tes:      supabase/tests/topup-withdraw.test.sql
--
--  Rekening tujuan yang didukung mengikuti Penarikan Saldo Vani (7 tujuan):
--    Bank:     bca, bri (15 digit), bni, mandiri, seabank
--    E-wallet: dana, shopeepay (nomor HP 08.../628... -> kanonik 628...)
-- ════════════════════════════════════════════════════════════════════════════

-- ─── 1. Tabel pengajuan penarikan saldo pembeli ─────────────────────────────
create table if not exists public.topup_credit_withdrawals (
  id             bigint generated always as identity primary key,
  ref            text not null unique,
  email          text not null check (email = lower(email) and char_length(email) between 3 and 120),
  user_id        uuid not null,
  amount         integer not null check (amount >= 10000),
  provider       text not null check (provider in ('bca', 'bri', 'bni', 'mandiri', 'seabank', 'dana', 'shopeepay')),
  account_number text not null check (char_length(account_number) between 6 and 34),
  account_name   text not null check (char_length(btrim(account_name)) between 2 and 80),
  account_hint   text not null check (char_length(account_hint) between 1 and 4),
  status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'processing', 'completed', 'rejected', 'cancelled')),
  note           text check (note is null or char_length(note) <= 300),
  admin_note     text check (admin_note is null or char_length(admin_note) <= 300),
  provider_ref   text check (provider_ref is null or char_length(provider_ref) <= 120),
  actor          uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  done_at        timestamptz
);

create index if not exists topup_wd_email_idx on public.topup_credit_withdrawals (email, id desc);
create index if not exists topup_wd_status_idx on public.topup_credit_withdrawals (status, created_at desc);

alter table public.topup_credit_withdrawals enable row level security;
revoke all on public.topup_credit_withdrawals from anon, authenticated;
grant all on public.topup_credit_withdrawals to service_role;

-- ─── 2. Perluas topup_credit_ledger untuk mencatat penarikan (append-only) ──
alter table public.topup_credit_ledger
  add column if not exists withdrawal_id bigint references public.topup_credit_withdrawals (id) on delete restrict;

alter table public.topup_credit_ledger
  alter column invoice drop not null;

-- Ganti constraint kind dan tanda nominal secara idempoten agar mendukung
-- withdraw_hold (-) dan withdraw_refund (+), serta referensi ke invoice ATAU withdrawal_id.
do $$
declare
  c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def
      from pg_constraint
     where conrelid = 'public.topup_credit_ledger'::regclass
       and contype = 'c'
       and (
         pg_get_constraintdef(oid) like '%kind%refund%'
         or pg_get_constraintdef(oid) like '%spend%amount < 0%'
       )
  loop
    execute format('alter table public.topup_credit_ledger drop constraint %I', c.conname);
  end loop;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.topup_credit_ledger'::regclass
       and conname = 'topup_credit_ledger_kind_v2_check'
  ) then
    alter table public.topup_credit_ledger
      add constraint topup_credit_ledger_kind_v2_check
      check (kind in ('refund', 'spend', 'return', 'late', 'withdraw_hold', 'withdraw_refund'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.topup_credit_ledger'::regclass
       and conname = 'topup_credit_ledger_sign_v2_check'
  ) then
    alter table public.topup_credit_ledger
      add constraint topup_credit_ledger_sign_v2_check
      check ((kind in ('spend', 'withdraw_hold')) = (amount < 0));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.topup_credit_ledger'::regclass
       and conname = 'topup_credit_ledger_ref_check'
  ) then
    alter table public.topup_credit_ledger
      add constraint topup_credit_ledger_ref_check
      check (
        (invoice is not null and withdrawal_id is null and kind in ('refund', 'spend', 'return', 'late'))
        or
        (invoice is null and withdrawal_id is not null and kind in ('withdraw_hold', 'withdraw_refund'))
      );
  end if;
end $$;

create unique index if not exists topup_credit_wd_once_idx
  on public.topup_credit_ledger (withdrawal_id, kind)
  where withdrawal_id is not null;

-- ─── 3. Validasi nomor rekening/e-wallet sama seperti Penarikan Saldo Vani ──
create or replace function public.topup_withdraw_canonical_account(p_provider text, p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_raw text := btrim(coalesce(p_raw, ''));
  v_d   text;
begin
  if p_provider not in ('bca', 'bri', 'bni', 'mandiri', 'seabank', 'dana', 'shopeepay') then
    return null;
  end if;
  if v_raw = '' or v_raw !~ '^[0-9+\s.-]+$' then
    return null;
  end if;
  v_d := regexp_replace(v_raw, '[^0-9]', '', 'g');
  if p_provider in ('dana', 'shopeepay') then
    if left(v_d, 1) = '0' then
      v_d := '62' || substring(v_d from 2);
    end if;
    if v_d !~ '^628[0-9]{7,12}$' then
      return null;
    end if;
    return v_d;
  end if;
  if p_provider = 'bri' then
    if v_d !~ '^[0-9]{15}$' then
      return null;
    end if;
    return v_d;
  end if;
  if v_d !~ '^[0-9]{6,34}$' then
    return null;
  end if;
  return v_d;
end;
$$;

-- ─── 4. Pesanan dibatalkan otomatis masuk ke saldo pembelian ────────────────
-- Perbarui topup_order_cancel_manual agar bila ada email dan nominal > 0,
-- dana pesanan langsung masuk ke saldo pembelian (topup_credit_ledger).
create or replace function public.topup_order_cancel_manual(p_invoice text, p_last_dispatch timestamptz, p_actor uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.topup_orders;
begin
  update public.topup_orders
     set status = 'failed', error_code = 'CANCELLED', message = 'Dibatalkan owner sebelum masuk ke Sancay',
         public_message = 'Pesanan dibatalkan. Hubungi admin tempat kamu memesan untuk pengembalian dana.',
         done_at = now(), updated_at = now()
   where invoice = p_invoice and manual and status = 'paid'
     and last_dispatch_at is not distinct from p_last_dispatch
     and (last_dispatch_at is null or last_dispatch_at < now() - interval '60 seconds')
  returning * into o;
  if o.invoice is null then return false; end if;
  perform public.topup_log(p_invoice, 'manual_cancelled', jsonb_build_object('actor', p_actor));
  if o.contact_email is not null and (o.total + o.credit_used) > 0 then
    perform public.topup_order_refund_credit(o.invoice, p_actor, 'Otomatis: pesanan dibatalkan masuk ke saldo pembelian');
  end if;
  return true;
end;
$$;

-- Owner dapat membatalkan pesanan yang sudah dibayar (paid / processing / failed)
-- langsung masuk ke saldo pembelian pembeli.
create or replace function public.topup_order_cancel_to_credit(p_invoice text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.topup_orders;
  v_note text := coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Pesanan dibatalkan, dana masuk ke saldo pembelian');
  v_res jsonb;
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;

  select * into o from public.topup_orders where invoice = p_invoice for update;
  if o.invoice is null then
    return jsonb_build_object('ok', false, 'error', 'Pesanan tidak ditemukan.');
  end if;
  if o.status not in ('paid', 'processing', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'Hanya pesanan yang sudah dibayar (paid, processing, atau failed) yang bisa dibatalkan ke saldo.');
  end if;
  if o.paid_at is null or (o.total + o.credit_used) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini belum dibayar atau nominalnya nol.');
  end if;
  if o.contact_email is null or btrim(o.contact_email) = '' then
    return jsonb_build_object('ok', false, 'error', 'Pesanan ini tidak punya email pembeli, jadi tidak bisa masuk ke saldo pembelian.');
  end if;

  if o.status in ('paid', 'processing') then
    update public.topup_orders
       set status = 'failed',
           error_code = 'CANCELLED',
           message = left(v_note, 500),
           done_at = coalesce(done_at, now()),
           updated_at = now()
     where invoice = o.invoice;
  end if;

  v_res := public.topup_order_refund_credit(o.invoice, auth.uid(), left(v_note, 300));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    return v_res;
  end if;

  perform public.topup_log(o.invoice, 'cancelled_to_credit', jsonb_build_object('actor', auth.uid(), 'note', left(v_note, 300), 'amount', v_res->'amount'));
  return jsonb_build_object('ok', true, 'invoice', o.invoice, 'amount', v_res->'amount');
end;
$$;

-- ─── 5. Perbarui topup_my_credit agar memuat mutasi penarikan & saldo aktif ─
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
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', l.kind,
        'amount', l.amount,
        'invoice', coalesce(l.invoice, w.ref),
        'created_at', l.created_at
      ) order by l.id desc)
        from (select * from public.topup_credit_ledger where email = v_email order by id desc limit 20) l
        left join public.topup_credit_withdrawals w on w.id = l.withdrawal_id
    ), '[]'::jsonb));
end;
$$;

-- ─── 6. RPC Pembeli: Lihat & Ajukan / Batalkan Penarikan Saldo (WD) ─────────
create or replace function public.topup_my_withdrawals()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select lower(u.email) into v_email from auth.users u
   where u.id = auth.uid() and auth.uid() is not null and u.email is not null and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('email', null, 'balance', 0, 'min_amount', 10000, 'active_count', 0, 'rows', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'email', v_email,
    'balance', public.topup_credit_balance(v_email),
    'min_amount', 10000,
    'active_count', (
      select count(*)::integer from public.topup_credit_withdrawals
       where email = v_email and status in ('pending', 'approved', 'processing')
    ),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id,
        'ref', w.ref,
        'amount', w.amount,
        'provider', w.provider,
        'account_hint', w.account_hint,
        'account_name', w.account_name,
        'status', w.status,
        'note', w.note,
        'admin_note', w.admin_note,
        'provider_ref', w.provider_ref,
        'created_at', w.created_at,
        'done_at', w.done_at
      ) order by w.id desc)
        from (select * from public.topup_credit_withdrawals where email = v_email order by id desc limit 20) w
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.topup_withdraw_create(
  p_amount integer,
  p_provider text,
  p_account_number text,
  p_account_name text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text;
  v_prov    text := lower(btrim(coalesce(p_provider, '')));
  v_acc     text;
  v_name    text := btrim(coalesce(p_account_name, ''));
  v_note    text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_bal     integer;
  v_active  integer;
  v_row     public.topup_credit_withdrawals;
  v_ref     text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Masuk dengan Google terlebih dahulu.');
  end if;
  select lower(u.email) into v_email from auth.users u
   where u.id = v_uid and u.email is not null and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('ok', false, 'error', 'Email akun Google belum terverifikasi.');
  end if;
  if p_amount is null or p_amount < 10000 then
    return jsonb_build_object('ok', false, 'error', 'Minimal penarikan saldo adalah Rp10.000.');
  end if;
  if v_prov not in ('bca', 'bri', 'bni', 'mandiri', 'seabank', 'dana', 'shopeepay') then
    return jsonb_build_object('ok', false, 'error', 'Rekening tujuan tidak didukung.');
  end if;
  v_acc := public.topup_withdraw_canonical_account(v_prov, p_account_number);
  if v_acc is null then
    return jsonb_build_object('ok', false, 'error',
      case
        when v_prov in ('dana', 'shopeepay') then 'Nomor HP e-wallet tidak valid. Gunakan format 08... atau 628...'
        when v_prov = 'bri' then 'Nomor rekening BRI harus terdiri dari 15 digit angka.'
        else 'Nomor rekening tidak valid. Tulis 6 sampai 34 digit angka.'
      end);
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    return jsonb_build_object('ok', false, 'error', 'Nama pemilik rekening harus 2 sampai 80 karakter.');
  end if;

  -- Kunci per email supaya dua penarikan atau checkout bersamaan tidak bentrok.
  perform public.topup_credit_lock(v_email);

  select count(*)::integer into v_active
    from public.topup_credit_withdrawals
   where email = v_email and status in ('pending', 'approved', 'processing');
  if v_active > 0 then
    return jsonb_build_object('ok', false, 'error', 'Masih ada penarikan yang sedang berjalan. Tunggu sampai selesai atau batalkan dulu.');
  end if;

  v_bal := public.topup_credit_balance(v_email);
  if v_bal < p_amount then
    return jsonb_build_object('ok', false, 'error', 'Saldo pembelian tidak cukup untuk nominal penarikan ini.');
  end if;

  v_ref := 'SWD-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 8));
  insert into public.topup_credit_withdrawals (
    ref, email, user_id, amount, provider, account_number, account_name, account_hint, note
  ) values (
    v_ref, v_email, v_uid, p_amount, v_prov, v_acc, v_name, right(v_acc, 4), v_note
  ) returning * into v_row;

  insert into public.topup_credit_ledger (email, amount, kind, withdrawal_id, note)
  values (v_email, -p_amount, 'withdraw_hold', v_row.id, 'Pengajuan penarikan ' || v_row.ref);

  return jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'ref', v_row.ref,
    'amount', v_row.amount,
    'balance', public.topup_credit_balance(v_email)
  );
end;
$$;

create or replace function public.topup_withdraw_cancel(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  w       public.topup_credit_withdrawals;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Masuk dengan Google terlebih dahulu.');
  end if;
  select lower(u.email) into v_email from auth.users u
   where u.id = v_uid and u.email is not null and u.email_confirmed_at is not null;
  if v_email is null then
    return jsonb_build_object('ok', false, 'error', 'Email akun Google belum terverifikasi.');
  end if;

  perform public.topup_credit_lock(v_email);

  update public.topup_credit_withdrawals
     set status = 'cancelled', done_at = now(), updated_at = now()
   where id = p_id and email = v_email and status = 'pending'
  returning * into w;

  if w.id is null then
    return jsonb_build_object('ok', false, 'error', 'Hanya penarikan berstatus Menunggu yang bisa dibatalkan.');
  end if;

  insert into public.topup_credit_ledger (email, amount, kind, withdrawal_id, note)
  values (v_email, w.amount, 'withdraw_refund', w.id, 'Dibatalkan pembeli (' || w.ref || ')')
  on conflict (withdrawal_id, kind) where withdrawal_id is not null do nothing;

  return jsonb_build_object('ok', true, 'ref', w.ref, 'balance', public.topup_credit_balance(v_email));
end;
$$;

-- ─── 7. RPC Owner CMS: Antrean & Aksi Pencairan Saldo Pembeli ───────────────
create or replace function public.topup_admin_withdrawals(
  p_status text default 'open',
  p_search text default null,
  p_page integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := coalesce(nullif(btrim(p_status), ''), 'open');
  v_page   integer := greatest(0, coalesce(p_page, 0));
  v_q      text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_like   text;
  v_counts jsonb;
  v_total  integer;
  v_rows   jsonb;
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;
  if v_status not in ('open', 'pending', 'approved', 'processing', 'completed', 'rejected', 'cancelled', 'all') then
    raise exception 'status tidak valid';
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'approved', count(*) filter (where status = 'approved'),
    'processing', count(*) filter (where status = 'processing'),
    'completed', count(*) filter (where status = 'completed'),
    'rejected', count(*) filter (where status = 'rejected'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'open_amount', coalesce(sum(amount) filter (where status in ('pending', 'approved', 'processing')), 0)
  ) into v_counts
    from public.topup_credit_withdrawals;

  with filtered as (
    select *
      from public.topup_credit_withdrawals
     where (
       v_status = 'all'
       or (v_status = 'open' and status in ('pending', 'approved', 'processing'))
       or status = v_status
     )
       and (
         v_like is null
         or lower(ref) like v_like escape '\'
         or email like v_like escape '\'
         or lower(account_name) like v_like escape '\'
       )
  ),
  paged as (
    select *, row_number() over (order by id desc) as rn
      from filtered
     order by id desc
     offset v_page * 30
     limit 30
  )
  select (select count(*)::integer from filtered),
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'id', p.id,
             'ref', p.ref,
             'email', p.email,
             'amount', p.amount,
             'provider', p.provider,
             'account_number', p.account_number,
             'account_name', p.account_name,
             'account_hint', p.account_hint,
             'status', p.status,
             'note', p.note,
             'admin_note', p.admin_note,
             'provider_ref', p.provider_ref,
             'created_at', p.created_at,
             'done_at', p.done_at
           ) order by p.rn) from paged p
         ), '[]'::jsonb)
    into v_total, v_rows;

  return jsonb_build_object(
    'counts', v_counts,
    'rows', v_rows,
    'total_match', v_total,
    'page', v_page,
    'has_more', (v_page + 1) * 30 < v_total
  );
end;
$$;

create or replace function public.topup_admin_withdraw_action(
  p_id bigint,
  p_action text,
  p_note text default null,
  p_provider_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w      public.topup_credit_withdrawals;
  v_act  text := lower(btrim(coalesce(p_action, '')));
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_pref text := nullif(left(btrim(coalesce(p_provider_ref, '')), 120), '');
begin
  if not public.is_owner() then
    raise exception 'khusus owner' using errcode = '42501';
  end if;
  if v_act not in ('approve', 'process', 'complete', 'reject') then
    return jsonb_build_object('ok', false, 'error', 'Aksi tidak valid.');
  end if;

  select * into w from public.topup_credit_withdrawals where id = p_id for update;
  if w.id is null then
    return jsonb_build_object('ok', false, 'error', 'Penarikan tidak ditemukan.');
  end if;

  perform public.topup_credit_lock(w.email);

  if v_act = 'approve' then
    if w.status <> 'pending' then
      return jsonb_build_object('ok', false, 'error', 'Hanya penarikan berstatus Menunggu yang bisa disetujui.');
    end if;
    update public.topup_credit_withdrawals
       set status = 'approved', admin_note = coalesce(v_note, admin_note), actor = auth.uid(), updated_at = now()
     where id = w.id;

  elsif v_act = 'process' then
    if w.status not in ('pending', 'approved') then
      return jsonb_build_object('ok', false, 'error', 'Status penarikan ini tidak bisa diproses.');
    end if;
    update public.topup_credit_withdrawals
       set status = 'processing', admin_note = coalesce(v_note, admin_note), actor = auth.uid(), updated_at = now()
     where id = w.id;

  elsif v_act = 'complete' then
    if w.status not in ('approved', 'processing') then
      return jsonb_build_object('ok', false, 'error', 'Setujui atau proses penarikan dulu sebelum menandai selesai.');
    end if;
    update public.topup_credit_withdrawals
       set status = 'completed',
           provider_ref = coalesce(v_pref, provider_ref),
           admin_note = coalesce(v_note, admin_note),
           actor = auth.uid(),
           done_at = now(),
           updated_at = now()
     where id = w.id;

  elsif v_act = 'reject' then
    if w.status not in ('pending', 'approved', 'processing') then
      return jsonb_build_object('ok', false, 'error', 'Penarikan yang sudah final tidak bisa ditolak.');
    end if;
    if v_note is null or char_length(v_note) < 3 then
      return jsonb_build_object('ok', false, 'error', 'Isi alasan penolakan minimal 3 karakter.');
    end if;
    update public.topup_credit_withdrawals
       set status = 'rejected', admin_note = v_note, actor = auth.uid(), done_at = now(), updated_at = now()
     where id = w.id;

    insert into public.topup_credit_ledger (email, amount, kind, withdrawal_id, note, actor)
    values (w.email, w.amount, 'withdraw_refund', w.id, 'Penarikan ditolak: ' || left(v_note, 250), auth.uid())
    on conflict (withdrawal_id, kind) where withdrawal_id is not null do nothing;
  end if;

  return jsonb_build_object('ok', true, 'id', w.id, 'ref', w.ref, 'action', v_act);
end;
$$;

-- Hak akses fungsi
revoke execute on function public.topup_withdraw_canonical_account(text, text) from public, anon, authenticated;
grant execute on function public.topup_withdraw_canonical_account(text, text) to service_role;

revoke execute on function public.topup_order_cancel_manual(text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.topup_order_cancel_manual(text, timestamptz, uuid) to service_role;

revoke execute on function public.topup_order_cancel_to_credit(text, text) from public, anon;
grant execute on function public.topup_order_cancel_to_credit(text, text) to authenticated;

revoke execute on function public.topup_my_credit() from public, anon;
grant execute on function public.topup_my_credit() to authenticated;

revoke execute on function public.topup_my_withdrawals() from public, anon;
grant execute on function public.topup_my_withdrawals() to authenticated;

revoke execute on function public.topup_withdraw_create(integer, text, text, text, text) from public, anon;
grant execute on function public.topup_withdraw_create(integer, text, text, text, text) to authenticated;

revoke execute on function public.topup_withdraw_cancel(bigint) from public, anon;
grant execute on function public.topup_withdraw_cancel(bigint) to authenticated;

revoke execute on function public.topup_admin_withdrawals(text, text, integer) from public, anon;
grant execute on function public.topup_admin_withdrawals(text, text, integer) to authenticated;

revoke execute on function public.topup_admin_withdraw_action(bigint, text, text, text) from public, anon;
grant execute on function public.topup_admin_withdraw_action(bigint, text, text, text) to authenticated;
