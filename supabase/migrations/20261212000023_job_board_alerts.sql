-- Applied through the Supabase MCP as "job_board_alerts" (same content): postings.employer, the 'alerts' reader,
-- public.ingest_alert_postings(source, items), scrape_all skipping alert sources, and inbox() showing the employer.
-- See the live definitions with: select pg_get_functiondef('public.ingest_alert_postings(text, jsonb)'::regprocedure);
alter table public.postings add column if not exists employer text;
