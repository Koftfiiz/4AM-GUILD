
update public.guild_discord_event_routes
set enabled = true,
    channel_id = '1482558323223040204',
    updated_at = now()
where event_key in ('dungeon_signup_opened', 'dungeon_party_published');

do $$
begin
  if (select count(*) from public.guild_discord_event_routes
      where event_key in ('dungeon_signup_opened', 'dungeon_party_published')
        and enabled = true
        and channel_id = '1482558323223040204') <> 2 then
    raise exception 'Dungeon Discord routes were not configured as expected';
  end if;
end $$;

select cron.unschedule(jobid)
from cron.job
where jobname = 'dungeon-weekly-forum-post';

select cron.schedule(
  'dungeon-weekly-forum-post',
  '1 17 * * 0',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
        || '/functions/v1/dungeon-weekly-scheduler',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-war-signup-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'war-signup-cron-secret')
      ),
      body := '{"kind":"create_weekly_dungeon_post"}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);
