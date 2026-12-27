-- ════════════════════════════════════════════════════════════════════════════
--  Tes Katalog besar (bagian "Katalog besar" di supabase/topup.sql,
--  docs/TOPUP-KATALOG-BESAR.md). Dijalankan setelah supabase/tests/topup.test.sql
--  (memakai admin viewer a0ad dan editor a0ed dari tes itu). Cakupan: Gabung
--  Pack (nominal termurah dan stok lintas pack, isi celah, pesanan memakai ID
--  asli dengan game induk, pisah lagi), pencocokan yang tidak yakin tidak
--  digabung, keputusan admin (match_override), cache harga mulai dari,
--  antrean tugas (RLS, pagar, ambil sekali), RPC CMS per halaman, idempoten,
--  dan rollback fitur.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
reset role;
reset request.jwt.claims;
set client_min_messages = warning;
\i supabase/topup.sql
set client_min_messages = notice;
update public.topup_settings set enabled = true where id = 1;

-- Dua pack Mobile Legends Indonesia + satu pack beda isian akun.
do $$
declare
  f jsonb := '[{"name":"target","label":"User ID","required":true},{"name":"zone","label":"Zone","required":true}]';
begin
  perform public.topup_sync_apply(jsonb_build_object('slug', 'ml-p16', 'name', 'Mobile Legends (ID)', 'fields', f, 'sancay_pack', '16'),
    '[{"id":16056,"name":"MOBILE LEGENDS 56 Diamond","cost":15000,"price":15800,"match_key":"diamond:56","match_ok":true},
      {"id":16086,"name":"MOBILE LEGENDS 86 Diamond","cost":22000,"price":23100,"match_key":"diamond:86","match_ok":true},
      {"id":16900,"name":"Paket Aneh 3x?","cost":9000,"price":9500,"match_key":"text:paket aneh 3x","match_ok":false}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'ml-p1', 'name', 'Mobile Legends (Indonesia)', 'fields', f, 'sancay_pack', '1'),
    '[{"id":1056,"name":"Mobile Legends (Indonesia) - 51 + 5 Diamonds","cost":14000,"price":14700,"match_key":"diamond:56","match_ok":true},
      {"id":1055,"name":"50 + 5 Diamonds (First Top-Up Bonus)","cost":12000,"price":12600,"match_key":"diamond:55|first top-up bonus","match_ok":true},
      {"id":1777,"name":"Weekly Diamond Pass","cost":27000,"price":28400,"match_key":"text:weekly diamond pass","match_ok":true},
      {"id":1900,"name":"Paket Aneh 3x?","cost":8000,"price":8400,"match_key":"text:paket aneh 3x","match_ok":false}]');
  perform public.topup_sync_apply('{"slug":"ml-target","name":"Mobile Legends (ID)","fields":[{"name":"target","label":"User ID","required":true}],"sancay_pack":"7"}',
    '[{"id":7056,"name":"56 Diamonds","cost":10000,"price":10500,"match_key":"diamond:56","match_ok":true}]');
  update public.topup_games set active = true where slug in ('ml-p16', 'ml-p1');
  if (select from_price from public.topup_games where slug = 'ml-p16') <> 9500 then
    raise exception 'GAGAL: cache harga mulai dari tidak diisi sinkron'; end if;
  raise notice 'LULUS: impor dua pack dengan kunci nominal';
end $$;

-- Gabung Pack: termurah per nominal, isi celah, alasan anggota yang dilewati.
do $$
declare r jsonb; ok boolean;
begin
  r := public.topup_merge_apply('ml-p16', array['ml-p1', 'ml-target', 'tidak-ada']);
  if not (r->'merged') @> '["ml-p1"]' or (r->'merged') @> '["ml-target"]' then raise exception 'GAGAL: anggota gabung salah (%)', r; end if;
  if not exists (select 1 from jsonb_array_elements(r->'skipped') x where x->>'slug' = 'ml-target' and x->>'reason' = 'isian akun berbeda')
    then raise exception 'GAGAL: alasan isian akun berbeda tidak dilaporkan (%)', r; end if;
  select dup_of = 1056 into ok from public.topup_products where id = 16056;
  if not coalesce(ok, false) then raise exception 'GAGAL: 56 Diamond pack 16 yang lebih mahal tidak disembunyikan'; end if;
  -- Nominal tidak yakin (match_ok false) dengan nama sama di pack lain TIDAK digabung.
  select bool_and(dup_of is null) into ok from public.topup_products where id in (16900, 1900);
  if not ok then raise exception 'GAGAL: nominal tidak yakin ikut digabung lintas pack'; end if;
  -- Bonus top up pertama bukan nominal 55 biasa dan tetap dijual.
  if (select dup_of from public.topup_products where id = 1055) is not null then raise exception 'GAGAL: nominal bonus disembunyikan'; end if;
  r := public.topup_game('ml-p16');
  if r->>'slug' <> 'ml-p16' or jsonb_array_length(r->'products') <> 6 then raise exception 'GAGAL: halaman induk salah (%)', r->'products'; end if;
  if not exists (select 1 from jsonb_array_elements(r->'products') x where (x->>'id')::integer = 1777) then
    raise exception 'GAGAL: Weekly Diamond Pass dari pack lain tidak mengisi celah'; end if;
  if exists (select 1 from jsonb_array_elements(r->'products') x where (x->>'id')::integer = 16056) then
    raise exception 'GAGAL: nominal kembar masih tampil'; end if;
  -- Halaman game sumber membuka induknya.
  r := public.topup_game('ml-p1');
  if r->>'slug' <> 'ml-p16' or r->>'merged_from' <> 'ml-p1' then raise exception 'GAGAL: game sumber tidak membuka induk (%)', r->>'slug'; end if;
  -- Katalog: satu kartu, harga mulai dari keluarga.
  r := public.topup_catalog();
  if exists (select 1 from jsonb_array_elements(r->'games') x where x->>'slug' = 'ml-p1') then raise exception 'GAGAL: game sumber tampil sendiri di katalog'; end if;
  if not exists (select 1 from jsonb_array_elements(r->'games') x where x->>'slug' = 'ml-p16' and (x->>'from_price')::integer = 8400)
    then raise exception 'GAGAL: harga mulai dari keluarga salah (%)', r->'games'; end if;
  raise notice 'LULUS: gabung pack, termurah, isi celah, tidak menggabung yang tidak yakin';
end $$;

-- Stok: yang termurah habis, yang ada stok dijual. Modal turun di sinkron berikut membalik lagi.
do $$
declare ok boolean;
begin
  perform public.topup_sync_apply('{"slug":"ml-p1","name":"Mobile Legends (Indonesia)"}',
    '[{"id":1056,"name":"Mobile Legends (Indonesia) - 51 + 5 Diamonds","cost":14000,"price":14700,"in_stock":false,"match_key":"diamond:56","match_ok":true},
      {"id":1055,"name":"50 + 5 Diamonds (First Top-Up Bonus)","cost":12000,"price":12600,"match_key":"diamond:55|first top-up bonus","match_ok":true},
      {"id":1777,"name":"Weekly Diamond Pass","cost":27000,"price":28400,"match_key":"text:weekly diamond pass","match_ok":true},
      {"id":1900,"name":"Paket Aneh 3x?","cost":8000,"price":8400,"match_key":"text:paket aneh 3x","match_ok":false}]');
  select dup_of is null into ok from public.topup_products where id = 16056;
  if not ok then raise exception 'GAGAL: nominal ada stok tidak menggantikan yang habis'; end if;
  select dup_of = 16056 into ok from public.topup_products where id = 1056;
  if not coalesce(ok, false) then raise exception 'GAGAL: nominal habis tidak disembunyikan'; end if;
  -- Sinkron ulang tanpa kunci (pengirim lama) tidak menghapus kunci.
  perform public.topup_sync_apply('{"slug":"ml-p1","name":"Mobile Legends (Indonesia)"}',
    '[{"id":1056,"name":"Mobile Legends (Indonesia) - 51 + 5 Diamonds","cost":14000,"price":14700},
      {"id":1055,"name":"50 + 5 Diamonds (First Top-Up Bonus)","cost":12000,"price":12600},
      {"id":1777,"name":"Weekly Diamond Pass","cost":27000,"price":28400},
      {"id":1900,"name":"Paket Aneh 3x?","cost":8000,"price":8400}]');
  if (select match_key from public.topup_products where id = 1056) <> 'diamond:56' then raise exception 'GAGAL: kunci terhapus sinkron tanpa kunci'; end if;
  select dup_of = 1056 into ok from public.topup_products where id = 16056;
  if not coalesce(ok, false) then raise exception 'GAGAL: stok kembali tidak mengembalikan yang termurah'; end if;
  raise notice 'LULUS: pilihan stok lalu modal di keluarga';
end $$;

-- Pesanan: ID produk Sancay asli, game pesanan = induk.
do $$
declare r jsonb; o public.topup_orders;
begin
  r := public.topup_order_create('{"invoice":"VT261215GABUNG01","lookup_key":"k","product_id":1777,"target":"1","zone":"2","method":"SP"}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: pesanan nominal anggota ditolak (%)', r; end if;
  select * into o from public.topup_orders where invoice = 'VT261215GABUNG01';
  if o.product_id <> 1777 or o.game_slug <> 'ml-p16' or o.cost <> 27000 then raise exception 'GAGAL: pesanan gabung salah (%, %)', o.product_id, o.game_slug; end if;
  r := public.topup_order_create('{"invoice":"VT261215GABUNG02","lookup_key":"k","product_id":16056,"target":"1","zone":"2","method":"SP"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: nominal kembar yang disembunyikan bisa dipesan'; end if;
  -- Induk dimatikan: anggota ikut tidak bisa dipesan walau anggota sendiri aktif.
  update public.topup_games set active = false where slug = 'ml-p16';
  r := public.topup_order_create('{"invoice":"VT261215GABUNG03","lookup_key":"k","product_id":1777,"target":"1","zone":"2","method":"SP"}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: pesanan diterima saat induk mati'; end if;
  update public.topup_games set active = true where slug = 'ml-p16';
  delete from public.topup_events where invoice like 'VT261215GABUNG%';
  delete from public.topup_orders where invoice like 'VT261215GABUNG%';
  raise notice 'LULUS: pesanan memakai ID asli dan game induk';
end $$;

-- Keputusan admin: viewer tidak bisa, editor bisa menggabung dua nominal tidak yakin.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a0ad', 'admin-topup@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values ('00000000-0000-0000-0000-00000000a0ad', 'admintopup', 'viewer') on conflict do nothing;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a0ed', 'editor-topup@contoh.id') on conflict do nothing;
insert into public.admin_users (id, username, role) values ('00000000-0000-0000-0000-00000000a0ed', 'editortopup', 'admin') on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$
declare r jsonb;
begin
  begin
    perform public.topup_merge('ml-p16', array['ml-target']);
    raise exception 'GAGAL: viewer bisa menggabung';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.topup_admin_jobs (type) values ('sync_all');
    raise exception 'GAGAL: viewer bisa membuat tugas';
  exception when insufficient_privilege then null;
  end;
  r := public.topup_admin_games('{"per":2,"page":1,"q":"mobile"}');
  if (r->>'total')::integer < 3 or jsonb_array_length(r->'rows') <> 2 then raise exception 'GAGAL: halaman daftar game salah (%)', r; end if;
  r := public.topup_admin_games('{"status":"merged"}');
  if (r->>'total')::integer <> 1 or r->'rows'->0->>'merge_into' <> 'ml-p16' then raise exception 'GAGAL: saringan digabung salah (%)', r; end if;
  r := public.topup_admin_games('{"status":"review"}');
  if (r->>'total')::integer <> 2 then raise exception 'GAGAL: saringan perlu ditinjau salah (%)', r->>'total'; end if;
  r := public.topup_admin_family('ml-p1');
  if r->>'root' <> 'ml-p16' or jsonb_array_length(r->'games') <> 2 or jsonb_array_length(r->'products') <> 7 then
    raise exception 'GAGAL: perbandingan keluarga salah (%)', r; end if;
  r := public.topup_admin_overview();
  if (r->'store'->>'merged')::integer <> 1 or (r->'products'->>'review')::integer < 2 then raise exception 'GAGAL: ringkasan salah (%)', r; end if;
  raise notice 'LULUS: CMS viewer membaca per halaman, tidak bisa mengubah';
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$
declare j public.topup_admin_jobs; ok boolean;
begin
  update public.topup_products set match_override = 'paket aneh 3x' where id in (16900, 1900);
  select dup_of = 1900 into ok from public.topup_products where id = 16900;
  if not coalesce(ok, false) then raise exception 'GAGAL: keputusan admin tidak menggabung'; end if;
  update public.topup_products set match_override = null where id = 16900;
  if (select dup_of from public.topup_products where id = 16900) is not null then raise exception 'GAGAL: menghapus keputusan admin tidak memisah'; end if;
  -- Kategori toko di luar daftar ditolak; kategori yang diubah admin terkunci.
  begin
    update public.topup_games set store_tags = '{hacker}' where slug = 'ml-p16';
    raise exception 'GAGAL: kategori toko asing diterima';
  exception when check_violation then null;
  end;
  update public.topup_games set store_tags = '{mobile,rpg}', tags_locked = true where slug = 'ml-p16';
  -- Antrean: pembuat dari JWT, kolom lain tidak bisa diisi, tanpa pg_net = gagal dengan penjelasan.
  insert into public.topup_admin_jobs (type, params) values ('sync', '{"slug":"ml-p16"}') returning * into j;
  -- RETURNING memuat baris sebelum trigger AFTER INSERT menandainya; baca lagi.
  select * into j from public.topup_admin_jobs where id = j.id;
  if j.created_by <> '00000000-0000-0000-0000-00000000a0ed' or j.status <> 'error' or j.error not like 'Antrean belum disiapkan%' then
    raise exception 'GAGAL: tugas baru salah (%, %)', j.status, j.error; end if;
  begin
    insert into public.topup_admin_jobs (type, status) values ('sync', 'done');
    raise exception 'GAGAL: editor bisa mengisi status tugas';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.topup_admin_jobs (type) values ('refund');
    raise exception 'GAGAL: tugas uang diterima antrean';
  exception when check_violation then null;
  end;
  raise notice 'LULUS: editor memutuskan nominal, kategori, dan membuat tugas';
end $$;
reset role;
reset request.jwt.claims;

-- Pagar antrean dan ambil sekali (sebagai pemilik, meniru Edge Function).
do $$
declare j bigint; c jsonb;
begin
  update public.topup_admin_jobs set status = 'queued', error = null, finished_at = null where type = 'sync' returning id into j;
  c := public.topup_job_claim(j);
  if c->>'type' <> 'sync' or c->'params'->>'slug' <> 'ml-p16' then raise exception 'GAGAL: ambil tugas salah (%)', c; end if;
  if public.topup_job_claim(j) is not null then raise exception 'GAGAL: tugas bisa diambil dua kali'; end if;
  if not public.topup_job_finish(j, true, '{"products":6}', null) then raise exception 'GAGAL: tugas tidak bisa ditutup'; end if;
  if public.topup_job_finish(j, false, null, 'x') is not null then raise exception 'GAGAL: tugas selesai ditutup ulang'; end if;
  -- Rantai: anak mewarisi root_id.
  insert into public.topup_admin_jobs (type, params, parent_id) values ('sync', '{}', j) returning id into j;
  if (select root_id from public.topup_admin_jobs where id = j) is null then raise exception 'GAGAL: rantai tanpa root_id'; end if;
  raise notice 'LULUS: antrean ambil sekali dan rantai';
end $$;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ed"}';
do $$
begin
  -- Satu tugas besar sekaligus.
  reset role;
  insert into public.topup_admin_jobs (type) values ('import');
  update public.topup_admin_jobs set status = 'running', started_at = now() where type = 'import';
  set role authenticated;
  begin
    insert into public.topup_admin_jobs (type) values ('sync_all');
    raise exception 'GAGAL: dua tugas besar bisa berjalan bersamaan';
  exception when raise_exception then
    if sqlerrm like 'GAGAL%' then raise; end if;
  end;
  if not public.topup_job_cancel((select id from public.topup_admin_jobs where type = 'import')) then
    raise exception 'GAGAL: tugas tidak bisa dibatalkan'; end if;
  reset role;
  if public.topup_job_enqueue((select id from public.topup_admin_jobs where type = 'import'), 'import', '{}') is not null then
    raise exception 'GAGAL: rantai tugas yang dibatalkan tetap berlanjut'; end if;
  set role authenticated;
  raise notice 'LULUS: satu tugas besar sekaligus dan pembatalan';
end $$;
reset role;
reset request.jwt.claims;

-- Tugas langsung lewat SQL (tanpa JWT, perintah pemilik) ikut pagar satu tugas besar.
do $$
declare j bigint;
begin
  insert into public.topup_admin_jobs (type, params) values ('catalog_scan', '{"pack":"all"}') returning id into j;
  if (select created_by from public.topup_admin_jobs where id = j) is not null then raise exception 'GAGAL: tugas SQL punya pembuat'; end if;
  update public.topup_admin_jobs set status = 'queued', error = null, finished_at = null where id = j;
  begin
    insert into public.topup_admin_jobs (type) values ('auto_merge');
    raise exception 'GAGAL: tugas besar lewat SQL bisa berjalan bersamaan';
  exception when raise_exception then
    if sqlerrm like 'GAGAL%' then raise; end if;
  end;
  -- Langkah rantai (punya induk) tidak tertahan pagar ini.
  insert into public.topup_admin_jobs (type, parent_id) values ('import', j) returning id into j;
  if (select root_id from public.topup_admin_jobs where id = j) is null then raise exception 'GAGAL: langkah rantai ditolak'; end if;
  update public.topup_admin_jobs set status = 'cancelled' where type in ('catalog_scan', 'import') and status in ('queued', 'running', 'error');
  raise notice 'LULUS: tugas SQL ikut pagar tugas besar';
end $$;

-- Impor: kategori terkunci tidak ditimpa, peringkat diisi; katalog Sancay untuk cakupan.
do $$
declare r jsonb;
begin
  perform public.topup_games_meta_apply('[{"slug":"ml-p16","store_tags":["mobile"],"popular_rank":1},{"slug":"ml-p1","store_tags":["mobile"],"popular_rank":1}]');
  if (select store_tags from public.topup_games where slug = 'ml-p16') <> '{mobile,rpg}' then raise exception 'GAGAL: kategori terkunci ditimpa impor'; end if;
  if (select store_tags from public.topup_games where slug = 'ml-p1') <> '{mobile}' or (select popular_rank from public.topup_games where slug = 'ml-p16') <> 1 then
    raise exception 'GAGAL: kategori atau peringkat impor tidak tersimpan'; end if;
  perform public.topup_sancay_catalog_upsert('[{"slug":"ml-p16","name":"Mobile Legends (ID)","pack":"16","popular_rank":1},
    {"slug":"genshin-impact","name":"Genshin Impact","pack":"1","locked":true,"popular_rank":6},
    {"slug":"pubg-mobile-id","name":"PUBG Mobile (ID)","pack":"7","popular_rank":3},
    {"slug":"BAD SLUG","name":"x"}]', 1);
  r := public.topup_import_next(77, 10, false);
  if jsonb_array_length(r->'items') <> 1 or r->'items'->0->>'slug' <> 'pubg-mobile-id' or (r->>'left')::integer <> 1 then
    raise exception 'GAGAL: impor berikut salah (game terkunci atau sudah ada ikut) (%)', r; end if;
  perform public.topup_import_mark('pubg-mobile-id', 77, 'HTTP 404');
  if jsonb_array_length(public.topup_import_next(77, 10, false)->'items') <> 0 then raise exception 'GAGAL: game gagal dicoba ulang di rantai sama'; end if;
  if jsonb_array_length(public.topup_import_next(78, 10, false)->'items') <> 1 then raise exception 'GAGAL: rantai baru tidak mencoba ulang'; end if;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a0ad"}', true);
  r := public.topup_admin_overview();
  if (r->'sancay'->>'games')::integer <> 3 or (r->'sancay'->>'imported')::integer <> 1 then raise exception 'GAGAL: cakupan Sancay salah (%)', r->'sancay'; end if;
  if r->'not_imported'->1->>'slug' <> 'genshin-impact' or not (r->'not_imported'->1->>'locked')::boolean then
    raise exception 'GAGAL: daftar belum diimpor salah (%)', r->'not_imported'; end if;
  if (r->'sancay'->>'failed')::integer <> 1 or r->'not_imported'->0->>'import_error' <> 'HTTP 404' then
    raise exception 'GAGAL: kegagalan impor tidak terlihat di cakupan (%)', r; end if;
  if (public.topup_catalog()->'games'->0->>'popular')::boolean is not true then raise exception 'GAGAL: peringkat populer tidak menandai populer'; end if;
  raise notice 'LULUS: impor kategori, peringkat, cakupan Sancay';
end $$;

-- Anon tidak membaca antrean, katalog Sancay, atau RPC CMS.
set role anon;
do $$
begin
  begin perform 1 from public.topup_admin_jobs; raise exception 'GAGAL: anon membaca antrean';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.topup_sancay_catalog; raise exception 'GAGAL: anon membaca katalog Sancay';
  exception when insufficient_privilege then null; end;
  begin perform public.topup_admin_games('{}'); raise exception 'GAGAL: anon memanggil topup_admin_games';
  exception when insufficient_privilege then null; end;
  begin perform public.topup_merge_apply('ml-p16', '{}'); raise exception 'GAGAL: anon memanggil merge_apply';
  exception when insufficient_privilege then null; end;
  if (public.topup_game('ml-p16')->'products')::text like '%match_key%' then raise exception 'GAGAL: kunci bocor ke publik'; end if;
  raise notice 'LULUS: akses anon katalog besar';
end $$;
reset role;

-- Idempoten: menjalankan skema lagi tidak mengubah keputusan admin.
set client_min_messages = warning;
\i supabase/topup.sql
set client_min_messages = notice;
do $$
begin
  if (select merge_into from public.topup_games where slug = 'ml-p1') <> 'ml-p16' then raise exception 'GAGAL: gabung hilang saat skema dijalankan ulang'; end if;
  if (select dup_of from public.topup_products where id = 16056) <> 1056 then raise exception 'GAGAL: kembar berubah saat skema dijalankan ulang'; end if;
  raise notice 'LULUS: skema katalog besar idempoten';
end $$;

-- Pisah lagi: nominal kembali ke game sendiri.
do $$
declare r jsonb;
begin
  r := public.topup_split_apply('ml-p1');
  if not (r->'split') @> '["ml-p1"]' then raise exception 'GAGAL: pisah salah (%)', r; end if;
  if (select dup_of from public.topup_products where id = 16056) is not null then raise exception 'GAGAL: kembar lintas pack tetap setelah pisah'; end if;
  if not exists (select 1 from jsonb_array_elements(public.topup_catalog()->'games') x where x->>'slug' = 'ml-p1') then
    raise exception 'GAGAL: game yang dipisah (aktif) tidak tampil sendiri'; end if;
  perform public.topup_merge_apply('ml-p16', array['ml-p1']);
  raise notice 'LULUS: pisah Gabung Pack';
end $$;

-- Temuan review: harga anggota ikut markup induk, kunci manual bersaing dengan
-- kunci otomatis, stok habis tidak menghitung cadangan, hapus induk merapikan
-- keluarga, batal induk yang langkah pertamanya selesai menghentikan rantai.
do $$
declare
  r jsonb; v_round integer; j bigint;
  f jsonb := '[{"name":"target","label":"User ID","required":true}]';
begin
  select round_to into v_round from public.topup_settings where id = 1;
  perform public.topup_sync_apply(jsonb_build_object('slug', 'rv-root', 'name', 'Review Game', 'fields', f, 'sancay_pack', '1'),
    '[{"id":990001,"name":"99 Diamond","cost":5000,"price":5300,"in_stock":false,"match_key":"diamond:99","match_ok":true},
      {"id":990002,"name":"10 Diamond","cost":1000,"price":1100,"match_key":"diamond:10","match_ok":true}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'rv-mem', 'name', 'Review Game', 'fields', f, 'sancay_pack', '7'),
    '[{"id":990003,"name":"Paket 99?","cost":6000,"price":6300,"match_key":"text:paket 99","match_ok":false},
      {"id":990004,"name":"10 Diamonds","cost":2000,"price":2100,"match_key":"diamond:10","match_ok":true}]');
  update public.topup_games set markup_pct = 10, markup_flat = 0 where slug = 'rv-root';
  update public.topup_products set match_override = 'diamond:99' where id = 990003;
  r := public.topup_merge_apply('rv-root', array['rv-mem']);
  if not (r->'merged') @> '["rv-mem"]' then raise exception 'GAGAL: gabung tinjauan (%)', r; end if;
  if (select price from public.topup_products where id = 990004) <> (ceil(2000 * 1.10 / v_round) * v_round)::integer then
    raise exception 'GAGAL: harga anggota tidak memakai markup induk saat digabung (%)', (select price from public.topup_products where id = 990004); end if;
  if (select dup_of from public.topup_products where id = 990001) is distinct from 990003 then
    raise exception 'GAGAL: kunci manual tidak bersaing dengan kunci otomatis yang sama'; end if;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a0ad"}', true);
  r := public.topup_admin_games('{"q":"rv-root","status":"nostock"}');
  if (r->>'total')::integer <> 0 then raise exception 'GAGAL: cadangan habis membuat game tampak habis (%)', r; end if;
  perform set_config('request.jwt.claims', '', true);
  -- Hapus induk: anggota berdiri sendiri, cadangan yang menunjuk nominal induk muncul lagi.
  if (select dup_of from public.topup_products where id = 990004) is distinct from 990002 then
    raise exception 'GAGAL: penyiapan hapus induk'; end if;
  delete from public.topup_games where slug = 'rv-root';
  if (select merge_into from public.topup_games where slug = 'rv-mem') is not null
     or (select dup_of from public.topup_products where id = 990004) is not null
     or (select from_price from public.topup_games where slug = 'rv-mem') is null then
    raise exception 'GAGAL: hapus induk meninggalkan keluarga rusak'; end if;
  delete from public.topup_games where slug = 'rv-mem';
  -- Batal: induk selesai, langkah kedua berjalan, rantai tidak boleh lanjut.
  insert into public.topup_admin_jobs (type, params) values ('sync', '{"slug":"x"}') returning id into j;
  update public.topup_admin_jobs set status = 'done', finished_at = now() where id = j;
  perform public.topup_job_enqueue(j, 'sync', '{"slug":"y"}');
  update public.topup_admin_jobs set status = 'running' where root_id = j;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a0ed"}', true);
  if not public.topup_job_cancel(j) then raise exception 'GAGAL: batal induk selesai'; end if;
  perform set_config('request.jwt.claims', '', true);
  if (select status from public.topup_admin_jobs where id = j) <> 'cancelled' then raise exception 'GAGAL: induk selesai tidak ditandai batal'; end if;
  if public.topup_job_enqueue((select max(id) from public.topup_admin_jobs where root_id = j), 'sync', '{}') is not null then
    raise exception 'GAGAL: rantai lanjut setelah induk dibatalkan'; end if;
  raise notice 'LULUS: temuan review (markup gabung, kunci manual, stok, hapus induk, batal)';
end $$;

-- Gabung ke varian Grup Game: induk dalam grup menerima pack cadangan di luar
-- grup (nominal bertambah, varian grup tetap satu kartu), anggota dalam grup
-- dilewati, Gabung Pack otomatis tetap tidak menyentuh grup.
do $$
declare
  r jsonb;
  f jsonb := '[{"name":"target","label":"User ID","required":true}]';
begin
  perform public.topup_sync_apply(jsonb_build_object('slug', 'gg-vn', 'name', 'Grup Game (VN)', 'fields', f, 'sancay_pack', '1'),
    '[{"id":980001,"name":"10 Diamond","cost":1000,"price":1100,"match_key":"diamond:10","match_ok":true}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'gg-vn-cad', 'name', 'Grup Game Direct Topup Vietnam', 'fields', f, 'sancay_pack', '7'),
    '[{"id":980002,"name":"10 Diamonds","cost":900,"price":1000,"match_key":"diamond:10","match_ok":true},
      {"id":980003,"name":"50 Diamonds","cost":4000,"price":4200,"match_key":"diamond:50","match_ok":true}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'gg-br', 'name', 'Grup Game (BR)', 'fields', f, 'sancay_pack', '1'),
    '[{"id":980004,"name":"10 Diamond","cost":3000,"price":3200,"match_key":"diamond:10","match_ok":true}]');
  update public.topup_games set group_name = 'Grup Game', variant_label = 'Vietnam', active = true where slug = 'gg-vn';
  update public.topup_games set group_name = 'Grup Game', variant_label = 'Brasil', active = true where slug = 'gg-br';
  update public.topup_settings set enabled = true where id = 1;
  r := public.topup_merge_apply('gg-vn', array['gg-vn-cad', 'gg-br']);
  if not coalesce((r->>'ok')::boolean, false) or not (r->'merged') @> '["gg-vn-cad"]' then
    raise exception 'GAGAL: induk dalam grup menolak pack cadangan (%)', r; end if;
  if (r->'merged') @> '["gg-br"]' or not exists (select 1 from jsonb_array_elements(r->'skipped') x
       where x->>'slug' = 'gg-br' and x->>'reason' = 'masuk Grup Game') then
    raise exception 'GAGAL: varian grup lain ikut digabung (%)', r; end if;
  if (select group_name from public.topup_games where slug = 'gg-br') is distinct from 'Grup Game' then
    raise exception 'GAGAL: varian grup lain berubah'; end if;
  if (select dup_of from public.topup_products where id = 980001) is distinct from 980002 then
    raise exception 'GAGAL: nominal termurah dari pack cadangan tidak dipilih'; end if;
  r := public.topup_game('gg-vn');
  if jsonb_array_length(r->'products') <> 2 or jsonb_array_length(r->'variants') <> 2 then
    raise exception 'GAGAL: halaman varian grup salah (%)', r; end if;
  if (select count(*) from jsonb_array_elements(public.topup_catalog()->'games') x where x->>'group' = 'Grup Game') <> 2 then
    raise exception 'GAGAL: pack cadangan tampil sebagai kartu sendiri'; end if;
  delete from public.topup_products where game_slug in ('gg-vn', 'gg-vn-cad', 'gg-br');
  -- Anggota dulu, baru induk (trigger keluarga menyentuh baris anggota saat induk dihapus).
  delete from public.topup_games where slug = 'gg-vn-cad';
  delete from public.topup_games where slug in ('gg-vn', 'gg-br');
  update public.topup_settings set enabled = false where id = 1;
  raise notice 'LULUS: gabung pack cadangan ke varian Grup Game';
end $$;

-- Cari di semua pack (Order Manual §3k): keluarga utuh, game tersembunyi, terdekat,
-- gabungan satu keluarga, dan order game tersembunyi hanya dengan allow_hidden.
do $$
declare f jsonb := '[{"name":"target","label":"User ID","required":true}]';
begin
  perform public.topup_sync_apply(jsonb_build_object('slug', 'cp-id', 'name', 'CARIPACK', 'fields', f, 'sancay_pack', '15'),
    '[{"id":970005,"name":"5 Diamond","cost":500,"price":600,"match_key":"diamond:5","match_ok":true},
      {"id":970012,"name":"12 Diamond","cost":1200,"price":1300,"match_key":"diamond:12","match_ok":true}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'cp-id2', 'name', 'Caripack (ID)', 'fields', f, 'sancay_pack', '2'),
    '[{"id":970010,"name":"10 Diamonds","cost":900,"price":1000,"match_key":"diamond:10","match_ok":true},
      {"id":970013,"name":"12 Diamonds","cost":1500,"price":1600,"match_key":"diamond:12","match_ok":true}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'cp-ph', 'name', 'Caripack (PH)', 'fields', f, 'sancay_pack', '21'),
    '[{"id":970022,"name":"22 Diamonds","cost":2500,"price":2600,"match_key":"diamond:22","match_ok":true},
      {"id":970023,"name":"Paket 22 spesial","cost":10,"price":20,"match_key":"text:paket 22 spesial","match_ok":false}]');
  perform public.topup_sync_apply(jsonb_build_object('slug', 'cp-key', 'name', 'Caripack Key', 'category', 'Game Keys', 'fields', f, 'sancay_pack', '1'),
    '[{"id":970030,"name":"22 Diamonds","cost":5,"price":6,"match_key":"diamond:22","match_ok":true}]');
  update public.topup_games set active = true where slug = 'cp-id';
  if not (public.topup_merge_apply('cp-id', array['cp-id2'])->'merged') @> '["cp-id2"]' then raise exception 'GAGAL: fixture gabung'; end if;
end $$;
set role authenticated;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000a0ad"}';
do $$
declare r jsonb;
begin
  r := public.topup_admin_deep_search('{"games":[[" caripack"]],"num":22,"words":[" diamond"]}');
  if jsonb_array_length(r->'games') <> 3 then raise exception 'GAGAL: game yang dicari salah (%)', r->'games'; end if;
  if jsonb_array_length(r->'exact') <> 1 or r #>> '{exact,0,id}' <> '970022' or (r #>> '{exact,0,root_active}')::boolean then
    raise exception 'GAGAL: nominal persis di game tersembunyi (%)', r->'exact'; end if;
  if jsonb_array_length(r->'combos') <> 1 or r #>> '{combos,0,0,id}' <> '970012' or r #>> '{combos,0,1,id}' <> '970010' then
    raise exception 'GAGAL: gabungan 12 + 10 (%)', r->'combos'; end if;
  -- Tanpa kata satuan, nama yang tidak terbaca pasti ikut di belakang dengan yakin = false.
  r := public.topup_admin_deep_search('{"games":[[" caripack"]],"num":22,"words":[]}');
  if r #>> '{exact,1,id}' <> '970023' or (r #>> '{exact,1,yakin}')::boolean then raise exception 'GAGAL: nominal tidak pasti (%)', r->'exact'; end if;
  -- "id" cocok lewat anggota, tetapi seluruh keluarga ikut dicari.
  r := public.topup_admin_deep_search('{"games":[[" caripack"],[" id "," indonesia "]],"num":8,"words":[]}');
  if jsonb_array_length(r->'games') <> 2 or jsonb_array_length(r->'exact') <> 0 or jsonb_array_length(r->'combos') <> 0 then
    raise exception 'GAGAL: pencarian region (%)', r; end if;
  if (select array_agg((x->>'amount')::integer order by (x->>'amount')::integer) from jsonb_array_elements(r->'near') x) <> array[5, 10] then
    raise exception 'GAGAL: nominal terdekat (%)', r->'near'; end if;
  -- Dua nominal yang sama boleh digabung (5 + 5), tetapi tidak bila persisnya sudah ada.
  r := public.topup_admin_deep_search('{"games":[[" caripack"],[" id "]],"num":10,"words":[]}');
  if jsonb_array_length(r->'combos') <> 0 then raise exception 'GAGAL: gabungan padahal nominal persis ada'; end if;
  r := public.topup_admin_deep_search('{"games":[[" caripack"]],"num":null,"words":[" spesial"]}');
  if r #>> '{exact,0,id}' <> '970023' then raise exception 'GAGAL: cari nominal berupa teks'; end if;
  -- Tanpa nominal: daftar game per pack. Pemenang dedupe 12 Diamond ada di cp-id.
  r := public.topup_admin_deep_search('{"games":[[" caripack"]],"num":null,"words":[]}');
  if (select jsonb_object_agg(x->>'slug', x->'n') from jsonb_array_elements(r->'games') x) <> '{"cp-id":2,"cp-id2":1,"cp-ph":2}'
     or jsonb_array_length(r->'exact') <> 0 or (r #>> '{games,0,min_cost}')::integer <> 500 then
    raise exception 'GAGAL: daftar pack tanpa nominal (%)', r; end if;
  -- Isi satu game: hanya nominal game itu, termurah dulu, bukan seluruh keluarganya.
  r := public.topup_admin_deep_search('{"slug":"cp-id"}');
  if (select jsonb_agg(x->'id' order by o) from jsonb_array_elements(r->'exact') with ordinality t(x, o)) <> '[970005,970012]'
     or (r->>'total')::integer <> 2 or jsonb_array_length(r->'near') <> 0 or jsonb_array_length(r->'combos') <> 0 then
    raise exception 'GAGAL: isi satu game (%)', r; end if;
  if jsonb_array_length(public.topup_admin_deep_search('{"slug":"cp-key"}')->'exact') <> 0 then raise exception 'GAGAL: Game Keys terbuka lewat slug'; end if;
  begin
    perform public.topup_admin_deep_search('{"games":[],"num":8}');
    raise exception 'GAGAL: pencarian tanpa nama game diterima';
  exception when raise_exception then if sqlerrm like 'GAGAL%' then raise; end if; end;
end $$;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ffff"}';
do $$ begin
  perform public.topup_admin_deep_search('{"games":[[" caripack"]],"num":8}');
  raise exception 'GAGAL: bukan admin bisa melihat modal';
exception when insufficient_privilege then null;
end $$;
reset role;
reset request.jwt.claims;
do $$
declare
  r jsonb;
  base jsonb := '{"product_id":970022,"target":"9","received":0,"expect_cost":2500,"actor":"00000000-0000-0000-0000-00000000a0ad","actor_name":"O","vault_balance":99999,"lookup_key":"k","invoice":"VT261226CP000001","request_id":"00000000-0000-4000-8000-0000000000c1"}';
begin
  r := public.topup_order_create_manual(base);
  if (r->>'ok')::boolean then raise exception 'GAGAL: game tersembunyi dipesan tanpa allow_hidden'; end if;
  r := public.topup_order_create_manual(base || '{"product_id":970030,"allow_hidden":true}');
  if (r->>'ok')::boolean then raise exception 'GAGAL: Game Keys bisa dipesan'; end if;
  r := public.topup_order_create_manual(base || '{"allow_hidden":true}');
  if not (r->>'ok')::boolean then raise exception 'GAGAL: owner tidak bisa memesan game tersembunyi (%)', r; end if;
  if (select active from public.topup_games where slug = 'cp-ph') then raise exception 'GAGAL: order membuka game di toko'; end if;
  delete from public.topup_events where invoice = 'VT261226CP000001';
  delete from public.topup_orders where invoice = 'VT261226CP000001';
  delete from public.topup_products where game_slug like 'cp-%';
  delete from public.topup_games where slug = 'cp-id2';
  delete from public.topup_games where slug like 'cp-%';
  raise notice 'LULUS: cari nominal di semua pack';
end $$;

-- Rollback fitur: pesanan dan nominal tetap, gabung dilepas, antrean hilang, lalu pasang ulang.
set client_min_messages = warning;
\i supabase/topup-katalog-rollback.sql
set client_min_messages = notice;
do $$
begin
  if exists (select 1 from public.topup_games where merge_into is not null) then raise exception 'GAGAL: rollback tidak melepas gabung'; end if;
  if to_regclass('public.topup_admin_jobs') is not null then raise exception 'GAGAL: rollback tidak menghapus antrean'; end if;
  if (select count(*) from public.topup_products where id in (16056, 1056, 1777)) <> 3 then raise exception 'GAGAL: rollback menghapus nominal'; end if;
end $$;
set client_min_messages = warning;
\i supabase/topup.sql
set client_min_messages = notice;
do $$
begin
  if to_regclass('public.topup_admin_jobs') is null then raise exception 'GAGAL: pasang ulang setelah rollback fitur'; end if;
  delete from public.topup_products where game_slug in ('ml-p16', 'ml-p1', 'ml-target');
  delete from public.topup_games where slug in ('ml-p16', 'ml-p1', 'ml-target');
  delete from public.topup_sancay_catalog;
  update public.topup_settings set enabled = false where id = 1;
  raise notice 'LULUS: rollback fitur & pasang ulang';
end $$;
