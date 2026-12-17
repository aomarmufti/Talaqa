// Hands the browser a single-use pass for the cloud listener (ElevenLabs realtime speech-to-text).
// The ElevenLabs API key stays here, as the ELEVENLABS_API_KEY secret: the browser gets only a pass
// that works once, expires after 15 minutes and closes its session after MAX_SECONDS.
//
// Anyone may ask (the public demo has no sign-in), so each caller is held to an hourly number:
// a signed-in teacher, a child's session, or for the demo the visitor's address (stored hashed).
import { adminClient, corsHeaders, fail, HttpError, json } from "../_shared/http.ts";
import { sessionStudent, sha256 } from "../_shared/session.ts";

const MAX_SECONDS = 300;
const PER_HOUR = { t: 60, s: 30, d: 40 } as const; // a passage takes 1–3 minutes; each read uses two passes (two listeners), fetched ahead
const DEMO_PER_DAY = 300;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  try {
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
