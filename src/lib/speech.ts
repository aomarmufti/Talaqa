import { BUDDIES, clipKey, type Buddy, type BuddyKind } from "./buddies.ts";
import { L } from "./i18n.ts";
import { stopHala } from "./hala.ts";
import { toast, wait } from "./util.ts";

/* ---------- Text to speech: recorded clips, else the device's Arabic voice ---------- */
// Device voices are adult voices. A classmate is made from one by raising the pitch: a woman's
// voice a little, a man's voice more. Names are those of the common Arabic voices on Mac,
// Windows, Edge and Chrome.
const FEMALE = /female|zariyah|salma|fatima|sana|amina|laila|layla|hoda|mariam|maryam|mouna|noura|rana|reem|iman|amal|google/i;
const MALE = /\bmale|majed|maged|naayf|hamed|shakir|hamdan|taim|fahed|bassel|moaz|tarik|tarek|rami|\bali\b|omar/i;
const V: { ar: SpeechSynthesisVoice | null; girl: SpeechSynthesisVoice | null; boy: SpeechSynthesisVoice | null } = { ar: null, girl: null, boy: null };
const hasTTS = "speechSynthesis" in window;

function loadVoices(): void {
  if (!hasTTS) return;
  const ar = speechSynthesis.getVoices().filter((v) => /^ar/i.test(v.lang));
  const best = (list: SpeechSynthesisVoice[]) =>
    list.find((v) => /^ar[-_](SA|AE|JO)/i.test(v.lang) && /natural|online|majed|google/i.test(v.name)) ??
    list.find((v) => /^ar[-_](SA|AE|JO)/i.test(v.lang)) ??
    list[0] ??
    null;
  V.ar = best(ar);
  V.girl = best(ar.filter((v) => FEMALE.test(v.name)));
  V.boy = best(ar.filter((v) => MALE.test(v.name) && !FEMALE.test(v.name)));
}
if (hasTTS) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}

export async function ensureVoice(): Promise<boolean> {
  loadVoices();
  for (let i = 0; i < 8 && !V.ar && hasTTS; i++) {
    await wait(100);
    loadVoices();
  }
  return !!V.ar;
}

export interface VoiceOpts { voice?: SpeechSynthesisVoice | null; pitch?: number; rate?: number }

/** How a buddy (or Hala, the demo reader) sounds on this device. */
export function voiceOf(kind: BuddyKind | "reader"): VoiceOpts {
  // Ms Huda is a woman: a woman's voice at its own pitch (the device's default Arabic voice is often a man's).
  if (kind === "adult") return V.girl ? { voice: V.girl, pitch: 1.05, rate: 0.8 } : { voice: V.ar, pitch: 1.25, rate: 0.8 };
  if (kind === "reader") return V.girl ? { voice: V.girl, pitch: 1.55, rate: 0.82 } : { voice: V.ar, pitch: 1.9, rate: 0.82 };
  if (kind === "girl") return V.girl ? { voice: V.girl, pitch: 1.45, rate: 0.86 } : { voice: V.ar, pitch: 1.85, rate: 0.86 };
  return V.boy ? { voice: V.boy, pitch: 1.7, rate: 0.88 } : { voice: V.ar, pitch: 1.3, rate: 0.88 };
}

export function say(text: string, o: VoiceOpts = {}): Promise<boolean> {
  return new Promise((res) => {
    const v = o.voice ?? V.ar;
    if (!v) return res(false);
    const u = new SpeechSynthesisUtterance(text);
    u.voice = v;
    u.lang = v.lang;
    u.pitch = o.pitch ?? 1.3;
    u.rate = o.rate ?? 0.82;
    let done = false;
    const fin = () => { if (!done) { done = true; res(true); } };
    u.onend = fin;
    u.onerror = fin;
    setTimeout(fin, 900 + [...text].length * 260);
    speechSynthesis.speak(u);
  });
}

/* Recorded clips. A voice actor's recordings live in public/voices/<buddy>/, listed in that folder's
   manifest.json ({line id: {file, bytes, text}}), which tools/voice-lines.mjs writes. A clip plays
   only for the exact text it was recorded from; any other line is read by the device voice. */
const clips: Record<string, Map<string, string>> = {};
let audio: (HTMLAudioElement & { fin?: (ok: boolean) => void }) | null = null;
const voicesDir = () => new URL("../voices/", location.href).href;
let clipsLoading: Promise<void> | null = null;
let warned = false;

export function loadClips(): Promise<void> {
  clipsLoading ??= Promise.all(BUDDIES.map(async (b) => {
    try {
      const m = await fetch(`${voicesDir()}${b.id}/manifest.json`, { cache: "no-cache" });
      if (!m.ok) return;
      const list = Object.values((await m.json()) as Record<string, { file?: string; text?: string }>);
      clips[b.id] = new Map(list.filter((c) => c && c.file && c.text).map((c) => [clipKey(c.text!), c.file!]));
    } catch { /* no recordings yet: the device voice reads everything */ }
  })).then(() => undefined);
  return clipsLoading;
}

// Salma's lines are recorded in Hala's voice, a young woman's, which suits Ms Huda too: she uses them
// for any line she hasn't recorded herself.
const SHARES: Record<string, string> = { huda: "salma" };

function clipFor(text: string, b: Buddy): string | null {
  for (const id of [b.id, SHARES[b.id]]) {
    const f = id ? clips[id]?.get(clipKey(text)) : undefined;
    if (f) return `${voicesDir()}${id}/${encodeURIComponent(f)}`;
  }
  return null;
}

/** True when every one of these lines has a recording, so a story is read in one voice. */
export const allRecorded = (texts: string[], b: Buddy): boolean => texts.length > 0 && texts.every((t) => !!clipFor(t, b));

function playClip(src: string): Promise<boolean> {
  stopClip();
  return new Promise((res) => {
    const a: HTMLAudioElement & { fin?: (ok: boolean) => void } = new Audio(src);
    audio = a;
    const fin = (ok: boolean) => { a.onended = a.onerror = null; a.fin = undefined; if (audio === a) audio = null; res(ok); };
    a.fin = fin;
    a.onended = () => fin(true);
    a.onerror = () => fin(false);
    a.play().catch(() => fin(false));
  });
}

function stopClip(): void {
  const a = audio;
  if (!a) return;
  a.pause();
  a.fin?.(false);
}

/**
 * Says Arabic in a buddy's voice: their recording of this line if there is one, else the
 * device voice. With deviceOnly, never a recording (for a story with gaps in its recordings).
 * Resolves once it has been said, or could not be.
 */
export async function speak(text: string, b: Buddy, deviceOnly = false): Promise<boolean> {
  const clip = deviceOnly ? null : clipFor(text, b);
  if (clip) {
    if (hasTTS && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    return playClip(clip);
  }
  stopSpeaking();
  if (!hasTTS) return false;
  unlockSpeech(); // before the first await, while a tap still counts
  if (!(await ensureVoice())) {
    // Once is enough: the child can still read every word on the screen.
    if (!warned) toast(noVoiceMsg());
    warned = true;
    return false;
  }
  return say(text, voiceOf(b.kind));
}

/** Stops the device's voice, the buddies' clips and Hala's recordings. */
export function stopSpeaking(): void {
  stopClip();
  stopHala();
  // Only when something is queued: in Chrome a speak() right after cancel() can be dropped.
  if (hasTTS && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
}

/**
 * Call at the start of a tap that leads to speech. Browsers only let a page speak after a tap, and
 * Safari forgets the tap if the page waits (for the voice list, say) before its first speak(), so
 * this speaks a silent space at once. It also puts iPhone and iPad audio back on the speaker after
 * the microphone was used.
 */
export function unlockSpeech(): void {
  if (!hasTTS) return;
  const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  // Not while the microphone is open (it sets "play-and-record"), or the recording would stop.
  if (s && s.type !== "play-and-record") try { s.type = "playback"; } catch { /* older Safari */ }
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  speechSynthesis.speak(u);
}

/** True once the person has tapped or typed on this page: before that, speech is muted by the browser. */
export const canSpeakNow = (): boolean => (navigator as unknown as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true;

export const noVoiceMsg = () =>
  L("No Arabic voice on this device. Try Microsoft Edge, or a Mac or iPad.", "لا يوجد صوت عربي على هذا الجهاز. جرّب Microsoft Edge أو جهاز Mac أو iPad.");

/* ---------- Speech recognition: the browser's Arabic recogniser (fallback; see ears.ts) ---------- */
interface SRResult { isFinal: boolean; 0: { transcript: string } }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
}
// SpeechRecognition.available() is deliberately not used: in Chromium builds without on-device
// speech, calling it makes the browser close the tab.
interface SRClass {
  new (): SR;
}
const SRCtor: SRClass | undefined =
  (window as unknown as { SpeechRecognition?: SRClass }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: SRClass }).webkitSpeechRecognition;

export type MicProblem = "browser" | "frame" | "denied" | "system" | "nomic" | "busy" | "error";

/** Whether the page is in a frame that isn't allowed the microphone. */
export function frameBlocksMic(): boolean {
  try {
    const fp = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
    if (fp && !fp.allowsFeature("microphone")) return true;
  } catch { /* ignore */ }
  return false;
}

/** Problems with the browser's own recogniser, the fallback when Talaqa's on-device listener can't run. */
export function micProblem(): MicProblem | null {
  if (frameBlocksMic()) return "frame";
  if (!SRCtor) return "browser";
  return null;
}

export interface Listener {
  stop(): void;
}

/**
 * Listens continuously in Arabic. `onText` gets everything committed so far plus the interim guess.
 * Restarts after the recogniser's own pauses until stop() is called.
 */
export function listen(onText: (committed: string, interim: string) => void, onProblem: (p: MicProblem) => void): Listener {
  const Ctor = SRCtor!;
  const rec = new Ctor();
  rec.lang = "ar-SA";
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  // Text from earlier runs: Chrome ends a run after a pause and we start a new one.
  let committed = "", fin = "", interim = "";
  let active = true;
  rec.onresult = (ev) => {
    if (!active) return;
    // Rebuild from every result in this run: earlier results can still be interim, and dropping them loses words.
    fin = ""; interim = "";
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) fin += r[0].transcript + " ";
      else interim += r[0].transcript + " ";
    }
    onText((committed + " " + fin).trim(), interim.trim());
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { active = false; onProblem("denied"); }
    else if (e.error === "audio-capture") { active = false; onProblem("nomic"); }
  };
  rec.onend = () => {
    if (!active) return;
    // Keep what this run heard, including words it never finalised, and listen again at once.
    committed = (committed + " " + fin + " " + interim).trim();
    fin = ""; interim = "";
    onText(committed, "");
    try { rec.start(); } catch { /* already started */ }
  };
  try {
    rec.start();
  } catch {
    active = false;
    queueMicrotask(() => onProblem("frame"));
  }
  return {
    stop() {
      active = false;
      rec.onend = null;
      try { rec.stop(); } catch { /* ignore */ }
    },
  };
}

export function micMessage(p: MicProblem): string {
  return {
    browser: L("This browser can't turn speech into text. Use Google Chrome or Microsoft Edge on a laptop, or Safari on a Mac or iPad.", "هذا المتصفح لا يحوّل الكلام إلى نص. استخدم Google Chrome أو Microsoft Edge على حاسوب، أو Safari على Mac أو iPad."),
    frame: L("The microphone is switched off for this page. Open Talaqa in its own browser tab.", "الميكروفون مُعطّل لهذه الصفحة. افتح «طلاقة» في تبويب مستقل في المتصفح."),
    denied: L("Microphone permission was blocked. Allow it from the icon in the address bar, then try again.", "تم حظر إذن الميكروفون. اسمح به من الرمز في شريط العنوان، ثم حاول مجددًا."),
    system: L("The computer is blocking the microphone for this browser. On a Mac: System Settings → Privacy & Security → Microphone, switch on your browser, then reopen it.", "الجهاز يمنع هذا المتصفح من استخدام الميكروفون. على Mac: إعدادات النظام ← الخصوصية والأمن ← الميكروفون، فعّل المتصفح ثم أعد فتحه."),
    nomic: L("No microphone was found. Plug in a headset, or choose a microphone in the computer's sound settings.", "لم يُعثر على ميكروفون. صِل سماعة رأس، أو اختر ميكروفونًا من إعدادات الصوت في الجهاز."),
    busy: L("Another app is using the microphone (Zoom, Teams or FaceTime, for example). Close it, then try again.", "تطبيق آخر يستخدم الميكروفون (مثل Zoom أو Teams أو FaceTime). أغلقه ثم حاول مجددًا."),
    error: L("The microphone didn't respond. Try again in a moment.", "لم يستجب الميكروفون. حاول مجددًا بعد قليل."),
  }[p];
}
