-- Follow-up reminders: applications with no reply N days (settings.follow_up_days) after applying (or after the last follow-up)
-- get a daily mail check by the evening scheduled task, which looks for a contact address and any reply.
-- The task only records what it found; statuses stay manual.
alter table public.applications add column if not exists mail_check jsonb;
comment on column public.applications.mail_check is
  'Written by the daily mail check: {checked_at, contacts:[{email,name,where}], replies:[{date,from,subject,kind,url}]}';

create or replace function public.followups_due()
returns table (id bigint, company text, role text, applied_on date, follow_up_on date, url text, contact text, description text, mail_check jsonb)
language sql stable set search_path = public as $$
  select a.id, a.company, a.role, a.applied_on, a.follow_up_on, a.url, a.contact, left(a.description, 4000), a.mail_check
  from public.applications a
  where a.status in ('applied', 'no_response')
    and not coalesce(a.responded, false)
    and a.applied_on is not null
    and coalesce(a.season, 2) = (select max(coalesce(season, 2)) from public.applications)
    and greatest(a.applied_on, coalesce(a.follow_up_on, a.applied_on)) <= current_date - coalesce((select follow_up_days from public.settings order by id limit 1), 14)
  order by a.applied_on;
$$;

create or replace function public.record_mail_check(p_id bigint, p_result jsonb)
returns void language sql set search_path = public as $$
  update public.applications
  set mail_check = coalesce(p_result, '{}'::jsonb) || jsonb_build_object('checked_at', now())
  where id = p_id;
$$;

revoke all on function public.followups_due() from public, anon, authenticated;
revoke all on function public.record_mail_check(bigint, jsonb) from public, anon, authenticated;
