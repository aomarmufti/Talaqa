// The child-facing API. Children have no Supabase account: they sign in with their class's
// join code and a 4-digit PIN (or a teacher opens "student mode" for them), and get a random
// session token. Reads are scored here, with the same code the browser uses for live feedback,
// so the stored score is the authoritative one.
import { adminClient, corsHeaders, fail, HttpError, json, readJson, requireTeacher, str } from "../_shared/http.ts";
import { checkAnswers, type QuizQuestion, quizRight } from "../_shared/quiz.ts";
import { readOutcome, scoreRead } from "../_shared/scoring.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { sessionStudent, sha256, type StudentRow } from "../_shared/session.ts";
import { recordDelete, recordDone, recordStart, recordUrl, sweep } from "./recordings.ts";

const MAX_PIN_FAILS = 5;
const PIN_WINDOW_MIN = 15;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createSession(db: SupabaseClient, studentId: string, hours: number): Promise<string> {
  const token = newToken();
  const { error } = await db.from("student_sessions").insert({
    token_hash: await sha256(token),
    student_id: studentId,
    expires_at: new Date(Date.now() + hours * 3600_000).toISOString(),
  });
  if (error) throw error;
  return token;
}

const normCode = (v: unknown) => str(v, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Days in a row with at least one read, ending today or yesterday, in the child's time zone. */
function streakOf(dates: string[], tz: string): number {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  const days = new Set(dates.map((d) => fmt.format(new Date(d))));
  const day = (offset: number) => fmt.format(new Date(Date.now() - offset * 86400_000));
  let start = days.has(day(0)) ? 0 : days.has(day(1)) ? 1 : -1;
  if (start < 0) return 0;
  let n = 0;
  while (days.has(day(start + n))) n++;
  return n;
}

const starsOf = (o: string) => (o === "good" ? 3 : o === "warn" ? 2 : 1);

async function me(db: SupabaseClient, s: StudentRow, tz: string) {
  const [passages, assignments, reads] = await Promise.all([
    db.from("passages")
      .select("id, title, body, level, band_en, band_ar, cover, benchmark_wcpm, class_id, quiz")
      .eq("status", "approved")
      .or(`class_id.is.null,class_id.eq.${s.class_id}`)
      .order("level"),
    db.from("assignments").select("passage_id, completed_at").eq("student_id", s.id),
    db.from("reads")
      .select("passage_id, wcpm, accuracy, benchmark_wcpm, created_at")
      .eq("student_id", s.id)
      .order("created_at", { ascending: false })
      .limit(400),
  ]);
  for (const r of [passages, assignments, reads]) if (r.error) throw r.error;
  const assigned = new Map((assignments.data ?? []).map((a) => [a.passage_id, a.completed_at]));
  // Class stories and the library within a few levels of the child; assigned stories always show.
  const shelf = (passages.data ?? [])
    .filter((p) => assigned.has(p.id) || p.class_id || Math.abs(p.level - s.level) <= 4)
    .map((p) => ({ ...p, assigned: assigned.has(p.id), done: !!assigned.get(p.id) }))
    .sort((a, b) =>
      Number(b.assigned && !b.done) - Number(a.assigned && !a.done) ||
      Math.abs(a.level - s.level) - Math.abs(b.level - s.level)
    );
  const rs = reads.data ?? [];
  const stars = rs.reduce((sum, r) => sum + starsOf(readOutcome(Number(r.accuracy), Number(r.wcpm), r.benchmark_wcpm)), 0);
  return {
    student: { id: s.id, name: s.name, name_ar: s.name_ar, level: s.level },
    class: { name: s.classes.name, recordings_on: s.classes.recordings_on, recording_days: s.classes.recording_days },
    shelf,
    stats: { reads: rs.length, stars, streak: streakOf(rs.map((r) => r.created_at), tz), last_wcpm: rs[0] ? Number(rs[0].wcpm) : null },
  };
}

async function submit(db: SupabaseClient, s: StudentRow, body: Record<string, unknown>) {
  const passageId = str(body.passage_id, 64);
  const transcript = str(body.transcript, 20000);
  const seconds = Math.min(1800, Math.max(1, Number(body.seconds) || 0));
  // Words heard right: shown green during the read, or heard right by the full model checking the recording.
  const green = Array.isArray(body.green) ? body.green.filter((k): k is number => Number.isInteger(k) && k >= 0 && k < 5000).slice(0, 5000) : [];
  const { data: p, error } = await db
    .from("passages")
    .select("id, title, body, level, benchmark_wcpm, class_id, status, quiz")
    .eq("id", passageId)
    .maybeSingle();
  if (error) throw error;
  if (!p || p.status !== "approved" || (p.class_id && p.class_id !== s.class_id)) throw new HttpError(404, "no_passage");
  const r = scoreRead(p.body, transcript, seconds, green);
  if (!r.reached) throw new HttpError(422, "no_match", "No speech matched the passage");

  const { data: prev } = await db
    .from("reads").select("wcpm").eq("student_id", s.id).order("created_at", { ascending: false }).limit(1).maybeSingle();

  const { data: saved, error: insErr } = await db.from("reads").insert({
    student_id: s.id,
    passage_id: p.id,
    passage_title: p.title,
    passage_body: p.body,
    passage_level: p.level,
    benchmark_wcpm: p.benchmark_wcpm,
    transcript,
    seconds: r.seconds,
    words: r.words,
    words_reached: r.reached,
    words_correct: r.correct,
    self_corrections: r.selfCorrections,
    repetitions: r.repetitions,
    errors: r.errors,
    // A copy, so the answers are checked against the questions the child was asked.
    quiz: p.quiz ?? [],
  }).select("id, accuracy, wcpm, created_at").single();
  if (insErr) throw insErr;
  await db.from("assignments").update({ completed_at: new Date().toISOString() })
    .eq("student_id", s.id).eq("passage_id", p.id).is("completed_at", null);

  return {
    read: { id: saved.id, ...r, accuracy: Number(saved.accuracy), wcpm: Number(saved.wcpm), benchmark_wcpm: p.benchmark_wcpm },
    prev_wcpm: prev ? Number(prev.wcpm) : null,
  };
}

/** Records the child's answers to the questions after a read. Only the first set counts. */
async function answers(db: SupabaseClient, s: StudentRow, body: Record<string, unknown>) {
  const { data: read, error } = await db
    .from("reads").select("id, quiz, answers, quiz_right, quiz_total")
    .eq("id", str(body.read_id, 64)).eq("student_id", s.id).maybeSingle();
  if (error) throw error;
  if (!read) throw new HttpError(404, "no_read");
  if (read.answers) return { right: read.quiz_right as number, total: read.quiz_total as number, already: true };
  const quiz = (read.quiz ?? []) as QuizQuestion[];
  const tried = checkAnswers(quiz, body.answers);
  if (!tried) throw new HttpError(422, "bad_answers");
  const { data: saved, error: upErr } = await db
    .from("reads").update({ answers: tried })
    .eq("id", read.id).is("answers", null)
    .select("quiz_right, quiz_total").maybeSingle();
  if (upErr) throw upErr;
  if (!saved) {
    // Another tab got there first: report what was stored.
    const { data: now } = await db.from("reads").select("quiz_right, quiz_total").eq("id", read.id).single();
    return { right: now?.quiz_right ?? 0, total: now?.quiz_total ?? quiz.length, already: true };
  }
  return { right: saved.quiz_right ?? quizRight(quiz, tried), total: saved.quiz_total ?? quiz.length, already: false };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  try {
    const db = adminClient();
    const body = await readJson(req);
    const action = str(body.action, 20);

    if (action === "roster") {
      const { data: cls } = await db.from("classes").select("id, name").eq("join_code", normCode(body.code)).maybeSingle();
      if (!cls) throw new HttpError(404, "no_class");
      const { data: kids, error } = await db
        .from("students").select("id, name, name_ar").eq("class_id", cls.id).eq("archived", false).order("name");
      if (error) throw error;
      // First names only, so a child can find their own button.
      return json(req, { class: { name: cls.name }, students: kids });
    }

    if (action === "login") {
      const sid = str(body.student_id, 64);
      const { data: kid } = await db
        .from("students").select("id, pin, archived, classes!inner(join_code)")
        .eq("id", sid).eq("classes.join_code", normCode(body.code)).maybeSingle();
      if (!kid || kid.archived) throw new HttpError(404, "no_student");
      const since = new Date(Date.now() - PIN_WINDOW_MIN * 60_000).toISOString();
      const { count } = await db.from("pin_attempts").select("id", { count: "exact", head: true })
        .eq("student_id", kid.id).gte("created_at", since);
      if ((count ?? 0) >= MAX_PIN_FAILS) throw new HttpError(429, "too_many_tries");
      if (str(body.pin, 4) !== kid.pin) {
        await db.from("pin_attempts").insert({ student_id: kid.id });
        throw new HttpError(401, "wrong_pin");
      }
      await db.from("pin_attempts").delete().eq("student_id", kid.id);
      return json(req, { token: await createSession(db, kid.id, 24 * 120) });
    }

    if (action === "kiosk") {
      // A signed-in teacher opens student mode on this device for one of their students.
      const teacherId = await requireTeacher(req, db);
      const { data: kid } = await db
        .from("students").select("id, classes!inner(teacher_id)")
        .eq("id", str(body.student_id, 64)).eq("classes.teacher_id", teacherId).maybeSingle();
      if (!kid) throw new HttpError(404, "no_student");
      return json(req, { token: await createSession(db, kid.id, 12) });
    }

    if (action === "sweep") return json(req, await sweep(db));
    if (action === "record_url" || action === "record_delete") {
      const teacherId = await requireTeacher(req, db);
      const readId = str(body.read_id, 64);
      return json(req, action === "record_url" ? await recordUrl(db, teacherId, readId) : await recordDelete(db, teacherId, readId));
    }

    const s = await sessionStudent(req, db);
    if (action === "me") return json(req, await me(db, s, str(body.tz, 64) || "Asia/Dubai"));
    if (action === "submit") return json(req, await submit(db, s, body));
    if (action === "answers") return json(req, await answers(db, s, body));
    if (action === "record_start") return json(req, await recordStart(db, s, body));
    if (action === "record_done") return json(req, await recordDone(db, s, body));
    if (action === "logout") {
      await db.from("student_sessions").delete().eq("token_hash", await sha256(req.headers.get("x-student-token") ?? ""));
      return json(req, { ok: true });
    }
    throw new HttpError(400, "unknown_action");
  } catch (e) {
    return fail(req, e);
  }
});

