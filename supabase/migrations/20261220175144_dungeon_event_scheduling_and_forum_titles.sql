alter table public.dungeon_events
  add column if not exists discord_post_title text,
  add column if not exists is_published boolean not null default false,
  add column if not exists discord_posting_at timestamptz,
  add column if not exists discord_publish_error text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dungeon_events'::regclass
      and conname = 'dungeon_events_discord_post_title_length_check'
  ) then
    alter table public.dungeon_events
      add constraint dungeon_events_discord_post_title_length_check
      check (
        discord_post_title is null
        or char_length(btrim(discord_post_title)) between 1 and 100
      );
  end if;
end
$$;

create index if not exists dungeon_events_due_signup_idx
  on public.dungeon_events (signup_opens_at)
  where status = 'draft' and is_published = true;

create or replace function public.claim_due_dungeon_events(p_limit integer default 20)
returns setof public.dungeon_events
language sql
security definer
set search_path = ''
as $function$
  with candidates as (
    select e.id
    from public.dungeon_events e
    where e.status = 'draft'
      and e.is_published = true
      and e.signup_opens_at is not null
      and e.signup_opens_at <= now()
      and (
        e.discord_posting_at is null
        or e.discord_posting_at < now() - interval '5 minutes'
      )
    order by e.signup_opens_at, e.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  )
  update public.dungeon_events e
  set discord_posting_at = now(),
      discord_publish_error = null,
      updated_at = now()
  from candidates c
  where e.id = c.id
  returning e.*;
$function$;

revoke all on function public.claim_due_dungeon_events(integer) from public, anon, authenticated;
grant execute on function public.claim_due_dungeon_events(integer) to service_role;

update public.dungeon_events e
set status = 'draft',
    is_published = false,
    discord_publish_error = null,
    discord_posting_at = null,
    updated_at = now()
where e.weekly_start_date is not null
  and e.status = 'open'
  and e.discord_channel_id is null
  and e.discord_embed_message_id is null
  and e.discord_forum_channel_id is null
  and not exists (select 1 from public.dungeon_rounds r where r.event_id = e.id)
  and not exists (select 1 from public.dungeon_signups s where s.event_id = e.id);
