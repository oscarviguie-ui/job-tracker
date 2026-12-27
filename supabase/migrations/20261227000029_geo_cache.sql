-- Places for the Trends map: each distinct application location is looked up once in OpenStreetMap's
-- Nominatim search and cached here. One lookup every 5 seconds at most (their usage policy allows 1 a second).

-- The key a location is stored under: lower case, no accents, single spaces. The app builds the same key.
create or replace function public.geo_key(t text) returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(lower(extensions.unaccent(coalesce(t, ''))), '\s+', ' ', 'g')), '');
$$;

-- A location field can name several places ("Hamburg; Paris", "Paris / London"): one key per place.
create or replace function public.geo_parts(t text) returns setof text language sql immutable set search_path = '' as $$
  select distinct public.geo_key(p) from regexp_split_to_table(coalesce(t, ''), '\s*[;|]\s*|\s+/\s+|\s+(or|ou)\s+') p where length(public.geo_key(p)) >= 3;
$$;

create table if not exists public.geo_cache (
  q text primary key,               -- public.geo_key of the place as written
  lat double precision,
  lng double precision,
  label text,                       -- Nominatim's display name
  status text not null default 'pending' check (status in ('pending', 'sent', 'ok', 'none')),
  req bigint,                       -- pg_net request id while a lookup is in flight
  tries int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.geo_cache enable row level security;
drop policy if exists geo_cache_read on public.geo_cache;
create policy geo_cache_read on public.geo_cache for select to authenticated using (public.is_owner());

-- What to send to the search: a few tidy-ups for the shapes job boards use ("CA-AB-Calgary", "Remote").
create or replace function public.geo_query(q text) returns text language sql immutable set search_path = '' as $$
  select case
    when q ~ '^[a-z]{2}-[a-z]{2,3}-.+$' then regexp_replace(q, '^([a-z]{2})-([a-z]{2,3})-(.+)$', '\3, \2, \1')
    when q ~ '^[a-z]{2}-.+$' then regexp_replace(q, '^([a-z]{2})-(.+)$', '\2, \1')
    else regexp_replace(q, '\s*\((h/f|f/h|m/w/d|all genders)\)\s*', '', 'g') end;
$$;

create or replace function public.geo_tick() returns void language plpgsql security definer set search_path = '' as $$
declare r record; resp record;
begin
  -- 1. Read finished lookups.
  for r in select g.q, g.req from public.geo_cache g where g.status = 'sent' and g.req is not null loop
    select status_code, content into resp from net._http_response where id = r.req;
    if not found then
      update public.geo_cache set status = 'pending', req = null where q = r.q and updated_at < now() - interval '5 minutes';
      continue;
    end if;
    if resp.status_code = 200 and resp.content like '[%' then
      if jsonb_array_length(resp.content::jsonb) > 0 then
        update public.geo_cache set status = 'ok', req = null, updated_at = now(),
          lat = (resp.content::jsonb -> 0 ->> 'lat')::double precision, lng = (resp.content::jsonb -> 0 ->> 'lon')::double precision,
          label = left(resp.content::jsonb -> 0 ->> 'display_name', 300) where q = r.q;
      else
        update public.geo_cache set status = 'none', req = null, updated_at = now() where q = r.q;
      end if;
    else
      update public.geo_cache set status = case when tries >= 3 then 'none' else 'pending' end, req = null, updated_at = now() where q = r.q;
    end if;
  end loop;
  -- 2. Add places that are new.
  insert into public.geo_cache (q) select distinct p from public.applications a, public.geo_parts(a.location) p
    where p !~ '^(remote|teletravail|hybrid|hybride|tbd|n/?a|various|plusieurs.*|multiple.*)$' on conflict do nothing;
  -- 3. Send one lookup.
  for r in select q from public.geo_cache where status = 'pending' and tries < 4 order by updated_at limit 1 loop
    update public.geo_cache set status = 'sent', tries = tries + 1, updated_at = now(),
      req = net.http_get(url := 'https://nominatim.openstreetmap.org/search',
        -- Ambiguous names ("Montreuil", "Neuilly") prefer the Paris region; the viewbox is a preference, not a limit.
        params := jsonb_build_object('q', public.geo_query(r.q), 'format', 'jsonv2', 'limit', '1', 'accept-language', 'en',
                                     'viewbox', '1.45,49.25,3.55,48.12', 'bounded', '0'),
        headers := jsonb_build_object('User-Agent', 'job-tracker/1.0 (+https://github.com/oscarviguie-ui/job-tracker)'),
        timeout_milliseconds := 20000)
    where q = r.q;
  end loop;
end;
$$;
revoke all on function public.geo_tick() from public, anon, authenticated;

select cron.unschedule('geo-tick') where exists (select 1 from cron.job where jobname = 'geo-tick');
select cron.schedule('geo-tick', '5 seconds', 'select public.geo_tick()');
