// Recordings a child chose to send to their teacher. The files are in the private `recordings` bucket,
// which only this function (the service role) can reach: the child gets a one-time upload link, the
// class's teacher a link that lasts ten minutes. Each is kept for the class's chosen number of days.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { HttpError, str } from "../_shared/http.ts";
import type { StudentRow } from "../_shared/session.ts";

const BUCKET = "recordings";
const TYPES: Record<string, string> = { webm: "audio/webm", mp4: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav" };
const MAX_BYTES = 20 * 1024 * 1024;
const SEND_WITHIN_H = 24; // a read's recording can be sent up to a day after the read

async function ownRead(db: SupabaseClient, s: StudentRow, readId: string) {
  const { data, error } = await db
    .from("reads").select("id, created_at, recording_path")
    .eq("id", readId).eq("student_id", s.id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "no_read");
  return data;
}

function canSend(s: StudentRow, read: { created_at: string; recording_path: string | null }) {
  if (!s.classes.recordings_on) throw new HttpError(403, "recordings_off");
  if (read.recording_path) throw new HttpError(409, "already_sent");
  if (Date.now() - new Date(read.created_at).getTime() > SEND_WITHIN_H * 3600_000) throw new HttpError(410, "too_late");
}

const pathOf = (s: StudentRow, readId: string, ext: string) => `${s.class_id}/${s.id}/${readId}.${ext}`;

/** Step 1: a one-time link the browser uploads the recording to. */
export async function recordStart(db: SupabaseClient, s: StudentRow, body: Record<string, unknown>) {
  const ext = str(body.ext, 8);
  if (!TYPES[ext]) throw new HttpError(422, "bad_type");
  const read = await ownRead(db, s, str(body.read_id, 64));
  canSend(s, read);
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(pathOf(s, read.id, ext), { upsert: true });
  if (error) throw error;
  return { path: data.path, token: data.token, days: s.classes.recording_days };
}

/** Step 2: the upload finished. Checks the file and keeps it for the class's number of days. */
export async function recordDone(db: SupabaseClient, s: StudentRow, body: Record<string, unknown>) {
  const ext = str(body.ext, 8);
  if (!TYPES[ext]) throw new HttpError(422, "bad_type");
  const read = await ownRead(db, s, str(body.read_id, 64));
  canSend(s, read);
  const path = pathOf(s, read.id, ext);
  const folder = path.slice(0, path.lastIndexOf("/"));
  const { data: files, error } = await db.storage.from(BUCKET).list(folder, { search: `${read.id}.${ext}` });
  if (error) throw error;
  const file = files?.find((f) => f.name === `${read.id}.${ext}`);
  const size = Number((file?.metadata as { size?: number } | undefined)?.size ?? 0);
  if (!file) throw new HttpError(404, "no_upload");
  if (size > MAX_BYTES) {
    await db.storage.from(BUCKET).remove([path]);
    throw new HttpError(413, "too_big");
  }
  const until = new Date(Date.now() + s.classes.recording_days * 86400_000).toISOString();
  const seconds = Math.min(3600, Math.max(0, Number(body.seconds) || 0));
  const { error: upErr } = await db.from("reads")
    .update({ recording_path: path, recording_seconds: Math.round(seconds * 10) / 10, recording_until: until })
    .eq("id", read.id).is("recording_path", null);
  if (upErr) throw upErr;
  void sweep(db).catch((e) => console.error("sweep", e));
  return { until };
}

/** The class's teacher listens: a link that lasts ten minutes. */
export async function recordUrl(db: SupabaseClient, teacherId: string, readId: string) {
  const read = await teachersRead(db, teacherId, readId);
  if (!read.recording_path || new Date(read.recording_until) < new Date()) throw new HttpError(404, "no_recording");
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(read.recording_path, 600);
  if (error) throw error;
  void sweep(db).catch((e) => console.error("sweep", e));
  return { url: data.signedUrl, until: read.recording_until };
}

/** The class's teacher deletes a recording now. */
export async function recordDelete(db: SupabaseClient, teacherId: string, readId: string) {
  const read = await teachersRead(db, teacherId, readId);
  if (read.recording_path) await removeFiles(db, [read.recording_path]);
  const { error } = await db.from("reads")
    .update({ recording_path: null, recording_seconds: null, recording_until: null }).eq("id", read.id);
  if (error) throw error;
  return { ok: true };
}

async function teachersRead(db: SupabaseClient, teacherId: string, readId: string) {
  const { data, error } = await db
    .from("reads").select("id, recording_path, recording_until, students!inner(classes!inner(teacher_id))")
    .eq("id", readId).eq("students.classes.teacher_id", teacherId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "no_read");
  return data as unknown as { id: string; recording_path: string | null; recording_until: string };
}

async function removeFiles(db: SupabaseClient, paths: string[]) {
  if (!paths.length) return;
  const { error } = await db.storage.from(BUCKET).remove(paths);
  if (error) throw error;
}

/**
 * Deletes recordings past their date and the files of deleted reads. Needs no sign-in: it only
 * deletes what is already due, and the database's daily job calls it.
 */
export async function sweep(db: SupabaseClient) {
  const { data: due, error } = await db
    .from("reads").select("id, recording_path")
    .not("recording_path", "is", null).lt("recording_until", new Date().toISOString()).limit(200);
  if (error) throw error;
  const { data: trash, error: tErr } = await db.from("recording_trash").select("path").limit(200);
  if (tErr) throw tErr;
  const expired = (due ?? []) as { id: string; recording_path: string }[];
  const orphans = (trash ?? []).map((t) => t.path as string);
  await removeFiles(db, [...expired.map((r) => r.recording_path), ...orphans]);
  if (expired.length) {
    const { error: e1 } = await db.from("reads")
      .update({ recording_path: null, recording_seconds: null, recording_until: null })
      .in("id", expired.map((r) => r.id));
    if (e1) throw e1;
  }
  if (orphans.length) {
    const { error: e2 } = await db.from("recording_trash").delete().in("path", orphans);
    if (e2) throw e2;
  }
  return { expired: expired.length, orphans: orphans.length };
}
