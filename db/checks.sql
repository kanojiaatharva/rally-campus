-- Scratch database only, after migration and seed. No wall-clock sleeps.
-- All test records and any scheduler work are rolled back together.
begin;
set local plpgsql.check_asserts = on;
do $checks$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  desk uuid := gen_random_uuid();
  first_slot uuid := gen_random_uuid();
  second_slot uuid := gen_random_uuid();
  other_court uuid := gen_random_uuid();
  current_id uuid;
  starts timestamptz := now()+interval '2 hours';
  session uuid;
begin
  insert into users(id,name,role,verified) values
    (a,'Test A','student',true),(b,'Test B','student',true),
    (c,'Test C','student',true),(desk,'Test desk','admin',true);
  insert into slots(id,court,starts_at,ends_at) values
    (first_slot,'Fixture A',starts,starts+interval '30 minutes'),
    (second_slot,'Fixture A',starts+interval '30 minutes',starts+interval '60 minutes'),
    (other_court,'Fixture B',starts,starts+interval '30 minutes');

  -- Every expected failure is caught by its precise SQLSTATE. ASSERT uses a
  -- separate code, so accepting a forbidden operation always fails this suite.
  begin
    insert into slots(court,starts_at,ends_at) values('Fixture A',starts,starts+interval '1 hour');
    assert false, 'overlapping court calendar accepted';
  exception when exclusion_violation then null; end;
  current_id := command(a,'book',first_slot);
  begin
    perform command(b,'book',first_slot);
    assert false, 'last slot taken twice';
  exception when raise_exception then null; end;
  begin
    perform command(a,'book',other_court);
    assert false, 'same player on two courts';
  exception when exclusion_violation then null; end;
  begin
    perform command(a,'checkin',first_slot,'I am the desk',a);
    assert false, 'student performed a desk action';
  exception when insufficient_privilege then null; end;
  begin
    perform command(a,'wait',first_slot);
    assert false, 'player joined own queue';
  exception when raise_exception then null; end;
  begin
    perform command(b,'cancel',first_slot);
    assert false, 'cross-account cancellation';
  exception when raise_exception then null; end;
  begin
    update bookings set status='COMPLETED',deadline=null where id=current_id;
    assert false, 'illegal status jump';
  exception when raise_exception then null; end;
  begin
    update audit_log set action='changed' where booking_id=current_id;
    assert false, 'history rewritten';
  exception when raise_exception then null; end;

  perform command(b,'wait',first_slot);
  perform command(c,'wait',first_slot);
  perform command(a,'confirm',first_slot);
  begin
    perform command(desk,'release',first_slot,'',a);
    assert false, 'blank desk reason accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform command(desk,'release',first_slot,'Outdated screen',b);
    assert false, 'desk released a different player';
  exception when raise_exception then null; end;
  perform command(desk,'release',first_slot,'Player requested release',a);
  assert exists(select from bookings where slot_id=first_slot and user_id=b and status='HELD');
  assert exists(select from audit_log where booking_id=current_id and actor_id=desk
    and reason='Player requested release' and before_state='CONFIRMED' and after_state='CANCELLED');
  perform command(b,'cancel',first_slot);
  assert exists(select from bookings where slot_id=first_slot and user_id=c and status='HELD');
  perform command(c,'confirm',first_slot);
  perform command(desk,'checkin',first_slot,'Player at the desk',c);
  assert exists(select from bookings where slot_id=first_slot and user_id=c and status='CHECKED_IN');
  perform command(desk,'ban',null,'Duplicate accounts',b);
  begin
    perform command(b,'book',second_slot);
    assert false, 'banned user booked';
  exception when insufficient_privilege then null; end;
  perform command(desk,'unban',null,'Appeal accepted',b);

  perform command(a,'report',second_slot,'Net missing');
  begin
    perform command(a,'report',second_slot,'Net missing again');
    assert false, 'repeated vote counted';
  exception when unique_violation then null; end;
  perform command(b,'report',second_slot,'Net missing');
  perform command(c,'report',second_slot,'Net missing');
  assert (select hidden from slots where id=second_slot);
  begin
    perform command(a,'book',second_slot);
    assert false, 'hidden slot bookable';
  exception when raise_exception then null; end;
  perform command(desk,'unhide',second_slot,'Installed replacement net');
  assert not (select hidden from slots where id=second_slot);

  -- Recreate the instant before a hold lapses with valid, audited fixture
  -- transitions. Neither the triggers nor the timer job need a test backdoor.
  perform set_action(a,'book','Old offer fixture');
  insert into bookings(user_id,slot_id,status,deadline)
    values(a,second_slot,'HELD',now()-interval '1 second') returning id into current_id;
  perform set_action(b,'wait','Standby fixture');
  insert into bookings(user_id,slot_id,status) values(b,second_slot,'WAITLISTED');
  perform tick();
  perform tick();
  assert (select status='EXPIRED' from bookings where id=current_id);
  assert (select count(*)=1 from audit_log where slot_id=second_slot and user_id=b and action='promote');
  assert exists(select from bookings where slot_id=second_slot and user_id=b and status='HELD');
  perform command(b,'cancel',second_slot);

  foreach session in array array[other_court,second_slot] loop
    current_id := command(a,'book',session);
    perform set_action(a,'confirm','Overdue confirmation fixture');
    update bookings set status='CONFIRMED',deadline=now()-interval '1 second' where id=current_id;
    perform tick();
    perform tick();
    assert (select status='NO_SHOW' from bookings where id=current_id);
  end loop;
  assert (select strikes=2 and cooldown_until>now() from users where id=a);
  begin
    perform command(a,'book',second_slot);
    assert false, 'cooldown not enforced';
  exception when raise_exception then null; end;

  -- Without the demo exemption, the desk may not mark far-future attendance.
  delete from demo_calendar;
  perform command(b,'book',second_slot);
  perform command(b,'confirm',second_slot);
  begin
    perform command(desk,'checkin',second_slot,'Too early',b);
    assert false, 'premature check-in';
  exception when raise_exception then null; end;
end $checks$;
rollback;
