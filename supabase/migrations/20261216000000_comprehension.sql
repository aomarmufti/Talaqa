-- Comprehension: multiple-choice questions on each passage, and the child's answers on each read.
--
-- passages.quiz: [{t: "find" | "think", q, en, o: [choices], a: index of the right one, ev: proof words from the body}]
-- reads.quiz:    a copy of the passage's quiz when the read was recorded, like passage_body.
-- reads.answers: one list per question of the choices the child tapped, in order: [[2], [0, 1], ...].
--                Only the first tap counts. Written once, by the student Edge Function.

alter table public.passages add column quiz jsonb not null default '[]'::jsonb;

alter table public.reads
  add column quiz jsonb not null default '[]'::jsonb,
  add column answers jsonb,
  add column answered_at timestamptz,
  -- Kept up to date by the trigger below.
  add column quiz_total integer not null default 0,
  add column quiz_right integer;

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
    new.quiz := old.quiz;
    -- The answers are recorded once and then kept.
    if old.answers is not null then
      new.answers := old.answers;
      new.answered_at := old.answered_at;
    end if;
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

  new.quiz_total := jsonb_array_length(new.quiz);
  if new.answers is null then
    new.quiz_right := null;
  else
    if jsonb_typeof(new.answers) <> 'array' or jsonb_array_length(new.answers) <> new.quiz_total or new.quiz_total = 0 then
      raise exception 'answers must have one entry per question';
    end if;
    -- Right on the first try.
    select count(*) into new.quiz_right
    from jsonb_array_elements(new.quiz) with ordinality q (v, i)
    where new.answers -> (q.i::integer - 1) -> 0 = q.v -> 'a';
    new.answered_at := coalesce(new.answered_at, now());
  end if;
  return new;
end;
$$;

-- The library's questions. The same data is in src/lib/library-quiz.json; tests/quiz.test.ts checks they match.
update public.passages
set quiz = '[{"t":"find","q":"مَا اسْمُ الْقِطَّةِ؟","en":"What is the cat''s name?","o":["لَيْلَى","لُولُو","سَارَةُ"],"a":1,"ev":"اسْمُهَا لُولُو"},{"t":"find","q":"مَا لَوْنُ لُولُو؟","en":"What colour is Lulu?","o":["أَسْوَدُ","أَحْمَرُ","أَبْيَضُ"],"a":2,"ev":"لَوْنُهَا أَبْيَضُ"},{"t":"find","q":"أَيْنَ تَنَامُ لُولُو؟","en":"Where does Lulu sleep?","o":["عَلَى سَرِيرِي","فِي الْحَدِيقَةِ","تَحْتَ الطَّاوِلَةِ"],"a":0,"ev":"تَنَامُ لُولُو عَلَى سَرِيرِي"}]'::jsonb,
    questions = '["مَا اسْمُ الْقِطَّةِ؟","مَا لَوْنُ لُولُو؟","أَيْنَ تَنَامُ لُولُو؟"]'::jsonb
where class_id is null and cover = 'cat';
update public.passages
set quiz = '[{"t":"find","q":"مَا اسْمُ الْوَلَدِ؟","en":"What is the boy''s name?","o":["عُمَرُ","آدَمُ","سَالِمٌ"],"a":1,"ev":"اسْمِي آدَمُ"},{"t":"find","q":"مِنْ أَيْنَ آدَمُ؟","en":"Where is Adam from?","o":["مِنْ لَنْدَن","مِنْ دُبَيّ","مِنْ عَمَّانَ"],"a":0,"ev":"أَنَا مِنْ لَنْدَن"},{"t":"find","q":"مَاذَا يُحِبُّ آدَمُ؟","en":"What does Adam like?","o":["السِّبَاحَةَ","الْقِطَطَ","كُرَةَ الْقَدَمِ وَالرَّسْمَ"],"a":2,"ev":"أُحِبُّ كُرَةَ الْقَدَمِ وَالرَّسْمَ"}]'::jsonb,
    questions = '["مَا اسْمُ الْوَلَدِ؟","مِنْ أَيْنَ آدَمُ؟","مَاذَا يُحِبُّ آدَمُ؟"]'::jsonb
where class_id is null and cover = 'hello';
update public.passages
set quiz = '[{"t":"find","q":"مَعَ مَنْ ذَهَبَ طَارِقٌ إِلَى الشَّاطِئِ؟","en":"Who did Tariq go to the beach with?","o":["مَعَ أُسْرَتِهِ","مَعَ مُعَلِّمِهِ","وَحْدَهُ"],"a":0,"ev":"ذَهَبَ طَارِقٌ مَعَ أُسْرَتِهِ"},{"t":"find","q":"مَاذَا بَنَى طَارِقٌ مِنَ الرَّمْلِ؟","en":"What did Tariq build from sand?","o":["سَفِينَةً","بَيْتًا","سَيَّارَةً"],"a":1,"ev":"بَنَى طَارِقٌ بَيْتًا مِنَ الرَّمْلِ"},{"t":"think","q":"هَلْ أَحَبَّ طَارِقٌ الْبَحْرَ؟","en":"Did Tariq like the sea?","o":["لَا، كَانَ خَائِفًا","لَا، كَانَ حَزِينًا","نَعَمْ، أَحَبَّهُ كَثِيرًا"],"a":2,"ev":"مَا أَجْمَلَ الْبَحْرَ"}]'::jsonb,
    questions = '["مَعَ مَنْ ذَهَبَ طَارِقٌ إِلَى الشَّاطِئِ؟","مَاذَا بَنَى طَارِقٌ مِنَ الرَّمْلِ؟","هَلْ أَحَبَّ طَارِقٌ الْبَحْرَ؟"]'::jsonb
where class_id is null and cover = 'beach';
update public.passages
set quiz = '[{"t":"find","q":"مَعَ مَنْ ذَهَبَ سَالِمٌ إِلَى السُّوقِ؟","en":"Who did Salem go to the market with?","o":["مَعَ أُمِّهِ","مَعَ جَدِّهِ","مَعَ صَدِيقِهِ"],"a":1,"ev":"ذَهَبَ سَالِمٌ مَعَ جَدِّهِ"},{"t":"find","q":"مَاذَا اشْتَرَى الْجَدُّ؟","en":"What did Grandad buy?","o":["حَلِيبًا وَعَسَلًا","كُتُبًا وَأَقْلَامًا","طَمَاطِمَ وَبُرْتُقَالًا وَخُبْزًا"],"a":2,"ev":"اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا"},{"t":"think","q":"كَيْفَ كَانَ شُعُورُ سَالِمٍ فِي آخِرِ الرِّحْلَةِ؟","en":"How did Salem feel at the end of the trip?","o":["سَعِيدًا","حَزِينًا","خَائِفًا"],"a":0,"ev":"شُكْرًا يَا جَدِّي، كَانَتْ رِحْلَةً مُمْتِعَةً"}]'::jsonb,
    questions = '["مَعَ مَنْ ذَهَبَ سَالِمٌ إِلَى السُّوقِ؟","مَاذَا اشْتَرَى الْجَدُّ؟","كَيْفَ كَانَ شُعُورُ سَالِمٍ فِي آخِرِ الرِّحْلَةِ؟"]'::jsonb
where class_id is null and cover = 'market';
update public.passages
set quiz = '[{"t":"find","q":"أَيْنَ تَعِيشُ النَّحْلَةُ؟","en":"Where does the bee live?","o":["فِي خَلِيَّةٍ","فِي شَجَرَةٍ","فِي الْبَحْرِ"],"a":0,"ev":"تَعِيشُ النَّحْلَةُ فِي خَلِيَّةٍ كَبِيرَةٍ"},{"t":"find","q":"مَاذَا يَجْمَعُ بَعْضُ النَّحَلَاتِ مِنَ الْأَزْهَارِ؟","en":"What do some bees collect from the flowers?","o":["الْمَاءَ","الرَّحِيقَ","الرَّمْلَ"],"a":1,"ev":"يَجْمَعُ الرَّحِيقَ مِنَ الْأَزْهَارِ"},{"t":"think","q":"لِمَاذَا تَرْقُصُ النَّحْلَةُ رَقْصَةً خَاصَّةً؟","en":"Why does the bee do a special dance?","o":["لِتَلْعَبَ مَعَ أَخَوَاتِهَا","لِأَنَّهَا خَائِفَةٌ","لِتُخْبِرَ أَخَوَاتِهَا بِمَكَانِ الطَّعَامِ"],"a":2,"ev":"فَتَفْهَمُ أَخَوَاتُهَا مَكَانَ الطَّعَامِ"},{"t":"think","q":"مَا الْفِكْرَةُ الرَّئِيسَةُ فِي الْقِصَّةِ؟","en":"What is the main idea of the story?","o":["النَّحَلَاتُ تَتَعَاوَنُ","النَّحْلَةُ تَعِيشُ وَحْدَهَا","الْأَزْهَارُ جَمِيلَةٌ"],"a":0,"ev":"وَهَكَذَا تَتَعَاوَنُ النَّحَلَاتُ"}]'::jsonb,
    questions = '["أَيْنَ تَعِيشُ النَّحْلَةُ؟","مَاذَا يَجْمَعُ بَعْضُ النَّحَلَاتِ مِنَ الْأَزْهَارِ؟","لِمَاذَا تَرْقُصُ النَّحْلَةُ رَقْصَةً خَاصَّةً؟","مَا الْفِكْرَةُ الرَّئِيسَةُ فِي الْقِصَّةِ؟"]'::jsonb
where class_id is null and cover = 'bee';
