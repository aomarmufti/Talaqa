// The child's reading app: a shelf, the reading screen, and the celebration with sounds to polish.
// Two modes: "student" reads with the microphone and saves to the teacher; "demo" adds a scripted
// demo reader (Hala) and saves nothing.
import {
  align, norm, PUNCT, readOutcome, scoreOps, stripDiacritics, tokenizePassage, tokenizeTranscript,
  type ErrorCategory, type ReadError, type ReadScore, type Token,
} from "../../supabase/functions/_shared/scoring.ts";
import { ApiError, studentApi, type ShelfBook, type StudentHome } from "../lib/api.ts";
import { cover, I, PAIRS, SYM } from "../lib/content.ts";
import { ARW, getLang, L } from "../lib/i18n.ts";
import { cloudSupported, listenCloud, prefetchPass } from "../lib/cloud.ts";
import { earsReady, earsSupported, listenOnDevice, loadEars, preloadEars, primeAudio, type EarsListener } from "../lib/ears.ts";
import { halaClip, playHala, preloadHala, unlockHala, unlockHalaOnFirstTap, type HalaClip } from "../lib/hala.ts";
import { canSpeakNow, ensureVoice, frameBlocksMic, listen, micMessage, micProblem, noVoiceMsg, say, speakWord, stopSpeaking, unlockSpeech, type Listener, type MicProblem } from "../lib/speech.ts";
import { $, bidi, esc, reduced, toast, wait } from "../lib/util.ts";
import { DEMO_BOOKS, DEMO_KID, type DemoBook } from "./demo-data.ts";
import { buildSimScript, passageSegments, practiceSegments, simSegments, type SimEvent } from "./sim.ts";
import { fmtTime, liveStates, wordsHtml, type WordState } from "./words.ts";
import { closeModal, openModal } from "./ui.ts";

type Screen = "home" | "read" | "result";
interface Result {
  score: ReadScore;
  prev: number | null;
  book: ShelfBook;
  save: "demo" | "saving" | "sent" | "failed";
  transcript: string;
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
  /** The reader's voice is on the line right now (cloud listener only). */
  voice?: boolean;
  ending?: boolean;
  closing?: boolean;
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
    notice: null, lastStates: null, result: null,
  };
  loadBook(DEMO_BOOKS[1]);
  render();
}

export function mountStudent(el: HTMLElement, home: StudentHome, onSignOut: () => void): void {
  stopAll();
  host = el;
  R = {
    mode: "student", kid: home.student, stats: home.stats, className: home.class.name,
    shelf: home.shelf, book: null, tokens: [], screen: "home", harakat: true, sound: true,
    notice: null, lastStates: null, result: null, onSignOut,
  };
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
    <div class="shelf-h"><h4>${L("My shelf", "رفّي")}</h4><span>${L("Tap a book to switch", "اضغط على كتاب لتغييره")}</span></div>
    <div class="shelf">${shelf}</div>`;
}

function readHtml(): string {
  const r = R!, b = r.book!, act = !!session, demo = r.mode === "demo";
  const label = act
    ? session!.mode === "live" ? L("Listening…", "أستمع…") : L("Hala is reading…", "هالة تقرأ…")
    : demo ? L("Listen to Hala read", "استمع إلى هالة تقرأ") : L("Start reading", "ابدأ القراءة");
  const sub = act
    ? L("Tap when you finish", "اضغط عندما تنتهي")
    : demo ? L("A demo reader, with a few typical slips", "قارئة تجريبية، مع أخطاء شائعة") : L("Tap, then read the story aloud", "اضغط، ثم اقرأ القصة بصوت عالٍ");
  const orbAct = act ? "stop" : demo ? "sim" : "mic";
  return `<div class="rtop"><button class="iconbtn back" data-act="home" aria-label="${L("Back", "رجوع")}">${I.back}</button><span class="rtitle" lang="ar">${esc(b.title)}</span>
      <div class="toggles"><button class="tg lf" data-act="listen" ${act ? 'disabled style="opacity:.4"' : ""}>${I.speaker} ${L("Listen first", "استمع أولًا")}</button>
      <button class="tg" data-act="harakat" aria-pressed="${r.harakat}">${L("Harakat", "الحركات")}<i></i></button>
      ${demo ? `<button class="tg" data-act="sound" aria-pressed="${r.sound}">${L("Sound", "الصوت")}<i></i></button>` : ""}</div></div>
    <div class="page" id="passage" lang="ar"></div>
    ${r.notice ? `<div class="notice">${esc(r.notice)}</div>` : ""}
    <div class="heard" id="heard"><span class="lbl">${L("Talaqa heard", "سمعت «طلاقة»")}</span><span id="heardTxt">${act ? "" : "…"}</span></div>
    <div class="dock">
      ${demo ? `<button class="go ghost" data-act="mic" ${act ? 'disabled style="opacity:.4"' : ""}>${I.mic} ${L("Read it myself", "سأقرأ بنفسي")}</button>` : ""}
      <button class="orb ${act ? "live" : ""}" id="orb" data-act="${orbAct}" aria-label="${esc(label)}">${act ? I.stop : demo ? I.play : I.mic.replace(/20/g, "34")}</button>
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
  const evts = (book as DemoBook).sim ? buildSimScript(book as DemoBook, tokens).evts : [];
  const h: HalaBook = { book, evts, passage: halaClip(passageSegments(tokens)), sim: halaClip(simSegments(evts)), ready: {} };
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
 * Says one word in Hala's voice: from the story's recording, the misreads in her demo read, or the
 * practice words. Only a word she never recorded uses the device's voice.
 */
function sayWord(w: string): void {
  const n = norm(w);
  const here = hala?.book === R?.book ? hala : null;
  const spots: [HalaClip | null | undefined, number][] = [
    [practice, practice ? practiceSegments().findIndex((s) => s.replace(PUNCT, "") === w) : -1],
    [here?.ready.passage, here?.ready.passage && R ? R.tokens.findIndex((t) => t.n === n) : -1],
    [here?.ready.sim, here?.ready.sim ? here.evts.findIndex((e) => norm(e.w) === n || norm(e.s) === n) : -1],
    [practice, practice ? practiceSegments().findIndex((s) => norm(s) === n) : -1],
  ];
  const hit = spots.find(([c, k]) => c && k >= 0);
  if (!hit) return speakWord(w);
  const [c, k] = hit as [HalaClip, number];
  stopSpeaking();
  const [a, b] = c.times[k];
  const p = playHala(c, { from: Math.max(0, a - 0.03), to: b + 0.06 });
  void p.done.then(() => { if (p.failed()) toast(L("Tap the word again to hear it.", "اضغط الكلمة مرة أخرى لتسمعها.")); });
}

/* ---------------- listen first: a model reading, phrase by phrase ---------------- */
let listenRun = 0, listening = false, stopHalaListen: (() => void) | null = null;
function phrasesOf(toks: Token[]): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  toks.forEach((t, k) => { cur.push(k); if (/[.!?؟،؛:»]$/.test(t.disp) || cur.length >= 6) { out.push(cur); cur = []; } });
  if (cur.length) out.push(cur);
  return out;
}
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
  const found = R.sound ? halaFor("passage") : null;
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
  const ph = phrasesOf(R.tokens);
  const mark = (i: number) => document.querySelectorAll("#passage .w").forEach((e, k) => e.classList.toggle("cur", !!ph[i] && ph[i].includes(k)));
  if (await ensureVoice()) {
    stopSpeaking();
    for (let i = 0; i < ph.length && run === listenRun && R; i++) { mark(i); await say(ph[i].map((k) => R!.tokens[k].disp).join(" "), { pitch: 1, rate: 0.8 }); }
  } else toast(noVoiceMsg());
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
  session = { mode, finalText: "", interim: "", t0: performance.now(), simTime: 0, timeouts: [], rec: null, memo: new Set() };
  R!.result = null;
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
  if (hyp.length) renderWords(liveStates(R.tokens, align(R.tokens, hyp), tent, session.memo));
}

function stopSession(silent: boolean): void {
  if (!session) return;
  const s = session;
  clearInterval(s.timerId);
  s.timeouts.forEach(clearTimeout);
  s.rec?.stop();
  stopSpeaking();
  const secs = Math.max(1, elapsed()), text = (s.finalText + " " + s.interim).trim();
  session = null;
  animateBars(false);
  if (silent || !R || !R.book) return;
  const score = scoreOps(R.tokens, align(R.tokens, tokenizeTranscript(text)), secs);
  if (!score.reached) {
    R.notice = L("No speech matched the story. Check the microphone, then try again.", "لم يُطابَق أي كلام مع القصة. تحقّق من الميكروفون ثم حاول مجددًا.");
    setScreen("read");
    return;
  }
  R.result = { score, prev: null, book: R.book, save: R.mode === "demo" ? "demo" : "saving", transcript: text };
  if (R.mode === "demo") R.result.prev = 42;
  setScreen("result");
  if (R.mode === "student") void saveRead(R.result);
}

async function saveRead(res: Result): Promise<void> {
  res.save = "saving";
  updateSaveStatus();
  try {
    const out = await studentApi.submit(res.book.id, res.transcript, res.score.seconds);
    res.score = out.read;
    res.prev = out.prev_wcpm;
    res.save = "sent";
    if (R) {
      R.stats.stars += starsOf(res);
      const b = R.shelf.find((x) => x.id === res.book.id);
      if (b) b.done = true;
    }
    if (R?.result === res) setScreen("result");
  } catch (e) {
    res.save = "failed";
    if (e instanceof ApiError && e.status === 401) toast(L("Please sign in again.", "يرجى تسجيل الدخول مجددًا."));
    updateSaveStatus();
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
      await say(evts[k].s);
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
// back as fast as they are spoken. Where that isn't set up or fails, it uses its own on-device model
// (lib/ears.ts), and if that can't run either, the browser's recogniser.
let earsWaiting = false;

function runLive(): void {
  if (!R || earsWaiting) return;
  if (frameBlocksMic()) return showMicProblem("frame");
  if (cloudSupported() || earsSupported()) primeAudio(); // inside the tap, for Safari
  if (cloudSupported()) return void runCloud();
  if (earsSupported()) return void runEars();
  runBrowserLive();
}

/** Gets ready for the next read: a pass for the cloud listener, or the on-device model where there's none. */
function prepareListener(): void {
  if (!R) return;
  if (!cloudSupported()) return preloadEars();
  void prefetchPass(R.mode === "student").then(() => { if (!cloudSupported()) preloadEars(); });
}

async function runCloud(): Promise<void> {
  if (!R) return;
  R.notice = null;
  startSession("live");
  const my = session!;
  const asStudent = R.mode === "student";
  const rec = await listenCloud(
    asStudent,
    (committed, interim) => onHeard(my, committed, interim),
    (p) => { if (session === my) { stopSession(true); setScreen("read"); showMicProblem(p); } },
    (why) => {
      // Not set up on this backend, or the service failed: carry on with the on-device listener.
      if (session !== my) return;
      stopSession(true);
      setScreen("read");
      if (why === "unavailable") toast(L("The fast listener isn't reachable right now, so Talaqa's on-device listener is used.", "المستمع السريع غير متاح الآن، لذلك يُستخدم مستمع «طلاقة» على الجهاز."));
      if (earsSupported()) void runEars();
      else runBrowserLive();
    },
    (speaking) => { if (session === my) { my.voice = speaking; showVoice(); } },
  );
  if (session !== my) { rec.stop(); return; }
  my.rec = rec;
  my.t0 = performance.now(); // the clock starts once the microphone is open
  void prefetchPass(asStudent); // the next read's pass
}

function onHeard(my: Session, committed: string, interim: string): void {
  if (session !== my || !R) return;
  my.finalText = committed;
  my.interim = interim;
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
  my.rec = listen(
    (committed, interim) => onHeard(my, committed, interim),
    (p) => { if (session === my) { stopSession(true); setScreen("read"); showMicProblem(p); } },
  );
}

function showMicProblem(p: MicProblem): void {
  openModal(() => `<div class="bar"><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
    <h1>${L("Read it yourself", "اقرأ بنفسك")}</h1><p>${micMessage(p)}</p>
    <ol><li>${L("Use Chrome or Edge on a laptop or Android tablet, or Safari on a Mac or iPad.", "استخدم Chrome أو Edge على حاسوب أو جهاز Android، أو Safari على Mac أو iPad.")}</li>
    <li>${L("Allow the microphone when the browser asks.", "اسمح باستخدام الميكروفون عندما يطلب المتصفح ذلك.")}</li>
    <li>${L("A headset with a microphone works best in a busy classroom.", "سماعة رأس بميكروفون هي الأفضل في صف مزدحم.")}</li></ol>
    ${R?.mode === "demo" ? `<p class="meta">${L('Until then, "Listen to Hala read" shows the whole experience.', "حتى ذلك الحين، يعرض زر «استمع إلى هالة تقرأ» التجربة كاملة.")}</p>` : ""}`);
}

/* ---------------- result ---------------- */
const bidiIf = (s: string) => (getLang() === "ar" ? esc(s) : bidi(esc(s)));
const outcomeOf = (res: Result) => readOutcome(res.score.accuracy, res.score.wcpm, res.book.benchmark_wcpm);
const starsOf = (res: Result) => ({ good: 3, warn: 2, crit: 1 })[outcomeOf(res)];

function kidCard(e: ReadError): string {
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
    <div class="say2">${right ? `<button class="right" data-act="sayw" data-w="${esc(right)}" lang="ar">${I.speaker}${esc(right)}</button>` : ""}${wrong && k !== "omission" ? `<button data-act="sayw" data-w="${esc(wrong)}" lang="ar">${I.speaker}${esc(wrong)}</button>` : ""}</div></div>`;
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
  const seen = new Set<string>();
  const cards = s.errors.filter((e) => { const k = e.cat + (e.a ?? ""); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3).map(kidCard).join("");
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
      <h4>${cards ? L("Sounds to polish", "أصوات لنُتقنها") : L("A perfect read!", "قراءة مثالية!")}</h4>
      <p>${cards ? L("Tap to hear each one. The green one is how the story says it.", "اضغط لتسمع كل واحدة. الخضراء هي كما في القصة.") : L("Not a single slip. Ready for the next book.", "ولا خطأ واحد. أنت جاهز للكتاب التالي.")}</p>
      ${cards}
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

/* ---------------- actions ---------------- */
export const readerActions: Record<string, (a: HTMLElement) => void> = {
  pick: (a) => { if (!R) return; loadBook(R.shelf[Number(a.dataset.i)]); setScreen("home"); },
  open: () => { if (!R) return; R.notice = null; setScreen("read"); prepareListener(); },
  home: () => { stopSession(true); stopListen(); setScreen("home"); },
  sim: () => {
    if (!R) return;
    if (R.sound) { unlockSpeech(); unlockHala(); } // in the tap itself, before anything waits
    if (!(R.book as DemoBook).sim) loadBook(DEMO_BOOKS[1]);
    void runSim();
  },
  again: () => { if (!R) return; R.result = null; setScreen("read"); prepareListener(); },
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
  retrySave: () => { if (R?.result) void saveRead(R.result); },
  signout: () => { const f = R?.onSignOut; stopAll(); closeModal(); f?.(); },
};
