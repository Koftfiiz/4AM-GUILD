create or replace function public.compact_dungeon_signup_queue(p_event_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  -- Move every row to a temporary, unique range first so the existing
  -- (event_id, queue_position) unique index cannot collide during compaction.
  with numbered as (
    select s.id, row_number() over (order by s.signed_up_at, s.id) as rn
    from public.dungeon_signups s
    where s.event_id = p_event_id
  )
  update public.dungeon_signups s
  set queue_position = -9000000000000000000::bigint + numbered.rn
  from numbered
  where s.id = numbered.id;

  -- Active members always occupy a continuous queue starting at 1.
  with numbered as (
    select s.id, row_number() over (order by s.signed_up_at, s.id) as rn
    from public.dungeon_signups s
    where s.event_id = p_event_id
      and s.status = 'registered'
  )
  update public.dungeon_signups s
  set queue_position = numbered.rn
  from numbered
  where s.id = numbered.id;

  -- Keep withdrawn rows for history, but move them to unique negative
  -- positions so they cannot leave holes or collide with active queue slots.
  with numbered as (
    select s.id, row_number() over (
      order by s.withdrawn_at nulls last, s.signed_up_at, s.id
    ) as rn
    from public.dungeon_signups s
    where s.event_id = p_event_id
      and s.status = 'withdrawn'
  )
  update public.dungeon_signups s
  set queue_position = -numbered.rn
  from numbered
  where s.id = numbered.id;
end;
$function$;

revoke all on function public.compact_dungeon_signup_queue(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.dungeon_join_from_discord(
  p_event_id uuid,
  p_discord_user_id text,
  p_dps_text text,
  p_screenshot_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_member public.guild_members%rowtype;
  v_event public.dungeon_events%rowtype;
  v_existing public.dungeon_signups%rowtype;
  v_signup public.dungeon_signups%rowtype;
  v_next_queue bigint;
begin
  if coalesce(trim(p_dps_text),'') = '' or length(trim(p_dps_text)) > 24 then
    return jsonb_build_object('success',false,'message','กรุณาระบุค่า DPS ให้ถูกต้อง');
  end if;

  select * into v_event from public.dungeon_events where id = p_event_id for update;
  if not found or v_event.status <> 'open' then
    return jsonb_build_object('success',false,'message','กิจกรรมนี้ยังไม่เปิดรับสมัครหรือปิดรับสมัครแล้ว');
  end if;
  if v_event.signup_opens_at is not null and now() < v_event.signup_opens_at then
    return jsonb_build_object('success',false,'message','ยังไม่ถึงเวลาเปิดรับสมัคร');
  end if;
  if v_event.signup_closes_at is not null and now() >= v_event.signup_closes_at then
    return jsonb_build_object('success',false,'message','ปิดรับสมัครแล้ว');
  end if;

  select gm.* into v_member
  from public.discord_accounts da
  join public.guild_members gm on gm.user_id = da.user_id
  where da.discord_user_id = p_discord_user_id
    and da.verified = true and da.guild_member_verified = true
    and gm.active = true and gm.membership_status = 'active'
  limit 1;

  if not found then
    return jsonb_build_object('success',false,'message','กรุณาเชื่อมบัญชี Discord และยืนยันสมาชิกกิลด์ก่อนลงชื่อ');
  end if;

  perform public.compact_dungeon_signup_queue(p_event_id);

  select * into v_existing from public.dungeon_signups
    where event_id = p_event_id and member_id = v_member.user_id and status = 'registered'
    limit 1;
  if found then
    return jsonb_build_object('success',false,'message','คุณลงชื่อกิจกรรมนี้ไว้แล้ว','queue_position',v_existing.queue_position);
  end if;

  select coalesce(max(queue_position),0) + 1 into v_next_queue
  from public.dungeon_signups
  where event_id = p_event_id and status = 'registered';

  insert into public.dungeon_signups(
    event_id,member_id,queue_position,character_name_snapshot,game_class_snapshot,dps_text,screenshot_path
  )
  values(
    p_event_id,v_member.user_id,v_next_queue,v_member.character_name,v_member.game_class,trim(p_dps_text),
    nullif(trim(coalesce(p_screenshot_path,'')),'')
  )
  returning * into v_signup;

  return jsonb_build_object('success',true,'message','ลงชื่อดันเจี้ยนสำเร็จ','queue_position',v_signup.queue_position,
    'character_name',v_signup.character_name_snapshot,'game_class',v_signup.game_class_snapshot,'dps_text',v_signup.dps_text);
end;
$function$;

create or replace function public.dungeon_withdraw_from_discord(
  p_event_id uuid,
  p_discord_user_id text
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_member_id uuid;
  v_signup_id uuid;
  v_event public.dungeon_events%rowtype;
begin
  select * into v_event
  from public.dungeon_events
  where id = p_event_id
  for update;

  if not found or v_event.status <> 'open'
    or (v_event.signup_closes_at is not null and now() >= v_event.signup_closes_at) then
    return jsonb_build_object('success',false,'message','กิจกรรมนี้ปิดรับสมัครหรือปิดรับถอนชื่อแล้ว');
  end if;

  select gm.user_id into v_member_id
  from public.discord_accounts da
  join public.guild_members gm on gm.user_id = da.user_id
  where da.discord_user_id = p_discord_user_id
    and da.verified = true and da.guild_member_verified = true
    and gm.active = true and gm.membership_status = 'active'
  limit 1;

  if v_member_id is null then
    return jsonb_build_object('success',false,'message','ไม่พบบัญชีสมาชิก 4AM ที่เชื่อม Discord และยืนยันแล้ว');
  end if;

  update public.dungeon_signups
  set status='withdrawn', withdrawn_at=now()
  where event_id=p_event_id and member_id=v_member_id and status='registered'
  returning id into v_signup_id;

  if v_signup_id is null then
    return jsonb_build_object('success',false,'message','ไม่พบรายชื่อที่กำลังลงทะเบียนอยู่');
  end if;

  perform public.compact_dungeon_signup_queue(p_event_id);

  return jsonb_build_object('success',true,'message','ถอนชื่อเรียบร้อยแล้ว');
end;
$function$;
