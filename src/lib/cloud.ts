// The cloud listener: ElevenLabs' realtime speech-to-text (Scribe v2 Realtime), streamed over a WebSocket.
// Words come back about as fast as they are spoken, on any device. The audio leaves the device, so
// the privacy page says so. The browser never holds the ElevenLabs key: the `listen` Edge Function
// hands it a single-use pass for each read.
import { ApiError, configured, listenPass } from "./api.ts";
import type { EarsListener } from "./ears.ts";
import { audioCtor, openMic } from "./mic.ts";
import type { MicProblem } from "./speech.ts";

const WS = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const PARAMS = {
  // Scribe v2 Realtime is ElevenLabs' low-latency model (about 150 ms to a final phrase). Scribe v3 Live
  // is tuned for accuracy and has no published latency; on Talaqa's story both scored the same.
  model_id: "scribe_v2_realtime",
  language_code: "ar",
  audio_format: "pcm_16000",
  // The service closes a phrase after half a second of quiet; the words before it are then final.
  // Short phrases also keep each in-progress result quick.
  commit_strategy: "vad",
  vad_silence_threshold_secs: "0.5",
};
const CHUNK = 1600; // 100 ms of audio per message
// The service ends the session ("queue_overflow") if audio comes faster than it is spoken, so audio
// heard while the line opens is sent afterwards at twice real time, never in one burst. At most 3 s waits.
const BACKLOG = 30, CATCH_UP_MS = 50;
const PASS_TTL = 10 * 60_000; // passes last 15 minutes: use one fetched within 10

/** Why the cloud listener stopped: not set up on this backend, or failed this time. */
export type CloudFailure = "not_configured" | "unavailable";

let off = false; // this backend has no cloud listener
let restUntil = 0; // after a failure, use the on-device listener for a few minutes
let pass: { token: string; at: number; student: boolean } | null = null;
let passing: Promise<void> | null = null;

export function cloudSupported(): boolean {
  return !off && Date.now() > restUntil && configured && typeof WebSocket !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!audioCtor();
}

const notConfigured = (e: unknown) => e instanceof ApiError && (e.code === "listen_not_configured" || e.code === "not_configured" || e.status === 404);

/** Fetches the next read's pass while the child looks at the page, so listening starts at once. */
export function prefetchPass(asStudent: boolean): Promise<void> {
  if (passing) return passing;
  if (!cloudSupported() || (pass && pass.student === asStudent && Date.now() - pass.at < PASS_TTL)) return Promise.resolve();
  return passing = listenPass(asStudent)
    .then((r) => { pass = { token: r.token, at: Date.now(), student: asStudent }; })
    .catch((e) => { if (notConfigured(e)) off = true; })
    .finally(() => { passing = null; });
}

async function takePass(asStudent: boolean): Promise<string> {
  if (passing) await passing;
  const p = pass;
  pass = null;
  if (p && p.student === asStudent && Date.now() - p.at < PASS_TTL) return p.token;
  try {
    return (await listenPass(asStudent)).token;
  } catch (e) {
    if (notConfigured(e)) off = true;
    throw e;
  }
}

function base64(pcm: Int16Array): string {
  const b = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

// Messages that end the session. Anything else unknown (a warning, a dropped silent commit) is ignored.
const FATAL = new Set([
  "error", "auth_error", "quota_exceeded", "rate_limited", "resource_exhausted", "queue_overflow",
  "session_time_limit_exceeded", "transcriber_error", "input_error", "invalid_request", "chunk_size_exceeded", "unaccepted_terms",
]);
// Of those, the ones that won't clear up in a few minutes: the account is out of credit or the key is refused.
const ACCOUNT = new Set(["auth_error", "quota_exceeded", "unaccepted_terms"]);

/**
 * Listens in Arabic through the cloud. `onText` gets the phrases locked in so far and the phrase still
 * being read. `onFail` is called at most once, if the pass, the connection or the service fails.
 */
export async function listenCloud(
  asStudent: boolean,
  onText: (committed: string, interim: string) => void,
  onProblem: (p: MicProblem) => void,
  onFail: (why: CloudFailure) => void,
  onVoice?: (speaking: boolean) => void,
): Promise<EarsListener> {
  const commits: string[] = [];
  let interim = "", live = true, failed = false, started = false;
  let ws: WebSocket | null = null;
  let done: (() => void) | null = null;
  const queue: { pcm: Int16Array; commit: boolean }[] = [];
  let pump: ReturnType<typeof setInterval> | undefined;
  let buf = new Int16Array(CHUNK), bn = 0;
  // Voice on the line, from the loudness against a running noise floor: lets the page show at once
  // which word is being read, before its text comes back.
  let floor = 0.004, voiced = false, quietMs = 0;
  const hearVoice = (x: Float32Array) => {
    let e = 0;
    for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const rms = Math.sqrt(e / Math.max(1, x.length)), loud = rms > Math.max(0.008, floor * 3.2);
    if (!loud) floor = rms < floor ? floor * 0.9 + rms * 0.1 : floor * 0.995 + rms * 0.005;
    quietMs = loud ? 0 : quietMs + (x.length / 16);
    const now = loud || (voiced && quietMs < 300);
    if (now !== voiced) { voiced = now; if (live) onVoice?.(now); }
  };

  const emit = () => onText(commits.join(" ").trim(), interim.trim());
  const fail = (why: CloudFailure, account = false) => {
    if (failed || (!live && !done)) return;
    failed = true;
    live = false;
    clearInterval(pump);
    if (why === "unavailable") restUntil = Date.now() + (account ? 30 : 5) * 60_000;
    console.warn("[talaqa] cloud listener stopped:", why, account ? "(account)" : "");
    mic?.release();
    try { ws?.close(); } catch { /* closed */ }
    done?.();
    onFail(why);
  };
  const open = () => ws?.readyState === WebSocket.OPEN && started;
  const put = (pcm: Int16Array, commit: boolean) =>
    ws!.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: base64(pcm), commit, sample_rate: 16000 }));
  // Sends what waited while the line opened, one chunk every 50 ms, then live audio goes straight out.
  const flush = () => {
    if (pump !== undefined || !queue.length) return;
    pump = setInterval(() => {
      if (!open()) return;
      const x = queue.shift();
      if (x) put(x.pcm, x.commit);
      if (!queue.length) { clearInterval(pump); pump = undefined; }
    }, CATCH_UP_MS);
  };
  const send = (pcm: Int16Array, commit = false) => {
    if (open() && !queue.length) return put(pcm, commit);
    queue.push({ pcm, commit });
    if (!started && queue.length > BACKLOG) queue.shift();
    if (started) flush();
  };

  // Open the microphone and ask for a pass at the same time; audio waits in a queue until the line is open.
  const passP = takePass(asStudent).then((t) => ({ t }), (e: unknown) => ({ e }));
  const mic = await openMic((x) => {
    if (!live) return;
    hearVoice(x);
    for (let i = 0; i < x.length; i++) {
      const v = Math.max(-1, Math.min(1, x[i]));
      buf[bn++] = v < 0 ? v * 32768 : v * 32767;
      if (bn === CHUNK) { send(buf); buf = new Int16Array(CHUNK); bn = 0; }
    }
  }, onProblem);
  if (!mic) return { stop() {}, finish: () => Promise.resolve() };

  const got = await passP;
  if (!live) return { stop() {}, finish: () => Promise.resolve() };
  if ("e" in got) {
    queueMicrotask(() => fail(notConfigured(got.e) ? "not_configured" : "unavailable"));
    return { stop() { live = false; mic.release(); }, finish: () => Promise.resolve() };
  }

  ws = new WebSocket(`${WS}?${new URLSearchParams({ ...PARAMS, token: got.t })}`);
  const opening = setTimeout(() => { if (!started) fail("unavailable"); }, 8000);
  ws.onmessage = (ev) => {
    let m: { message_type?: string; text?: string };
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    const type = m.message_type ?? "";
    if (type === "session_started") { started = true; clearTimeout(opening); flush(); }
    else if (type === "partial_transcript") { interim = m.text ?? ""; if (live) emit(); }
    else if (type === "committed_transcript") {
      // At the end of a read, an empty last commit keeps the words already shown rather than dropping them.
      const t = m.text?.trim() || (done ? interim.trim() : "");
      if (t) commits.push(t);
      interim = "";
      if (live || done) emit();
      done?.();
    } else if (type === "insufficient_audio_activity") done?.(); // nothing left to transcribe
    else if (FATAL.has(type)) { console.warn("[talaqa] cloud listener:", type, (m as { error?: string }).error ?? ""); fail("unavailable", ACCOUNT.has(type)); }
  };
  ws.onclose = () => { clearTimeout(opening); if (live) fail("unavailable"); else done?.(); };

  return {
    stop() {
      if (!live && !done) return;
      live = false;
      done = null;
      clearTimeout(opening);
      clearInterval(pump);
      mic.release();
      try { ws?.close(); } catch { /* closed */ }
    },
    finish() {
      if (!live) return Promise.resolve();
      live = false;
      mic.release();
      // Send what's left and close the last phrase, then wait for its words (at most 2.5 s).
      const pending = !!interim || bn > 0 || queue.length > 0;
      if (!pending || ws?.readyState !== WebSocket.OPEN || !started) { try { ws?.close(); } catch { /* closed */ } return Promise.resolve(); }
      send(buf.slice(0, Math.max(bn, 160)), true);
      return new Promise<void>((res) => {
        const t = setTimeout(() => done?.(), 2500 + queue.length * CATCH_UP_MS);
        done = () => { clearTimeout(t); clearInterval(pump); done = null; try { ws?.close(); } catch { /* closed */ } res(); };
      });
    },
  };
}
