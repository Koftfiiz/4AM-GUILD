select cron.schedule(
  'member-profile-sticky-sync',
  '* * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
        || '/functions/v1/guild-4am-bot',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-war-signup-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'war-signup-cron-secret')
      ),
      body := '{"kind":"member_profile_sticky_sync"}'::jsonb,
      timeout_milliseconds := 20000
    );
  $job$
);