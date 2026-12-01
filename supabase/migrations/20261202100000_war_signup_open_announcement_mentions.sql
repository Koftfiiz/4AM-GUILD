alter table public.war_events
  add column if not exists discord_signup_open_notified_at timestamptz,
  add column if not exists discord_signup_open_error text;

-- Do not retroactively ping for events whose signup window already opened before this fix.
update public.war_events
set discord_signup_open_notified_at = coalesce(discord_sent_at, signup_opens_at)
where signup_opens_at <= now()
  and discord_signup_open_notified_at is null;
