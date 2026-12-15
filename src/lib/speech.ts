import { L } from "./i18n.ts";
import { toast, wait } from "./util.ts";

/* ---------- Text to speech: the device's Arabic voice ---------- */
let arVoice: SpeechSynthesisVoice | null = null;
const hasTTS = "speechSynthesis" in window;

function loadVoices(): void {
  if (!hasTTS) return;
  const vs = speechSynthesis.getVoices();
  arVoice =
    vs.find((v) => /^ar[-_](SA|AE|JO)/i.test(v.lang) && /natural|online|majed|google/i.test(v.name)) ??
    vs.find((v) => /^ar[-_](SA|AE|JO)/i.test(v.lang)) ??
    vs.find((v) => /^ar/i.test(v.lang)) ??
    null;
}
if (hasTTS) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}

export async function ensureVoice(): Promise<boolean> {
  loadVoices();
  for (let i = 0; i < 8 && !arVoice && hasTTS; i++) {
    await wait(100);
    loadVoices();
  }
  return !!arVoice;
}

export function say(text: string, o: { pitch?: number; rate?: number } = {}): Promise<boolean> {
  return new Promise((res) => {
    if (!arVoice) return res(false);
    const u = new SpeechSynthesisUtterance(text);
    u.voice = arVoice;
    u.lang = arVoice.lang;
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

export function stopSpeaking(): void {
  if (hasTTS) speechSynthesis.cancel();
}

export const noVoiceMsg = () =>
  L("No Arabic voice on this device. Try Microsoft Edge, or a Mac or iPad.", "لا يوجد صوت عربي على هذا الجهاز. جرّب Microsoft Edge أو جهاز Mac أو iPad.");

export function speakWord(w: string): void {
  if (!hasTTS) return;
  speechSynthesis.cancel();
  ensureVoice().then((ok) => { if (ok) say(w, { pitch: 1, rate: 0.75 }); else toast(noVoiceMsg()); });
}

/* ---------- Speech recognition: the browser's Arabic recogniser ---------- */
interface SRResult { isFinal: boolean; 0: { transcript: string } }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SR {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  processLocally?: boolean;
  start(): void; stop(): void;
}
interface SRClass {
  new (): SR;
  /** Chrome: whether an on-device model for these languages is installed. */
  available?(o: { langs: string[]; processLocally: boolean }): Promise<string>;
}
const SRCtor: SRClass | undefined =
  (window as unknown as { SpeechRecognition?: SRClass }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: SRClass }).webkitSpeechRecognition;

export type MicProblem = "browser" | "frame" | "denied" | "error";

export function micProblem(): MicProblem | null {
  if (!SRCtor) return "browser";
  try {
    const fp = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
    if (fp && !fp.allowsFeature("microphone")) return "frame";
  } catch { /* ignore */ }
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
  };
  rec.onend = () => {
    if (!active) return;
    // Keep what this run heard, including words it never finalised, and listen again at once.
    committed = (committed + " " + fin + " " + interim).trim();
    fin = ""; interim = "";
    onText(committed, "");
    try { rec.start(); } catch { /* already started */ }
  };
  // Chrome's on-device Arabic model, where installed, answers faster than the server. Never wait long to find out.
  const local: Promise<string> = Ctor.available
    ? Promise.race([Ctor.available({ langs: ["ar-SA"], processLocally: true }).catch(() => ""), wait(250).then(() => "")])
    : Promise.resolve("");
  void local.then((st) => {
    if (!active) return;
    if (st === "available") { try { rec.processLocally = true; } catch { /* unsupported */ } }
    try {
      rec.start();
    } catch {
      active = false;
      onProblem("frame");
    }
  });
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
    error: L("The microphone didn't respond. Try again in a moment.", "لم يستجب الميكروفون. حاول مجددًا بعد قليل."),
  }[p];
}
