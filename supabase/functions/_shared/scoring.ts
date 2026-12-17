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
  /** Every way a recogniser may write this word when it is read right (see readings). */
  ok?: Set<string>;
}

export type Op =
  | {
    type: "ok" | "sub"; ref: Token; k: number; hyp: string;
    /** Index of the heard word (the last one, where a word was heard in two pieces). */ hi: number;
    /** Index of the first piece, where a word was heard in two pieces. */ h0?: number;
  }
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

/**
 * The spelling a word is compared in: no ال, no hamza on the line (رءا, رآ and رأى are one word to the
 * ear), and a doubled letter written once (a shadda the recogniser spelt out).
 */
export const canon = (w: string): string => noAl(w).replace(/ء/g, "").replace(/(.)\1+/g, "$1");

/**
 * Every way a recogniser writes a word that was read right. It writes what it hears, without harakat,
 * so one reading comes back spelt several ways: a tanween as a written ن (سالمن) or without its alif
 * (برتقال for بُرْتُقَالًا), a final short vowel heard long (جدهي for جَدِّهِ, الحليبة for الْحَلِيبَ),
 * the ى said as ا (رأا for رَأَى), a ة said as ت, and a short vowel inside the word heard long, as it is
 * when a child reads slowly (جديه for جَدِّهِ), one at a time.
 */
export function readings(disp: string): Set<string> {
  const w = disp.normalize("NFKC").replace(INVISIBLE, "").replace(PUNCT, "").replace(/[\u0652\u0670\u06E1]+$/, "");
  const n = norm(w);
  const out = new Set([n]);
  if (!n) return out;
  if (/[\u064B-\u064D]/.test(w)) {
    const bare = /\u064Bا$|ا\u064B$/.test(w) ? n.slice(0, -1) : n;
    out.add(bare);
    out.add(bare + "ن");
  }
  const end = w.match(/[\u064E-\u0650]$/)?.[0];
  if (end) for (const v of end === "\u064E" ? ["ا", "ه"] : end === "\u064F" ? ["و"] : ["ي"]) out.add(n + v);
  if (/ى$/.test(w.replace(/\p{M}+$/u, ""))) out.add(n.slice(0, -1) + "ا");
  if (/ة$/.test(w.replace(/\p{M}+$/u, ""))) out.add(n.slice(0, -1) + "ت");
  const parts = [...w.matchAll(/\P{M}\p{M}*/gu)].map((m) => m[0]);
  parts.slice(0, -1).forEach((p, i) => {
    const v = p.match(/[\u064E-\u0650]/)?.[0];
    if (v) out.add(norm([...parts.slice(0, i + 1), v === "\u064E" ? "ا" : v === "\u064F" ? "و" : "ي", ...parts.slice(i + 1)].join("")));
  });
  for (const x of [...out]) out.add(canon(x));
  return out;
}

// The consonants of a word: what is left when the listener's guesses at vowels, hamza, tanween and
// ending are taken away.
const bones = (w: string) => canon(w).replace(/[اويىهنةء]/g, "");

/**
 * Words of the story said as one, as connected speech runs them (سَالِمٌ مَعَ → sālimum-maʿa,
 * إِلَى السُّوقِ → ilas-sūq), and written as one word: the same consonants, give or take one.
 * Never when the heard word is one of them on its own: then the others were skipped.
 */
function runTogether(words: Token[], h: string): boolean {
  if (h.length < 4 || words.some((w) => matches(w, h))) return false;
  if (words.length === 2) for (let x = 2; x <= h.length - 2; x++) if (matches(words[0], h.slice(0, x)) && matches(words[1], h.slice(x))) return true;
  const want = words.map((w) => bones(w.n)).join("").replace(/(.)\1+/g, "$1"), got = bones(h);
  if (want.length < 3 || got.length < want.length) return false;
  return lev(want, got) <= (want.length >= 4 ? 1 : 0);
}

/** The heard word is this word of the story, read right. */
export function matches(t: Token, h: string): boolean {
  // Cut off: the start of this word.
  if (h.endsWith(PIECE)) { const p = h.slice(0, -1); return t.n.startsWith(p) || noAl(t.n).startsWith(noAl(p)); }
  if (same(t.n, h)) return true;
  t.ok ??= readings(t.disp);
  return t.ok.has(h) || t.ok.has(canon(h));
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

const ARABIC = /[\u0621-\u064A\u0671-\u06D3]/;
const DIGITS: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" };
// A recogniser may write a number read aloud as digits.
const NUMBERS: Record<string, string> = {
  "1": "واحد", "2": "اثنان", "3": "ثلاث", "4": "اربع", "5": "خمس", "6": "ست", "7": "سبع", "8": "ثماني", "9": "تسع", "10": "عشر",
};

const CUT = /[\u0621-\u064A\u064B-\u0652](?:[-\u0640]+|\.\.\.|…)\p{P}*$/u;
/** Marks a heard word that was cut off: the start of a word (see matches). */
export const PIECE = "\u2026";

export function tokenizeTranscript(text: string): string[] {
  const raw = text
    // Sound tags the recogniser adds ([ضحك], (music)) were not read.
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, " ")
    .replace(/[٠-٩]/g, (d) => DIGITS[d])
    .split(/\s+/)
    .map((w) => (/^\d+$/.test(w.replace(PUNCT, "")) ? NUMBERS[w.replace(PUNCT, "")] ?? "" : w))
    // Words in another script (a stretch the recogniser took for English) are not words of the story.
    .filter((w) => ARABIC.test(w.normalize("NFKC")))
    // A word the listener heard cut off, where it closed a phrase inside it: "جمي-", "سـ...", "كان…".
    .map((w) => (CUT.test(w) && norm(w).length >= 2 ? norm(w) + PIECE : norm(w)))
    .filter(Boolean);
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
  // 0 diag, 1 ref skipped, 2 extra hyp, 3 one word heard in two pieces, 4 / 5 two / three words heard as one.
  const B = Array.from({ length: n + 1 }, () => new Int8Array(m + 1));
  for (let i = 1; i <= n; i++) { D[i][0] = i; B[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = j * 0.9; B[0][j] = 2; }
  // The listener closes a phrase every few seconds, and may close it inside a word (at the pause of a
  // doubled letter or a hamza: جد | ه). It also runs words together at times. Either way, read right.
  const SPLIT = 0.05;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const t = ref[i - 1], r = t.n, h = hyp[j - 1];
      const c = matches(t, h) ? 0 : 1 + (1 - sim(r, h)) * 0.85; // similar words prefer substitution
      let best = D[i - 1][j - 1] + c, b = 0;
      if (D[i - 1][j] + 1 < best) { best = D[i - 1][j] + 1; b = 1; }
      if (D[i][j - 1] + 0.9 < best) { best = D[i][j - 1] + 0.9; b = 2; }
      if (c && j > 1 && D[i - 1][j - 2] + SPLIT < best && matches(t, hyp[j - 2] + h)) { best = D[i - 1][j - 2] + SPLIT; b = 3; }
      if (c && i > 1 && D[i - 2][j - 1] + SPLIT < best && runTogether([ref[i - 2], t], h)) { best = D[i - 2][j - 1] + SPLIT; b = 4; }
      if (c && i > 2 && D[i - 3][j - 1] + 2 * SPLIT < best && runTogether([ref[i - 3], ref[i - 2], t], h)) { best = D[i - 3][j - 1] + 2 * SPLIT; b = 5; }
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
      ops.push({ type: matches(ref[i - 1], hyp[j - 1]) ? "ok" : "sub", ref: ref[i - 1], k: i - 1, hyp: hyp[j - 1], hi: j - 1 });
      i--; j--;
    } else if (b === 3) {
      ops.push({ type: "ok", ref: ref[i - 1], k: i - 1, hyp: hyp[j - 2] + hyp[j - 1], hi: j - 1, h0: j - 2 });
      i--; j -= 2;
    } else if (b === 4 || b === 5) {
      for (let x = 1; x <= b - 2; x++) ops.push({ type: "ok", ref: ref[i - x], k: i - x, hyp: hyp[j - 1], hi: j - 1 });
      i -= b - 2; j--;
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
    // One of the pair may match on its own through another spelling (مع for مَعًا), the other not.
    const loose = (o: Op) => o.type === "sub" || (o.type === "ok" && o.h0 === undefined && !same(o.ref.n, o.hyp));
    if (loose(a) && loose(b) && (a.type === "sub" || b.type === "sub") && "hi" in a && "hi" in b && a.hi !== b.hi) {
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

/**
 * Scores a finished read. `seconds` is the time spent reading.
 *
 * `alsoRight` holds the words heard read right some other way: shown green at any moment of the read
 * (by either live listener), or heard right when the whole recording was checked afterwards by the full
 * speech-to-text model (the listen function's check). A word marked wrong, skipped or not reached that
 * is among them counts as right. Live listeners hear a few words at a time and mishear: in a recorded
 * read of the market story, read without a slip, the browser's recogniser heard رَأَى سَالِمٌ as
 * "واسألي من" and وَخُبْزًا سَاخِنًا as "وأخذ تسخين", where the full model heard every word right.
 * A false red costs a child more than a slip let through.
 */
export function scoreOps(tokens: Token[], ops: Op[], seconds: number, alsoRight?: Set<number>): ReadScore {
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
    // Not reached by the listener, but heard right another way (see alsoRight): read.
    if (o.type === "nr") { if (alsoRight?.has(o.k)) { reached++; correct++; } continue; }
    reached++;
    if (o.type === "ok" || alsoRight?.has(o.k)) correct++;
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

export function scoreRead(passage: string, transcript: string, seconds: number, alsoRight?: Iterable<number>): ReadScore {
  const tokens = tokenizePassage(passage);
  return scoreOps(tokens, align(tokens, tokenizeTranscript(transcript)), seconds, alsoRight && new Set(alsoRight));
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
