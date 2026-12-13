-- Nightly clean-up so the database stays level:
--  * postings that closed more than 14 days ago and were never tracked or dismissed are deleted;
--  * scheduler history older than 14 days and the check log older than 60 days are trimmed.
create or replace function public.housekeeping() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n_post int; n_cron int; n_log int;
begin
  delete from public.postings where not is_open and state = 'new' and application_id is null and last_seen < now() - interval '14 days';
  get diagnostics n_post = row_count;
  delete from cron.job_run_details where end_time < now() - interval '14 days';
  get diagnostics n_cron = row_count;
  delete from public.scrape_log where day < (now() at time zone 'Europe/Paris')::date - 60;
  get diagnostics n_log = row_count;
  return jsonb_build_object('postings', n_post, 'cron_runs', n_cron, 'check_log', n_log);
end $$;
revoke all on function public.housekeeping() from public, anon, authenticated;
select cron.schedule('housekeeping', '17 2 * * *', 'select public.housekeeping()');

-- "New for you" only shows postings from the last 45 days; older ones that are still open stay under "All open postings".
do $$
declare def text := pg_get_functiondef('public.inbox(jsonb)'::regprocedure);
begin
  if position('po.posted_sort >= prm.today - 45' in def) = 0 then
    execute replace(def, 'else po.state = ''new'' and po.matched', 'else po.state = ''new'' and po.posted_sort >= prm.today - 45 and po.matched');
  end if;
end $$;
