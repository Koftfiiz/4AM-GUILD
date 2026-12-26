-- Query Name: 4AM_GUILD_WAR_MOVE_MEMBER_TO_RESERVE_RPC
-- Purpose: Move a Guild War party member into the reserve roster without granting
-- authenticated users direct write access to war_event_roster_snapshots.
-- Scope: Guild War only. Existing roster rows and party data are preserved.

begin;

do $$
begin
  if to_regclass('public.war_events') is null
     or to_regclass('public.war_signups') is null
     or to_regclass('public.war_parties') is null
     or to_regclass('public.war_party_members') is null
     or to_regclass('public.war_event_roster_snapshots') is null
     or to_regclass('public.guild_members') is null
     or to_regprocedure('public.is_war_manager()') is null then
    raise exception 'Required Guild War tables or public.is_war_manager() are missing. No changes were made.';
  end if;
end;
$$;

create or replace function public.move_war_member_to_reserve(
  p_event_id uuid,
  p_member_id uuid,
  p_assignment_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_event public.war_events%rowtype;
  v_signup public.war_signups%rowtype;
  v_snapshot public.war_event_roster_snapshots%rowtype;
  v_assignment_id uuid;
begin
  if auth.uid() is null or not public.is_war_manager() then
    raise exception 'เฉพาะฝ่ายบริหารเท่านั้นที่ย้ายสมาชิกไปโซนสำรองได้';
  end if;

  if not exists (
    select 1 from public.guild_members gm
    where gm.user_id = auth.uid() and gm.active = true
  ) then
    raise exception 'Active guild membership required';
  end if;

  select * into v_event
  from public.war_events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'ไม่พบ Event วอร์นี้';
  end if;

  if v_event.signup_closes_at is null or now() < v_event.signup_closes_at then
    raise exception 'สามารถย้ายสมาชิกไปโซนสำรองได้หลังปิดรับสมัครเท่านั้น';
  end if;

  if not exists (
    select 1 from public.guild_members gm
    where gm.user_id = p_member_id and gm.active = true
  ) then
    raise exception 'ไม่พบสมาชิก Active ในกิลด์';
  end if;

  select * into v_snapshot
  from public.war_event_roster_snapshots
  where event_id = p_event_id and member_id = p_member_id
  for update;

  if found and v_snapshot.roster_status in ('leave', 'absent') then
    raise exception 'สมาชิกที่ลาวอร์หรือขาดวอร์ไม่สามารถย้ายเข้ารายชื่อสำรองได้';
  end if;

  if p_assignment_id is not null then
    select wpm.id into v_assignment_id
    from public.war_party_members wpm
    join public.war_parties wp on wp.id = wpm.party_id
    where wpm.id = p_assignment_id
      and wp.event_id = p_event_id
      and wpm.member_id = p_member_id
    for update of wpm;

    if v_assignment_id is null then
      raise exception 'ไม่พบข้อมูลการจัดตี้ของสมาชิกนี้ใน Event วอร์ที่เลือก';
    end if;

    delete from public.war_party_members
    where id = v_assignment_id;
  elsif exists (
    select 1
    from public.war_party_members wpm
    join public.war_parties wp on wp.id = wpm.party_id
    where wp.event_id = p_event_id and wpm.member_id = p_member_id
  ) then
    raise exception 'สมาชิกคนนี้ถูกจัดลงปาร์ตี้แล้ว กรุณาลากจากช่องในตี้เพื่อย้ายไปสำรอง';
  end if;

  if v_snapshot.member_id is not null then
    update public.war_event_roster_snapshots
    set roster_status = 'reserve', updated_at = now()
    where event_id = p_event_id and member_id = p_member_id;
  else
    select * into v_signup
    from public.war_signups
    where event_id = p_event_id
      and member_id = p_member_id
      and status <> 'cancelled'
    order by created_at desc
    limit 1;

    if v_signup.id is null then
      raise exception 'ไม่พบข้อมูลการลงชื่อของสมาชิกในกิจกรรมนี้';
    end if;

    insert into public.war_event_roster_snapshots (
      event_id, member_id, signup_id, original_status, roster_status
    ) values (
      p_event_id,
      p_member_id,
      v_signup.id,
      case when coalesce(v_signup.queue_position, 999) >= 61 then 'reserve' else 'signed_up' end,
      'reserve'
    );
  end if;
end;
$$;

revoke all on function public.move_war_member_to_reserve(uuid, uuid, uuid) from public, anon;
grant execute on function public.move_war_member_to_reserve(uuid, uuid, uuid) to authenticated;

commit;