alter table public.discord_member_profile_change_requests
  add column if not exists old_guild_code text,
  add column if not exists new_guild_code text,
  add column if not exists affiliation_reason text;

comment on column public.discord_member_profile_change_requests.old_guild_code is 'Member affiliation before the requested profile change';
comment on column public.discord_member_profile_change_requests.new_guild_code is 'Requested member affiliation after the profile change';
comment on column public.discord_member_profile_change_requests.affiliation_reason is 'Reason supplied when changing guild affiliation';
