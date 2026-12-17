// The microphone at 16 kHz mono, for both of Talaqa's listeners (the cloud one and the on-device one).
import type { MicProblem } from "./speech.ts";
import { takeStream } from "./take.ts";

type AudioCtor = typeof AudioContext;
export const audioCtor = (): AudioCtor | undefined =>
  window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;

let shared: AudioContext | null = null;

/** One audio context for every read, created and resumed inside the tap: Safari only starts audio from a gesture. */
export function primeAudio(): AudioContext {
  if (!shared) shared = new (audioCtor()!)();
  void shared.resume().catch(() => {});
  return shared;
}

/** Opens the microphone, and once more with plain settings if the first try fails for any reason but a refusal. */
async function getMic(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") throw e;
    await new Promise((r) => setTimeout(r, 250));
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

let lastError = "";
/** The browser's own words for the last time the microphone wouldn't open, for the "didn't respond" message. */
export const micErrorDetail = (): string => lastError;

/** Says why the microphone wouldn't open, as precisely as the browser lets us. */
export function micFailure(e: { name?: string; message?: string } | undefined): MicProblem {
  const name = e?.name ?? "", msg = (e?.message ?? "").toLowerCase();
  if (name === "NotAllowedError" || name === "SecurityError") return /system/.test(msg) ? "system" : "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "nomic";
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return "busy";
  return "error";
}

export interface Mic {
  /** Stops the microphone. */
  release(): void;
}

/**
 * Opens the microphone and calls `onPcm` with 16 kHz mono samples, about every 40–130 ms.
 * Resolves to null (after calling `onProblem`) when the microphone can't be opened.
 */
export async function openMic(onPcm: (x: Float32Array) => void, onProblem: (p: MicProblem) => void): Promise<Mic | null> {
  let stream: MediaStream;
  try {
    stream = await getMic();
  } catch (e) {
    const err = e as { name?: string; message?: string };
    console.warn("[talaqa] microphone:", err?.name, err?.message);
    lastError = [err?.name, err?.message].filter(Boolean).join(": ") || String(e);
    onProblem(micFailure(err));
    return null;
  }
  takeStream(stream); // the child's own recording, if a live read asked for one (take.ts)
  const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (s) try { s.type = "play-and-record"; } catch { /* older Safari */ }
  const ctx = primeAudio();
  if (ctx.state !== "running") { try { await ctx.resume(); } catch { /* resumes on the next tap */ } }
  const src = ctx.createMediaStreamSource(stream);
  const ratio = ctx.sampleRate / 16000;
  let live = true, carry = new Float32Array(0), pos = 0;

  // Resample to 16 kHz by averaging, carrying the fraction across chunks.
  const pushRaw = (x: Float32Array) => {
    if (!live) return;
    const raw = new Float32Array(carry.length + x.length);
    raw.set(carry);
    raw.set(x, carry.length);
    const out = new Float32Array(Math.ceil(raw.length / ratio) + 1);
    let n = 0;
    while (pos + ratio <= raw.length) {
      const a = Math.floor(pos), b = Math.max(a + 1, Math.floor(pos + ratio));
      let sum = 0;
      for (let i = a; i < b; i++) sum += raw[i];
      out[n++] = sum / (b - a);
      pos += ratio;
    }
    const keep = Math.floor(pos);
    carry = raw.slice(keep);
    pos -= keep;
    if (n) onPcm(out.subarray(0, n));
  };

  // Capture: an AudioWorklet where there is one, else the older ScriptProcessor.
  let node: AudioNode;
  const sink = ctx.createGain();
  sink.gain.value = 0;
  sink.connect(ctx.destination);
  try {
    const code = `class Tap extends AudioWorkletProcessor { constructor(){ super(); this.b = new Float32Array(2048); this.n = 0; }
      process(i){ const c = i[0] && i[0][0]; if (c) for (let k = 0; k < c.length; k++) { this.b[this.n++] = c[k]; if (this.n === this.b.length) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; } }
      registerProcessor("talaqa-tap", Tap);`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    const w = new AudioWorkletNode(ctx, "talaqa-tap");
    w.port.onmessage = (e: MessageEvent<Float32Array>) => pushRaw(e.data);
    node = w;
  } catch {
    const sp = ctx.createScriptProcessor(2048, 1, 1);
    sp.onaudioprocess = (e) => pushRaw(e.inputBuffer.getChannelData(0).slice());
    node = sp;
  }
  src.connect(node);
  node.connect(sink);

  return {
    release() {
      if (!live) return;
      live = false;
      try { src.disconnect(); node.disconnect(); sink.disconnect(); } catch { /* already disconnected */ }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.suspend().catch(() => {});
      if (s) try { s.type = "auto"; } catch { /* older Safari */ }
    },
  };
}
