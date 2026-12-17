// The child's reading app: a shelf, the reading screen, the celebration with sounds to polish,
// and questions about the story read by the child's reading buddy. Two modes: "student" reads with the microphone and saves to the teacher; "demo" adds a scripted
// demo reader (Hala) and saves nothing.
import {
  align, norm, PUNCT, readOutcome, scoreOps, stripDiacritics, tokenizePassage, tokenizeTranscript,
  type ErrorCategory, type ReadError, type ReadScore, type Token,
} from "../../supabase/functions/_shared/scoring.ts";
import { checkAnswers, evSentence, quizRight, type Tried } from "../../supabase/functions/_shared/quiz.ts";
import { ApiError, listenCheck, studentApi, type ShelfBook, type StudentHome } from "../lib/api.ts";
import { BUDDIES, buddyById, buddyName, halaVoiced, phrasesOf, PRAISE, QUIZ_END, RETRY, type Buddy } from "../lib/buddies.ts";
import { cover, I, PAIRS, SYM } from "../lib/content.ts";
import { ARW, getLang, L } from "../lib/i18n.ts";
import { cloudSupported, listenCloud, prefetchPass, type CloudListener } from "../lib/cloud.ts";
import { earsReady, earsSupported, listenOnDevice, loadEars, preloadEars, primeAudio, type EarsListener } from "../lib/ears.ts";
import { halaClip, playHala, preloadHala, stopHala, unlockHala, unlockHalaOnFirstTap, type HalaClip } from "../lib/hala.ts";
import {
  allRecorded, canSpeakNow, ensureVoice, frameBlocksMic, listen, loadClips, micMessage, micProblem, say, speak, stopSpeaking, unlockSpeech, voiceOf,
  type Listener, type MicProblem,
} from "../lib/speech.ts";
import { $, bidi, esc, reduced, store, toast, wait } from "../lib/util.ts";
import { DEMO_BOOKS, DEMO_KID, type DemoBook } from "./demo-data.ts";
import { buildSimScript, passageSegments, practiceSegments, simSegments, type SimEvent } from "./sim.ts";
import { boostStates, checkedRead, checkCanClear, finalStates, fmtTime, greenOnly, keepGreen, keepMarks, liveStates, wordsHtml, wordTimes, type WordState } from "./words.ts";
import { closeModal, openModal } from "./ui.ts";
import { micErrorDetail } from "../lib/mic.ts";
import { armTake, dropTake, endTake, freeTake, takeFailedWithBrowser, takeOwnStream, takeRecording, type Take } from "../lib/take.ts";

type Screen = "home" | "read" | "result" | "quiz";
type SaveState = "demo" | "saving" | "sent" | "failed";
interface Result {
  score: ReadScore;
  prev: number | null;
  book: ShelfBook;
  save: SaveState;
  transcript: string;
  /** Words heard read right: shown green during the read (see keepGreen), or heard right by the check. */
  green: number[];
  /** The stored read, once saved. */
  readId?: string;
  quiz?: QuizRun;
  /** The child's own recording of this read: undefined while it is being finished, null if there is none. */
  take?: Take | null;
  /** When each word of the story was said (performance.now() ms), where the listener heard it. */
  saidAt?: ([number, number] | null)[];
  /** The recording, decoded, so any word of it can be played on its own. */
  takeBuf?: AudioBuffer | null;
  /** Sending that recording to the teacher. */
  send?: "sending" | "sent" | "failed";
  sentUntil?: string;
  /** The recording was heard whole by the full model, and the score takes it into account. */
  checked?: boolean;
}
/** The questions after a read. Each question gets two tries; only the first counts. */
interface QuizRun {
  i: number;
  tried: Tried[];
  done: boolean;
  /** Answers are sent to the teacher once, the first time through. */
  save: SaveState | "none";
}
interface Session {
  mode: "sim" | "live";
  finalText: string;
  interim: string;
  t0: number;
  tEnd?: number;
  simTime: number;
  timerId?: ReturnType<typeof setInterval>;
  timeouts: ReturnType<typeof setTimeout>[];
  rec: Listener | EarsListener | null;
  /** Misreads seen in the previous read of the phrase still being spoken (see liveStates). */
  memo: Set<string>;
  /** What each word last showed in this read (see keepMarks). */
  shown: WordState[];
  /** Words shown green at any moment of this read (see keepGreen). */
  green: Set<number>;
  /** Which listener hears this read: the cloud (ElevenLabs), the browser's own recogniser, or the on-device model. */
  ear?: Ear;
  /** The reader's voice is on the line right now (cloud listener only). */
  voice?: boolean;
  ending?: boolean;
  closing?: boolean;
  /** Recording the child's voice alongside the browser's recogniser (see take.ts). */
  takeWithBrowser?: boolean;
  /** When each heard word first showed up (performance.now() ms), by its place in the transcript. */
  seen: number[];
  /** The second cloud line, which only shows words sooner, and what it has heard (see boostStates). */
  boost?: CloudListener | null;
  boostText?: string;
  /** The first listener's last colours and the text they came from: `memo` counts reads, so the same read must not be counted twice when only the second listener has moved. */
  lastRead?: { key: string; st: WordState[] | null };
}

interface ReaderState {
  mode: "demo" | "student";
  kid: { name: string; name_ar: string; level: number };
  stats: { streak: number; stars: number };
  className: string;
  shelf: ShelfBook[];
  book: ShelfBook | null;
  tokens: Token[];
  screen: Screen;
  harakat: boolean;
  sound: boolean;
  notice: string | null;
  lastStates: WordState[] | null;
  result: Result | null;
  /** A finished live read whose recording is being checked (see checkRead), before its result shows. */
  checking?: Result | null;
  buddy: Buddy;
  /** Answers from an earlier time through, per read: a second go is practice. */
  sentQuiz: Set<Result>;
  /** The class lets children send a recording of a read to the teacher, kept this many days. */
  recordings?: { days: number };
  onSignOut?: () => void;
}

let R: ReaderState | null = null;
let session: Session | null = null;
let host: HTMLElement | null = null;

/* ---------------- entry points ---------------- */
export function mountDemo(el: HTMLElement): void {
  stopAll();
  host = el;
  R = {
    mode: "demo", kid: DEMO_KID, stats: { streak: 5, stars: 34 }, className: "",
    shelf: DEMO_BOOKS, book: null, tokens: [], screen: "home", harakat: true, sound: true,
    notice: null, lastStates: null, result: null, buddy: savedBuddy(), sentQuiz: new Set(),
  };
  void loadClips();
  loadBook(DEMO_BOOKS[1]);
  render();
}

export function mountStudent(el: HTMLElement, home: StudentHome, onSignOut: () => void): void {
  stopAll();
  host = el;
  R = {
    mode: "student", kid: home.student, stats: home.stats, className: home.class.name,
    shelf: home.shelf, book: null, tokens: [], screen: "home", harakat: true, sound: true,
    notice: null, lastStates: null, result: null, buddy: savedBuddy(), sentQuiz: new Set(), onSignOut,
    recordings: home.class.recordings_on ? { days: home.class.recording_days ?? 30 } : undefined,
  };
  void loadClips();
  if (home.shelf[0]) loadBook(home.shelf[0]);
  render();
}

/** Re-renders after a language change. */
export function rerenderReader(): void {
  if (R && host && document.body.contains(host)) render();
}

export function stopAll(): void {
  stopSession(true);
  stopListen();
  clearResult();
  R = null;
}

/** Starts the scripted demo read straight away (the landing page's "Watch Hala read"). */
export function autoplayDemo(): void {
  if (!R || R.mode !== "demo") return;
  // A freshly opened page may not speak until it is tapped: then Hala waits for the play button.
  if (R.sound && !canSpeakNow()) {
    R.notice = L("Tap ▶ to hear Hala read.", "اضغط ▶ لتسمع هالة تقرأ.");
    setScreen("read");
    return;
  }
  setScreen("read");
  setTimeout(() => runSim(), 500);
}

const BUDDY_KEY = "talaqa_buddy";
const savedBuddy = () => buddyById(store.get(BUDDY_KEY));

/* ---------------- rendering ---------------- */
const GLYPHS = "ط ل ا ق ة ق ر أ ع ب".split(" ");
const kidName = () => (R ? L(R.kid.name, R.kid.name_ar || R.kid.name) : "");

function render(): void {
  if (!R || !host) return;
  const glyphs = GLYPHS.map((g, i) => `<span class="glyph" aria-hidden="true" style="top:${(i * 37) % 90}%;${i % 2 ? "left" : "right"}:${(i * 13) % 30}%;transform:rotate(${(i % 3 - 1) * 12}deg)">${g}</span>`).join("");
  host.innerHTML = R.mode === "demo"
    ? `<div class="stage">${glyphs}<div class="ipad"><div class="scr" id="scr">${screenHtml()}</div></div></div>`
    : `<div class="stage full">${glyphs}<div class="scr solo" id="scr">${screenHtml()}</div></div>`;
  afterScreen();
}

function screenHtml(): string {
  if (!R) return "";
  if (R.screen === "read" && R.book) return readHtml();
  if (R.screen === "result" && R.result) return resultHtml();
  if (R.screen === "quiz" && R.result?.quiz) return quizHtml();
  return homeHtml();
}

function setScreen(s: Screen): void {
  if (!R) return;
  R.screen = s;
  const scr = $("scr");
  if (!scr) return render();
  scr.innerHTML = screenHtml();
  scr.scrollTop = 0;
  afterScreen();
}

function afterScreen(): void {
  if (!R) return;
  if (R.screen === "read") {
    // The reading screen is up: get the listener's pass now, so "Read it myself" starts at once.
    if (!session) prepareListener();
    renderWords(R.lastStates);
    if (session) { const h = $("heardTxt"); if (h) h.textContent = (session.finalText + " " + session.interim).trim(); }
  }
  if (R.screen === "result") celebrate();
}

function homeHtml(): string {
  const r = R!, b = r.book;
  const initial = esc([...stripDiacritics(r.kid.name_ar || r.kid.name)][0] ?? "");
  const shelf = r.shelf.map((p, i) => `<button class="book ${p === b ? "cur" : ""}" data-act="pick" data-i="${i}"><span class="cover">${cover(p.cover)}</span><b lang="ar">${esc(p.title)}</b><span>${p.assigned && !p.done ? `<span class="chip" style="padding:1px 8px;font-size:12px">${L("From your teacher", "من معلّمتك")}</span> ` : ""}${L("Level", "المستوى")} ${p.level} · ${esc(L(p.band_en, p.band_ar))}</span></button>`).join("");
  const words = b ? r.tokens.length : 0, pace = Math.max(20, (b?.benchmark_wcpm ?? 40)), mins = Math.max(1, Math.round(words / pace));
  return `<div class="apptop"><span class="ava" lang="ar">${initial}</span><div class="hello"><b>${L(`Hi, ${esc(r.kid.name)}`, `مرحبًا يا ${esc(r.kid.name_ar || r.kid.name)}`)}</b><span>${L(`Level ${r.kid.level} reader`, `قارئ في المستوى ${r.kid.level}`)}${r.className ? ` · ${esc(r.className)}` : ""}</span></div>
      <div class="pills"><span class="pill">${I.flame}${L(`${r.stats.streak}-day streak`, `${r.stats.streak} أيام متتالية`)}</span><span class="pill">${I.star}${L(`${r.stats.stars} stars`, `${r.stats.stars} نجمة`)}</span>
      ${r.mode === "student" ? `<button class="pill" data-act="signout">${L("Not you? Sign out", "لستَ أنت؟ خروج")}</button>` : ""}</div></div>
    ${b ? `<div class="hero"><span class="cover">${cover(b.cover)}</span><div>
      <div class="lvl">${b.assigned && !b.done ? L("From your teacher", "من معلّمتك") : L("Today's book", "كتاب اليوم")} · ${L("Level", "المستوى")} ${b.level}</div>
      <h3 lang="ar">${esc(b.title)}</h3>
      <div class="meta">${L(`${words} words · about ${mins} minute${mins > 1 ? "s" : ""}`, `${words} كلمة · نحو ${mins} دقيقة`)}</div>
      <button class="go" data-act="open">${I.play.replace(/34/g, "22")} ${L("Read to Talaqa", "اقرأ لـ«طلاقة»")}</button></div></div>`
      : `<div class="notice">${L("Your teacher hasn't added any books yet.", "لم تُضف معلّمتك أي كتب بعد.")}</div>`}
    <div class="shelf-h"><h4>${L("My reading buddy", "رفيقي في القراءة")}</h4><span>${L("Who reads to you and asks the questions", "من يقرأ لك ويسألك الأسئلة")}</span></div>
    <div class="buddies">${BUDDIES.map((x) => `<button class="bud" data-act="buddy" data-id="${x.id}" aria-pressed="${x.id === r.buddy.id}" style="color:${x.col}">${budAva(x)}<div><b>${esc(buddyName(x, getLang() === "ar"))}</b><span>${esc(L(x.roleEn, x.roleAr))}</span></div></button>`).join("")}</div>
    <div class="shelf-h"><h4>${L("My shelf", "رفّي")}</h4><span>${L("Tap a book to switch", "اضغط على كتاب لتغييره")}</span></div>
    <div class="shelf">${shelf}</div>`;
}

function readHtml(): string {
  const r = R!, b = r.book!, act = !!session, demo = r.mode === "demo";
  const checking = !!r.checking;
  const label = checking ? L("Checking your reading…", "نتحقّق من قراءتك…") : act
    ? session!.mode === "live" ? L("Listening…", "أستمع…") : L("Hala is reading…", "هالة تقرأ…")
    : demo ? L("Listen to Hala read", "استمع إلى هالة تقرأ") : L("Start reading", "ابدأ القراءة");
  const sub = checking ? L("Listening to the whole read once more", "نستمع إلى القراءة كلها مرة أخرى") : act
    ? L("Tap when you finish", "اضغط عندما تنتهي")
    : demo ? L("A demo reader, reading every word right", "قارئة تجريبية تقرأ كل كلمة بشكل صحيح") : L("Tap, then read the story aloud", "اضغط، ثم اقرأ القصة بصوت عالٍ");
  const orbAct = act ? "stop" : demo ? "sim" : "mic";
  return `<div class="rtop"><button class="iconbtn back" data-act="home" aria-label="${L("Back", "رجوع")}">${I.back}</button><span class="rtitle" lang="ar">${esc(b.title)}</span>
      <div class="toggles"><button class="tg lf" data-act="listen" ${act ? 'disabled style="opacity:.4"' : ""}>${budAva(r.buddy, true)} ${L(`Listen to ${esc(r.buddy.en)} first`, `استمع إلى ${esc(buddyName(r.buddy, true))} أولًا`)}</button>
      <button class="tg" data-act="harakat" aria-pressed="${r.harakat}">${L("Harakat", "الحركات")}<i></i></button>
      ${demo ? `<button class="tg" data-act="sound" aria-pressed="${r.sound}">${L("Sound", "الصوت")}<i></i></button>` : ""}</div></div>
    <div class="page" id="passage" lang="ar"></div>
    ${r.notice ? `<div class="notice">${esc(r.notice)}</div>` : ""}
    <div class="heard" id="heard"><span class="lbl">${esc(earLabel(session?.ear))}</span><span id="heardTxt">${act ? "" : "…"}</span></div>
    <div class="dock">
      ${demo ? `<button class="go ghost" data-act="mic" ${act || checking ? 'disabled style="opacity:.4"' : ""}>${I.mic} ${L("Read it myself", "سأقرأ بنفسي")}</button>` : ""}
      ${checking
        ? `<span class="orb" id="orb" role="status" aria-label="${esc(label)}"><span class="spin"></span></span>`
        : `<button class="orb ${act ? "live" : ""}" id="orb" data-act="${orbAct}" aria-label="${esc(label)}">${act ? I.stop : demo ? I.play : I.mic.replace(/20/g, "34")}</button>`}
      <div class="side"><b id="orbLbl">${label}</b><span>${sub}</span></div>
      <div class="bars" id="bars" aria-hidden="true">${"<i></i>".repeat(12)}</div>
      <span class="timer" id="timer">${act ? fmtTime(elapsed()) : "0:00"}</span>
    </div>`;
}

function renderWords(states: WordState[] | null): void {
  if (!R) return;
  R.lastStates = states;
  const el = $("passage");
  if (el) el.innerHTML = wordsHtml(R.tokens, states, R.harakat, true);
  showVoice();
}

type Ear = "cloud" | "browser" | "device";
/** Says under the passage which listener hears this read, so a poor result can be traced to it. */
function showEar(my: Session, ear: Ear): void {
  my.ear = ear;
  const el = document.querySelector("#heard .lbl");
  if (el && session === my) el.textContent = earLabel(ear);
}
const earLabel = (ear?: Ear) => {
  const base = L("Talaqa heard", "سمعت «طلاقة»");
  if (ear === "cloud") return `${base} · ElevenLabs`;
  if (ear === "browser") return `${base} · ${L("the browser's listener, less accurate", "مستمع المتصفح، أقل دقة")}`;
  if (ear === "device") return `${base} · ${L("the on-device listener, less accurate", "المستمع على الجهاز، أقل دقة")}`;
  return base;
};

/** While the reader's voice is heard, light the word after the last one heard: the word being read now. */
function showVoice(): void {
  const ws = document.querySelectorAll("#passage .w");
  ws.forEach((e) => e.classList.remove("next"));
  if (!session?.voice) return;
  let last = -1;
  ws.forEach((e, k) => { if (e.classList.contains("cur")) last = k; });
  ws[last + 1]?.classList.add("next");
}

function loadBook(p: ShelfBook): void {
  if (!R) return;
  if (session) stopSession(true);
  R.book = p;
  R.tokens = tokenizePassage(p.body);
  R.lastStates = null;
  R.result = null;
  R.notice = null;
  findHala(p, R.tokens);
}

/* ---------------- Hala's recorded voice (lib/hala.ts), when this book has one ---------------- */
// Looked up when the book opens, so a tap can start the audio at once, inside the tap: Safari blocks
// sound that starts after the page has waited for something.
interface HalaBook {
  book: ShelfBook;
  evts: SimEvent[];
  passage: Promise<HalaClip | null>;
  sim: Promise<HalaClip | null>;
  ready: { passage?: HalaClip | null; sim?: HalaClip | null };
}
let hala: HalaBook | null = null;
let practice: HalaClip | null = null;
let practiceAsked = false;
function findHala(book: ShelfBook, tokens: Token[]): void {
  preloadHala();
  unlockHalaOnFirstTap();
  if (!practiceAsked) { practiceAsked = true; void halaClip(practiceSegments()).then((c) => (practice = c)); }
  const sim = (book as DemoBook).sim;
  const evts = sim ? buildSimScript(book as DemoBook, tokens).evts : [];
  const passage = halaClip(passageSegments(tokens));
  // A read without slips is the story itself, word for word: Hala's recording of the story is her read.
  const h: HalaBook = { book, evts, passage, sim: sim && !Object.keys(sim).length ? passage : halaClip(simSegments(evts)), ready: {} };
  void h.passage.then((c) => (h.ready.passage = c));
  void h.sim.then((c) => (h.ready.sim = c));
  hala = h;
}
/** The open book's recording: at once when it is already known, so the tap that asked can start it. */
function halaFor(kind: "passage" | "sim"): HalaClip | null | Promise<HalaClip | null> {
  if (!R?.book || hala?.book !== R.book) return null;
  return hala.ready[kind] !== undefined ? hala.ready[kind]! : hala[kind];
}
const blockedMsg = () => L("Tap ▶ to hear Hala read.", "اضغط ▶ لتسمع هالة تقرأ.");

/**
 * Says one word in the buddy's voice. For Salma and Ms Huda that is Hala: from the story's recording,
 * the misreads in her demo read, or the practice words. Other buddies, and words Hala never
 * recorded, use the buddy's own voice.
 */
function sayWord(w: string): void {
  if (!R) return;
  const n = norm(w);
  const here = halaVoiced(R.buddy) && hala?.book === R.book ? hala : null;
  const prac = halaVoiced(R.buddy) ? practice : null;
  const spots: [HalaClip | null | undefined, number][] = [
    [prac, prac ? practiceSegments().findIndex((s) => s.replace(PUNCT, "") === w) : -1],
    [here?.ready.passage, here?.ready.passage ? R.tokens.findIndex((t) => t.n === n) : -1],
    [here?.ready.sim, here?.ready.sim ? here.evts.findIndex((e) => norm(e.w) === n || norm(e.s) === n) : -1],
    [prac, prac ? practiceSegments().findIndex((s) => norm(s) === n) : -1],
  ];
  const hit = spots.find(([c, k]) => c && k >= 0);
  if (!hit) { void speak(w, R.buddy); return; }
  const [c, k] = hit as [HalaClip, number];
  stopSpeaking();
  const [a, b] = c.times[k];
  const p = playHala(c, { from: Math.max(0, a - 0.03), to: b + 0.06 });
  void p.done.then(() => { if (p.failed()) toast(L("Tap the word again to hear it.", "اضغط الكلمة مرة أخرى لتسمعها.")); });
}

/* ---------------- listen first: a model reading, phrase by phrase ---------------- */
let listenRun = 0, listening = false, stopHalaListen: (() => void) | null = null;
function stopListen(): void {
  if (!listening) return;
  listenRun++;
  listening = false;
  stopHalaListen?.();
  stopHalaListen = null;
  stopSpeaking();
  document.querySelectorAll("#passage .w.cur").forEach((e) => e.classList.remove("cur"));
  document.querySelector(".tg.lf")?.classList.remove("on");
}
async function listenFirst(): Promise<void> {
  if (session || !R) return;
  if (listening) return stopListen();
  const run = ++listenRun;
  listening = true;
  document.querySelector(".tg.lf")?.classList.add("on");
  const ph = phrasesOf(R.tokens), b = R.buddy;
  const texts = ph.map((p) => p.map((k) => R!.tokens[k].disp).join(" "));
  // The buddy's own recordings first, but only when the whole story has them, so the voice doesn't
  // change halfway. Else Hala's recording, for Salma or Ms Huda (Hala is a young woman's voice). It is looked up
  // without waiting when already known, so the tap that asked can start it (Safari needs that).
  const deviceOnly = !allRecorded(texts, b);
  const found = R.sound && deviceOnly && halaVoiced(b) ? halaFor("passage") : null;
  const clip = found instanceof Promise ? await found : found;
  if (clip && run === listenRun) {
    // Hala reads the whole story; the word she is saying lights up.
    const words = () => document.querySelectorAll("#passage .w");
    let cur = -1;
    const p = playHala(clip, {
      onTime: (t) => {
        let k = cur;
        while (k + 1 < clip.times.length && clip.times[k + 1][0] <= t + 0.05) k++;
        if (k !== cur) { cur = k; words().forEach((e, i) => e.classList.toggle("cur", i === k)); }
      },
    });
    stopHalaListen = p.stop;
    await p.done;
    // A story Hala recorded is only ever read in her voice: if the browser blocked it, ask for a tap.
    if (p.failed() && run === listenRun) toast(L("Tap “Listen first” again to hear Hala.", "اضغط «استمع أولًا» مرة أخرى لتسمع هالة."));
    if (run === listenRun) stopListen();
    return;
  }
  const mark = (i: number) => document.querySelectorAll("#passage .w").forEach((e, k) => e.classList.toggle("cur", !!ph[i] && ph[i].includes(k)));
  stopSpeaking();
  for (let i = 0; i < ph.length && run === listenRun && R; i++) {
    mark(i);
    if (!(await speak(texts[i], b, deviceOnly))) break;
  }
  if (run === listenRun) stopListen();
}

/* ---------------- reading session ---------------- */
let barsTimer: ReturnType<typeof setInterval> | undefined;
function animateBars(on: boolean): void {
  clearInterval(barsTimer);
  const set = () => { const b = $("bars"); if (b) [...b.children].forEach((i) => ((i as HTMLElement).style.height = on ? 18 + Math.random() * 82 + "%" : "18%")); };
  set();
  if (on && !reduced) barsTimer = setInterval(set, 110);
}

function startSession(mode: Session["mode"]): void {
  stopSession(true);
  stopListen();
  session = { mode, finalText: "", interim: "", t0: performance.now(), simTime: 0, timeouts: [], rec: null, memo: new Set(), shown: [], green: new Set(), seen: [] };
  clearResult();
  if (mode === "live") armTake();
  setScreen("read");
  renderWords(R!.tokens.map(() => ({ cls: "" })));
  session.timerId = setInterval(() => { const t = $("timer"); if (t) t.textContent = fmtTime(elapsed()); }, 200);
  animateBars(true);
}

function elapsed(): number {
  if (!session) return 0;
  return session.mode === "sim" ? session.simTime : ((session.tEnd ?? performance.now()) - session.t0) / 1000;
}

function onTranscript(): void {
  if (!session || !R) return;
  const text = (session.finalText + " " + session.interim).trim();
  const h = $("heardTxt");
  if (h) h.textContent = text;
  const hyp = tokenizeTranscript(text);
  // The microphone's unsettled words are still changing; the demo reader's words are already whole.
  const tent = session.mode === "live" && session.interim ? tokenizeTranscript(session.finalText).length : Infinity;
  const key = text + "\u0000" + tent;
  if (session.lastRead?.key !== key) session.lastRead = { key, st: hyp.length ? liveStates(R.tokens, align(R.tokens, hyp), tent, session.memo) : null };
  let st = session.lastRead.st;
  if (session.boostText) st = boostStates(st ?? R.tokens.map(() => ({ cls: "" })), align(R.tokens, tokenizeTranscript(session.boostText)));
  if (!st) return;
  st = keepGreen(session.green, st);
  // Only the cloud listener hears well enough to mark a word red while the child reads.
  if (session.mode === "live" && session.ear !== "cloud") st = greenOnly(st);
  renderWords(keepMarks(session.shown, st));
}

function stopSession(silent: boolean): void {
  if (!session) return;
  const s = session;
  clearInterval(s.timerId);
  s.timeouts.forEach(clearTimeout);
  s.rec?.stop();
  s.boost?.stop();
  stopSpeaking();
  const secs = Math.max(1, elapsed()), text = (s.finalText + " " + s.interim).trim();
  session = null;
  animateBars(false);
  if (silent || !R || !R.book) { dropTake(); return; }
  const score = scoreOps(R.tokens, align(R.tokens, tokenizeTranscript(text)), secs, s.green);
  if (!score.reached) {
    dropTake();
    // Nothing heard while a recording shared the microphone with the browser's recogniser: don't record with it again here.
    if (s.takeWithBrowser) takeFailedWithBrowser();
    R.notice = L("No speech matched the story. Check the microphone, then try again.", "لم يُطابَق أي كلام مع القصة. تحقّق من الميكروفون ثم حاول مجددًا.");
    setScreen("read");
    return;
  }
  const res: Result = { score, prev: null, book: R.book, save: R.mode === "demo" ? "demo" : "saving", transcript: text, green: [...s.green] };
  if (R.mode === "demo") res.prev = 42;
  if (s.mode !== "live") {
    res.take = null;
    return showResult(res);
  }
  res.saidAt = saidAt(s, R.tokens, text);
  // The live listeners hear a few words at a time and sometimes mishear. Before the result shows, the
  // recording of the read is heard whole by the full model, and a word it heard right is not marked wrong.
  R.checking = res;
  setScreen("read");
  void endTake().then(async (t) => {
    if (R?.checking !== res) return freeTake(t);
    res.take = t;
    if (t) {
      try {
        const heard = await Promise.race([
          listenCheck(R.mode === "student", t.blob, t.ext),
          new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), CHECK_MS)),
        ]);
        if (R?.checking !== res) return freeTake(t);
        const c = checkedRead(R.tokens, heard.words, t.at);
        const ops = align(R.tokens, tokenizeTranscript(text));
        const right = new Set([...s.green, ...checkCanClear(ops, c.right, s.ear === "cloud")]);
        res.score = scoreOps(R.tokens, ops, secs, right);
        res.green = [...right];
        res.saidAt = res.saidAt!.map((w, k) => c.said[k] ?? w);
        res.checked = true;
      } catch (e) {
        console.warn("[talaqa] the read couldn't be checked:", e);
      }
      if (R?.checking !== res) return freeTake(t);
      void decodeTake(t).then((b) => { if (R?.result === res) { res.takeBuf = b; updateTake(); } });
    }
    showResult(res);
  });
}

// How long the check may take before the result shows without it. It takes about a second.
const CHECK_MS = 8000;

function showResult(res: Result): void {
  if (!R) return;
  R.checking = null;
  R.result = res;
  setScreen("result");
  if (R.mode === "student") void saveRead(res);
}

/** Leaves the last result: its recording is thrown away. */
function clearResult(): void {
  if (!R) return;
  if (R.checking) { freeTake(R.checking.take); R.checking = null; }
  stopHearMe();
  freeTake(R.result?.take);
  R.result = null;
}

async function saveRead(res: Result): Promise<void> {
  res.save = "saving";
  if (res.quiz?.done && res.quiz.save === "failed") res.quiz.save = "saving";
  updateSaveStatus();
  try {
    const out = await studentApi.submit(res.book.id, res.transcript, res.score.seconds, res.green);
    res.score = out.read;
    res.readId = out.read.id;
    res.prev = out.prev_wcpm;
    res.save = "sent";
    // Answered the questions while the read was still being sent.
    if (res.quiz?.done && res.quiz.save === "saving") void saveAnswers(res);
    if (R) {
      R.stats.stars += starsOf(res);
      const b = R.shelf.find((x) => x.id === res.book.id);
      if (b) b.done = true;
    }
    // Refresh whichever screen of this read the child is on.
    if (R?.result === res && R.screen === "result") setScreen("result");
    else if (R?.result === res && R.screen === "quiz") quizRedraw();
  } catch (e) {
    res.save = "failed";
    // Answers wait for the read: both are sent again from either retry button.
    if (res.quiz?.done && res.quiz.save === "saving") res.quiz.save = "failed";
    if (e instanceof ApiError && e.status === 401) toast(L("Please sign in again.", "يرجى تسجيل الدخول مجددًا."));
    updateSaveStatus();
    if (R?.result === res && R.screen === "quiz") quizRedraw();
  }
}

function updateSaveStatus(): void {
  const el = $("saveStatus");
  if (el && R?.result) el.outerHTML = saveStatusHtml(R.result);
}

/* ---------------- demo reader (scripted) ---------------- */
async function runSim(): Promise<void> {
  if (!R || !R.book) return;
  const book = R.book as DemoBook;
  if (!book.sim) return;
  R.notice = null;
  const found = R.sound ? halaFor("sim") : null;
  const clip = found instanceof Promise ? await found : found;
  if (!R) return;
  const voiced = !!clip || (R.sound && "speechSynthesis" in window && (await ensureVoice()));
  if (R.sound && !voiced) R.notice = L("This device has no Arabic voice, so the demo reader is silent. Open the page in Microsoft Edge, or on a Mac or iPad, to hear her.", "لا يوجد صوت عربي على هذا الجهاز، لذلك تقرأ القارئة التجريبية بصمت. افتح الصفحة في Microsoft Edge أو على جهاز Mac أو iPad لتسمعها.");
  startSession("sim");
  const my = session!, { evts, end } = buildSimScript(book, R.tokens);
  const show = (k: number) => {
    const words = evts.slice(0, k + 1).map((x) => x.w);
    my.finalText = words.slice(0, -1).join(" ");
    my.interim = words[words.length - 1];
    my.simTime = evts[k].t;
    onTranscript();
  };
  let from = 0;
  if (clip) {
    // Hala's recording of this read: each word appears as she says it.
    let k = -1;
    const p = playHala(clip, { onTime: (t) => { while (k + 1 < evts.length && clip.times[k + 1][0] <= t + 0.05) show(++k); } });
    await p.done;
    if (session !== my) return;
    if (p.failed()) {
      // The browser blocked the sound. Never switch to another voice halfway: ask for a tap instead.
      stopSession(true);
      if (R) { R.notice = blockedMsg(); setScreen("read"); }
      return;
    }
    // Stopped part-way because the sound was switched off: the rest of the read carries on silently.
    from = k + 1;
  }
  if (from >= evts.length) {
    // Hala read it all.
  } else if (!clip && voiced && R?.sound) {
    stopSpeaking();
    for (let k = from; k < evts.length; k++) {
      if (session !== my) return;
      show(k);
      await say(evts[k].s, voiceOf("reader"));
      if (session !== my) return;
      await wait(k + 1 < evts.length ? Math.min(950, Math.max(40, (evts[k + 1].t - evts[k].t - 0.6) * 420)) : 0);
    }
  } else {
    const SPEED = 1.6, startWall = performance.now(), t0 = from ? evts[from].t - 0.6 : 0;
    clearInterval(my.timerId);
    my.timerId = setInterval(() => { if (session !== my) return; my.simTime = Math.min(end, t0 + ((performance.now() - startWall) / 1000) * SPEED); const t = $("timer"); if (t) t.textContent = fmtTime(my.simTime); }, 120);
    await new Promise<void>((res) => {
      evts.forEach((e, k) => { if (k >= from) my.timeouts.push(setTimeout(() => { if (session === my) show(k); }, ((e.t - t0) / SPEED) * 1000)); });
      my.timeouts.push(setTimeout(res, ((end - t0) / SPEED) * 1000 + 50));
    });
  }
  if (session !== my) return;
  my.simTime = end;
  my.finalText = evts.map((x) => x.w).join(" ");
  my.interim = "";
  stopSession(false);
}

/* ---------------- live microphone ---------------- */
// Talaqa listens through the cloud (lib/cloud.ts, ElevenLabs realtime speech-to-text): words come
// back as fast as they are spoken. Where that isn't set up or fails, it uses the browser's recogniser
// (Chrome, Edge, Safari), which is also quick. Only a browser without one (Firefox) uses Talaqa's
// on-device model (lib/ears.ts): a 31 MB download, slower and less accurate.
let earsWaiting = false;

function runLive(): void {
  if (!R || earsWaiting) return;
  if (frameBlocksMic()) return showMicProblem("frame");
  if (cloudSupported() || earsSupported()) primeAudio(); // inside the tap, for Safari
  if (cloudSupported()) return void runCloud();
  runFallback();
}

/** The listener to use when the cloud one isn't available. */
function runFallback(): void {
  if (!micProblem()) return runBrowserLive();
  if (earsSupported()) return void runEars();
  runBrowserLive(); // says why the microphone can't be used
}

/** Gets ready for the next read: a pass for the cloud listener, or the on-device model where nothing else can listen. */
function prepareListener(): void {
  if (!R) return;
  const ears = () => { if (!cloudSupported() && micProblem()) preloadEars(); };
  if (!cloudSupported()) return ears();
  void prefetchPass(R.mode === "student").then(ears);
}

async function runCloud(tries = 0): Promise<void> {
  if (!R) return;
  R.notice = null;
  startSession("live");
  const my = session!;
  showEar(my, "cloud");
  const asStudent = R.mode === "student";
  const rec = await listenCloud(
    asStudent,
    (committed, interim) => onHeard(my, committed, interim),
    (p) => {
      if (session !== my) return;
      stopSession(true);
      setScreen("read");
      // The microphone failed in a way the browser didn't explain: its own recogniser opens the
      // microphone differently and often still works, so try that before giving up.
      if (p === "error" && !micProblem()) return runBrowserLive();
      showMicProblem(p);
    },
    (why) => {
      // Not set up on this backend, or the service failed: carry on with another listener.
      if (session !== my) return;
      const heard = !!(my.finalText || my.interim);
      stopSession(true);
      setScreen("read");
      // Failed before a word was heard (a busy service turns a line away: "rate_limited"): try once more,
      // after a moment, before using a listener that hears Arabic worse.
      if (why === "unavailable" && !heard && tries < 1) {
        const r = R;
        return void setTimeout(() => { if (R === r && R?.screen === "read" && !session && !R.result && !R.checking) void runCloud(tries + 1); }, 1200);
      }
      if (why === "unavailable") toast(L("The fast listener isn't reachable right now, so another listener is used. Start reading again.", "المستمع السريع غير متاح الآن، لذلك يُستخدم مستمع آخر. ابدأ القراءة من جديد."));
      runFallback();
    },
    (speaking) => { if (session === my) { my.voice = speaking; showVoice(); } },
  );
  if (session !== my) { rec.stop(); return; }
  my.rec = rec;
  my.t0 = performance.now(); // the clock starts once the microphone is open
  void startBooster(my, rec, asStudent).finally(() => void prefetchPass(asStudent)); // then the next read's passes
}

/** A second line on the read, to show words sooner (CloudOptions.booster). If it fails, the read goes on without it. */
async function startBooster(my: Session, main: CloudListener, asStudent: boolean): Promise<void> {
  const b = await listenCloud(
    asStudent,
    (committed, interim) => { if (session === my && !my.closing) { my.boostText = (committed + " " + interim).trim(); onTranscript(); } },
    () => {},
    () => { if (session === my) my.boost = null; },
    undefined,
    { booster: true, source: (f) => main.tap(f) },
  );
  if (session !== my || my.closing) return b.stop();
  my.boost = b;
}

function onHeard(my: Session, committed: string, interim: string): void {
  if (session !== my || !R) return;
  my.finalText = committed;
  my.interim = interim;
  // When each word showed up: how long ago it was said, for playing it back on the result page.
  const n = tokenizeTranscript(committed + " " + interim).length, now = performance.now();
  for (let i = my.seen.length; i < n; i++) my.seen[i] = now;
  onTranscript();
  // Last word reached and read right: finish now rather than wait for the recogniser to settle.
  const ops = align(R.tokens, tokenizeTranscript(committed + " " + interim));
  const last = [...ops].reverse().find((o) => o.type === "ok" || o.type === "sub");
  if (!my.ending && last && "k" in last && last.k === R.tokens.length - 1 && (last.type === "ok" || !interim)) {
    my.ending = true;
    setTimeout(() => { if (session === my) void finishLive(); }, 350);
  }
}

function earsNotice(pct: number): void {
  if (!R || !earsWaiting) return;
  R.notice = L(`Getting Talaqa's ears ready… ${Math.round(pct * 100)}%`, `نجهّز آذان «طلاقة»… ${Math.round(pct * 100)}٪`);
  const n = document.querySelector("#scr .notice");
  if (n) n.textContent = R.notice;
  else if (R.screen === "read") setScreen("read");
}

async function runEars(): Promise<void> {
  if (!R) return;
  if (!earsReady()) {
    earsWaiting = true;
    earsNotice(0);
    try {
      await loadEars(earsNotice);
    } catch {
      earsWaiting = false;
      if (!R) return;
      R.notice = null;
      setScreen("read");
      toast(L("Talaqa's own listener couldn't load, so the browser's is used instead.", "تعذّر تحميل مستمع «طلاقة»، لذلك يُستخدم مستمع المتصفح بدلًا منه."));
      return runBrowserLive();
    }
    earsWaiting = false;
    if (!R || R.screen !== "read" || session) return;
  }
  R.notice = null;
  startSession("live");
  const my = session!;
  showEar(my, "device");
  const rec = await listenOnDevice(
    (committed, interim) => onHeard(my, committed, interim),
    (p) => { if (session === my) { stopSession(true); setScreen("read"); showMicProblem(p); } },
    () => {
      // The model can't run on this device: carry on with the browser's recogniser.
      if (session !== my) return;
      stopSession(true);
      setScreen("read");
      toast(L("Talaqa's own listener can't run on this device, so the browser's is used instead.", "لا يعمل مستمع «طلاقة» على هذا الجهاز، لذلك يُستخدم مستمع المتصفح بدلًا منه."));
      runBrowserLive();
    },
  );
  if (session !== my) { rec.stop(); return; }
  my.rec = rec;
  my.t0 = performance.now(); // the clock starts once the microphone is open
}

/** Stop pressed, or the last word read: stop listening, let the last phrase finish, then score. */
async function finishLive(): Promise<void> {
  const my = session;
  if (!my || my.closing) return;
  if (my.mode !== "live" || !my.rec || !("finish" in my.rec)) return stopSession(false);
  my.closing = true;
  my.boost?.stop();
  my.tEnd = performance.now();
  await my.rec.finish();
  if (session === my) stopSession(false);
}

function runBrowserLive(): void {
  if (!R) return;
  const problem = micProblem();
  if (problem) return showMicProblem(problem);
  R.notice = null;
  startSession("live");
  const my = session!;
  showEar(my, "browser");
  my.rec = listen(
    (committed, interim) => onHeard(my, committed, interim),
    (p) => {
      if (session !== my) return;
      stopSession(true);
      setScreen("read");
      // The recogniser lost the microphone to the recording: carry on without recording.
      if (my.takeWithBrowser && (p === "nomic" || p === "busy")) { takeFailedWithBrowser(); return runBrowserLive(); }
      showMicProblem(p);
    },
  );
  void takeOwnStream().then(() => { if (session === my) my.takeWithBrowser = takeRecording(); else dropTake(); });
}

function showMicProblem(p: MicProblem): void {
  openModal(() => `<div class="bar"><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
    <h1>${L("Read it yourself", "اقرأ بنفسك")}</h1><p>${micMessage(p)}</p>
    <ol><li>${L("Use Chrome or Edge on a laptop or Android tablet, or Safari on a Mac or iPad.", "استخدم Chrome أو Edge على حاسوب أو جهاز Android، أو Safari على Mac أو iPad.")}</li>
    <li>${L("Allow the microphone when the browser asks.", "اسمح باستخدام الميكروفون عندما يطلب المتصفح ذلك.")}</li>
    <li>${L("A headset with a microphone works best in a busy classroom.", "سماعة رأس بميكروفون هي الأفضل في صف مزدحم.")}</li></ol>
    ${p === "error" && micErrorDetail() ? `<p class="meta" dir="ltr">${esc(micErrorDetail())}</p>` : ""}
    ${R?.mode === "demo" ? `<p class="meta">${L('Until then, "Listen to Hala read" shows the whole experience.', "حتى ذلك الحين، يعرض زر «استمع إلى هالة تقرأ» التجربة كاملة.")}</p>` : ""}`);
}

/* ---------------- result ---------------- */
const bidiIf = (s: string) => (getLang() === "ar" ? esc(s) : bidi(esc(s)));
const outcomeOf = (res: Result) => readOutcome(res.score.accuracy, res.score.wcpm, res.book.benchmark_wcpm);
const starsOf = (res: Result) => ({ good: 3, warn: 2, crit: 1 })[outcomeOf(res)];

function kidCard(e: ReadError, res: Result): string {
  const k: ErrorCategory = e.cat;
  const pair = PAIRS[(e.a ?? "") + (e.b ?? "")] ?? PAIRS[(e.b ?? "") + (e.a ?? "")];
  const right = pair ? pair[0] : e.ref, wrong = pair ? pair[1] : e.said ?? "";
  const T: Record<ErrorCategory, [string, string]> = {
    dialect: [L("Say it the Fusha way", "انطقها بالفصحى"), L(`In stories we say ${e.a}, not ${e.b}.`, `في القصص نقول ${e.a} وليس ${e.b}.`)],
    emphatic: [L("Heavy or light letter?", "حرف ثقيل أم خفيف؟"), L(`${e.a} and ${e.b} sound close. Listen to both.`, `${e.a} و${e.b} متقاربان. استمع إلى الاثنين.`)],
    dots: [L("Look at the dots", "انتبه إلى النقاط"), L("Count the dots before you say the letter.", "عُدّ النقاط قبل أن تنطق الحرف.")],
    longvowel: [L("Stretch the long sound", "مُدّ الصوت الطويل"), L("ا و ي make the sound longer.", "ا و ي تجعل الصوت أطول.")],
    ending: [L("Read to the very end", "اقرأ حتى آخر الكلمة"), L("The last letter matters too.", "الحرف الأخير مهمّ أيضًا.")],
    guess: [L("Read the whole word", "اقرأ الكلمة كلها"), L("Go slowly, one part at a time.", "ببطء، جزءًا بعد جزء.")],
    omission: [L("Don't skip a word", "لا تتجاوز أي كلمة"), L("Run your finger under each word.", "مرّر إصبعك تحت كل كلمة.")],
    other: [L("Tricky word", "كلمة صعبة"), L("Listen, then try again.", "استمع ثم حاول مجددًا.")],
  };
  const sym = e.a ?? SYM[k] ?? "؟";
  return `<div class="pair"><span class="lt" lang="ar">${esc(sym)}</span><div class="what"><b>${T[k][0]}</b><span>${bidiIf(T[k][1])}</span></div>
    <div class="say2">${right ? `<button class="right" data-act="sayw" data-w="${esc(right)}" lang="ar">${I.speaker}${esc(right)}</button>` : ""}${wrong && k !== "omission" ? `<button data-act="sayw" data-w="${esc(wrong)}" lang="ar">${I.speaker}${esc(wrong)}</button>` : ""}${k !== "omission" && spanOf(res, e.k) ? `<button class="you" data-act="cmpme" data-k="${e.k}">${I.mic}${L("You", "أنت")}</button>` : ""}</div></div>`;
}

/** Up to three slips to practise, one of each kind. */
function cardsHtml(res: Result): string {
  const seen = new Set<string>();
  return res.score.errors.filter((e) => { const k = e.cat + (e.a ?? ""); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3).map((e) => kidCard(e, res)).join("");
}

function saveStatusHtml(res: Result): string {
  const pill = (bg: string, fg: string, html: string) => `<span class="pill sent" id="saveStatus" style="background:${bg};color:${fg}">${html}</span>`;
  if (res.save === "demo") return pill("var(--honey-soft)", "#6B4C00", L("Demo read · not saved", "قراءة تجريبية · لم تُحفظ"));
  if (res.save === "saving") return pill("var(--paper)", "var(--ink-2)", `<span class="spin" style="border-color:var(--ink-3);border-right-color:transparent"></span> ${L("Sending to your teacher…", "جارٍ الإرسال إلى معلّمتك…")}`);
  if (res.save === "sent") return pill("var(--mint-soft)", "#0B6E48", `${I.check} ${L("Sent to your teacher", "أُرسلت إلى معلّمتك")}`);
  return `<button class="pill sent" id="saveStatus" data-act="retrySave" style="background:var(--rose-soft);color:#A3172B">${L("Not sent. Tap to try again", "لم تُرسل. اضغط للمحاولة مجددًا")}</button>`;
}

function resultHtml(): string {
  const res = R!.result!, s = res.score, out = outcomeOf(res), wpm = Math.round(s.wcpm), stars = starsOf(res);
  const name = kidName();
  const title = { good: L(`Level up! Amazing reading, ${name}.`, `قراءة رائعة يا ${name}!`), warn: L(`Great reading, ${name}!`, `قراءة رائعة يا ${name}!`), crit: L("Nice effort! Let's practise together.", "محاولة جميلة! لنتدرّب معًا.") }[out];
  const frac = Math.min(1, s.wcpm / res.book.benchmark_wcpm), C = 2 * Math.PI * 78;
  const cards = cardsHtml(res);
  const delta = res.prev != null ? wpm - Math.round(res.prev) : null;
  return `<div class="confetti" id="confetti" aria-hidden="true"></div>
  <div class="rtop"><button class="iconbtn back" data-act="home" aria-label="${L("Back", "رجوع")}">${I.back}</button><span class="rtitle" lang="ar">${esc(res.book.title)}</span>
    <div class="toggles">${saveStatusHtml(res)}</div></div>
  <div class="res">
    <div class="win">
      <div class="ringwrap"><svg viewBox="0 0 180 180"><circle cx="90" cy="90" r="78" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="14"/>
        <circle class="ringarc" id="ringarc" cx="90" cy="90" r="78" fill="none" stroke="#FF7F1E" stroke-width="14" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-to="${C * (1 - frac)}"/></svg>
        <div class="num"><b id="wpmNum">0</b><span>${L("words a minute", "كلمة في الدقيقة")}</span></div></div>
      <div class="stars">${[0, 1, 2].map((i) => `<span data-star="${i < stars ? 1 : 0}">${I.bigstar}</span>`).join("")}</div>
      <h3>${esc(title)}</h3>
      <p>${L(`You read ${s.correct} of ${s.reached} words right.`, `قرأتَ ${s.correct} من ${s.reached} كلمة بشكل صحيح.`)}</p>
      <div class="stat2"><div><b>${Math.round(s.accuracy * 100)}%</b><span>${L("accuracy", "الدقة")}</span></div>
        <div><b>${delta != null ? (delta >= 0 ? "+" : "") + delta : "–"}</b><span>${L("words a minute vs last time", "كلمة في الدقيقة مقارنة بالمرة السابقة")}</span></div></div>
    </div>
    <div class="polish">
      <div id="take">${takeHtml(res)}</div>
      ${quizInvite(res)}
      <h4>${cards ? L("Sounds to polish", "أصوات لنُتقنها") : L("A perfect read!", "قراءة مثالية!")}</h4>
      <p>${cards ? L("Tap to hear each one. The green one is how the story says it.", "اضغط لتسمع كل واحدة. الخضراء هي كما في القصة.") : L("Not a single slip. Ready for the next book.", "ولا خطأ واحد. أنت جاهز للكتاب التالي.")}</p>
      <div id="cards">${cards}</div>
      <div class="resbtns"><button class="go" data-act="${R!.mode === "demo" ? "sim" : "again"}">${L("Read again", "اقرأ مجددًا")}</button>
        ${R!.mode === "demo"
          ? `<a class="go ghost" href="#/signup">${L("Set up your own class", "أنشئ صفّك")} ${ARW()}</a>`
          : `<button class="go ghost" data-act="home">${L("Choose another book", "اختر كتابًا آخر")}</button>`}</div>
    </div>
  </div>`;
}

function celebrate(): void {
  const arc = $("ringarc"), num = $("wpmNum");
  if (!arc || !num || !R?.result) return;
  const target = Math.round(R.result.score.wcpm);
  setTimeout(() => (arc.style.strokeDashoffset = arc.dataset.to ?? "0"), 80);
  if (reduced) num.textContent = String(target);
  else {
    const t0 = performance.now();
    const tick = (now: number) => { const p = Math.min(1, (now - t0) / 1300); num.textContent = String(Math.round(target * (1 - Math.pow(1 - p, 3)))); if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  document.querySelectorAll<HTMLElement>("[data-star]").forEach((s, i) => setTimeout(() => { if (s.dataset.star === "1") s.querySelector("svg")?.classList.add("on"); }, 500 + i * 260));
  if (reduced || outcomeOf(R.result) === "crit") return;
  const c = $("confetti"), glyph = "طلاقةقرأعبتسم", cols = ["#FF7F1E", "#FFC93C", "#2E7CF6", "#14A06B", "#E5384F", "#6A5CFF"];
  if (!c) return;
  c.innerHTML = Array.from({ length: 34 }, (_, i) => `<span style="left:${(i * 29) % 100}%;color:${cols[i % cols.length]};animation-duration:${2.2 + (i % 7) * 0.35}s;animation-delay:${(i % 9) * 0.12}s;font-size:${18 + (i % 4) * 7}px">${glyph[i % glyph.length]}</span>`).join("");
  setTimeout(() => { if (c) c.innerHTML = ""; }, 6000);
}

/* ---------------- questions: did the child understand the story? ---------------- */
const AB = ["أ", "ب", "ج", "د"];
const hk = (t: string) => (R?.harakat ? t : stripDiacritics(t));
const budAva = (b: Buddy, sm = false) =>
  `<span class="bava${sm ? " sm" : ""}" style="background:${b.col}" lang="ar" aria-hidden="true">${esc([...buddyName(b, true).replace("المعلمة ", "")][0] ?? "")}</span>`;
const solved = (a: number, t: Tried) => t.includes(a) || t.length >= 2;
const firstRight = (res: Result) => (res.quiz ? quizRight(res.book.quiz, res.quiz.tried) : 0);
/** Speaks in the buddy's voice when sound is on (the demo has a Sound switch). */
const buddySays = (text: string) => { if (R?.sound) void speak(text, R.buddy); };

/* ---------------- the child's own recording ---------------- */
/** When each word of the story was said, from the listener's word times or when each word showed up. */
function saidAt(s: Session, tokens: Token[], text: string): ([number, number] | null)[] {
  const hyp = tokenizeTranscript(text);
  const timed = s.rec && "words" in s.rec ? (s.rec as { words(): { w: string; s: number; e: number }[] }).words() : null;
  const times = wordTimes(hyp.length, timed, s.seen);
  const out: ([number, number] | null)[] = tokens.map(() => null);
  for (const o of align(tokens, hyp)) {
    if (o.type !== "ok" && o.type !== "sub") continue;
    const a = times[o.h0 ?? o.hi], b = times[o.hi];
    if (a && b) out[o.k] = [a[0], b[1]];
  }
  return out;
}

/** Decodes the recording, so a single word can be played from it. Null where the device can't. */
async function decodeTake(t: Take): Promise<AudioBuffer | null> {
  try { return await primeAudio().decodeAudioData(await t.blob.arrayBuffer()); } catch { return null; }
}

/** Where word k is in the recording, in seconds, padded a little so the whole word is heard. */
function spanOf(res: Result, k: number): [number, number] | null {
  const w = res.saidAt?.[k], t = res.take;
  if (!w || !t) return null;
  const a = Math.max(0, (w[0] - t.at) / 1000 - 0.12), b = (w[1] - t.at) / 1000 + 0.15;
  return b > a && a < (res.takeBuf?.duration ?? t.seconds) ? [a, b] : null;
}

/** States for the passage on the result page: green right, red misread, striped skipped. */
function resultStates(res: Result): WordState[] {
  const s = res.score;
  return finalStates(R!.tokens, s.reached, s.errors).map((st, k) => (st.cls || k >= s.reached ? st : { cls: "ok" }));
}

function takeHtml(res: Result): string {
  const t = res.take;
  if (!t) return "";
  const me = playing === "me", right = playing === "right";
  const hear = `<button class="go sm ghost" data-act="hearme" aria-pressed="${me}">${me ? I.stop : I.play} ${me ? L("Stop", "إيقاف") : L("My reading", "قراءتي")}</button>
    <button class="go sm ghost" data-act="hearright" aria-pressed="${right}">${right ? I.stop : I.play} ${right ? L("Stop", "إيقاف") : L("The right way", "القراءة الصحيحة")}</button>`;
  const days = R?.recordings?.days;
  let send = "";
  if (R?.mode === "student" && days && res.readId) {
    if (res.send === "sent") send = `<span class="tsent">${I.check} ${L("Sent to your teacher", "أُرسلت إلى معلّمتك")}</span>`;
    else if (res.send === "sending") send = `<span class="tsent"><span class="spin" style="border-color:var(--ink-3);border-right-color:transparent"></span> ${L("Sending…", "جارٍ الإرسال…")}</span>`;
    else send = `<button class="go sm" data-act="sendtake">${res.send === "failed" ? L("Not sent. Try again", "لم تُرسل. حاول مجددًا") : L("Send to my teacher", "أرسلها إلى معلّمتي")}</button>`;
  }
  const note = send
    ? res.send === "sent"
      ? L(`Only your teacher can hear it. It is deleted after ${days} days.`, `لا يسمعها إلا معلّمتك، وتُحذف بعد ${days} يومًا.`)
      : L(`If you send it, only your teacher can hear it. It is deleted after ${days} days.`, `إذا أرسلتها فلن يسمعها إلا معلّمتك، وتُحذف بعد ${days} يومًا.`)
    : L("Only you can hear it, on this device.", "لا يسمعها غيرك، على هذا الجهاز فقط.");
  return `<div class="qinvite take"><span class="qi">${I.ear}</span><div><b>${L("Hear yourself read", "اسمع قراءتك")}</b><span>${note}</span></div>
    <div class="tbtns">${hear}${send}</div>
    <div class="cmp"><p>${L("Tap any word: first you hear yourself, then the right way. Did Talaqa hear you right?", "اضغط أي كلمة: تسمع نفسك أولًا، ثم القراءة الصحيحة. هل سمعتك «طلاقة» جيدًا؟")}</p>
    <div class="cmpage" id="cmpPassage" lang="ar">${wordsHtml(R!.tokens, resultStates(res), R!.harakat, true, "cmpw")}</div></div></div>`;
}

function updateTake(): void {
  const el = $("take");
  if (el && R?.result && R.screen === "result") el.innerHTML = takeHtml(R.result);
  const c = $("cards");
  if (c && R?.result && R.screen === "result") c.innerHTML = cardsHtml(R.result);
}

/* Playing the recording, all of it or one word, and the right way, with the word being said lit up. */
let playing: "me" | "right" | null = null;
let stopPlaying: (() => void) | null = null;
const cmpWords = () => document.querySelectorAll<HTMLElement>("#cmpPassage .w");
const lightCmp = (k: number) => cmpWords().forEach((e, i) => e.classList.toggle("cur", i === k));

function stopHearMe(): void {
  const f = stopPlaying;
  stopPlaying = null;
  playing = null;
  f?.();
  lightCmp(-1);
  updateTake();
}

/** Plays the recording from `from` to `to` seconds (all of it by default); `onEnd` when it played through. */
function playTake(res: Result, o: { from?: number; to?: number; onTime?: (t: number) => void; onEnd?: () => void } = {}): boolean {
  const t = res.take;
  if (!t) return false;
  stopSpeaking();
  unlockSpeech(); // puts iPhone audio back on the speaker after the microphone
  let over = false, raf = 0;
  const finish = (played: boolean) => {
    if (over) return;
    over = true;
    cancelAnimationFrame(raf);
    if (stopPlaying === stop) stopPlaying = null;
    if (played) o.onEnd?.();
  };
  let stop: () => void;
  const buf = res.takeBuf;
  if (buf) {
    const ctx = primeAudio(), src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const from = o.from ?? 0, to = Math.min(o.to ?? buf.duration, buf.duration), t0 = ctx.currentTime;
    src.onended = () => finish(true);
    src.start(0, from, Math.max(0.05, to - from));
    const tick = () => { if (over) return; o.onTime?.(from + ctx.currentTime - t0); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    stop = () => { src.onended = null; try { src.stop(); } catch { /* stopped */ } finish(false); };
  } else {
    // Not decoded (yet): the browser's player, which can seek in most recordings.
    const a = new Audio(t.url);
    const from = o.from ?? 0;
    a.currentTime = from;
    a.onended = () => finish(true);
    const tick = () => {
      if (over) return;
      o.onTime?.(a.currentTime);
      if (o.to !== undefined && a.currentTime >= o.to) { a.pause(); return finish(true); }
      raf = requestAnimationFrame(tick);
    };
    void a.play().then(() => { raf = requestAnimationFrame(tick); }, () => { toast(L("This device can't play the recording.", "لا يستطيع هذا الجهاز تشغيل التسجيل.")); finish(false); });
    stop = () => { a.onended = null; a.pause(); finish(false); };
  }
  stopPlaying = stop;
  return true;
}

function hearMe(): void {
  const res = R?.result;
  if (!res?.take) return;
  if (playing === "me") return stopHearMe();
  stopHearMe();
  const spans = R!.tokens.map((_, k) => spanOf(res, k));
  if (!playTake(res, {
    onTime: (t) => { let k = -1; spans.forEach((sp, i) => { if (sp && t >= sp[0] + 0.1 && t <= sp[1]) k = i; }); lightCmp(k); },
    onEnd: () => { playing = null; lightCmp(-1); updateTake(); },
  })) return;
  playing = "me";
  updateTake();
}

/** The whole story read the right way: Hala's recording, else the buddy's voice phrase by phrase. */
async function hearRight(): Promise<void> {
  if (!R?.result) return;
  if (playing === "right") return stopHearMe();
  stopHearMe();
  unlockSpeech();
  unlockHala();
  playing = "right";
  updateTake();
  let stopped = false;
  stopPlaying = () => { stopped = true; stopHala(); stopSpeaking(); };
  const end = () => { if (stopped) return; stopPlaying = null; playing = null; lightCmp(-1); updateTake(); };
  const found = halaFor("passage"), clip = found instanceof Promise ? await found : found;
  if (stopped) return;
  if (clip) {
    let cur = -1;
    const p = playHala(clip, { onTime: (t) => { let k = cur; while (k + 1 < clip.times.length && clip.times[k + 1][0] <= t + 0.05) k++; if (k !== cur) lightCmp(cur = k); } });
    await p.done;
    return end();
  }
  const ph = phrasesOf(R.tokens);
  for (const p of ph) {
    if (stopped || !R) return;
    lightCmp(p[0]);
    if (!(await speak(p.map((k) => R!.tokens[k].disp).join(" "), R.buddy))) break;
  }
  end();
}

/** One word: how the child said it, then the right way. `meOnly` plays just the child's. */
function compareWord(k: number, meOnly = false): void {
  const res = R?.result, tok = R?.tokens[k];
  if (!res || !tok) return;
  stopHearMe();
  const word = tok.disp.replace(PUNCT, "");
  const sp = spanOf(res, k);
  const right = () => { lightCmp(k); sayWord(word); setTimeout(() => lightCmp(-1), 900); };
  if (!sp) {
    const skipped = res.score.errors.some((e) => e.k === k && e.said === undefined);
    toast(skipped ? L("Talaqa didn't hear this word. Here it is, the right way.", "لم تسمع «طلاقة» هذه الكلمة. هذه هي القراءة الصحيحة.")
      : k >= res.score.reached ? L("You didn't get this far. Here it is, the right way.", "لم تصل إلى هنا. هذه هي القراءة الصحيحة.")
      : L("Talaqa can't find this word in your recording. Here it is, the right way.", "لم تجد «طلاقة» هذه الكلمة في تسجيلك. هذه هي القراءة الصحيحة."));
    if (!meOnly) right();
    return;
  }
  lightCmp(k);
  playTake(res, { from: sp[0], to: sp[1], onEnd: () => { lightCmp(-1); if (!meOnly) setTimeout(right, 250); } });
}

async function sendTake(res: Result): Promise<void> {
  if (!res.take || !res.readId || res.send === "sending" || res.send === "sent") return;
  res.send = "sending";
  updateTake();
  try {
    const out = await studentApi.sendRecording(res.readId, res.take.blob, res.take.ext, res.take.seconds);
    res.send = "sent";
    res.sentUntil = out.until;
  } catch (e) {
    res.send = e instanceof ApiError && e.code === "already_sent" ? "sent" : "failed";
    if (e instanceof ApiError && e.code === "recordings_off") { if (R) R.recordings = undefined; res.send = undefined; toast(L("Your teacher has switched recordings off.", "أوقفت معلّمتك التسجيلات.")); }
  }
  updateTake();
}

function quizInvite(res: Result): string {
  const qs = res.book.quiz;
  if (!qs?.length) return "";
  const nm = esc(L(R!.buddy.en, buddyName(R!.buddy, true)));
  if (res.quiz?.done) {
    return `<div class="qinvite done"><span class="qi">${I.check}</span><div><b>${L(`You understood the story: ${firstRight(res)} of ${qs.length}`, `فهمت القصة: ${firstRight(res)} من ${qs.length}`)}</b><span>${L("Right on the first try.", "إجابات صحيحة من المحاولة الأولى.")}</span></div>
      <button class="go sm ghost" data-act="quiz">${L("Try again", "حاول مجددًا")}</button></div>`;
  }
  return `<div class="qinvite"><span class="qi" lang="ar">؟</span><div><b>${L("Did you understand the story?", "هل فهمت القصة؟")}</b><span>${L(`${nm} has ${qs.length} questions for you.`, `لدى ${nm} ${qs.length} أسئلة لك.`)}</span></div>
    <button class="go sm" data-act="quiz">${L("Answer", "أجب")} ${ARW()}</button></div>`;
}

function evidenceHtml(body: string, ev: string): string {
  const s = evSentence(body, ev), i = s.indexOf(ev);
  return i < 0 ? esc(hk(s)) : `${esc(hk(s.slice(0, i)))}<mark>${esc(hk(ev))}</mark>${esc(hk(s.slice(i + ev.length)))}`;
}

function quizSaveHtml(q: QuizRun): string {
  if (q.save === "sent") return `<p class="qsent">${I.check} ${L("Your answers were sent to your teacher.", "أُرسلت إجاباتك إلى معلّمتك.")}</p>`;
  if (q.save === "saving") return `<p class="qsent">${L("Sending your answers…", "جارٍ إرسال إجاباتك…")}</p>`;
  if (q.save === "failed") return `<button class="pill qsent" data-act="qretry" style="background:var(--rose-soft);color:#A3172B">${L("Answers not sent. Tap to try again", "لم تُرسل الإجابات. اضغط للمحاولة مجددًا")}</button>`;
  return "";
}

function quizHtml(): string {
  const r = R!, res = r.result!, Q = res.quiz!, qs = res.book.quiz, b = r.buddy;
  const dots = qs.map((q, k) => `<i class="${solved(q.a, Q.tried[k]) ? (Q.tried[k][0] === q.a ? "ok" : "no") : k === Q.i && !Q.done ? "on" : ""}"></i>`).join("");
  const top = `<div class="rtop"><button class="iconbtn back" data-act="qback" aria-label="${L("Back", "رجوع")}">${I.back}</button><span class="rtitle" lang="ar">${esc(res.book.title)}</span><div class="qdots" aria-hidden="true">${dots}</div></div>`;
  if (Q.done) {
    const n = firstRight(res), all = n === qs.length;
    return `${top}<div class="quiz"><div class="qcard qsum">
      <div class="stars">${qs.map((q, k) => `<span>${I.bigstar.replace("<svg", `<svg class="${Q.tried[k][0] === q.a ? "on" : ""}"`)}</span>`).join("")}</div>
      <div class="big">${n}/${qs.length}</div>
      <h3>${all ? L("You understood every part!", "فهمت كل شيء!") : n ? L("Good thinking! Every answer is in the story.", "تفكير جميل! كل إجابة موجودة في القصة.") : L("Let's read it once more, then try again.", "لنقرأ القصة مرة أخرى، ثم نحاول من جديد.")}</h3>
      <ul>${qs.map((q, k) => { const ok = Q.tried[k][0] === q.a; return `<li><i style="background:${ok ? "var(--mint)" : "var(--warn)"}">${ok ? "✓" : "↻"}</i><span lang="ar">${esc(hk(q.q))}</span></li>`; }).join("")}</ul>
      ${quizSaveHtml(Q)}
      <div class="resbtns"><button class="go" data-act="qback">${L("Back to my results", "العودة إلى نتيجتي")}</button>
        ${all ? "" : `<button class="go ghost" data-act="qreread">${L("Read the story again", "اقرأ القصة مجددًا")}</button>`}</div></div></div>`;
  }
  const q = qs[Q.i], t = Q.tried[Q.i], done = solved(q.a, t), last = t[t.length - 1];
  const opts = q.o.map((o, k) => {
    const cls = k === q.a && done ? "right" : t.includes(k) ? `wrong dim${k === last ? " now" : ""}` : done ? "dim" : "";
    return `<div class="opt ${cls}"><button class="pick" data-act="qpick" data-o="${k}" ${done || t.includes(k) ? "disabled" : ""}><span class="ab">${AB[k]}</span><span lang="ar">${esc(hk(o))}</span></button>
      <button class="sbtn" data-act="sayw" data-w="${esc(o)}" aria-label="${L("Hear this answer", "استمع إلى هذه الإجابة")}">${I.speaker}</button></div>`;
  }).join("");
  const fb = done
    ? `<div class="qfb ${t[0] === q.a ? "ok" : "no"}"><b>${t[0] === q.a ? L("Yes! That's right.", "نعم! إجابة صحيحة.") : L("Here it is in the story.", "ها هي في القصة.")}</b>
        ${q.ev ? `<span class="lbl">${L("The story says:", "تقول القصة:")}</span>
        <div class="ev"><button class="sbtn" data-act="qev" aria-label="${L("Hear the sentence", "استمع إلى الجملة")}">${I.speaker}</button><span lang="ar">${evidenceHtml(res.book.body, q.ev)}</span></div>` : ""}</div>
       <div class="qfoot"><button class="go" data-act="qnext">${Q.i + 1 < qs.length ? L("Next question", "السؤال التالي") : L("See how I did", "شاهد نتيجتك")} ${ARW()}</button></div>`
    : last != null ? `<div class="qfb no"><b>${L("Not quite. Look again: the answer is in the story.", "ليس تمامًا. انظر مرة أخرى: الإجابة في القصة.")}</b>
        ${q.t === "think" ? `<span class="lbl">${L("Think about what happens in the story.", "فكّر فيما يحدث في القصة.")}</span>` : ""}</div>` : "";
  return `${top}<div class="quiz"><div class="qcard">
    <div class="qhead">${budAva(b, true)}<span>${L(`${esc(b.en)} asks`, `${esc(buddyName(b, true))} ${b.kind === "boy" ? "يسأل" : "تسأل"}`)}</span>
      <span class="qtag ${q.t === "think" ? "think" : ""}">${q.t === "think" ? L("Think about it", "فكّر") : L("Find it in the story", "ابحث في القصة")}</span>
      <span class="qn">${L(`Question ${Q.i + 1} of ${qs.length}`, `السؤال ${Q.i + 1} من ${qs.length}`)}</span></div>
    <div class="qq" lang="ar"><button class="sbtn" data-act="qsay" aria-label="${L("Hear the question", "استمع إلى السؤال")}">${I.speaker}</button><span>${esc(hk(q.q))}</span></div>
    ${getLang() === "en" && q.en ? `<p class="qen">${esc(q.en)}</p>` : ""}
    <div class="opts">${opts}</div>${fb}</div></div>`;
}

/** Re-renders the quiz where the child is, without jumping to the top. */
function quizRedraw(): void {
  const scr = $("scr"), top = scr?.scrollTop ?? 0;
  setScreen("quiz");
  if (scr) scr.scrollTop = top;
}

function startQuiz(): void {
  const res = R?.result;
  if (!R || !res || !res.book.quiz?.length) return;
  stopListen();
  const save = R.mode === "demo" ? "demo" : R.sentQuiz.has(res) ? "none" : "saving";
  res.quiz = { i: 0, tried: res.book.quiz.map(() => []), done: false, save };
  setScreen("quiz");
  buddySays(res.book.quiz[0].q);
}

function quizPick(k: number): void {
  const res = R?.result, Q = res?.quiz;
  if (!res || !Q || Q.done) return;
  const q = res.book.quiz[Q.i], t = Q.tried[Q.i];
  if (solved(q.a, t) || t.includes(k) || k < 0 || k >= q.o.length) return;
  t.push(k);
  quizRedraw();
  // Right: praise. Wrong twice: the answer, read from the story. Wrong once: look again.
  buddySays(k === q.a ? PRAISE[Q.i % PRAISE.length] : solved(q.a, t) ? q.o[q.a] : RETRY);
}

function quizNext(): void {
  const res = R?.result, Q = res?.quiz;
  if (!R || !res || !Q) return;
  stopSpeaking();
  if (Q.i + 1 < res.book.quiz.length) {
    Q.i++;
    setScreen("quiz");
    buddySays(res.book.quiz[Q.i].q);
    return;
  }
  Q.done = true;
  // The read failed to save: the answers wait for it, and the retry button sends both.
  if (Q.save === "saving" && !res.readId && res.save === "failed") Q.save = "failed";
  setScreen("quiz");
  buddySays(firstRight(res) === res.book.quiz.length ? QUIZ_END.all : QUIZ_END.some);
  // Sent once the read itself is saved (saveRead sends them if it finishes later).
  if (Q.save === "saving" && res.readId) void saveAnswers(res);
}

async function saveAnswers(res: Result): Promise<void> {
  const Q = res.quiz;
  if (!R || !Q || !res.readId) return;
  const answers = checkAnswers(res.book.quiz, Q.tried);
  if (!answers) return;
  Q.save = "saving";
  if (R.result === res && R.screen === "quiz") quizRedraw();
  try {
    await studentApi.answers(res.readId, answers);
    Q.save = "sent";
    R?.sentQuiz.add(res);
  } catch (e) {
    Q.save = "failed";
    if (e instanceof ApiError && e.status === 401) toast(L("Please sign in again.", "يرجى تسجيل الدخول مجددًا."));
  }
  if (R?.result === res && R.screen === "quiz") quizRedraw();
}

function pickBuddy(id: string): void {
  if (!R) return;
  R.buddy = buddyById(id);
  store.set(BUDDY_KEY, R.buddy.id);
  stopListen();
  document.querySelectorAll<HTMLElement>(".bud").forEach((e) => { e.setAttribute("aria-pressed", String(e.dataset.id === id)); e.classList.remove("talk"); });
  const el = document.querySelector(`.bud[data-id="${R.buddy.id}"]`);
  el?.classList.add("talk");
  void speak(R.buddy.hello, R.buddy).then(() => el?.classList.remove("talk"));
}

/* ---------------- actions ---------------- */
export const readerActions: Record<string, (a: HTMLElement) => void> = {
  pick: (a) => { if (!R) return; loadBook(R.shelf[Number(a.dataset.i)]); setScreen("home"); },
  open: () => { if (!R) return; R.notice = null; setScreen("read"); prepareListener(); },
  home: () => { stopSession(true); stopListen(); clearResult(); setScreen("home"); },
  sim: () => {
    if (!R) return;
    if (R.sound) { unlockSpeech(); unlockHala(); } // in the tap itself, before anything waits
    if (!(R.book as DemoBook).sim) loadBook(DEMO_BOOKS[1]);
    void runSim();
  },
  again: () => { if (!R) return; clearResult(); setScreen("read"); prepareListener(); },
  listen: () => { if (!listening) unlockSpeech(); void listenFirst(); },
  stop: () => void finishLive(),
  mic: () => runLive(),
  harakat: (a) => {
    if (!R) return;
    R.harakat = !R.harakat;
    a.setAttribute("aria-pressed", String(R.harakat));
    const p = $("passage");
    if (!p) return;
    p.classList.add("fade");
    setTimeout(() => { renderWords(R?.lastStates ?? null); p.classList.remove("fade"); }, 180);
  },
  sound: (a) => { if (!R) return; R.sound = !R.sound; a.setAttribute("aria-pressed", String(R.sound)); if (!R.sound) stopSpeaking(); },
  word: (a) => {
    if (session || !R) return;
    const t = R.tokens[Number(a.dataset.k)];
    if (!t) return;
    a.classList.remove("said"); void a.offsetWidth; a.classList.add("said");
    sayWord(t.disp.replace(PUNCT, ""));
  },
  sayw: (a) => sayWord(a.dataset.w ?? ""),
  buddy: (a) => pickBuddy(a.dataset.id ?? ""),
  quiz: () => startQuiz(),
  qback: () => { stopSpeaking(); setScreen("result"); },
  qpick: (a) => quizPick(Number(a.dataset.o)),
  qnext: () => quizNext(),
  qsay: () => { const res = R?.result; if (R && res?.quiz) void speak(res.book.quiz[res.quiz.i].q, R.buddy); },
  qev: () => { const res = R?.result, q = res?.quiz && res.book.quiz[res.quiz.i]; if (R && res && q?.ev) void speak(evSentence(res.book.body, q.ev), R.buddy); },
  qretry: () => { const res = R?.result; if (res) void (res.readId ? saveAnswers(res) : saveRead(res)); },
  qreread: () => { stopSpeaking(); if (!R) return; clearResult(); setScreen("read"); prepareListener(); },
  retrySave: () => { if (R?.result) void saveRead(R.result); },
  hearme: () => hearMe(),
  hearright: () => void hearRight(),
  cmpw: (a) => compareWord(Number(a.dataset.k)),
  cmpme: (a) => compareWord(Number(a.dataset.k), true),
  sendtake: () => { if (R?.result) void sendTake(R.result); },
  signout: () => { const f = R?.onSignOut; stopAll(); closeModal(); f?.(); },
};
