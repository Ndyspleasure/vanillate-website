-- Rollback "Gabung ke varian Grup Game" (docs/TOPUP-KATALOG-BESAR.md §2a).
-- Mengembalikan penolakan induk yang masuk Grup Game. Gabungan yang sudah ada
-- TIDAK dilepas otomatis (data tidak diubah); lepas satu per satu di CMS
-- Katalog (Pisah) atau dengan topup_split_apply(slug) bila memang perlu.
-- Gabungkan game anggota ke induk. Dipakai antrean (service_role) dan CMS
-- (lewat topup_merge, editor). Anggota yang tidak sah dilewati dengan alasan.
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
  if nullif(btrim(r.group_name), '') is not null then
    return jsonb_build_object('ok', false, 'error', 'Game induk masuk Grup Game. Keluarkan dulu dari grup.');
  end if;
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
