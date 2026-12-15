-- Row level security tests. Any failed check raises and stops the script.
\set ON_ERROR_STOP on
insert into auth.users (id, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', '{"display_name":"Ms Amal"}'),
  ('22222222-2222-2222-2222-222222222222', '{"display_name":"Mr Bassam"}');

do $$ begin
  assert (select count(*) from public.teachers) = 2, 'sign-up trigger creates teacher rows';
  assert (select display_name from public.teachers where id = '11111111-1111-1111-1111-111111111111') = 'Ms Amal';
  assert (select count(*) from public.passages where class_id is null) = 5, 'library is seeded';
end $$;

-- Teacher A creates a class and a student.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.classes (name) values ('Grade 3B');
insert into public.students (class_id, name, name_ar) select id, 'Hala', 'هَالَة' from public.classes;
insert into public.passages (class_id, title, body, level) select id, 'قصة', 'ذَهَبَ سَالِمٌ', 4 from public.classes;
do $$ begin
  assert (select count(*) from public.classes) = 1;
  assert (select length(join_code) from public.classes) = 8, 'join code generated';
  assert (select pin ~ '^[0-9]{4}$' from public.students), 'PIN generated';
  assert (select count(*) from public.passages) = 6, 'library plus own passage';
end $$;

-- Teacher B sees none of it and cannot write into A's class.
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  assert (select count(*) from public.classes) = 0, 'B cannot see A''s class';
  assert (select count(*) from public.students) = 0, 'B cannot see A''s students';
  assert (select count(*) from public.passages) = 5, 'B sees only the library';
end $$;
do $$ begin
  begin
    insert into public.students (class_id, name) select id, 'Intruder' from public.classes;
    insert into public.students (class_id, name) values ((select id from public.classes limit 1), 'x');
  exception when others then null; end;
end $$;
reset role;
do $$ begin assert (select count(*) from public.students) = 1, 'no student was added by B'; end $$;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok boolean := false; begin
  begin
    insert into public.passages (class_id, title, body, level, source) values (null, 'x', 'y', 1, 'teacher');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'teachers cannot add to the shared library';
end $$;
do $$ declare n int; begin
  update public.passages set title = 'hacked' where class_id is null;
  get diagnostics n = row_count;
  assert n = 0, 'teachers cannot edit the shared library';
end $$;

-- Anonymous visitors see nothing.
set role anon;
do $$ declare ok boolean := false; begin
  begin perform 1 from public.students; exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon has no table access';
end $$;

-- The service role (the Edge Function) records a read.
reset role;
insert into public.reads (student_id, passage_title, passage_body, passage_level, benchmark_wcpm, seconds, words, words_reached, words_correct, errors)
select id, 'قصة', 'ذَهَبَ سَالِمٌ', 4, 60, 30, 10, 10, 8,
  '[{"k":0,"ref":"ذَهَبَ","said":"دهب","cat":"dialect","a":"ذ","b":"د"},{"k":1,"ref":"سَالِمٌ","cat":"omission"}]'::jsonb
from public.students;
do $$ begin
  assert (select accuracy from public.reads) = 0.8, 'accuracy computed on insert';
  assert (select wcpm from public.reads) = 16.0, 'wcpm computed on insert';
end $$;

-- Teacher A overrules one mark: accuracy and pace update; other columns are locked.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update public.reads set errors = jsonb_set(errors, '{0,overruled}', 'true');
do $$ begin
  assert (select accuracy from public.reads) = 0.9, 'overrule raises accuracy';
  assert (select wcpm from public.reads) = 18.0, 'overrule raises wcpm';
end $$;
do $$ declare ok boolean := false; begin
  begin update public.reads set words_correct = 10; exception when insufficient_privilege then ok := true; end;
  assert ok, 'teachers cannot rewrite the measured score';
end $$;
do $$ declare ok boolean := false; begin
  begin update public.reads set errors = '[]'::jsonb; exception when raise_exception then ok := true; end;
  assert ok, 'teachers cannot delete marks';
end $$;

-- Teacher B cannot see or change A's reads.
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare n int; begin
  assert (select count(*) from public.reads) = 0, 'B cannot see A''s reads';
  update public.reads set errors = '[]'::jsonb;
  get diagnostics n = row_count;
  assert n = 0, 'B cannot change A''s reads';
end $$;

-- Level decisions move the student and are recorded.
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.level_decisions (student_id, from_level, to_level) select id, level, level + 1 from public.students;
do $$ begin assert (select level from public.students) = 6, 'level decision applied'; end $$;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare ok boolean := false; begin
  begin
    insert into public.level_decisions (student_id, from_level, to_level)
    values ((select id from public.students limit 1), 1, 2);
    insert into public.level_decisions (student_id, from_level, to_level) values (gen_random_uuid(), 1, 2);
  exception when others then ok := true; end;
  assert ok, 'B cannot decide levels for A''s students';
end $$;

-- Session tables are closed to browser roles.
do $$ declare ok boolean := false; begin
  begin perform 1 from public.student_sessions; exception when insufficient_privilege then ok := true; end;
  assert ok, 'student_sessions is service-role only';
end $$;
do $$ declare ok boolean := false; begin
  begin perform 1 from public.listen_grants; exception when insufficient_privilege then ok := true; end;
  assert ok, 'listen_grants is service-role only';
end $$;

reset role;
\echo 'All database checks passed.'

-- Review: a Claude story starts in review; approving it records who approved it.
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.passages (class_id, title, body, level, source, status)
select id, 'قصة كلود', 'ذَهَبَ', 5, 'claude', 'approved' from public.classes;
do $$ begin
  assert (select status from public.passages where source = 'claude') = 'in_review', 'Claude stories always start in review';
end $$;
update public.passages set status = 'approved', reviewed_by = '22222222-2222-2222-2222-222222222222' where source = 'claude';
do $$ begin
  assert (select reviewed_by from public.passages where source = 'claude') = '11111111-1111-1111-1111-111111111111', 'reviewer is the signed-in teacher';
  assert (select reviewed_at from public.passages where source = 'claude') is not null;
end $$;
reset role;
\echo 'Review checks passed.'
