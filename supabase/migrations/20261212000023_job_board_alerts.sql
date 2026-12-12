-- Postings found in job-board alert emails (LinkedIn first): the employer is kept on the posting, under one source row per board.
alter table public.postings add column if not exists employer text;

alter table public.companies drop constraint companies_ats_check;
alter table public.companies add constraint companies_ats_check check (ats in
  ('workday','smartrecruiters','greenhouse','lever','ashby','recruitee','teamtailor','personio','oracle','successfactors','pinpoint','links',
   'jibe','phenom','workable','bamboohr','feed','sitemap','browser','agent','alerts','unknown'));

create or replace function public.scrape_all() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'not allowed'; end if;
  update public.companies set last_status = 'queued'
   where active and ats not in ('unknown', 'browser', 'agent', 'alerts') and coalesce(last_status, '') not in ('queued', 'running');
  get diagnostics n = row_count;
  perform public.scrape_tick();
  return n;
end $$;

-- Add alert postings for one board. Unlike ingest_postings, nothing is closed because it is missing from a batch:
-- an alert posting closes 30 days after it was last seen in an alert. A job already listed from the employer's own
-- careers board (same employer name and title) is skipped.
create or replace function public.ingest_alert_postings(p_source text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare src bigint; n_new int; n_seen int; n_dupe int; run_start timestamptz := now();
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'not allowed'; end if;
  select id into src from public.companies where ats = 'alerts' and name = p_source || ' alerts';
  if src is null then
    insert into public.companies (name, careers_url, ats, config, active, in_field, category, last_status)
    values (p_source || ' alerts', case when p_source = 'LinkedIn' then 'https://www.linkedin.com/jobs/' end, 'alerts', '{}', true, true, 'Job boards', 'never')
    returning id into src;
  end if;

  with items as (
    select distinct on (i->>'external_id') i->>'external_id' as xid, left(i->>'title', 500) as title, left(i->>'employer', 200) as employer,
           left(i->>'location', 300) as location, i->>'url' as url, nullif(i->>'posted_at', '')::date as posted_at
    from jsonb_array_elements(p_items) i
    where coalesce(i->>'external_id', '') <> '' and coalesce(i->>'title', '') <> ''
  ),
  fresh as (
    select it.* from items it
    where not exists (select 1 from public.postings po join public.companies c on c.id = po.company_id
                      where c.ats <> 'alerts' and po.is_open and public.norm(c.name) = public.norm(it.employer) and public.norm(po.title) = public.norm(it.title))
  ),
  ins as (
    insert into public.postings (company_id, external_id, title, employer, location, url, posted_at, baseline, first_seen, last_seen)
    select src, xid, title, employer, location, url, posted_at, false, run_start, run_start from fresh
    on conflict (company_id, external_id) do update set last_seen = run_start, is_open = true,
      employer = coalesce(excluded.employer, public.postings.employer), location = coalesce(public.postings.location, excluded.location)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) into n_new, n_seen from ins;
  select (select count(*) from jsonb_array_elements(p_items)) - n_seen into n_dupe;

  update public.postings set is_open = false where company_id = src and is_open and last_seen < now() - interval '30 days';
  perform public.rematch_postings(src);
  update public.companies set last_run_at = run_start, last_status = 'ok', last_error = null,
         last_total = (select count(*) from public.postings where company_id = src and is_open), last_new = n_new
   where id = src;
  return jsonb_build_object('new', n_new, 'seen', n_seen, 'skipped_as_duplicates', n_dupe);
end $$;
revoke all on function public.ingest_alert_postings(text, jsonb) from public, anon;

-- inbox(): as in 20261124000019, except that the company shown (and searched) is coalesce(postings.employer, companies.name),
-- and a 'via' column names the alert source for job-board postings:
--   coalesce(po.employer, c.name) as company, case when po.employer is not null then c.name end as via,
--   ... or public.norm(coalesce(po.employer, c.name)) like '%' || public.norm(prm.q) || '%'
