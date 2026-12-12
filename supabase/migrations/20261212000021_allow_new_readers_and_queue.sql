-- The new readers (Jibe, Phenom, Workable, BambooHR, job feeds, site maps, browser) and the 'queued' status of the
-- spread-out morning check were missing from the allowed values.
alter table public.companies drop constraint companies_ats_check;
alter table public.companies add constraint companies_ats_check check (ats in
  ('workday','smartrecruiters','greenhouse','lever','ashby','recruitee','teamtailor','personio','oracle','successfactors','pinpoint','links',
   'jibe','phenom','workable','bamboohr','feed','sitemap','browser','unknown'));
alter table public.companies drop constraint companies_last_status_check;
alter table public.companies add constraint companies_last_status_check check (last_status in
  ('never','ok','empty','error','unsupported','queued','running'));
