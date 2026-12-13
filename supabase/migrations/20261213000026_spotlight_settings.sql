-- How the inbox spotlight scores postings (points per signal, word lists, picks). Empty means the built-in defaults.
alter table public.settings add column if not exists spotlight jsonb not null default '{}'::jsonb;
