/**
 * Talaqa scoring: aligns what a child said against the passage, classifies every slip
 * into an Arabic-specific reason, and computes words correct per minute and accuracy.
 *
 * Pure TypeScript with no imports, so the same file runs in the browser (live feedback)
 * and in the Supabase Edge Function (the authoritative score that is stored).
 */

export type ErrorCategory =
  | "dialect"
  | "emphatic"
  | "dots"
  | "longvowel"
  | "ending"
  | "guess"
  | "omission"
  | "other";

export const ERROR_CATEGORIES: ErrorCategory[] = [
  "dialect",
  "emphatic",
  "dots",
  "longvowel",
  "ending",
  "guess",
  "omission",
  "other",
];

export interface Token {
  /** The word as printed, with harakat and punctuation. */
  disp: string;
  /** Normalised form used for matching. */
  n: string;
}

export type Op =
  | { type: "ok" | "sub"; ref: Token; k: number; hyp: string; /** Index of the heard word. */ hi: number }
  | { type: "omit" | "nr"; ref: Token; k: number }
  | { type: "ins"; hyp: string; kind?: "repetition" | "self-correction" | "extra word" };

export interface Classification {
  cat: ErrorCategory;
  /** The target (Standard) letter and the letter heard, for single-letter swaps. */
  a?: string;
  b?: string;
}

export interface ReadError extends Classification {
  /** Index of the word in the tokenised passage. */
  k: number;
  /** The word as printed. */
  ref: string;
  /** What was heard; absent for a skipped word. */
  said?: string;
  overruled?: boolean;
}

export interface ReadScore {
  /** Words in the passage. */
  words: number;
  /** Words up to the last one the reader reached. */
  reached: number;
  correct: number;
  errors: ReadError[];
  selfCorrections: number;
  repetitions: number;
  seconds: number;
  accuracy: number;
  wcpm: number;
}

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
export const PUNCT = /[«»"“”'‘’.,،؛;:!?؟()[\]\-—…]/g;

export function stripDiacritics(s: string): string {
  return s.replace(DIACRITICS, "");
}

// Invisible format characters (the Arabic letter mark, right-to-left marks, zero-width joiners, a BOM).
// Recognisers can put one before or inside a word: the word looks right on screen but no longer matches.
const INVISIBLE = /\p{Cf}/gu;

/** Lenient normalisation: speech recognisers drop harakat and are inconsistent on hamza seats and ta marbuta. */
export function norm(w: string): string {
  // NFKC turns presentation forms (ﺫﻫﺐ, ﻻ) back into plain letters.
  return stripDiacritics(w.normalize("NFKC").replace(INVISIBLE, ""))
    .replace(PUNCT, "")
    // Persian and Urdu forms of yeh, kaf and heh, which some keyboards and recognisers write.
    .replace(/[یې]/g, "ي")
    .replace(/ک/g, "ك")
    .replace(/[ەہھ]/g, "ه")
    .trim()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

export function lev(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let cur = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

/**
 * Connected speech: the ال after a vowel is silent (إِلَى السُّوقِ is said ila-s-sūq), so a recogniser
 * may write the word with or without it. Either way the child read it.
 */
const noAl = (w: string) => w.replace(/^([وف]?)ال(?=..)/, "$1");
export function same(r: string, h: string): boolean {
  return r === h || noAl(r) === noAl(h);
}

export function sim(a: string, b: string): number {
  const L = Math.max(a.length, b.length) || 1;
  return 1 - lev(a, b) / L;
}

export function tokenizePassage(text: string): Token[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((disp) => ({ disp, n: norm(disp) }))
    .filter((t) => t.n.length > 0);
}

export function tokenizeTranscript(text: string): string[] {
  const raw = text.split(/\s+/).map(norm).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    // Recognisers sometimes split the conjunction و from its word.
    if (raw[i] === "و" && i + 1 < raw.length) {
      out.push("و" + raw[i + 1]);
      i++;
    } else out.push(raw[i]);
  }
  return out;
}

/** Word-level alignment by weighted edit distance. Returns operations in passage order. */
export function align(ref: Token[], hyp: string[]): Op[] {
  const n = ref.length, m = hyp.length;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const B = Array.from({ length: n + 1 }, () => new Int8Array(m + 1)); // 0 diag, 1 ref skipped, 2 extra hyp
  for (let i = 1; i <= n; i++) { D[i][0] = i; B[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = j * 0.9; B[0][j] = 2; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const r = ref[i - 1].n, h = hyp[j - 1];
      const c = same(r, h) ? 0 : 1 + (1 - sim(r, h)) * 0.85; // similar words prefer substitution
      let best = D[i - 1][j - 1] + c, b = 0;
      if (D[i - 1][j] + 1 < best) { best = D[i - 1][j] + 1; b = 1; }
      if (D[i][j - 1] + 0.9 < best) { best = D[i][j - 1] + 0.9; b = 2; }
      D[i][j] = best;
      B[i][j] = b;
    }
  }
  // Same total cost, earliest finish: when the heard words fit equally well ending at several places
  // (a repeated word: سالم … سالم), take the copy the reader is at, not a later one.
  let end = n;
  for (let i = n - 1; i >= 0; i--) if (D[i][m] + (n - i) <= D[end][m] + (n - end) + 1e-9) end = i;
  const ops: Op[] = [];
  for (let k = n; k > end; k--) ops.push({ type: "omit", ref: ref[k - 1], k: k - 1 });
  let i = end, j = m;
  while (i > 0 || j > 0) {
    const b = B[i][j];
    if (i > 0 && j > 0 && b === 0) {
      ops.push({ type: same(ref[i - 1].n, hyp[j - 1]) ? "ok" : "sub", ref: ref[i - 1], k: i - 1, hyp: hyp[j - 1], hi: j - 1 });
      i--; j--;
    } else if (i > 0 && (j === 0 || b === 1)) {
      ops.push({ type: "omit", ref: ref[i - 1], k: i - 1 });
      i--;
    } else {
      ops.push({ type: "ins", hyp: hyp[j - 1] });
      j--;
    }
  }
  ops.reverse();
  // A word boundary heard in the wrong place (مَعًا فِي → "مع انف"): two misreads in a row whose letters,
  // long vowels and the tanween n aside, match as a pair were read right.
  const skel = (w: string) => w.replace(/[اويىهن]/g, "");
  for (let x = 0; x + 1 < ops.length; x++) {
    const a = ops[x], b = ops[x + 1];
    if (a.type === "sub" && b.type === "sub") {
      const want = skel(a.ref.n + b.ref.n);
      if (want.length >= 3 && want === skel(a.hyp + b.hyp)) { (a as { type: string }).type = "ok"; (b as { type: string }).type = "ok"; }
    }
  }
  // Words after the last word actually reached are "not reached", not omissions.
  let lastReached = -1;
  ops.forEach((o, idx) => { if ("ref" in o && o.type !== "omit") lastReached = idx; });
  ops.forEach((o, idx) => { if (o.type === "omit" && idx > lastReached) (o as { type: string }).type = "nr"; });
  // Insertions: label repetitions and self-corrections, which are not penalised.
  ops.forEach((o, idx) => {
    if (o.type !== "ins") return;
    const next = ops.slice(idx + 1).find((x) => "ref" in x);
    const prev = ops.slice(0, idx).reverse().find((x) => "ref" in x);
    if ((prev && prev.type === "ok" && prev.ref.n === o.hyp) || (next && next.type === "ok" && next.ref.n === o.hyp)) {
      o.kind = "repetition";
    } else if (next && next.type === "ok" && sim(next.ref.n, o.hyp) >= 0.5) o.kind = "self-correction";
    else o.kind = "extra word";
  });
  return ops;
}

/* ---------- Arabic error taxonomy ---------- */
// Direction matters for dialect: the first letter is the Standard one, the second is what home dialect says.
const DIALECT_PAIRS: [string, string][] = [["ث", "ت"], ["ث", "س"], ["ذ", "د"], ["ذ", "ز"], ["ظ", "ض"], ["ظ", "ز"], ["ق", "ا"], ["ق", "ء"]];
const EMPHATIC_PAIRS: [string, string][] = [["ط", "ت"], ["ص", "س"], ["ض", "د"], ["ظ", "ذ"], ["ق", "ك"], ["ح", "ه"], ["ع", "ا"], ["ع", "ء"]];
const DOT_GROUPS = ["بتثني", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق"];

function pairIn(list: [string, string][], a: string, b: string): boolean {
  return list.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

export function classify(target: string, heard: string | undefined): Classification {
  if (heard === undefined) return { cat: "omission" };
  const t = target, r = heard;
  if (t.length === r.length) {
    const diffs = [...t].map((c, i) => (c !== r[i] ? i : -1)).filter((i) => i >= 0);
    if (diffs.length === 1) {
      const a = t[diffs[0]], b = r[diffs[0]];
      if (DIALECT_PAIRS.some(([x, y]) => x === a && y === b)) return { cat: "dialect", a, b };
      if (pairIn(EMPHATIC_PAIRS, a, b)) return { cat: "emphatic", a, b };
      if (DOT_GROUPS.some((g) => g.includes(a) && g.includes(b))) return { cat: "dots", a, b };
    }
  }
  // A dropped or changed final letter (tanween alif, case ending) is an ending slip.
  if (Math.abs(t.length - r.length) <= 1 && Math.min(t.length, r.length) >= 3) {
    const endOnly = t.length === r.length ? t.slice(0, -1) === r.slice(0, -1) : t.startsWith(r) || r.startsWith(t);
    if (endOnly) return { cat: "ending" };
  }
  const strip = (s: string) => s.replace(/[اوي]/g, "");
  if (strip(t) === strip(r)) return { cat: "longvowel" };
  const L = Math.min(t.length, r.length);
  if (L >= 3 && t.slice(0, L - 1) === r.slice(0, L - 1)) return { cat: "ending" };
  if (t[0] === r[0] && sim(t, r) <= 0.65) return { cat: "guess" };
  return { cat: "other" };
}

/** Scores a finished read. `seconds` is the time spent reading. */
export function scoreOps(tokens: Token[], ops: Op[], seconds: number): ReadScore {
  const secs = Math.max(1, seconds);
  let reached = 0, correct = 0;
  const errors: ReadError[] = [];
  let selfCorrections = 0, repetitions = 0;
  for (const o of ops) {
    if (o.type === "ins") {
      if (o.kind === "self-correction") selfCorrections++;
      else if (o.kind === "repetition") repetitions++;
      continue;
    }
    if (o.type === "nr") continue;
    reached++;
    if (o.type === "ok") correct++;
    else if (o.type === "sub") errors.push({ k: o.k, ref: o.ref.disp.replace(PUNCT, ""), said: o.hyp, ...classify(o.ref.n, o.hyp) });
    else errors.push({ k: o.k, ref: o.ref.disp.replace(PUNCT, ""), ...classify(o.ref.n, undefined) });
  }
  return {
    words: tokens.length,
    reached,
    correct,
    errors,
    selfCorrections,
    repetitions,
    seconds: Math.round(secs * 10) / 10,
    accuracy: reached ? correct / reached : 0,
    wcpm: correct / (secs / 60),
  };
}

export function scoreRead(passage: string, transcript: string, seconds: number): ReadScore {
  const tokens = tokenizePassage(passage);
  return scoreOps(tokens, align(tokens, tokenizeTranscript(transcript)), seconds);
}

/** Running-record accuracy bands. */
export type Band = "independent" | "instructional" | "frustration";
export function band(accuracyPct: number): Band {
  return accuracyPct >= 95 ? "independent" : accuracyPct >= 90 ? "instructional" : "frustration";
}

export type Outcome = "good" | "warn" | "crit";
/** How a single read went, against the passage's benchmark. */
export function readOutcome(accuracy: number, wcpm: number, benchmark: number): Outcome {
  const b = band(accuracy * 100);
  if (b === "independent" && wcpm >= benchmark) return "good";
  return b === "frustration" ? "crit" : "warn";
}

/** Accuracy and pace once the teacher has overruled some marks. */
export function adjusted(r: { reached: number; correct: number; seconds: number; errors: ReadError[] }) {
  const over = r.errors.filter((e) => e.overruled).length;
  const cor = r.correct + over;
  return {
    correct: cor,
    accuracy: r.reached ? cor / r.reached : 0,
    wcpm: cor / (Math.max(1, r.seconds) / 60),
  };
}
