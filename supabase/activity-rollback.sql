-- Pemulihan Vanillate Activity: hanya menghapus baris setelan dan kategorinya, tidak ada data lain.
delete from public.bot_settings where key in ('activity_enabled', 'activity_hub_button',
  'activity_tebakgambar_enabled', 'activity_tebakkata_enabled', 'activity_uno_enabled', 'activity_werewolf_enabled', 'activity_pengacara_enabled', 'activity_tebaklagu_enabled', 'activity_tahu_enabled', 'activity_guardian_enabled', 'activity_story_enabled', 'activity_vdungeon_enabled', 'activity_werewolf_adv_enabled', 'activity_skpvp_enabled', 'activity_skbot_enabled', 'activity_skglobal_enabled', 'activity_vdungeon_party_enabled', 'activity_test_guild_ids', 'activity_public_games', 'activity_chess_enabled');
delete from public.bot_setting_categories where key = 'activity'
  and not exists (select 1 from public.bot_settings where category = 'activity');
