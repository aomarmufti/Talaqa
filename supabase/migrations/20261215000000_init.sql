-- Talaqa schema.
-- Teachers sign in with Supabase Auth and see only their own classes (row level security).
-- Children never get a Supabase account: they sign in with a class code and a 4-digit PIN
-- through the `student` Edge Function, which reads and writes with the service role.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Teachers: one row per Supabase Auth user, created by a trigger on sign-up.
-- ---------------------------------------------------------------------------
create table public.teachers (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  school text not null default '',
  created_at timestamptz not null default now()
);

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.teachers (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Classes
-- ---------------------------------------------------------------------------
create or replace function private.new_join_code()
returns text
language sql
volatile
set search_path = ''
as $$
  -- 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L).
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 8);
$$;

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.teachers (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  join_code text not null unique default private.new_join_code(),
  -- Words correct per minute this class aims for. Provisional until Arabic norms by grade exist.
  benchmark_wcpm integer not null default 60 check (benchmark_wcpm between 10 and 250),
  created_at timestamptz not null default now()
);
create index classes_teacher_idx on public.classes (teacher_id);

-- ---------------------------------------------------------------------------
-- Students (no auth account; a PIN the teacher hands out)
-- ---------------------------------------------------------------------------
create table public.students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  name_ar text not null default '' check (length(name_ar) <= 60),
  pin text not null default lpad(floor(random() * 10000)::int::text, 4, '0') check (pin ~ '^[0-9]{4}$'),
  level integer not null default 5 check (level between 1 and 23),
  dialect text not null default 'levantine' check (dialect in ('levantine', 'gulf', 'saudi', 'egyptian', 'maghrebi', 'iraqi', 'other')),
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index students_class_idx on public.students (class_id);

-- ---------------------------------------------------------------------------
-- Passages: the built-in library (class_id is null) and each class's own stories.
-- ---------------------------------------------------------------------------
create table public.passages (
  id uuid primary key default gen_random_uuid(),
  class_id uuid references public.classes (id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 6000),
  level integer not null check (level between 1 and 23),
  band_en text not null default '',
  band_ar text not null default '',
  cover text not null default 'book',
  benchmark_wcpm integer not null default 60 check (benchmark_wcpm between 10 and 250),
  -- Practice stories written with Claude wait in review until a person checks the harakat.
  status text not null default 'approved' check (status in ('in_review', 'approved', 'archived')),
  source text not null default 'teacher' check (source in ('library', 'teacher', 'claude')),
  focus text check (focus in ('dialect', 'emphatic', 'dots', 'longvowel', 'ending', 'guess', 'omission', 'other')),
  dialect text,
  glossary jsonb not null default '[]'::jsonb,
  questions jsonb not null default '[]'::jsonb,
  created_by uuid default auth.uid() references public.teachers (id) on delete set null,
  reviewed_by uuid references public.teachers (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index passages_class_idx on public.passages (class_id);

-- Records who approved a story that was waiting in review, and when.
create or replace function private.passages_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Stories from teachers are approved by their author; Claude's always start in review.
    if new.source = 'claude' then new.status := 'in_review'; end if;
    if new.status = 'approved' and new.source = 'teacher' then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
    end if;
  elsif old.status = 'in_review' and new.status = 'approved' then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  else
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
  end if;
  return new;
end;
$$;

create trigger passages_review
  before insert or update on public.passages
  for each row execute function private.passages_review();

-- ---------------------------------------------------------------------------
-- Assignments: a passage given to a particular child.
-- ---------------------------------------------------------------------------
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  passage_id uuid not null references public.passages (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  assigned_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (passage_id, student_id)
);
create index assignments_student_idx on public.assignments (student_id);

-- ---------------------------------------------------------------------------
-- Reads: one scored read-aloud. Written only by the `student` Edge Function.
-- The passage text is copied in, so the record stands even if the passage changes.
-- ---------------------------------------------------------------------------
create table public.reads (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  passage_id uuid references public.passages (id) on delete set null,
  passage_title text not null,
  passage_body text not null,
  passage_level integer not null,
  benchmark_wcpm integer not null,
  transcript text not null default '',
  seconds numeric(7, 1) not null check (seconds > 0),
  words integer not null,
  words_reached integer not null,
  words_correct integer not null,
  self_corrections integer not null default 0,
  repetitions integer not null default 0,
  -- [{k, ref, said?, cat, a?, b?, overruled?}]
  errors jsonb not null default '[]'::jsonb,
  -- Accuracy and pace after the teacher's overrules; kept up to date by a trigger.
  accuracy numeric(5, 4) not null default 0,
  wcpm numeric(6, 1) not null default 0,
  created_at timestamptz not null default now()
);
create index reads_student_idx on public.reads (student_id, created_at desc);
create index reads_passage_idx on public.reads (passage_id);

create or replace function private.reads_recompute()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  over integer;
  cor integer;
begin
  if tg_op = 'UPDATE' then
    -- Teachers may only change which marks are overruled; the measured read stays as recorded.
    new.student_id := old.student_id;
    new.passage_id := old.passage_id;
    new.passage_title := old.passage_title;
    new.passage_body := old.passage_body;
    new.passage_level := old.passage_level;
    new.benchmark_wcpm := old.benchmark_wcpm;
    new.transcript := old.transcript;
    new.seconds := old.seconds;
    new.words := old.words;
    new.words_reached := old.words_reached;
    new.words_correct := old.words_correct;
    new.self_corrections := old.self_corrections;
    new.repetitions := old.repetitions;
    new.created_at := old.created_at;
    if jsonb_array_length(new.errors) <> jsonb_array_length(old.errors) then
      raise exception 'errors can only be overruled, not added or removed';
    end if;
  end if;
  select count(*) into over
  from jsonb_array_elements(new.errors) e
  where coalesce((e ->> 'overruled')::boolean, false);
  cor := new.words_correct + over;
  new.accuracy := case when new.words_reached > 0 then round(cor::numeric / new.words_reached, 4) else 0 end;
  new.wcpm := round(cor / (new.seconds / 60.0), 1);
  return new;
end;
$$;

create trigger reads_recompute
  before insert or update on public.reads
  for each row execute function private.reads_recompute();

-- ---------------------------------------------------------------------------
-- Level decisions: the teacher approves a move up, down or staying.
-- ---------------------------------------------------------------------------
create table public.level_decisions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  from_level integer not null,
  to_level integer not null check (to_level between 1 and 23),
  decided_by uuid not null default auth.uid() references public.teachers (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index level_decisions_student_idx on public.level_decisions (student_id, created_at desc);

create or replace function private.apply_level_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.students set level = new.to_level where id = new.student_id;
  return new;
end;
$$;

create trigger level_decisions_apply
  after insert on public.level_decisions
  for each row execute function private.apply_level_decision();

-- ---------------------------------------------------------------------------
-- Student sessions: random tokens, stored hashed. Service role only.
-- ---------------------------------------------------------------------------
create table public.student_sessions (
  token_hash text primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '120 days'
);
create index student_sessions_student_idx on public.student_sessions (student_id);

-- Failed PIN attempts, to slow down guessing. Service role only.
create table public.pin_attempts (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index pin_attempts_student_idx on public.pin_attempts (student_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
create or replace function private.owns_class(cid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.classes c where c.id = cid and c.teacher_id = (select auth.uid()));
$$;

create or replace function private.owns_student(sid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.students s join public.classes c on c.id = s.class_id
    where s.id = sid and c.teacher_id = (select auth.uid())
  );
$$;

grant usage on schema private to authenticated;
grant execute on function private.owns_class(uuid), private.owns_student(uuid) to authenticated;

alter table public.teachers enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.passages enable row level security;
alter table public.assignments enable row level security;
alter table public.reads enable row level security;
alter table public.level_decisions enable row level security;
alter table public.student_sessions enable row level security;
alter table public.pin_attempts enable row level security;

create policy "Teachers read their own profile" on public.teachers
  for select to authenticated using (id = (select auth.uid()));
create policy "Teachers update their own profile" on public.teachers
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Teachers manage their classes" on public.classes
  for all to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));

create policy "Teachers manage students in their classes" on public.students
  for all to authenticated
  using ((select private.owns_class(class_id)))
  with check ((select private.owns_class(class_id)));

create policy "Teachers read the library and their classes' passages" on public.passages
  for select to authenticated
  using (class_id is null or (select private.owns_class(class_id)));
create policy "Teachers add passages to their classes" on public.passages
  for insert to authenticated
  with check (class_id is not null and (select private.owns_class(class_id)) and source <> 'library');
create policy "Teachers edit their classes' passages" on public.passages
  for update to authenticated
  using (class_id is not null and (select private.owns_class(class_id)))
  with check (class_id is not null and (select private.owns_class(class_id)) and source <> 'library');
create policy "Teachers delete their classes' passages" on public.passages
  for delete to authenticated
  using (class_id is not null and (select private.owns_class(class_id)));

create policy "Teachers manage assignments for their students" on public.assignments
  for all to authenticated
  using ((select private.owns_student(student_id)))
  with check ((select private.owns_student(student_id)));

create policy "Teachers read their students' reads" on public.reads
  for select to authenticated using ((select private.owns_student(student_id)));
create policy "Teachers overrule marks on their students' reads" on public.reads
  for update to authenticated
  using ((select private.owns_student(student_id)))
  with check ((select private.owns_student(student_id)));
create policy "Teachers delete their students' reads" on public.reads
  for delete to authenticated using ((select private.owns_student(student_id)));

create policy "Teachers read level decisions for their students" on public.level_decisions
  for select to authenticated using ((select private.owns_student(student_id)));
create policy "Teachers record level decisions for their students" on public.level_decisions
  for insert to authenticated
  with check ((select private.owns_student(student_id)) and decided_by = (select auth.uid()));

-- student_sessions and pin_attempts have no policies: only the service role reaches them.

-- Column-level guard: teachers may only change `errors` on a read (the trigger enforces the rest).
revoke update on public.reads from authenticated;
grant update (errors) on public.reads to authenticated;

-- Never expose these to the browser roles.
revoke all on public.student_sessions, public.pin_attempts from anon, authenticated;
revoke all on all tables in schema public from anon;
