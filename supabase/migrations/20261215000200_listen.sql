-- Passes handed out for the cloud listener (ElevenLabs realtime speech-to-text), so each kind of
-- caller can be held to a fair hourly number. Service role only.
--   who: 't:<teacher id>', 's:<student id>' or 'd:<hash of the visitor's address>' for the public demo.
create table public.listen_grants (
  id bigint generated always as identity primary key,
  who text not null,
  created_at timestamptz not null default now()
);
create index listen_grants_who_idx on public.listen_grants (who, created_at desc);
create index listen_grants_created_idx on public.listen_grants (created_at desc);
alter table public.listen_grants enable row level security;
-- No policies: browser roles never reach it.
revoke all on public.listen_grants from anon, authenticated;
