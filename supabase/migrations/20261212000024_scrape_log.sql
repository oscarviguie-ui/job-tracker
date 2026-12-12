-- One line per finished check of a company (scraper, agent or alerts), so the inbox can say how many checks failed each day.
create table if not exists public.scrape_log (
  id bigserial primary key,
  company_id bigint not null references public.companies(id) on delete cascade,
  at timestamptz not null default now(),
  day date not null default (now() at time zone 'Europe/Paris')::date,
  status text not null,
  error text
);
create index if not exists scrape_log_day_idx on public.scrape_log (day, company_id, at desc);
alter table public.scrape_log enable row level security;
drop policy if exists "owner reads scrape log" on public.scrape_log;
create policy "owner reads scrape log" on public.scrape_log for select to authenticated using (public.is_owner());

create or replace function public.log_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.last_status in ('ok', 'empty', 'error', 'unsupported')
     and (new.last_status is distinct from old.last_status or new.last_run_at is distinct from old.last_run_at) then
    insert into public.scrape_log (company_id, at, day, status, error)
    values (new.id, coalesce(new.last_run_at, now()), (coalesce(new.last_run_at, now()) at time zone 'Europe/Paris')::date, new.last_status, new.last_error);
  end if;
  return new;
end $$;
drop trigger if exists companies_log_check on public.companies;
create trigger companies_log_check after update of last_status, last_run_at on public.companies
  for each row execute function public.log_check();

insert into public.scrape_log (company_id, at, day, status, error)
select id, last_run_at, (last_run_at at time zone 'Europe/Paris')::date, last_status, last_error
from public.companies where last_run_at is not null and last_status in ('ok', 'empty', 'error', 'unsupported')
  and not exists (select 1 from public.scrape_log);

create or replace function public.check_days(p_since date default ((now() at time zone 'Europe/Paris')::date - 60))
returns jsonb language sql stable set search_path = '' as $$
  with last as (
    select distinct on (l.day, l.company_id) l.day, l.company_id, l.status, l.error
    from public.scrape_log l where l.day >= p_since order by l.day, l.company_id, l.at desc
  )
  select coalesce(jsonb_object_agg(day, jsonb_build_object('checked', checked, 'failed', failed, 'names', names)), '{}'::jsonb) from (
    select last.day, count(*) as checked, count(*) filter (where last.status in ('error', 'unsupported')) as failed,
      coalesce(jsonb_agg(c.name order by c.name) filter (where last.status in ('error', 'unsupported')), '[]'::jsonb) as names
    from last join public.companies c on c.id = last.company_id group by last.day
  ) d;
$$;
grant execute on function public.check_days(date) to authenticated;
