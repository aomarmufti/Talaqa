import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { QuizQuestion, Tried } from "../../supabase/functions/_shared/quiz.ts";
import type { ErrorCategory, ReadError, ReadScore } from "../../supabase/functions/_shared/scoring.ts";
import { store } from "./util.ts";

const URL_ = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "");
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** False when the build has no Supabase project: the app then offers only the demo. */
export const configured = !!(URL_ && KEY);
// PKCE puts the sign-in code in the query string, leaving the hash free for the app's own routes.
export const supabase: SupabaseClient | null = configured
  ? createClient(URL_!, KEY!, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true } })
  : null;

/* ---------------- types ---------------- */
export interface Passage {
  id: string;
  class_id: string | null;
  title: string;
  body: string;
  level: number;
  band_en: string;
  band_ar: string;
  cover: string;
  benchmark_wcpm: number;
  status: "in_review" | "approved" | "archived";
  source: "library" | "teacher" | "claude";
  focus: ErrorCategory | null;
  dialect: string | null;
  glossary: { dialect: string; msa: string; en: string }[];
  questions: string[];
  quiz: QuizQuestion[];
  created_at: string;
}
export interface ClassRow {
  id: string; name: string; join_code: string; benchmark_wcpm: number; created_at: string;
  /** Children may send a recording of a read to the teacher. Off until the teacher switches it on. */
  recordings_on: boolean;
  /** Days a recording is kept: 7, 30 or 90. */
  recording_days: number;
}
export interface StudentRow { id: string; class_id: string; name: string; name_ar: string; pin: string; level: number; dialect: string; archived: boolean; created_at: string }
export interface ReadRow {
  id: string;
  student_id: string;
  passage_id: string | null;
  passage_title: string;
  passage_body: string;
  passage_level: number;
  benchmark_wcpm: number;
  transcript: string;
  seconds: number;
  words: number;
  words_reached: number;
  words_correct: number;
  self_corrections: number;
  repetitions: number;
  errors: ReadError[];
  accuracy: number;
  wcpm: number;
  /** The questions as asked after this read, and the choices tapped for each (null until answered). */
  quiz: QuizQuestion[];
  answers: Tried[] | null;
  answered_at: string | null;
  quiz_total: number;
  quiz_right: number | null;
  /** Set while the child's recording of this read is kept (only the `student` function can read the file). */
  recording_path: string | null;
  recording_seconds: number | null;
  recording_until: string | null;
  created_at: string;
}
export interface AssignmentRow { id: string; passage_id: string; student_id: string; assigned_at: string; completed_at: string | null }
export interface LevelDecisionRow { id: string; student_id: string; from_level: number; to_level: number; created_at: string }

/** A book on a child's shelf. */
export interface ShelfBook {
  id: string;
  title: string;
  body: string;
  level: number;
  band_en: string;
  band_ar: string;
  cover: string;
  benchmark_wcpm: number;
  quiz: QuizQuestion[];
  assigned?: boolean;
  done?: boolean;
}

/* ---------------- errors ---------------- */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

async function callFunction<T>(name: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  if (!configured) throw new ApiError(0, "not_configured");
  let res: Response;
  try {
    res = await fetch(`${URL_}/functions/v1/${name}`, {
      method: "POST",
      headers: { apikey: KEY!, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "offline");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "server_error", data.message);
  return data as T;
}

function must<T>(r: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (r.error) throw new ApiError(400, r.error.code ?? "db_error", r.error.message);
  return r.data as T;
}

/* ---------------- teacher auth ---------------- */
export async function currentSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}
async function teacherHeaders(): Promise<Record<string, string>> {
  const s = await currentSession();
  if (!s) throw new ApiError(401, "not_signed_in");
  return { Authorization: `Bearer ${s.access_token}` };
}

/* ---------------- teacher data ---------------- */
export const db = () => {
  if (!supabase) throw new ApiError(0, "not_configured");
  return supabase;
};

export async function myClasses(): Promise<ClassRow[]> {
  return must(await db().from("classes").select("*").order("created_at"));
}
export async function createClass(name: string): Promise<ClassRow> {
  return must(await db().from("classes").insert({ name }).select("*").single());
}
export async function updateClass(id: string, patch: Partial<Pick<ClassRow, "name" | "benchmark_wcpm" | "recordings_on" | "recording_days">>): Promise<void> {
  must(await db().from("classes").update(patch).eq("id", id).select("id"));
}
export async function deleteClass(id: string): Promise<void> {
  must(await db().from("classes").delete().eq("id", id).select("id"));
}

export interface ClassData {
  cls: ClassRow;
  students: StudentRow[];
  reads: ReadRow[];
  passages: Passage[];
  assignments: AssignmentRow[];
  decisions: LevelDecisionRow[];
}

export async function loadClass(cls: ClassRow): Promise<ClassData> {
  const students: StudentRow[] = must(await db().from("students").select("*").eq("class_id", cls.id).order("name"));
  const ids = students.map((s) => s.id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const [reads, passages, assignments, decisions] = await Promise.all([
    db().from("reads").select("*").in("student_id", ids.length ? ids : none).order("created_at"),
    db().from("passages").select("*").or(`class_id.is.null,class_id.eq.${cls.id}`).neq("status", "archived").order("level"),
    db().from("assignments").select("*").in("student_id", ids.length ? ids : none),
    db().from("level_decisions").select("*").in("student_id", ids.length ? ids : none).order("created_at"),
  ]);
  return {
    cls,
    students,
    reads: must(reads).map((r: ReadRow) => ({ ...r, seconds: Number(r.seconds), accuracy: Number(r.accuracy), wcpm: Number(r.wcpm) })),
    passages: must(passages),
    assignments: must(assignments),
    decisions: must(decisions),
  };
}

export async function addStudents(classId: string, rows: { name: string; name_ar: string; level: number; dialect: string }[]): Promise<void> {
  must(await db().from("students").insert(rows.map((r) => ({ ...r, class_id: classId }))).select("id"));
}
export async function updateStudent(id: string, patch: Partial<Pick<StudentRow, "name" | "name_ar" | "level" | "dialect" | "archived" | "pin">>): Promise<void> {
  must(await db().from("students").update(patch).eq("id", id).select("id"));
}
export async function deleteStudent(id: string): Promise<void> {
  must(await db().from("students").delete().eq("id", id).select("id"));
}
export async function setOverrules(read: ReadRow): Promise<ReadRow> {
  const r = must(await db().from("reads").update({ errors: read.errors }).eq("id", read.id).select("*").single()) as ReadRow;
  return { ...r, seconds: Number(r.seconds), accuracy: Number(r.accuracy), wcpm: Number(r.wcpm) };
}
export async function decideLevel(studentId: string, from: number, to: number): Promise<void> {
  must(await db().from("level_decisions").insert({ student_id: studentId, from_level: from, to_level: to }).select("id"));
}
export async function addPassage(p: Pick<Passage, "class_id" | "title" | "body" | "level" | "benchmark_wcpm"> & Partial<Passage>): Promise<Passage> {
  return must(await db().from("passages").insert({ source: "teacher", status: "approved", cover: "book", ...p }).select("*").single());
}
export async function updatePassage(id: string, patch: Partial<Passage>): Promise<Passage> {
  return must(await db().from("passages").update(patch).eq("id", id).select("*").single());
}
export async function assign(passageId: string, studentIds: string[]): Promise<void> {
  if (!studentIds.length) return;
  must(await db().from("assignments")
    .upsert(studentIds.map((sid) => ({ passage_id: passageId, student_id: sid })), { onConflict: "passage_id,student_id", ignoreDuplicates: true })
    .select("id"));
}
export async function unassign(id: string): Promise<void> {
  must(await db().from("assignments").delete().eq("id", id).select("id"));
}

/** Claude, as an optional helper: polishes the teacher's `draft` when one is given, otherwise drafts a story from scratch. */
export async function writeStory(input: { class_id: string; level: number; topic: string; focus: string; dialect: string; draft?: string; title?: string }): Promise<Passage> {
  const r = await callFunction<{ passage: Passage }>("write-story", input, await teacherHeaders());
  return r.passage;
}

/* ---------------- student session ---------------- */
const TOKEN_KEY = "talaqa_student_token";
export const studentToken = {
  get: () => store.get(TOKEN_KEY),
  set: (t: string) => store.set(TOKEN_KEY, t),
  clear: () => store.del(TOKEN_KEY),
};

export interface RosterKid { id: string; name: string; name_ar: string }
export interface StudentHome {
  student: { id: string; name: string; name_ar: string; level: number };
  class: { name: string; recordings_on?: boolean; recording_days?: number };
  shelf: ShelfBook[];
  stats: { reads: number; stars: number; streak: number; last_wcpm: number | null };
}
export interface SubmitResult {
  read: ReadScore & { id: string; benchmark_wcpm: number };
  prev_wcpm: number | null;
}

export const studentApi = {
  roster: (code: string) => callFunction<{ class: { name: string }; students: RosterKid[] }>("student", { action: "roster", code }),
  login: (code: string, student_id: string, pin: string) => callFunction<{ token: string }>("student", { action: "login", code, student_id, pin }),
  kiosk: async (student_id: string) => callFunction<{ token: string }>("student", { action: "kiosk", student_id }, await teacherHeaders()),
  me: () => callFunction<StudentHome>("student", { action: "me", tz: Intl.DateTimeFormat().resolvedOptions().timeZone }, { "x-student-token": studentToken.get() ?? "" }),
  /** `green`: the words shown green during the read, which count as right (see scoreOps). */
  submit: (passage_id: string, transcript: string, seconds: number, green: number[] = []) =>
    callFunction<SubmitResult>("student", { action: "submit", passage_id, transcript, seconds, green }, { "x-student-token": studentToken.get() ?? "" }),
  answers: (read_id: string, answers: Tried[]) =>
    callFunction<{ right: number; total: number; already: boolean }>("student", { action: "answers", read_id, answers }, { "x-student-token": studentToken.get() ?? "" }),
  logout: () => callFunction<{ ok: boolean }>("student", { action: "logout" }, { "x-student-token": studentToken.get() ?? "" }),
  /** Sends a recording of a read to the teacher: a one-time upload link, the upload, then a check. */
  async sendRecording(read_id: string, audio: Blob, ext: string, seconds: number): Promise<{ until: string }> {
    const head = { "x-student-token": studentToken.get() ?? "" };
    const link = await callFunction<{ path: string; token: string }>("student", { action: "record_start", read_id, ext }, head);
    const up = await db().storage.from("recordings").uploadToSignedUrl(link.path, link.token, audio, { contentType: audio.type || `audio/${ext}` });
    if (up.error) throw new ApiError(0, "upload_failed", up.error.message);
    return callFunction<{ until: string }>("student", { action: "record_done", read_id, ext, seconds }, head);
  },
};

/* ---------------- recordings, for the teacher ---------------- */
export async function recordingUrl(read_id: string): Promise<{ url: string; until: string }> {
  return callFunction("student", { action: "record_url", read_id }, await teacherHeaders());
}
export async function deleteRecording(read_id: string): Promise<void> {
  await callFunction("student", { action: "record_delete", read_id }, await teacherHeaders());
}

/* ---------------- cloud listener ---------------- */
/** A single-use pass for the cloud listener. A child reads on their own session; the demo on the teacher's, or none. */
async function listenHeaders(asStudent: boolean): Promise<Record<string, string>> {
  if (asStudent) return { "x-student-token": studentToken.get() ?? "" };
  const s = await currentSession();
  return s ? { Authorization: `Bearer ${s.access_token}` } : {};
}

export async function listenPass(asStudent: boolean): Promise<{ token: string; max_seconds: number }> {
  return callFunction("listen", {}, await listenHeaders(asStudent));
}

/** A word heard in the recording of a read, with its start and end in seconds from the recording's start. */
export interface CheckedWord { w: string; s: number; e: number }

/** Sends the recording of a finished read to be heard whole by the full speech-to-text model (see the listen function). */
export async function listenCheck(asStudent: boolean, audio: Blob, ext: string): Promise<{ text: string; words: CheckedWord[] }> {
  const b = new Uint8Array(await audio.arrayBuffer());
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return callFunction("listen", { action: "check", audio: btoa(bin), ext }, await listenHeaders(asStudent));
}
