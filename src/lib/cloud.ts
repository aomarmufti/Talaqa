// The cloud listener: ElevenLabs' realtime speech-to-text (Scribe v2 Realtime), streamed over a WebSocket.
// Words come back about as fast as they are spoken, on any device. The audio leaves the device, so
// the privacy page says so. The browser never holds the ElevenLabs key: the `listen` Edge Function
// hands it a single-use pass for each read.
import { ApiError, configured, listenPass } from "./api.ts";
import type { EarsListener } from "./ears.ts";
import { mend } from "./mend.ts";
import { audioCtor, openMic, type Mic } from "./mic.ts";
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
// A reader who reads straight on never leaves half a second of quiet, and an unfinished phrase gets
// slower to transcribe the longer it grows. So once a phrase has run this long, it is closed at the
// next short gap between words (or, with no gap at all, at the longest). Closed words are final.
// The gap is longer than the hush inside a word (the hold of a doubled letter in جَدِّهِ, the catch of a
// hamza in رَأَى, about 100–180 ms): closed there, the word came back in two pieces and was marked wrong.
// A reader who never pauses that long gets a phrase closed at a shorter gap once it has run on.
const PHRASE_MS = 3000, GAP_MS = 240, LATE_MS = 5000, LATE_GAP_MS = 160, LONGEST_MS = 10_000;
// Each word's start and end in the audio, so the result page can play back how each word was read.
const STAMPS_OFF = "talaqa_stt_no_stamps";
const CHUNK = 1600; // 100 ms of audio per message
// The service ends the session ("queue_overflow") if audio comes faster than it is spoken, so audio
// heard while the line opens is sent afterwards at twice real time, never in one burst. At most 5 s waits.
const BACKLOG = 50, CATCH_UP_MS = 50;
const PASS_TTL = 10 * 60_000; // passes last 15 minutes: use one fetched within 10

/** A word heard, with when it was said (performance.now() milliseconds), if the service said so. */
export interface TimedWord { w: string; s: number; e: number }

/** Why the cloud listener stopped: not set up on this backend, or failed this time. */
export type CloudFailure = "not_configured" | "unavailable";

let off = false; // this backend has no cloud listener
let restUntil = 0; // after a failure, use the on-device listener for a few minutes
// Passes fetched ahead: one for each of a read's two lines (see listenCloud's booster).
const WANT = 2;
let passes: { token: string; at: number; student: boolean }[] = [];
let passing: Promise<void> | null = null;
let fresh: ReturnType<typeof setTimeout> | undefined, refreshes = 0;

export function cloudSupported(): boolean {
  return !off && Date.now() > restUntil && configured && typeof WebSocket !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!audioCtor();
}

const notConfigured = (e: unknown) => e instanceof ApiError && (e.code === "listen_not_configured" || e.code === "not_configured" || e.status === 404);

/** Fetches the next read's passes while the child looks at the page, so listening starts at once. */
export function prefetchPass(asStudent: boolean): Promise<void> {
  if (passing) return passing;
  passes = passes.filter((p) => p.student === asStudent && Date.now() - p.at < PASS_TTL);
  if (!cloudSupported() || passes.length >= WANT) return Promise.resolve();
  const more = Array.from({ length: WANT - passes.length }, () => listenPass(asStudent)
    .then((r) => { passes.push({ token: r.token, at: Date.now(), student: asStudent }); })
    .catch((e) => { if (notConfigured(e)) off = true; }));
  return passing = Promise.all(more)
    .then(() => {
      // Keep passes ready while the page stays open (a demo set up well before it is shown), for an hour.
      clearTimeout(fresh);
      if (passes.length && refreshes++ < 6) fresh = setTimeout(() => { if (passes.length && document.visibilityState !== "hidden") void prefetchPass(asStudent); }, PASS_TTL + 1000);
    })
    .finally(() => { passing = null; });
}

async function takePass(asStudent: boolean): Promise<string> {
  if (passing) await passing;
  refreshes = 0;
  passes = passes.filter((p) => p.student === asStudent && Date.now() - p.at < PASS_TTL);
  const p = passes.shift();
  if (p) return p.token;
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

// Turned away once: ask again the next day.
const stampsOff = () => { try { return Date.now() - Number(localStorage.getItem(STAMPS_OFF) ?? 0) < 86_400_000; } catch { return false; } };

export interface CloudListener extends EarsListener {
  /** Every word locked in so far, in order, with when it was said where the service said so (else NaN). */
  words(): TimedWord[];
  /** Hears the same microphone: for a second line (see `booster`). */
  tap(onPcm: (x: Float32Array) => void): Mic;
}

export interface CloudOptions {
  /**
   * A second line on the same read, to show words sooner, and a second opinion: a word it hears right
   * stays green and counts as right (keepGreen in src/app/words.ts), though it never marks a word red. ElevenLabs sends a phrase's words about
   * once a second, so a word waits up to a second to show. A second line, started a moment later and
   * left to close its own phrases, sends its words between the first line's: measured, a word shows
   * about 0.4 s after it is said in place of 0.55 s, and 0.8 s at worst in place of 1.05 s. It never
   * forces a phrase closed, sends only what is heard once it is open, and its failing changes nothing
   * else: no rest from the cloud, no other listener.
   */
  booster?: boolean;
  /** Where its audio comes from: the first line's microphone (CloudListener.tap). */
  source?: (onPcm: (x: Float32Array) => void) => Mic;
}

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
  opts: CloudOptions = {},
): Promise<CloudListener> {
  const taps = new Set<(x: Float32Array) => void>();
  const backlog = opts.booster ? 0 : BACKLOG;
  const commits: string[] = [];
  const timed: TimedWord[] = [];
  let interim = "", live = true, failed = false, started = false;
  let ws: WebSocket | null = null;
  let done: (() => void) | null = null;
  const queue: { pcm: Int16Array; commit: boolean }[] = [];
  let pump: ReturnType<typeof setInterval> | undefined;
  let buf = new Int16Array(CHUNK), bn = 0;
  // Where the audio is: when the first sample was heard, samples sent, and samples dropped before the
  // line opened. The service's times count the samples it was sent.
  let micStart = 0, sent = 0, dropped = 0;
  const wall = (secs: number) => micStart + (secs + dropped / 16000) * 1000;
  // The phrase being read: how long it has run, and whether to close it with the next chunk. Where each
  // phrase starts in the audio: the one being locked in next, then those closed but not yet locked in.
  let phraseMs = 0, closeNext = false, from = 0;
  const froms: number[] = [];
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
    phraseMs += x.length / 16;
    const gap = phraseMs > LATE_MS ? LATE_GAP_MS : GAP_MS;
    if (!opts.booster && !closeNext && ((phraseMs > PHRASE_MS && quietMs >= gap) || phraseMs > LONGEST_MS)) closeNext = true;
  };

  /** A phrase locked in: its words, timed if the service sent their times. */
  let lastCount = 0, lastFrom = 0;
  const lockIn = (text: string, words?: { text?: string; start?: number; end?: number; type?: string }[], again = false) => {
    // Again: the same phrase, now with its times. It started where the first lock-in said.
    const next = from;
    if (again) { commits.pop(); timed.length -= lastCount; from = lastFrom; } else lastFrom = from;
    commits.push(text);
    const n = timed.length;
    const list = (words ?? []).filter((w) => (w.type ?? "word") === "word" && w.text?.trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
    if (list.length) {
      // Times count from the start of the session; if they count from the start of the phrase instead, move them.
      const shift = list[0].start! < from - 0.75 ? from : 0;
      for (const w of list) for (const part of w.text!.trim().split(/\s+/)) timed.push({ w: part, s: wall(w.start! + shift), e: wall(w.end! + shift) });
    } else for (const part of text.split(/\s+/).filter(Boolean)) timed.push({ w: part, s: NaN, e: NaN });
    lastCount = timed.length - n;
    if (again) { from = next; return; }
    // The next phrase starts where this one was closed: known when Talaqa closed it, else about now.
    if (froms.length) from = froms.shift()!;
    else { from = Math.max(from, sent / 16000 - 0.3); phraseMs = 0; }
  };

  const emit = () => onText(commits.join(" ").trim(), interim.trim());
  const fail = (why: CloudFailure, account = false) => {
    if (failed || (!live && !done)) return;
    failed = true;
    live = false;
    clearInterval(pump);
    if (why === "unavailable" && !opts.booster) restUntil = Date.now() + (account ? 30 : 5) * 60_000;
    console.warn(`[talaqa] cloud ${opts.booster ? "booster" : "listener"} stopped:`, why, account ? "(account)" : "");
    mic?.release();
    try { ws?.close(); } catch { /* closed */ }
    done?.();
    onFail(why);
  };
  const open = () => ws?.readyState === WebSocket.OPEN && started;
  const put = (pcm: Int16Array, commit: boolean) => {
    ws!.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: base64(pcm), commit, sample_rate: 16000 }));
    sent += pcm.length;
    if (commit) { froms.push(sent / 16000); phraseMs = 0; }
  };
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
    if (!started && queue.length > backlog) dropped += queue.shift()!.pcm.length;
    if (started) flush();
  };

  // Open the microphone and ask for a pass at the same time; audio waits in a queue until the line is open.
  const passP = takePass(asStudent).then((t) => ({ t }), (e: unknown) => ({ e }));
  const hear = (x: Float32Array) => {
    taps.forEach((f) => f(x));
    if (!live) return;
    if (!micStart) micStart = performance.now() - x.length / 16;
    hearVoice(x);
    for (let i = 0; i < x.length; i++) {
      const v = Math.max(-1, Math.min(1, x[i]));
      buf[bn++] = v < 0 ? v * 32768 : v * 32767;
      if (bn === CHUNK) {
        // Close a long phrase at a gap between words (see PHRASE_MS), but never one still in the queue.
        const close = closeNext && started && !queue.length;
        if (close) closeNext = false;
        send(buf, close);
        buf = new Int16Array(CHUNK);
        bn = 0;
      }
    }
  };
  const mic = opts.source ? opts.source(hear) : await openMic(hear, onProblem);
  const tap = (f: (x: Float32Array) => void): Mic => { taps.add(f); return { release: () => { taps.delete(f); } }; };
  const none: CloudListener = { stop() {}, finish: () => Promise.resolve(), words: () => [], tap };
  if (!mic) return none;

  const got = await passP;
  if (!live) return none;
  if ("e" in got) {
    queueMicrotask(() => fail(notConfigured(got.e) ? "not_configured" : "unavailable"));
    return { ...none, stop() { live = false; mic.release(); } };
  }

  let opening: ReturnType<typeof setTimeout> | undefined;
  const connect = (token: string, stamps: boolean) => {
    const q = new URLSearchParams({ ...PARAMS, token });
    if (stamps) q.set("include_timestamps", "true");
    const sock = new WebSocket(`${WS}?${q}`);
    ws = sock;
    // Asked for word times and turned away before the session started: this service doesn't take them.
    // Remember that, and open the line again without them.
    let retried = false;
    const retry = () => {
      if (!stamps || started || retried || !live) return false;
      retried = true;
      try { localStorage.setItem(STAMPS_OFF, String(Date.now())); } catch { /* private mode */ }
      console.warn("[talaqa] cloud listener: no word times on this service");
      clearTimeout(opening);
      sock.onclose = sock.onmessage = null;
      try { sock.close(); } catch { /* closed */ }
      void takePass(asStudent).then((t) => { if (live) { connect(t, false); void prefetchPass(asStudent); } }, () => fail("unavailable"));
      return true;
    };
    clearTimeout(opening);
    opening = setTimeout(() => { if (!started) fail("unavailable"); }, 8000);
    // The last message was a phrase's plain text, or its timed words: the other of the pair may follow.
    let after: "" | "plain" | "timed" = "", shownBefore = "";
    sock.onmessage = (ev) => {
      let m: { message_type?: string; text?: string; words?: { text?: string; start?: number; end?: number; type?: string }[] };
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      const type = m.message_type ?? "";
      if (type === "session_started") { started = true; clearTimeout(opening); flush(); }
      else if (type === "partial_transcript") { after = ""; interim = m.text ?? ""; if (live) emit(); }
      else if (type === "committed_transcript" || type === "committed_transcript_with_timestamps") {
        // The phrase's first message of the pair: keep what its partial result showed, for both (see mend.ts).
        if (after === "") shownBefore = interim;
        const raw = m.text?.trim() || "", t = mend(shownBefore, raw);
        // Mended words have no times from the service: time them all from when they showed up.
        const words = t === raw ? m.words : undefined;
        if (type === "committed_transcript_with_timestamps") {
          // Right after the phrase's plain text: these are its words, timed. Else it is the phrase itself.
          if (after === "plain") { after = ""; if (t) lockIn(t, words, true); return; }
          if (t) { lockIn(t, words); after = "timed"; }
        } else if (after === "timed") {
          after = ""; // the plain text of the phrase just locked in with its times
        } else if (t) { lockIn(t); after = "plain"; }
        interim = "";
        if (live || done) emit();
        done?.();
      } else if (type === "insufficient_audio_activity") done?.(); // nothing left to transcribe
      else if (FATAL.has(type)) {
        if (retry()) return;
        console.warn("[talaqa] cloud listener:", type, (m as { error?: string }).error ?? "");
        fail("unavailable", ACCOUNT.has(type));
      }
    };
    sock.onclose = () => { clearTimeout(opening); if (retry()) return; if (live) fail("unavailable"); else done?.(); };
  };
  connect(got.t, !opts.booster && !stampsOff()); // the booster's words are never played back

  return {
    words: () => timed.slice(),
    tap,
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
        // With word times on, their message comes just after the phrase's text: wait a moment for it.
        done = () => {
          clearTimeout(t);
          done = null;
          setTimeout(() => { clearInterval(pump); try { ws?.close(); } catch { /* closed */ } res(); }, stampsOff() ? 0 : 150);
        };
      });
    },
  };
}
