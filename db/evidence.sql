-- Read-only. Set a study period and exclude known closures before a real pilot.
-- Count a slot only once, even if the offer changes hands repeatedly.
with vacancy as (
  select distinct on (slot_id) slot_id,user_id,created_at,id
  from audit_log where after_state in ('CANCELLED','NO_SHOW','EXPIRED')
    and before_state in ('HELD','CONFIRMED')
  order by slot_id,id
), handoff as (
  select v.slot_id,
    min(e.created_at) filter (where e.after_state='CONFIRMED') - v.created_at as to_confirm,
    bool_or(e.after_state='CHECKED_IN') as recovered
  from vacancy v left join audit_log e on e.slot_id=v.slot_id and e.id>v.id and e.user_id<>v.user_id
  group by v.slot_id,v.created_at
)
select count(*) as vacated, count(*) filter(where recovered) as recovered,
  round(100.0*count(*) filter(where recovered)/nullif(count(*),0),1) as percent_recovered,
  percentile_cont(0.5) within group(order by to_confirm) as median_replacement_delay
from handoff;
