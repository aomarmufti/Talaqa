// Hands the browser a single-use pass for the cloud listener (ElevenLabs realtime speech-to-text).
// The ElevenLabs API key stays here, as the ELEVENLABS_API_KEY secret: the browser gets only a pass
// that works once, expires after 15 minutes and closes its session after MAX_SECONDS.
//
// With `action: "check"`, it also checks a finished read: the browser sends the recording of the read
// it already holds, and this sends it to ElevenLabs' full speech-to-text model (Scribe v2), which hears
// the whole read at once. The live listeners hear a few words at a time and mishear more; a word they
// marked wrong that this heard right was read right. The recording is not stored.
//
// Anyone may ask (the public demo has no sign-in), so each caller is held to an hourly number:
// a signed-in teacher, a child's session, or for the demo the visitor's address (stored hashed).
import { adminClient, corsHeaders, fail, HttpError, json } from "../_shared/http.ts";
import { sessionStudent, sha256 } from "../_shared/session.ts";

const MAX_SECONDS = 300;
// A passage takes 1–3 minutes. Each read uses two passes (two listeners, fetched ahead) and one check.
const PER_HOUR = { t: 90, s: 45, d: 60 } as const;
const DEMO_PER_DAY = 450;
const MAX_AUDIO = 4_000_000; // base64 characters: about 3 MB, over 10 minutes at the 32 kb/s the browser records
const TYPES: Record<string, string> = { webm: "audio/webm", mp4: "audio/mp4", ogg: "audio/ogg" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const key = Deno.env.get("ELEVENLABS_API_KEY");
    if (!key) throw new HttpError(503, "listen_not_configured", "ELEVENLABS_API_KEY is not set for this project");
    const db = adminClient();

    // Who is asking: a child's session, a signed-in teacher, or a visitor to the demo.
    let who: string;
    if (req.headers.get("x-student-token")) {
      who = "s:" + (await sessionStudent(req, db)).id;
    } else {
      const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
      if (data.user) who = "t:" + data.user.id;
      else {
        const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
        who = "d:" + (await sha256("talaqa-demo:" + ip)).slice(0, 32);
      }
    }

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await db.from("listen_grants").select("id", { count: "exact", head: true })
      .eq("who", who).gte("created_at", hourAgo);
    if ((count ?? 0) >= PER_HOUR[who[0] as keyof typeof PER_HOUR]) throw new HttpError(429, "too_many_reads");
    if (who.startsWith("d:")) {
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const { count: demos } = await db.from("listen_grants").select("id", { count: "exact", head: true })
        .like("who", "d:%").gte("created_at", dayAgo);
      if ((demos ?? 0) >= DEMO_PER_DAY) throw new HttpError(429, "too_many_reads");
    }

    if (body.action === "check") {
      const result = await check(key, body);
      await db.from("listen_grants").insert({ who });
      return json(req, result);
    }

    const res = await fetch(
      `https://api.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=${MAX_SECONDS}`,
      { method: "POST", headers: { "xi-api-key": key } },
    );
    if (res.status === 401 || res.status === 403) throw new HttpError(503, "listen_not_configured", `ElevenLabs refused the key (${res.status})`);
    if (!res.ok) throw new HttpError(502, "listen_unavailable", `ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const { token } = await res.json();
    if (typeof token !== "string" || !token) throw new HttpError(502, "listen_unavailable", "No token in ElevenLabs' reply");

    await db.from("listen_grants").insert({ who });
    return json(req, { token, max_seconds: MAX_SECONDS });
  } catch (e) {
    return fail(req, e);
  }
});

/** The whole read, heard at once by ElevenLabs' full model: its words, each with its start and end in seconds. */
async function check(key: string, body: Record<string, unknown>) {
  const audio = typeof body.audio === "string" ? body.audio : "";
  const type = TYPES[String(body.ext)];
  if (!audio || !type || audio.length > MAX_AUDIO) throw new HttpError(400, "bad_audio");
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0)); } catch { throw new HttpError(400, "bad_audio"); }
  const form = new FormData();
  form.append("model_id", "scribe_v2");
  form.append("language_code", "ara");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  form.append("file", new Blob([bytes], { type }), `read.${body.ext}`);
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form });
  if (res.status === 401 || res.status === 403) throw new HttpError(503, "listen_not_configured", `ElevenLabs refused the key (${res.status})`);
  if (!res.ok) throw new HttpError(502, "listen_unavailable", `ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const out = await res.json() as { text?: string; words?: { text?: string; start?: number; end?: number; type?: string }[] };
  const words = (out.words ?? [])
    .filter((w) => (w.type ?? "word") === "word" && w.text?.trim() && Number.isFinite(w.start) && Number.isFinite(w.end))
    .map((w) => ({ w: w.text!.trim(), s: w.start!, e: w.end! }));
  return { text: out.text ?? words.map((w) => w.w).join(" "), words };
}
