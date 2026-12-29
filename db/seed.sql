-- Fictional, pre-verified demo profiles. Do not load into a real campus DB.
insert into users(id,name,role,verified) values
  ('00000000-0000-4000-8000-000000000001','Kavya Rao','student',true),
  ('00000000-0000-4000-8000-000000000002','Ishaan Sen','student',true),
  ('00000000-0000-4000-8000-000000000003','Noor Das','student',true),
  ('00000000-0000-4000-8000-000000000004','Aditi Malik','student',true),
  ('00000000-0000-4000-8000-000000000005','Arun Pal','student',true),
  ('00000000-0000-4000-8000-000000000009','Meera Jain','admin',true)
on conflict(id) do nothing;

-- Sessions stay aligned to clean hourly IST boundaries across deploys and seed retries.
insert into demo_calendar(court,anchor) values
  ('Court 01',date_trunc('hour',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'),
  ('Court 02',date_trunc('hour',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
on conflict(court) do nothing;
select tick();

-- Use the actual workflow to create two reservations with a real event trail.
-- Never overwrite other players or reseed accounts after their first session.
do $seed$
declare
  person uuid;
  session_id uuid;
begin
  for person in select id from users where id in
    ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005')
    order by id
  loop
    if exists(select 1 from bookings where user_id=person) then continue; end if;
    select s.id into session_id from slots s
      where s.court='Court 02' and s.closes_at>clock_timestamp() and not s.hidden
        and not exists(select from bookings where slot_id=s.id)
      order by s.starts_at limit 1;
    if found then
      perform command(person,'book',session_id);
      perform command(person,'confirm',session_id);
    end if;
  end loop;
end $seed$;
