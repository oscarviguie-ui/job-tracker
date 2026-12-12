-- Companies read by the daily scheduled agent (careers pages no built-in reader handles) get ats = 'agent':
-- the agent hands their postings to ingest_postings itself, so the 06:30 check skips them.
alter table public.companies drop constraint companies_ats_check;
alter table public.companies add constraint companies_ats_check check (ats in
  ('workday','smartrecruiters','greenhouse','lever','ashby','recruitee','teamtailor','personio','oracle','successfactors','pinpoint','links',
   'jibe','phenom','workable','bamboohr','feed','sitemap','browser','agent','unknown'));
create or replace function public.scrape_all() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if (select auth.uid()) is not null and not public.is_owner() then raise exception 'not allowed'; end if;
  update public.companies set last_status = 'queued'
   where active and ats not in ('unknown', 'browser', 'agent') and coalesce(last_status, '') not in ('queued', 'running');
  get diagnostics n = row_count;
  perform public.scrape_tick();
  return n;
end $$;
