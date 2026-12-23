-- Tes sakelar Vanillate Activity (supabase/activity.sql): bawaan mati, idempoten, tidak menimpa nilai, rollback bersih.
\set ON_ERROR_STOP on
set client_min_messages = notice;

do $$
begin
  if (select value from public.bot_settings where key = 'activity_enabled') is distinct from 'false' then
    raise exception 'GAGAL: activity_enabled harus bawaan false';
  end if;
  if (select kind from public.bot_settings where key = 'activity_enabled') <> 'boolean' then
    raise exception 'GAGAL: activity_enabled harus boolean';
  end if;
  if (select category from public.bot_settings where key = 'activity_enabled') <> 'activity' then
    raise exception 'GAGAL: kategori harus activity';
  end if;
  if not exists (select 1 from public.bot_setting_categories where key = 'activity') then
    raise exception 'GAGAL: kategori activity belum ada';
  end if;
  if (select value from public.bot_settings where key = 'activity_hub_button') is distinct from 'false' then
    raise exception 'GAGAL: activity_hub_button harus bawaan false';
  end if;
  if (select value from public.bot_settings where key = 'activity_tebakgambar_enabled') is distinct from 'true' then
    raise exception 'GAGAL: activity_tebakgambar_enabled harus bawaan true (Tebak Gambar sudah berjalan)';
  end if;
  if (select value from public.bot_settings where key = 'activity_tebakkata_enabled') is distinct from 'false' then
    raise exception 'GAGAL: activity_tebakkata_enabled harus bawaan false';
  end if;
  if (select value from public.bot_settings where key = 'activity_uno_enabled') is distinct from 'false' then
    raise exception 'GAGAL: activity_uno_enabled harus bawaan false';
  end if;
  if (select value from public.bot_settings where key = 'activity_werewolf_enabled') is distinct from 'false' then
    raise exception 'GAGAL: activity_werewolf_enabled harus bawaan false';
  end if;
  if (select value from public.bot_settings where key = 'activity_pengacara_enabled') is distinct from 'false' then
    raise exception 'GAGAL: activity_pengacara_enabled harus bawaan false';
  end if;
  if not exists (select 1 from public.bot_settings where key = 'activity_tebaklagu_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Tebak Lagu harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_tebaklagu_enabled';
  if not exists (select 1 from public.bot_settings where key = 'activity_tahu_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Tahu Bulat harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_tahu_enabled';
  if not exists (select 1 from public.bot_settings where key = 'activity_chess_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Vanillate Chess harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_chess_enabled';
  if not exists (select 1 from public.bot_settings where key = 'activity_guardian_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Sambung Kata Solo harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_guardian_enabled';
  if not exists (select 1 from public.bot_settings where key = 'activity_story_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Vanillate Story harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_story_enabled';
  if not exists (select 1 from public.bot_settings where key = 'activity_vdungeon_enabled'
      and value = 'false' and kind = 'boolean' and category = 'activity') then
    raise exception 'GAGAL: sakelar Vanillate Dungeon Solo harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true' where key = 'activity_vdungeon_enabled';
  if (select count(*) from public.bot_settings
      where key in ('activity_werewolf_adv_enabled', 'activity_skpvp_enabled',
        'activity_skbot_enabled', 'activity_skglobal_enabled', 'activity_vdungeon_party_enabled')
        and value = 'false' and kind = 'boolean' and category = 'activity') <> 5 then
    raise exception 'GAGAL: lima mode tambahan harus boolean, kategori activity dan bawaan false';
  end if;
  update public.bot_settings set value = 'true'
      where key in ('activity_werewolf_adv_enabled', 'activity_skpvp_enabled',
        'activity_skbot_enabled', 'activity_skglobal_enabled', 'activity_vdungeon_party_enabled');
  if (select count(*) from public.bot_settings
      where key in ('activity_test_guild_ids', 'activity_public_games') and kind = 'text' and value = '') <> 2 then
    raise exception 'GAGAL: daftar uji dan publik harus kosong secara bawaan';
  end if;
  update public.bot_settings set value = '111111111111111111' where key = 'activity_test_guild_ids';
  update public.bot_settings set value = 'uno' where key = 'activity_public_games';
  update public.bot_settings set value = 'true' where key = 'activity_enabled';
  update public.bot_settings set value = 'true' where key = 'activity_tebakkata_enabled';
end $$;

\i supabase/activity.sql

do $$
begin
  if (select value from public.bot_settings where key = 'activity_enabled') <> 'true' then
    raise exception 'GAGAL: pemasangan ulang tidak boleh menimpa nilai';
  end if;
  if (select value from public.bot_settings where key = 'activity_tebakkata_enabled') <> 'true' then
    raise exception 'GAGAL: pemasangan ulang tidak boleh menimpa sakelar game';
  end if;
  if (select value from public.bot_settings where key = 'activity_tebaklagu_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Tebak Lagu';
  end if;
  if (select value from public.bot_settings where key = 'activity_tahu_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Tahu Bulat';
  end if;
  if (select value from public.bot_settings where key = 'activity_chess_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Vanillate Chess';
  end if;
  if (select value from public.bot_settings where key = 'activity_guardian_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Sambung Kata Solo';
  end if;
  if (select value from public.bot_settings where key = 'activity_story_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Vanillate Story';
  end if;
  if (select value from public.bot_settings where key = 'activity_vdungeon_enabled') is distinct from 'true' then
    raise exception 'GAGAL: pemasangan ulang menimpa sakelar Vanillate Dungeon Solo';
  end if;
  if (select value from public.bot_settings where key = 'activity_test_guild_ids') is distinct from '111111111111111111'
     or (select value from public.bot_settings where key = 'activity_public_games') is distinct from 'uno' then
    raise exception 'GAGAL: pemasangan ulang menimpa konfigurasi akses';
  end if;
  if (select count(*) from public.bot_settings
      where key in ('activity_werewolf_adv_enabled', 'activity_skpvp_enabled',
        'activity_skbot_enabled', 'activity_skglobal_enabled', 'activity_vdungeon_party_enabled') and value = 'true') <> 5 then
    raise exception 'GAGAL: pemasangan ulang menimpa akses mode tambahan';
  end if;
  if (select count(*) from public.bot_settings where key like 'activity\_%') <> 20 then
    raise exception 'GAGAL: jumlah baris activity_ salah';
  end if;
end $$;

\i supabase/activity-rollback.sql

do $$
begin
  if exists (select 1 from public.bot_settings where key like 'activity\_%')
     or exists (select 1 from public.bot_setting_categories where key = 'activity') then
    raise exception 'GAGAL: rollback harus menghapus baris dan kategori';
  end if;
  raise notice 'LULUS: sakelar Vanillate Activity';
end $$;

\i supabase/activity.sql
