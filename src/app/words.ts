import type { Op, ReadError, Token } from "../../supabase/functions/_shared/scoring.ts";
import { align, classify, norm, stripDiacritics, tokenizeTranscript } from "../../supabase/functions/_shared/scoring.ts";
import { L } from "../lib/i18n.ts";
import { esc } from "../lib/util.ts";

export interface WordState { cls: string; tip?: string }

/**
 * States while a child is reading: each word turns green when heard right and red when misread,
 * up to where the reader is, never jumping ahead.
 *
 * `tentHi` is the index of the first heard word that is still changing (the phrase being spoken).
 * There a match turns green at once, but a misread turns red only once two reads in a row agree on
 * it (`memo` carries the previous read's misreads), and a skipped word waits until the phrase ends or
 * the reader has read two words after it right, in two reads in a row: a half-heard phrase is often
 * guessed wrong for a moment, but a reader who reads straight on without a pause still sees a skip.
 */
export function liveStates(tokens: Token[], ops: Op[], tentHi = Infinity, memo?: Set<string>): WordState[] {
  const st: WordState[] = tokens.map(() => ({ cls: "" }));
  let lastRef = -1, gap = 0, lastSettled = -1, lastOk = -1;
  for (const o of ops) {
    if (o.type === "ins" || o.type === "nr") continue;
    if (o.type === "ok" || o.type === "sub") {
      if (gap >= 4) break;
      gap = 0; lastRef = o.k;
      if (o.type === "ok") lastOk = o.k;
      if (o.hi < tentHi) lastSettled = o.k;
    } else gap++;
  }
  // The last word heard was misread and lines up only by skipping words (a repeat matched to a word
  // further on, say): wait for the next word read right before marking anything after the last one.
  if (lastRef > lastOk && ops.some((o) => o.type === "omit" && o.k > lastOk && o.k < lastRef)) {
    lastRef = lastOk;
    lastSettled = Math.min(lastSettled, lastOk);
  }
  const seen = new Set<string>();
  // How many words after each word were heard right.
  const okAfter = (k: number) => ops.reduce((n, x) => n + (x.type === "ok" && x.k > k ? 1 : 0), 0);
  for (const o of ops) {
    if (o.type === "ins" || o.type === "nr" || o.k > lastRef) continue;
    if (o.type === "ok") { st[o.k] = { cls: "done ok" }; continue; }
    if (o.type === "sub") {
      // A word still being spoken is often guessed wrong for a moment, and the last word heard most of
      // all: it turns red only once two reads agree on it and the reader has read on past it, right.
      const open = o.hi >= tentHi, key = o.k + ":" + o.hyp;
      if (open) seen.add(key);
      const sure = !open || (memo?.has(key) && o.k < lastOk);
      st[o.k] = sure ? { cls: "done bad", tip: L(`Heard: ${o.hyp}`, `سُمعت: ${o.hyp}`) } : { cls: "" };
      continue;
    }
    let skipped = o.k <= lastSettled;
    if (!skipped && okAfter(o.k) >= 2) {
      const key = o.k + ":skip";
      seen.add(key);
      skipped = !!memo?.has(key);
    }
    st[o.k] = skipped ? { cls: "done omit", tip: L("Skipped", "متروكة") } : { cls: "" };
  }
  if (memo) { memo.clear(); seen.forEach((x) => memo.add(x)); }
  if (lastRef >= 0) st[lastRef].cls = (st[lastRef].cls + " cur").trim();
  return st;
}

/**
 * Words a second listener heard right (see CloudOptions.booster in cloud.ts) turn green: whichever
 * hears a word first shows it, and a word the first listener marked wrong or skipped, but the second
 * heard right, was read right. Only the first listener marks words red. Only words near where the first
 * listener is (up to `ahead` words past its furthest mark) count, and the word being read moves to the
 * furthest one heard.
 */
export function boostStates(states: WordState[], ops: Op[], ahead = 4): WordState[] {
  const st = states.map((s) => ({ ...s }));
  let reach = -1, cur = -1;
  st.forEach((s, k) => { if (s.cls) reach = k; if (/\bcur\b/.test(s.cls)) cur = k; });
  let far = -1;
  for (const o of ops) {
    if (o.type !== "ok" || o.k > reach + ahead) continue;
    if (!/\bok\b/.test(st[o.k].cls)) st[o.k] = { cls: ("done ok " + st[o.k].cls.replace(/\b(done|bad|omit)\b/g, "")).replace(/\s+/g, " ").trim() };
    far = Math.max(far, o.k);
  }
  if (far > cur) {
    if (cur >= 0) st[cur] = { ...st[cur], cls: st[cur].cls.replace(/\s*\bcur\b/, "").trim() };
    st[far] = { ...st[far], cls: (st[far].cls + " cur").trim() };
  }
  return st;
}

/**
 * A word once shown green stays green: either listener heard it read right, and the other listener
 * marking it wrong later is the listener mishearing (see scoreOps in scoring.ts, which counts it right
 * too). `heard` collects those words across the read and is updated in place.
 */
export function keepGreen(heard: Set<number>, next: WordState[]): WordState[] {
  return next.map((s, k) => {
    if (/\bok\b/.test(s.cls)) { heard.add(k); return s; }
    if (!heard.has(k)) return s;
    return { cls: ("done ok " + s.cls.replace(/\b(done|bad|omit)\b/g, "")).replace(/\s+/g, " ").trim() };
  });
}

/**
 * Live colours from a listener that hears Arabic poorly (the browser's own recogniser, the on-device
 * model): words heard right turn green, but none turns red while the child reads. Such a listener
 * mishears a word read right as often as not, and the check after the read decides what was wrong.
 */
export function greenOnly(st: WordState[]): WordState[] {
  return st.map((s) => (/\b(bad|omit)\b/.test(s.cls) ? { cls: /\bcur\b/.test(s.cls) ? "cur" : "" } : s));
}

/**
 * Live colours never step back to blank: a word that has been marked keeps its mark until it is
 * marked again (red to green after a self-correction, say), so it doesn't vanish and come back while
 * the listener is still unsure. `shown` is what each word last showed, and is updated in place.
 */
export function keepMarks(shown: WordState[], next: WordState[]): WordState[] {
  return next.map((s, k) => {
    const cur = /\bcur\b/.test(s.cls), base = s.cls.replace(/\s*\bcur\b/, "").trim();
    const prev = shown[k];
    const keep = !base && prev?.cls ? prev : null;
    if (!keep) shown[k] = { cls: base, tip: s.tip };
    const out = keep ?? shown[k];
    return cur ? { cls: (out.cls + " cur").trim(), tip: out.tip } : { ...out };
  });
}

/** States for a finished read, from its stored errors. Overruled marks show as correct. */
export function finalStates(tokens: Token[], reached: number, errors: ReadError[]): WordState[] {
  const st: WordState[] = tokens.map((_, k) => (k >= reached ? { cls: "nr", tip: L("Not reached", "لم يصل إليها") } : { cls: "" }));
  for (const e of errors) {
    if (e.overruled || !st[e.k]) continue;
    st[e.k] = e.said !== undefined
      ? { cls: "mis", tip: L(`Read as: ${e.said}`, `قُرئت: ${e.said}`) }
      : { cls: "omit", tip: L("Skipped", "متروكة") };
  }
  return st;
}

export const wordText = (t: Token, harakat: boolean) => (harakat ? t.disp : stripDiacritics(t.disp));

export function wordsHtml(tokens: Token[], states: WordState[] | null, harakat: boolean, clickable = false, act = "word"): string {
  return tokens.map((t, k) => {
    const st = states?.[k] ?? { cls: "" };
    return `<span class="w ${st.cls}"${clickable ? ` data-act="${act}" data-k="${k}"` : ""}${st.tip ? ` data-tip="${esc(st.tip)}"` : ""}>${esc(wordText(t, harakat))}</span>`;
  }).join(" ");
}

/** A heard word and when it was said (ms), where the listener knows (else NaN). */
export interface Timed { w: string; s: number; e: number }

// A word shows up on screen a little after it is said: about this long, for the listeners Talaqa uses.
const LAG_MS = 350, WORD_MS = 750;

/**
 * When each heard word (as tokenizeTranscript splits the transcript) was said, in ms: from the
 * listener's word times where it gave them, else from when the word first showed up (`seen`).
 */
export function wordTimes(n: number, timed: Timed[] | null, seen: number[]): ([number, number] | null)[] {
  // The listener's words, joined the way tokenizeTranscript joins them (a lone و goes with the next word).
  const toks: Timed[] = [];
  const raw = (timed ?? []).map((t) => ({ ...t, w: norm(t.w) })).filter((t) => t.w);
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].w === "و" && i + 1 < raw.length) { toks.push({ w: "و" + raw[i + 1].w, s: raw[i].s, e: raw[i + 1].e }); i++; }
    else toks.push(raw[i]);
  }
  const useTimed = toks.length === n;
  return Array.from({ length: n }, (_, i) => {
    const t = useTimed ? toks[i] : null;
    if (t && Number.isFinite(t.s) && Number.isFinite(t.e) && t.e > t.s) return [t.s, t.e];
    if (!Number.isFinite(seen[i])) return null;
    const e = seen[i] - LAG_MS;
    return [e - WORD_MS, e];
  });
}

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/**
 * The words the check may count as right, against what the live listener heard. The full model hears
 * a whole read better, but it writes the word it expects: given a recording with الشُّوقِ read for السُّوقِ,
 * it wrote السوق where the cloud listener wrote الشوق. So where the cloud listener heard a word as one
 * letter swapped for another (a dialect sound, a heavy or light letter, the dots), that slip stands. It
 * may still rescue a word the cloud listener lost, cut off or heard garbled. The other listeners hear
 * Arabic letters too poorly for their swaps to stand against it (`trustLive` false).
 */
const SWAPS = new Set(["dialect", "emphatic", "dots"]);
export function checkCanClear(ops: Op[], checkRight: Set<number>, trustLive: boolean): Set<number> {
  if (!trustLive) return checkRight;
  const out = new Set(checkRight);
  for (const o of ops) if (o.type === "sub" && out.has(o.k) && SWAPS.has(classify(o.ref.n, o.hyp).cat)) out.delete(o.k);
  return out;
}

/**
 * What the full speech-to-text model heard in the recording of a read (the listen function's check):
 * the words of the story it heard read right, and when each word it heard was said (ms, on the same
 * clock as the recording's `at`), for playing a word back.
 */
export function checkedRead(tokens: Token[], words: Timed[], at: number): { right: Set<number>; said: ([number, number] | null)[] } {
  const timed = words.map((x) => ({ w: x.w, s: at + x.s * 1000, e: at + x.e * 1000 }));
  const hyp = tokenizeTranscript(timed.map((x) => x.w).join(" "));
  const times = wordTimes(hyp.length, timed, []);
  const right = new Set<number>(), said: ([number, number] | null)[] = tokens.map(() => null);
  if (!hyp.length) return { right, said };
  for (const o of align(tokens, hyp)) {
    if (o.type !== "ok" && o.type !== "sub") continue;
    if (o.type === "ok") right.add(o.k);
    const a = times[o.h0 ?? o.hi], b = times[o.hi];
    if (a && b) said[o.k] = [a[0], b[1]];
  }
  return { right, said };
}
