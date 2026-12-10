create table if not exists public.discord_member_profile_change_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  operation text not null check (operation in ('name','class','both')),
  old_character_name text,
  new_character_name text,
  old_game_class text,
  new_game_class text,
  status text not null default 'pending'
    check (status in ('pending','confirmed','completed','partial_failure','failed','cancelled','expired')),
  nickname_sync_status text not null default 'not_required'
    check (nickname_sync_status in ('not_required','pending','synced','failed')),
  management_log_status text not null default 'pending'
    check (management_log_status in ('pending','sent','failed')),
  nickname_sync_error text,
  management_log_error text,
  management_message_id text,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  confirmed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_discord_member_profile_change_requests_user_created
  on public.discord_member_profile_change_requests (user_id, created_at desc);

create index if not exists idx_discord_member_profile_change_requests_discord_status
  on public.discord_member_profile_change_requests (discord_user_id, status, created_at desc);

alter table public.discord_member_profile_change_requests enable row level security;
revoke all on table public.discord_member_profile_change_requests from anon, authenticated;
grant all on table public.discord_member_profile_change_requests to service_role;