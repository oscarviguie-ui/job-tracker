-- The morning run used to send every company's request at once (about 100 in the same second). Job boards
-- answered with "429 Too Many Requests" and passing 500s, and the database timed out storing the big ones.
-- Now scrape_all() only queues the companies; scrape_tick(), every minute, sends the next six, mixing job boards
-- so no single one gets a burst. 100 companies take about 17 minutes.

create or replace function public.scrape_all() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'not allowed'; end if;
  update public.companies set last_status = 'queued'
   where active and ats not in ('unknown', 'browser') and coalesce(last_status, '') not in ('queued', 'running');
  get diagnostics n = row_count;
  perform public.scrape_tick();
  return n;
end $$;

create or replace function public.scrape_tick() returns int
language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0; v_url text; v_secret text;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'not allowed'; end if;
  -- A check that never reported back (the function crashed or timed out) is marked as failed after 15 minutes.
  update public.companies set last_status = 'error', last_error = 'No answer from the check (it may have timed out). It will be tried again tomorrow.'
   where last_status = 'running' and coalesce(last_run_at, now() - interval '1 day') < now() - interval '15 minutes';
  if not exists (select 1 from public.companies where last_status = 'queued') then return 0; end if;
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'scrape_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  for c in
    select id from (
      select id, row_number() over (partition by ats order by id) as k from public.companies where last_status = 'queued'
    ) q order by k, id limit 6
  loop
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := jsonb_build_object('company_id', c.id),
      timeout_milliseconds := 150000);
    update public.companies set last_status = 'running', last_run_at = now() where id = c.id;
    n := n + 1;
  end loop;
  begin perform net.wake(); exception when others then null; end;
  return n;
end $$;
revoke all on function public.scrape_tick() from public, anon;
grant execute on function public.scrape_tick() to authenticated;

select cron.schedule('scrape-tick', '* * * * *', 'select public.scrape_tick()');
