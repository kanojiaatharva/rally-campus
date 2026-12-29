-- Supabase only. Enable pg_cron first. Named schedules update in place.
select cron.schedule('rally-deadlines','5 seconds','select public.tick()');
select cron.schedule('rally-counters','17 * * * *',
  $$delete from public.rate_limits where window_start < now() - interval '2 days'$$);
