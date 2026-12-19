-- Inbox "Field" filter: the kind of work, read from the title (first match wins, so "Project Finance" is finance and
-- "Software Engineer" is data & digital).
create or replace function public.role_field(p_title text) returns text language sql immutable set search_path = '' as $$
  select case
    when t ~ '\m(data|donnees|bi|business intelligence|digital|numerique|software|logiciel|developpeur|developer|devops|cloud|cyber|informatique|machine learning|ia|ai|it)\M' then 'data'
    when t ~ '\m(trad|trading|trader|markets?|marches?|commodit|matieres premieres|origination|originator|structur|pricing|quant|quantitative|risk|risque|market operator|middle office|deals desk)' then 'markets'
    when t ~ '\m(financ|invest|m&a|private equity|banking|banque|credit|valuation|fund|fonds|asset manag|gestion d.actifs|controle de gestion|controller|accounting|comptab|audit|tax|fiscal|treasury|tresorerie|actuar|wealth|capital)' then 'finance'
    when t ~ '\m(ingenieur|ingenieure|engineer|engineering|eit|technicien|technician|charge d.affaires|chargee d.affaires|projeteur|bureau d.etudes|methodes|maintenance|commissioning|mise en service|exploitation|surete|reliability|fiabilite|instrumentation|electricite|mecanique|mechanical|electrical|civil|structural|process|procedes|hvac|cvc)' then 'engineering'
    when t ~ '\m(consult|conseil|advisory|strateg|strategie|strategy)' then 'consulting'
    when t ~ '\m(project|projet|projets|developpement|development|business developer|business development|chef de projet)' then 'projects'
    else 'other' end
  from (select public.norm(coalesce(p_title, '')) as t) x;
$$;

create or replace function public.inbox(p jsonb)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with prm as (
    select coalesce(p->>'tab', 'new') as tab, nullif(btrim(p->>'q'), '') as q,
      (select array_agg(x::bigint) from jsonb_array_elements_text(p->'companies') x) as cos,
      (select array_agg(x) from jsonb_array_elements_text(p->'categories') x) as cats,
      (select array_agg(x) from jsonb_array_elements_text(p->'kinds') x) as kinds,
      (select array_agg(x) from jsonb_array_elements_text(p->'places') x) as places,
      (select array_agg(x) from jsonb_array_elements_text(p->'starts') x) as starts,
      (select array_agg(x) from jsonb_array_elements_text(p->'posted') x) as posted,
      (select array_agg(x) from jsonb_array_elements_text(p->'fields') x) as fields,
      (now() at time zone 'Europe/Paris')::date as today
  ),
  base as (
    select po.id, po.company_id, coalesce(po.employer, c.name) as company, case when po.employer is not null then c.name end as via,
      coalesce(c.category, '') as category, po.title, po.location,
      po.country, po.region, po.url, po.posted_at, po.first_seen, po.posted_sort, po.starts, po.starts_on, po.kind,
      po.kind_rank, public.role_field(po.title) as field, po.score, po.state, po.matched, po.is_open, po.baseline, po.summary, po.application_id,
      case when po.starts = 'ASAP' then 'asap' when po.starts_on is null then 'none' else to_char(po.starts_on, 'YYYY-MM') end as skey,
      case when prm.today - po.posted_sort <= 0 then 'today' when prm.today - po.posted_sort = 1 then 'yesterday'
           when prm.today - po.posted_sort <= 6 then 'week' when prm.today - po.posted_sort <= 13 then 'lastweek'
           when prm.today - po.posted_sort <= 30 then 'month' else 'older' end as pkey
    from public.postings po join public.companies c on c.id = po.company_id, prm
    where case prm.tab
            when 'dismissed' then po.state = 'dismissed'
            when 'all' then po.is_open and c.active and po.state <> 'tracked'
            else po.state = 'new' and po.posted_sort >= prm.today - 45 and po.matched and po.is_open and c.active end
      and (prm.q is null or public.norm(po.title) like '%' || public.norm(prm.q) || '%' or public.norm(coalesce(po.employer, c.name)) like '%' || public.norm(prm.q) || '%')
  ),
  m as materialized (
    select b.*,
      (prm.cos is null or b.company_id = any(prm.cos)) as fc,
      (prm.cats is null or b.category = any(prm.cats)) as fg,
      (prm.kinds is null or b.kind = any(prm.kinds)) as fk,
      (prm.places is null or coalesce(b.country, '') = any(prm.places) or coalesce(b.country, '') || '|' || coalesce(b.region, '') = any(prm.places)) as fp,
      (prm.starts is null or b.skey = any(prm.starts)) as fs,
      (prm.posted is null or b.pkey = any(prm.posted)) as ft,
      (prm.fields is null or b.field = any(prm.fields)) as ff
    from base b, prm
  )
  select jsonb_build_object(
    'total', (select count(*) from m where fc and fg and fk and fp and fs and ft and ff),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'fc' - 'fg' - 'fk' - 'fp' - 'fs' - 'ft' - 'ff') from (
        select * from m where fc and fg and fk and fp and fs and ft and ff
        order by posted_sort desc, starts_on nulls last, kind_rank, score desc limit 300) r), '[]'::jsonb),
    'facets', jsonb_build_object(
      'companies', coalesce((select jsonb_object_agg(company_id, n) from (select company_id, count(*) n from m where fg and fk and fp and fs and ft and ff group by 1) x), '{}'::jsonb),
      'categories', coalesce((select jsonb_object_agg(category, n) from (select category, count(*) n from m where fc and fk and fp and fs and ft and ff group by 1) x), '{}'::jsonb),
      'kinds', coalesce((select jsonb_object_agg(coalesce(kind, 'job'), n) from (select kind, count(*) n from m where fc and fg and fp and fs and ft and ff group by 1) x), '{}'::jsonb),
      'places', coalesce((select jsonb_agg(jsonb_build_array(country, region, n)) from (select coalesce(country, '') country, region, count(*) n from m where fc and fg and fk and fs and ft and ff group by 1, 2) x), '[]'::jsonb),
      'starts', coalesce((select jsonb_object_agg(skey, n) from (select skey, count(*) n from m where fc and fg and fk and fp and ft and ff group by 1) x), '{}'::jsonb),
      'posted', coalesce((select jsonb_object_agg(pkey, n) from (select pkey, count(*) n from m where fc and fg and fk and fp and fs and ff group by 1) x), '{}'::jsonb),
      'fields', coalesce((select jsonb_object_agg(field, n) from (select field, count(*) n from m where fc and fg and fk and fp and fs and ft group by 1) x), '{}'::jsonb)
    ));
$function$;
