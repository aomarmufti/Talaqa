// Plays Hala's recorded voice (made by scripts/hala-voice.ts, served from /voice/hala/).
// Anything without a recording falls back to the device's own Arabic voice (speech.ts).
import { clipKey, type Clip, type Manifest } from "./narration.ts";

const base = () => new URL("../voice/hala/", location.href);
let manifest: Promise<Manifest | null> | null = null;

function loadManifest(): Promise<Manifest | null> {
  manifest ??= fetch(new URL("manifest.json", base()), { cache: "no-cache" })
    .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
    .catch(() => null);
  return manifest;
}

/** Starts fetching the list of recordings, so the first tap doesn't wait for it. */
export function preloadHala(): void {
  void loadManifest();
}

export interface HalaClip extends Clip {
  url: string;
}

/** Hala's recording of these segments, if there is one. */
export async function halaClip(segments: string[]): Promise<HalaClip | null> {
  if (!segments.length) return null;
  const m = await loadManifest();
  const c = m?.clips[clipKey(segments)];
  return c && c.times.length === segments.length ? { ...c, url: new URL(c.file, base()).href } : null;
}

let audio: HTMLAudioElement | null = null;
let stopCurrent: (() => void) | null = null;

export interface Playing {
  /** Resolves true when the clip played to its end (or `to`), false if it couldn't play or was stopped. */
  done: Promise<boolean>;
  stop(): void;
}

/**
 * Plays a clip, or the part of it from `from` to `to` seconds. `onTime` gets the playback position
 * on every animation frame.
 */
export function playHala(clip: HalaClip, o: { from?: number; to?: number; onTime?: (t: number) => void } = {}): Playing {
  stopHala();
  audio ??= new Audio();
  const a = audio;
  let finish!: (ok: boolean) => void;
  const done = new Promise<boolean>((res) => (finish = res));
  let over = false, raf = 0;
  const end = (ok: boolean) => {
    if (over) return;
    over = true;
    cancelAnimationFrame(raf);
    a.onended = a.onerror = null;
    a.pause();
    if (stopCurrent === stop) stopCurrent = null;
    finish(ok);
  };
  const stop = () => end(false);
  const tick = () => {
    if (over) return;
    if (a.muted) { raf = requestAnimationFrame(tick); return; }
    o.onTime?.(a.currentTime);
    if (o.to !== undefined && a.currentTime >= o.to) return end(true);
    raf = requestAnimationFrame(tick);
  };
  stopCurrent = stop;
  if (!a.src.endsWith(clip.url)) a.src = clip.url;
  a.onended = () => { o.onTime?.(a.duration); end(true); };
  a.onerror = () => end(false);
  // play() is called straight away, inside the tap that asked for it (iOS needs that). If the
  // file isn't loaded enough to seek yet, it plays muted until it can jump to `from`.
  const from = o.from ?? 0;
  if (a.readyState >= 1) { a.muted = false; a.currentTime = from; }
  else {
    a.muted = from > 0;
    a.addEventListener("loadedmetadata", () => { if (over) return; a.currentTime = from; a.muted = false; }, { once: true });
  }
  a.play().then(() => { if (!over) raf = requestAnimationFrame(tick); }, () => end(false));
  return { done, stop };
}

export function stopHala(): void {
  stopCurrent?.();
}
