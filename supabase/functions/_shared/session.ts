// A child's session: children have no Supabase account, only the random token they got at sign-in.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { HttpError } from "./http.ts";

export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface StudentRow {
  id: string;
  name: string;
  name_ar: string;
  level: number;
  class_id: string;
  archived: boolean;
  classes: { name: string; benchmark_wcpm: number; recordings_on: boolean; recording_days: number };
}

export async function sessionStudent(req: Request, db: SupabaseClient): Promise<StudentRow> {
  const token = req.headers.get("x-student-token") ?? "";
  if (!token) throw new HttpError(401, "no_session");
  const { data } = await db
    .from("student_sessions")
    .select("expires_at, students(id, name, name_ar, level, class_id, archived, classes(name, benchmark_wcpm, recordings_on, recording_days))")
    .eq("token_hash", await sha256(token))
    .maybeSingle();
  const s = data?.students as unknown as StudentRow | null;
  if (!data || !s || s.archived || new Date(data.expires_at) < new Date()) throw new HttpError(401, "no_session");
  return s;
}
