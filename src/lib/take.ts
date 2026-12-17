// A recording of the child's own reading (a "take"), so they can hear themselves on the result page and,
// where the class allows it, send it to their teacher. It is kept in the page's memory only: nothing
// is uploaded unless the child taps "Send to my teacher", and it is dropped when they leave the result.
//
// The cloud and on-device listeners open the microphone themselves (mic.ts), and record from that same
// stream. The browser's recogniser opens the microphone out of sight, so for it the take opens a second
// stream; where the two can't share the microphone, the device stops trying (see takeFailedWithBrowser).

export interface Take {
  blob: Blob;
  url: string;
  /** File extension the server accepts: webm, mp4 or ogg. */
  ext: string;
  seconds: number;
  /** When recording started (performance.now() ms): words' times line up with the recording from it. */
  at: number;
}

const OFF_KEY = "talaqa_take_with_browser_off";
let rec: MediaRecorder | null = null;
let own: MediaStream | null = null; // a stream the take opened itself (browser recogniser only)
let chunks: Blob[] = [];
let t0 = 0;
let stopped: Promise<Take | null> | null = null;
let armed = false;

const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
const pickType = () => TYPES.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) ?? "";
const extOf = (type: string) => (/mp4|aac|m4a/.test(type) ? "mp4" : /ogg/.test(type) ? "ogg" : "webm");

export const canTake = (): boolean => typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/** A live read is starting: record the next microphone stream that opens. */
export function armTake(): void {
  dropTake();
  armed = canTake();
}

/** Called by mic.ts with the stream it opened. Starts recording if a take is armed. */
export function takeStream(stream: MediaStream): void {
  if (!armed || rec) return;
  armed = false;
  try {
    const type = pickType();
    rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  } catch {
    rec = null;
    return;
  }
  chunks = [];
  t0 = performance.now();
  const r = rec, at = t0;
  stopped = new Promise((res) => {
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      const type = r.mimeType || chunks[0]?.type || "audio/webm";
      const blob = new Blob(chunks, { type: type.split(";")[0] });
      chunks = [];
      if (rec === r) rec = null;
      res(blob.size > 1000 ? { blob, url: URL.createObjectURL(blob), ext: extOf(type), seconds: Math.round((performance.now() - at) / 100) / 10, at } : null);
    };
  });
  // Data every second, so a stream cut off by the browser still leaves what was said.
  r.start(1000);
}

/** For the browser's recogniser: open a stream of our own to record. Resolves once recording (or not). */
export async function takeOwnStream(): Promise<void> {
  if (!armed || localStorageOff()) { armed = false; return; }
  try {
    own = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    takeStream(own);
  } catch {
    armed = false;
    own = null;
  }
}

export const takeRecording = (): boolean => !!rec && rec.state === "recording";

/** Stops recording. Resolves to the take, or null if nothing usable was recorded. */
export function endTake(): Promise<Take | null> {
  armed = false;
  const p = stopped;
  stopped = null;
  if (rec && rec.state !== "inactive") try { rec.stop(); } catch { /* already stopped */ }
  releaseOwn();
  return p ?? Promise.resolve(null);
}

/** Stops recording and throws the take away. */
export function dropTake(): void {
  armed = false;
  const p = stopped;
  stopped = null;
  if (rec && rec.state !== "inactive") try { rec.stop(); } catch { /* already stopped */ }
  rec = null;
  releaseOwn();
  void p?.then((t) => t && URL.revokeObjectURL(t.url));
}

export function freeTake(t: Take | null | undefined): void {
  if (t) URL.revokeObjectURL(t.url);
}

function releaseOwn(): void {
  own?.getTracks().forEach((t) => t.stop());
  own = null;
}

// Turned off after one failure, for a day: then the device tries again, as a read without a recording
// can't be played back or checked by the full model (see the listen function's check).
function localStorageOff(): boolean {
  try { return Date.now() - Number(localStorage.getItem(OFF_KEY) ?? 0) < 86_400_000; } catch { return false; }
}

/** The browser's recogniser failed while a take shared the microphone: stop recording with it on this device. */
export function takeFailedWithBrowser(): void {
  try { localStorage.setItem(OFF_KEY, String(Date.now())); } catch { /* private mode */ }
  console.warn("[talaqa] the browser's recogniser and a recording can't share the microphone here: recordings are off with it for a day");
}
