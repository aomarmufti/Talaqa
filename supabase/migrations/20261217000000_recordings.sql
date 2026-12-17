-- Recordings of a read that a child chose to send to their teacher.
--
-- Off for every class until its teacher switches it on, and kept for the number of days the teacher
-- chose (7, 30 or 90), then deleted. The audio is in a private storage bucket that no browser role can
-- reach: the `student` Edge Function hands out a short-lived link to the child (to upload) and to the
-- class's teacher (to listen), and deletes files through the Storage API.

alter table public.classes
  add column recordings_on boolean not null default false,
  add column recording_days integer not null default 30 check (recording_days in (7, 30, 90));

-- Written only by the `student` function (teachers may update only `errors` on reads).
alter table public.reads
  add column recording_path text,
  add column recording_seconds numeric(6, 1),
  add column recording_until timestamptz;
create index reads_recording_until_idx on public.reads (recording_until) where recording_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recordings', 'recordings', false, 20 * 1024 * 1024, array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav'])
on conflict (id) do nothing;
-- No policies on storage.objects for this bucket: only the service role reads, writes or deletes.

-- Files whose read was deleted (directly, or with its student or class). The next sweep deletes them.
-- Service role only, like listen_grants.
create table public.recording_trash (
  path text primary key,
  created_at timestamptz not null default now()
);
alter table public.recording_trash enable row level security;
revoke all on public.recording_trash from anon, authenticated;

create or replace function private.reads_trash_recording()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.recording_path is not null then
    insert into public.recording_trash (path) values (old.recording_path) on conflict do nothing;
  end if;
  return old;
end;
$$;

create trigger reads_trash_recording
  after delete on public.reads
  for each row execute function private.reads_trash_recording();

-- Every day, ask the `student` function to delete expired and orphaned recordings. It also sweeps
-- whenever a recording is sent or played, so this is the backstop for classes that stop using Talaqa.
-- Needs the project's URL in Vault as 'project_url' (README: "Recordings"). Skipped where pg_cron
-- isn't available, as in the local test database.
create or replace function private.sweep_recordings()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  base text;
begin
  select decrypted_secret into base from vault.decrypted_secrets where name = 'project_url';
  if base is null then
    raise warning 'recordings sweep skipped: no project_url in Vault';
    return;
  end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/student',
    body := '{"action":"sweep"}'::jsonb,
    headers := '{"Content-Type":"application/json"}'::jsonb
  );
end;
$$;
revoke all on function private.sweep_recordings() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron;
    perform cron.schedule('talaqa-sweep-recordings', '17 3 * * *', 'select private.sweep_recordings()');
  end if;
end;
$$;
