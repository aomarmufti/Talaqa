// Talaqa's own listener: an open Arabic speech model (Moonshine tiny Arabic) run on the device.
//
// The model is about 31 MB (4-bit encoder, 8-bit decoder), downloaded once from Hugging Face and
// cached by the browser. It runs in a Web Worker through Transformers.js, so the page stays smooth,
// and no audio leaves the device. See docs/speech-models.md for why this model.
//
// The microphone is cut into phrases at the reader's pauses. The phrase being read is re-read every
// ~250 ms, so words light up while the child is still speaking; when the child pauses, the phrase
// is read once more and locked in.
import { audioCtor, openMic, primeAudio } from "./mic.ts";
import type { MicProblem } from "./speech.ts";

export { primeAudio };

const LIB = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
const MODEL = "onnx-community/moonshine-tiny-ar-ONNX";

const WORKER = `
let asr;
self.onmessage = async ({ data: m }) => {
  if (m.type === "load") {
    try {
      const T = await import(m.lib);
      T.env.allowLocalModels = false;
      T.env.backends.onnx.wasm.numThreads = 1;
      const got = {};
      // 4-bit encoder: the 8-bit one uses ConvInteger, which the browser runtime lacks.
      asr = await T.pipeline("automatic-speech-recognition", m.model, {
        dtype: { encoder_model: "q4", decoder_model_merged: "q8" }, device: "wasm",
        progress_callback: (p) => {
          if (p.status !== "progress" || !p.total) return;
          got[p.file] = [p.loaded, p.total];
          let a = 0, b = 0;
          for (const k in got) { a += got[k][0]; b += got[k][1]; }
          self.postMessage({ type: "progress", pct: a / b });
        },
      });
      await asr(new Float32Array(8000));
      self.postMessage({ type: "ready" });
    } catch (e) { self.postMessage({ type: "error", message: String((e && e.message) || e) }); }
  } else if (m.type === "run") {
    const t0 = performance.now();
    try {
      const out = await asr(m.audio, { max_new_tokens: m.maxTokens });
      // A small model can loop on a half-heard phrase ("سعيد سعيد سعيد سعيد"); a child repeats a word once or twice.
      const w = (out.text || "").split(/\\s+/).filter(Boolean), keep = [];
      for (const x of w) { const n = keep.length; if (n >= 2 && keep[n - 1] === x && keep[n - 2] === x) continue; keep.push(x); }
      self.postMessage({ type: "text", job: m.job, text: keep.join(" "), ms: performance.now() - t0 });
    } catch (e) { self.postMessage({ type: "fail", job: m.job, message: String((e && e.message) || e) }); }
  }
};`;

interface Job { sess: number; seg: number; final: boolean; audio?: Float32Array }
type Msg =
  | { type: "progress"; pct: number }
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "text"; job: Job; text: string; ms: number }
  | { type: "fail"; job: Job; message: string };

const E = {
  worker: null as Worker | null,
  loading: null as Promise<void> | null,
  ready: false,
  failed: false,
  fails: 0,
  busy: false,
  queue: [] as Job[],
  progress: new Set<(pct: number) => void>(),
  onText: null as ((job: Job, text: string) => void) | null,
  onFail: null as (() => void) | null,
};

export function earsSupported(): boolean {
  return !E.failed && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!audioCtor();
}
export const earsReady = () => E.ready;

/** Downloads and starts the model. Resolves once it has transcribed a test clip. */
export function loadEars(onProgress?: (pct: number) => void): Promise<void> {
  if (onProgress) E.progress.add(onProgress);
  if (E.loading) return E.loading;
  E.loading = new Promise<void>((res, rej) => {
    let w: Worker;
    try {
      w = new Worker(URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" })), { type: "module" });
    } catch (e) { E.failed = true; return rej(e); }
    E.worker = w;
    w.onmessage = ({ data: m }: MessageEvent<Msg>) => {
      if (m.type === "progress") E.progress.forEach((f) => f(m.pct));
      else if (m.type === "ready") { E.ready = true; E.progress.clear(); res(); }
      else if (m.type === "error") { E.failed = true; E.progress.clear(); rej(new Error(m.message)); }
      else if (m.type === "text") { E.busy = false; E.fails = 0; E.onText?.(m.job, m.text); pump(); }
      else if (m.type === "fail") {
        // One bad clip is skipped; three in a row means the model can't run here.
        E.busy = false;
        if (++E.fails >= 3) { E.failed = true; E.queue = []; E.onFail?.(); }
        else { E.onText?.(m.job, ""); pump(); }
      }
    };
    w.onerror = (e) => { E.failed = true; rej(e); };
    w.postMessage({ type: "load", lib: LIB, model: MODEL });
  });
  E.loading.catch(() => {});
  return E.loading;
}

/** Fetches the model while the child looks at the page, so the first read starts at once. */
export function preloadEars(): void {
  if (earsSupported() && !E.loading) setTimeout(() => { if (!E.loading) void loadEars().catch(() => {}); }, 600);
}

// One job at a time. A phrase's final read always runs; of the in-progress reads only the newest is kept.
function run(job: Job): void {
  if (job.final) E.queue = E.queue.filter((j) => j.final || j.seg !== job.seg);
  else E.queue = E.queue.filter((j) => j.final);
  E.queue.push(job);
  pump();
}
function pump(): void {
  if (E.busy || !E.queue.length || !E.worker) return;
  const i = E.queue.findIndex((j) => j.final);
  const job = E.queue.splice(i >= 0 ? i : 0, 1)[0];
  let audio = job.audio!;
  delete job.audio;
  // The model's first layer needs at least a few hundred ms: pad short clips with silence.
  if (audio.length < 8000) { const p = new Float32Array(8000); p.set(audio, 4000 - (audio.length >> 1)); audio = p; }
  E.busy = true;
  // The model writes every haraka, so a word costs several tokens: allow ~13 a second (its ceiling is 194).
  E.worker.postMessage({ type: "run", job, audio, maxTokens: Math.min(190, Math.ceil((audio.length / 16000) * 13) + 10) }, [audio.buffer]);
}

// A phrase with no pause is cut at its quietest moment after 7 s (shorter cuts land inside words).
const VAD = { frame: 320, startFrames: 2, endMs: 450, preMs: 250, maxSec: 7, tickMs: 250, minSec: 0.35 };

export interface EarsListener {
  stop(): void;
  /** Stops the microphone and resolves once the last phrase has been read (or after 2.5 s). */
  finish(): Promise<void>;
}

let sessions = 0;

/**
 * Listens in Arabic on the device. `onText` gets the phrases locked in so far and the phrase still
 * being read, like a streaming recogniser's committed and interim text.
 */
export async function listenOnDevice(
  onText: (committed: string, interim: string) => void,
  onProblem: (p: MicProblem) => void,
  onFail: () => void,
): Promise<EarsListener> {
  const id = ++sessions;
  const segs: { id: number; text: string; final: boolean }[] = [];
  let live = true, done: (() => void) | null = null;

  const emit = () => {
    // Phrases locked in so far are final; everything after the first unsettled phrase is still changing.
    const fin: string[] = [], rest: string[] = [];
    let settled = true;
    for (const x of segs) {
      if (settled && x.final) fin.push(x.text);
      else { settled = false; if (x.text) rest.push(x.text); }
    }
    onText(fin.join(" ").trim(), rest.join(" ").trim());
  };
  E.queue = [];
  E.onText = (job, text) => {
    if (job.sess !== id) return;
    const sg = segs.find((x) => x.id === job.seg);
    if (!sg || sg.final) return;
    sg.text = text.trim();
    if (job.final) sg.final = true;
    if (live || done) emit();
    if (done && segs.every((x) => x.final)) done();
  };
  E.onFail = () => { if (live) { live = false; onFail(); } };

  let pcm = new Float32Array(16000 * 60), n = 0;
  let f = 0, floor = 0.004, loud = 0, quiet = 0, segId = 0, lastTick = 0;
  let seg: { id: number; from: number } | null = null;
  const endFrames = Math.round(VAD.endMs / 20), pre = Math.round((VAD.preMs / 1000) * 16000);
  const cut = (from: number, to: number, final: boolean) => run({ sess: id, seg: seg!.id, final, audio: pcm.slice(from, to) });
  const open = (from: number) => { seg = { id: ++segId, from }; lastTick = performance.now(); segs.push({ id: seg.id, text: "", final: false }); };

  const vadStep = () => {
    while ((f + 1) * VAD.frame <= n) {
      let e = 0;
      const o = f * VAD.frame;
      for (let i = o; i < o + VAD.frame; i++) e += pcm[i] * pcm[i];
      const rms = Math.sqrt(e / VAD.frame);
      f++;
      // Energy against a running noise floor, learnt between phrases.
      if (!seg) floor = rms < floor ? floor * 0.9 + rms * 0.1 : floor * 0.998 + rms * 0.002;
      const isLoud = rms > Math.max(0.006, floor * 3.2);
      if (!seg) {
        loud = isLoud ? loud + 1 : 0;
        if (loud >= VAD.startFrames) { open(Math.max(0, (f - loud) * VAD.frame - pre)); quiet = 0; }
        continue;
      }
      quiet = isLoud ? 0 : quiet + 1;
      const end = f * VAD.frame, len = (end - seg.from) / 16000;
      if (quiet >= endFrames) { cut(seg.from, end - (quiet - 6) * VAD.frame, true); seg = null; loud = 0; }
      else if (len >= VAD.maxSec) {
        // No pause for a while: cut at the quietest moment of the last 1.5 s.
        let best = f - 1, bestE = Infinity;
        for (let k = f - 75; k < f; k++) {
          let s2 = 0;
          const o2 = k * VAD.frame;
          for (let i = o2; i < o2 + VAD.frame; i++) s2 += pcm[i] * pcm[i];
          if (s2 < bestE) { bestE = s2; best = k; }
        }
        cut(seg.from, best * VAD.frame, true);
        open(best * VAD.frame);
      } else if (performance.now() - lastTick >= VAD.tickMs && len >= VAD.minSec && !E.busy) {
        lastTick = performance.now();
        cut(seg.from, end, false);
      }
    }
  };
  const mic = await openMic((x) => {
    if (!live) return;
    if (n + x.length > pcm.length) { const g = new Float32Array(Math.max(pcm.length * 2, n + x.length)); g.set(pcm); pcm = g; }
    pcm.set(x, n);
    n += x.length;
    vadStep();
  }, onProblem);
  if (!mic) return { stop() {}, finish: () => Promise.resolve() };
  const release = () => mic.release();
  return {
    stop() {
      if (!live && !done) return;
      live = false; done = null;
      release();
      if (E.onText && sessions === id) { E.onText = null; E.queue = []; }
    },
    finish() {
      if (!live) return Promise.resolve();
      live = false;
      release();
      if (seg) { cut(seg.from, n, true); seg = null; }
      if (segs.every((x) => x.final)) return Promise.resolve();
      return new Promise<void>((res) => {
        const t = setTimeout(() => { done = null; res(); }, 2500);
        done = () => { clearTimeout(t); done = null; res(); };
      });
    },
  };
}
