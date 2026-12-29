-- Run once, as the owner of a dedicated database, in one transaction.
-- Supabase often installs extensions outside public.
create extension if not exists btree_gist;
set local search_path = public, extensions;

create table users (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  role text not null default 'student' check (role in ('student','admin')),
  verified boolean not null default false,
  banned boolean not null default false,
  strikes integer not null default 0 check (strikes >= 0),
  cooldown_until timestamptz,
  check (role <> 'admin' or not banned)
);

create table slots (
  id uuid primary key default gen_random_uuid(),
  court text not null check (length(btrim(court)) between 1 and 100),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  closes_at timestamptz not null,
  hidden boolean not null default false,
  check (starts_at < ends_at and starts_at <= closes_at and closes_at < ends_at),
  -- Adjacent sessions may share a boundary, never a minute of play.
  exclude using gist (court with =, tstzrange(starts_at, ends_at, '[)') with &&)
);
create index calendar on slots(ends_at, starts_at);

create function set_cutoff() returns trigger language plpgsql as $$
begin
  -- Booking ranges are copied from the original slot for GiST. Rescheduling it
  -- in place would silently invalidate that range and the audit history.
  if tg_op='UPDATE' and (old.court,old.starts_at,old.ends_at) is distinct from
                         (new.court,new.starts_at,new.ends_at) then
    raise exception 'Publish a new slot instead of moving it in place';
  end if;
  new.closes_at := greatest(new.starts_at, new.ends_at - interval '5 minutes');
  return new;
end $$;
create trigger slot_cutoff before insert or update on slots
  for each row execute function set_cutoff();

-- Canonical state machine. The API reads these exact guards, as does the trigger.
create table transitions (
  action text not null,
  from_status text not null,
  to_status text not null,
  role text not null check (role in ('student','admin','system')),
  primary key(action, from_status)
);
insert into transitions values
  ('book','NONE','HELD','student'),
  ('wait','NONE','WAITLISTED','student'),
  ('confirm','HELD','CONFIRMED','student'),
  ('cancel','WAITLISTED','CANCELLED','student'),
  ('cancel','HELD','CANCELLED','student'),
  ('cancel','CONFIRMED','CANCELLED','student'),
  ('checkin','CONFIRMED','CHECKED_IN','admin'),
  ('release','HELD','CANCELLED','admin'),
  ('release','CONFIRMED','CANCELLED','admin'),
  ('release','CHECKED_IN','CANCELLED','admin'),
  ('promote','WAITLISTED','HELD','system'),
  ('expire','WAITLISTED','EXPIRED','system'),
  ('expire','HELD','EXPIRED','system'),
  ('noshow','CONFIRMED','NO_SHOW','system'),
  ('complete','CHECKED_IN','COMPLETED','system');

create table bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  slot_id uuid not null references slots(id) on delete restrict,
  status text not null check (status in
    ('WAITLISTED','HELD','CONFIRMED','CHECKED_IN','CANCELLED','EXPIRED','NO_SHOW','COMPLETED')),
  deadline timestamptz,
  play_time tstzrange not null,
  created_at timestamptz not null default clock_timestamp(),
  seq bigint generated always as identity unique,
  -- Include the queue, or a player could join multiple lists and win two offers.
  exclude using gist (user_id with =, play_time with &&)
    where (status in ('WAITLISTED','HELD','CONFIRMED','CHECKED_IN')),
  check ((status in ('HELD','CONFIRMED')) = (deadline is not null))
);
-- Backstops remain in force even if a future writer forgets a check.
create unique index one_holder on bookings(slot_id)
  where status in ('HELD','CONFIRMED','CHECKED_IN');
create unique index one_place on bookings(slot_id,user_id)
  where status in ('WAITLISTED','HELD','CONFIRMED','CHECKED_IN');
create index queue_order on bookings(slot_id,seq) where status='WAITLISTED';
create index player_history on bookings(user_id,created_at desc);
create index due_bookings on bookings(deadline) where deadline is not null;

create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references users(id) on delete restrict, -- null means scheduler
  user_id uuid references users(id) on delete restrict,
  slot_id uuid references slots(id) on delete restrict,
  booking_id uuid references bookings(id) on delete restrict,
  action text not null,
  before_state text not null,
  after_state text not null,
  reason text not null check (length(btrim(reason)) between 1 and 300),
  created_at timestamptz not null default clock_timestamp()
);
create index audit_by_slot on audit_log(slot_id, id desc);
create function prevent_erasure() returns trigger language plpgsql as $$
begin
  raise exception 'Historical records are immutable';
end $$;
create trigger immutable_audit before update or delete or truncate on audit_log
  for each statement execute function prevent_erasure();
create trigger retain_bookings before delete or truncate on bookings
  for each statement execute function prevent_erasure();

-- The inbox doubles as a transactional outbox. The booking and its message
-- commit together. A retry of the reminder cannot produce a second message.
create table notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id) on delete restrict,
  booking_id uuid not null references bookings(id) on delete restrict,
  kind text not null,
  message text not null,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  unique(booking_id,kind)
);
create index inbox on notifications(user_id,id desc);
create index pending_delivery on notifications(id) where sent_at is null;

create table reports (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id) on delete restrict,
  slot_id uuid not null references slots(id) on delete restrict,
  reason text not null check(length(btrim(reason)) between 3 and 300),
  created_at timestamptz not null default clock_timestamp(),
  archived_at timestamptz
);
create unique index distinct_reporters on reports(slot_id,user_id) where archived_at is null;

create table idempotency_keys (
  user_id uuid not null references users(id) on delete restrict,
  key uuid not null,
  fingerprint text not null,
  response jsonb,
  created_at timestamptz not null default clock_timestamp(),
  primary key(user_id, key)
);
create table rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null check (hits > 0),
  primary key(bucket,window_start)
);

-- An empty setting after SET LOCAL is possible on a pooled connection.
create function booking_guard() returns trigger language plpgsql as $$
declare
  who uuid := nullif(current_setting('rally.actor',true),'')::uuid;
  op text := current_setting('rally.action',true);
  prior text := case when tg_op='INSERT' then 'NONE' else old.status end;
  role_needed text;
begin
  select tstzrange(starts_at,ends_at,'[)') into new.play_time from slots where id=new.slot_id;
  if tg_op='UPDATE' and
    (new.id,new.user_id,new.slot_id,new.seq,new.created_at)
      is distinct from (old.id,old.user_id,old.slot_id,old.seq,old.created_at) then
    raise exception 'Booking ownership and queue order are immutable';
  end if;
  select role into role_needed from transitions
    where action=op and from_status=prior and to_status=new.status;
  if not found then raise exception 'Invalid booking transition'; end if;
  if role_needed='system' then
    if who is not null then raise exception 'Expected a system transition'; end if;
  elsif not exists (select 1 from users where id=who and role=role_needed and verified and not banned)
    or (role_needed='student' and who<>new.user_id) then
    raise insufficient_privilege using message='Action is not allowed for this player.';
  end if;
  if role_needed='admin' and length(btrim(coalesce(current_setting('rally.reason',true),''))) < 3 then
    raise exception 'Desk decisions need a reason';
  end if;
  return new;
end $$;
create trigger legal_change before insert or update on bookings
  for each row execute function booking_guard();

create function booking_record() returns trigger language plpgsql as $$
declare
  who uuid := nullif(current_setting('rally.actor',true),'')::uuid;
  op text := current_setting('rally.action');
  detail text := current_setting('rally.reason');
  label text;
begin
  insert into audit_log(actor_id,user_id,slot_id,booking_id,action,before_state,after_state,reason)
    values(who,new.user_id,new.slot_id,new.id,op,coalesce(old.status,'NONE'),new.status,detail);
  select court into label from slots where id=new.slot_id;
  insert into notifications(user_id,booking_id,kind,message)
    values(new.user_id,new.id,new.status,label || ' · ' || case new.status
      when 'HELD' then case when op='promote' then 'You’re next! Confirm within 45 seconds.'
                           else 'On hold. Confirm within 45 seconds.' end
      when 'WAITLISTED' then 'You joined the queue.'
      when 'CONFIRMED' then 'Confirmed. Check in with the desk.'
      when 'CHECKED_IN' then 'Checked in. Enjoy your game!'
      when 'CANCELLED' then case when op='release' then 'Released by the desk.' else 'Cancelled.' end
      when 'NO_SHOW' then 'Check-in missed. The court has been released.'
      when 'EXPIRED' then 'Your hold or queue place expired.'
      when 'COMPLETED' then 'Session complete.'
    end);
  if new.status='NO_SHOW' then
    -- Increment on the single legal transition into NO_SHOW, never on reads.
    update users set strikes=strikes+1,
      cooldown_until=case when (strikes+1)%2=0 then clock_timestamp()+interval '24 hours'
                          else cooldown_until end
    where id=new.user_id;
  end if;
  return new;
end $$;
create trigger record_change after insert or update on bookings
  for each row execute function booking_record();

-- Transaction-local context lets the triggers see WHY each write occurred.
-- Always replace all three values, especially when switching to an automatic action.
create function set_action(who uuid, op text, detail text) returns void language plpgsql as $$
begin
  perform set_config('rally.actor',coalesce(who::text,''),true);
  perform set_config('rally.action',op,true);
  perform set_config('rally.reason',detail,true);
end $$;

-- Caller owns this slot's FOR UPDATE lock. The clock is read after acquiring
-- it so a request delayed on a busy slot cannot confirm an expired offer.
create function refresh_slot(s slots) returns void language plpgsql as $$
declare
  t timestamptz := clock_timestamp();
  next_id uuid;
begin
  perform set_action(null,'expire','Confirmation deadline passed');
  update bookings set status='EXPIRED',deadline=null
    where slot_id=s.id and status='HELD' and deadline<=t;

  perform set_action(null,'noshow','Desk check-in deadline passed');
  update bookings set status='NO_SHOW',deadline=null
    where slot_id=s.id and status='CONFIRMED' and deadline<=t;

  if s.ends_at<=t then
    perform set_action(null,'complete','Session ended');
    update bookings set status='COMPLETED' where slot_id=s.id and status='CHECKED_IN';
  end if;
  if s.closes_at<=t or exists (
    select 1 from bookings where slot_id=s.id and status='CHECKED_IN'
  ) then
    perform set_action(null,'expire','The queue closed');
    update bookings set status='EXPIRED' where slot_id=s.id and status='WAITLISTED';
  end if;
  if s.hidden then return; end if;

  if t<s.closes_at and not exists (
    select 1 from bookings where slot_id=s.id and status in ('HELD','CONFIRMED','CHECKED_IN')
  ) then
    -- An account can be suspended while waiting. Remove it with an event.
    perform set_action(null,'expire','Account ineligible while waiting');
    update bookings b set status='EXPIRED' from users u
      where b.user_id=u.id and b.slot_id=s.id and b.status='WAITLISTED'
        and (u.banned or not u.verified or u.cooldown_until>t);

    -- Never SKIP LOCKED within one queue. The slot lock serializes the whole
    -- decision, so no later request can jump ahead of a waiting player.
    select id into next_id from bookings
      where slot_id=s.id and status='WAITLISTED' order by seq limit 1;
    if found then
      perform set_action(null,'promote','First eligible player in queue');
      update bookings set status='HELD',deadline=t+interval '45 seconds'
        where id=next_id and status='WAITLISTED';
    end if;
  end if;

  if t>=s.starts_at-interval '10 minutes' and t<s.starts_at then
    insert into notifications(user_id,booking_id,kind,message)
      select user_id,id,'REMINDER',s.court||' · Starts soon. Check in at the desk.'
      from bookings where slot_id=s.id and status='CONFIRMED'
      on conflict (booking_id,kind) do nothing;
  end if;
end $$;

-- Only the server calls this routine, with a session-derived actor.
-- The API wraps the call and its idempotency record in the SAME transaction.
create function command(p_actor uuid,p_action text,p_slot uuid,
                        p_reason text default null,p_target uuid default null)
returns uuid language plpgsql as $$
declare
  actor users%rowtype;
  s slots%rowtype;
  b bookings%rowtype;
  t timestamptz;
  result uuid;
  ban_value boolean;
begin
  if p_action is null or p_action not in
    ('book','wait','confirm','cancel','checkin','release','ban','unban','report','hide','unhide') then
    raise invalid_parameter_value using message='Unknown action.';
  end if;
  if p_action not in ('ban','unban') then
    -- Lock the slot, even when it has no bookings. Locking an empty result
    -- in bookings would let both contenders believe they were first.
    select * into s from slots where id=p_slot for update;
    if not found then raise no_data_found using message='Slot not found.'; end if;
    perform refresh_slot(s);
  end if;

  -- Other requests can hold KEY SHARE on this actor through the idempotency
  -- foreign key. We never edit the user ID, so don't upgrade to FOR UPDATE.
  select * into actor from users where id=p_actor for no key update;
  if not found then raise no_data_found using message='Account not found.'; end if;
  if actor.banned or not actor.verified or
     (actor.role='admin') <> (p_action in ('checkin','release','ban','unban','hide','unhide')) then
    raise insufficient_privilege using message='This account cannot perform the action.';
  end if;
  if actor.role='admin' or p_action='report' then
    if length(btrim(coalesce(p_reason,''))) not between 3 and 300 then
      raise invalid_parameter_value using message='Enter a reason of 3–300 characters.';
    end if;
  else
    p_reason := 'Player selected '||p_action;
  end if;

  if p_action in ('ban','unban') then
    ban_value := p_action='ban';
    update users set banned=ban_value where id=p_target and role='student' and banned<>ban_value;
    if not found then raise exception 'Choose a student whose access will change.'; end if;
    insert into audit_log(actor_id,user_id,action,before_state,after_state,reason)
      values(p_actor,p_target,p_action,
        case when ban_value then 'ACTIVE' else 'BANNED' end,
        case when ban_value then 'BANNED' else 'ACTIVE' end,p_reason);
    -- Preserve existing reservations for explicit desk review and release.
    return null;
  end if;

  if p_action='hide' then
    if s.hidden then raise exception 'Already blocked.'; end if;
    update slots set hidden=true where id=s.id returning * into s;
    insert into audit_log(actor_id,slot_id,action,before_state,after_state,reason)
      values(p_actor,s.id,p_action,'VISIBLE','HIDDEN',p_reason);
    return null;
  end if;
  if p_action='unhide' then
    if not s.hidden then raise exception 'Already visible.'; end if;
    update reports set archived_at=clock_timestamp() where slot_id=s.id and archived_at is null;
    update slots set hidden=false where id=s.id returning * into s;
    insert into audit_log(actor_id,slot_id,action,before_state,after_state,reason)
      values(p_actor,s.id,p_action,'HIDDEN','VISIBLE',p_reason);
    perform refresh_slot(s);
    return null;
  end if;
  if p_action='report' then
    if s.hidden or s.ends_at<=clock_timestamp() then raise exception 'Slot unavailable.'; end if;
    insert into reports(user_id,slot_id,reason) values(actor.id,s.id,p_reason);
    insert into audit_log(actor_id,slot_id,action,before_state,after_state,reason)
      values(actor.id,s.id,p_action,'VISIBLE','REPORTED',p_reason);
    if (select count(*) from reports where slot_id=s.id and archived_at is null)>=3 then
      update slots set hidden=true where id=s.id;
      insert into audit_log(slot_id,action,before_state,after_state,reason)
        values(s.id,'hide','VISIBLE','HIDDEN','Three distinct reports pending review');
    end if;
    return null;
  end if;

  t := clock_timestamp();
  perform set_action(p_actor,p_action,p_reason);
  if p_action in ('book','wait') then
    if t>=s.closes_at or s.hidden then raise exception 'Booking is closed for this slot.'; end if;
    if actor.cooldown_until>t then raise exception 'Your no-show cooldown is still active.'; end if;
    if (select count(*) from bookings b2 join slots s2 on s2.id=b2.slot_id
        where b2.user_id=actor.id and b2.status in ('HELD','CONFIRMED','CHECKED_IN')
          and (s2.starts_at at time zone 'Asia/Kolkata')::date = (s.starts_at at time zone 'Asia/Kolkata')::date) >= 2 then
      raise exception 'Daily limit reached (2 active bookings per day).';
    end if;
    select * into b from bookings
      where slot_id=s.id and status in ('HELD','CONFIRMED','CHECKED_IN');
    if p_action='book' then
      if found then raise exception 'Someone got there first. Join the queue instead.'; end if;
      insert into bookings(user_id,slot_id,status,deadline)
        values(actor.id,s.id,'HELD',t+interval '45 seconds') returning id into result;
    else
      if not found or b.status='CHECKED_IN' or b.user_id=actor.id then
        raise exception 'No queue available. Refresh the schedule.';
      end if;
      insert into bookings(user_id,slot_id,status)
        values(actor.id,s.id,'WAITLISTED') returning id into result;
    end if;
    return result;
  end if;

  -- A student can only change their own booking. The desk can affect the
  -- current holder alone. A required expected user rejects stale desk actions.
  select * into b from bookings where slot_id=s.id and
    ((actor.role='student' and user_id=actor.id and status in ('HELD','WAITLISTED','CONFIRMED'))
      or (actor.role='admin' and status in ('HELD','CONFIRMED','CHECKED_IN')
                            and user_id=p_target));
  if not found then raise exception 'Booking changed or expired. Refresh the schedule.'; end if;
  if b.deadline<=t then raise exception 'This deadline has passed.'; end if;
  if p_action='confirm' then
    -- Standby players promoted after the start still get a check-in window.
    update bookings set status='CONFIRMED',
      deadline=least(s.ends_at,greatest(t,s.starts_at)+interval '5 minutes') where id=b.id;
  elsif p_action='checkin' then
    -- Seeded demos allow a live walkthrough without waiting hours for a slot.
    if t<s.starts_at-interval '5 minutes' and not exists(select from demo_calendar) then
      raise exception 'Check-in opens five minutes before the start.';
    end if;
    update bookings set status='CHECKED_IN',deadline=null where id=b.id;
  else
    update bookings set status='CANCELLED',deadline=null where id=b.id;
  end if;
  -- Cancellation, check-in and promotion happen before the same COMMIT.
  perform refresh_slot(s);
  return b.id;
end $$;

-- This table is intentionally empty outside the fictional demo. Real inventory
-- is published by the desk as explicit slots, never silently synthesized.
create table demo_calendar (
  court text primary key,
  anchor timestamptz not null
);

create function tick() returns integer language plpgsql as $$
declare
  t timestamptz := clock_timestamp();
  item slots%rowtype;
  count_due integer := 0;
begin
  -- Stable grid, even after downtime. Two schedulers can race to fill it.
  -- ON CONFLICT also skips any range already allocated by the desk.
  insert into slots(court, starts_at, ends_at)
    select c.court,g.dt,g.dt+interval '1 hour'
    from demo_calendar c cross join lateral generate_series(
      greatest(c.anchor,date_bin('1 hour',t,c.anchor)), t+interval '24 hours',
      interval '1 hour') as g(dt)
    where not exists (select 1 from slots s where s.court=c.court and s.starts_at=g.dt)
      and extract(hour from g.dt at time zone 'Asia/Kolkata') between 6 and 22
    order by c.court,g.dt
    on conflict do nothing;

  -- Different workers can process different slots. At most one owns a given
  -- slot. Every transition re-checks its old state under the lock.
  for item in
    select s.* from slots s
    where exists (
      select 1 from bookings b where b.slot_id=s.id and (
        b.deadline<=t or
        (b.status='CHECKED_IN' and s.ends_at<=t) or
        (b.status='WAITLISTED' and s.closes_at<=t) or
        (b.status='CONFIRMED' and not s.hidden and
          t>=s.starts_at-interval '10 minutes' and t<s.starts_at and not exists (
            select 1 from notifications n where n.booking_id=b.id and n.kind='REMINDER'
          ))
      )
    ) order by s.starts_at,s.id limit 100 for update skip locked
  loop
    perform refresh_slot(item);
    count_due := count_due + 1;
  end loop;
  return count_due;
end $$;

-- Supabase's REST gateway must not offer an alternate path around the server.
-- Use the object owner connection for the API and cron, never browser credentials.
do $lockdown$
declare
  relation text;
  func regprocedure;
  roles text := 'public';
begin
  if exists (select from pg_roles where rolname='anon') then roles := roles||', anon'; end if;
  if exists (select from pg_roles where rolname='authenticated') then roles := roles||', authenticated'; end if;
  foreach relation in array array['users','slots','transitions','bookings','audit_log',
      'notifications','reports','idempotency_keys','rate_limits','demo_calendar'] loop
    execute format('alter table public.%I enable row level security',relation);
    execute format('revoke all on table public.%I from %s',relation,roles);
  end loop;
  foreach func in array array['set_cutoff()','prevent_erasure()','booking_guard()',
    'booking_record()','set_action(uuid,text,text)','refresh_slot(slots)',
    'command(uuid,text,uuid,text,uuid)','tick()']::regprocedure[] loop
    execute format('revoke all on function %s from %s',func,roles);
  end loop;
end $lockdown$;
