/**
 * Talaqa comprehension quiz: multiple-choice questions about a passage, and how a child's
 * answers are checked and counted.
 *
 * Pure TypeScript with no imports, so the same file runs in the browser (the quiz screen)
 * and in the Supabase Edge Function (the answers that are stored).
 */

export interface QuizQuestion {
  /** "find": the answer is written in the passage. "think": it has to be worked out. */
  t: "find" | "think";
  /** The question, in vowelled Arabic. */
  q: string;
  /** The question in English, for the teacher. */
  en: string;
  /** The choices, two to four. */
  o: string[];
  /** Index of the right choice. */
  a: number;
  /** Words from the passage that prove the answer, copied exactly; "" when none. */
  ev: string;
}

/** The choices a child tapped for one question, in order. The first is the one that counts. */
export type Tried = number[];

export const MAX_QUESTIONS = 4;
/** A child gets two tries; after that the right answer is shown. */
export const MAX_TRIES = 2;

/**
 * Keeps only well-formed questions: two to four non-empty choices, one of them right.
 * Proof words that are not in the passage are dropped (the question stays).
 */
export function cleanQuiz(raw: unknown, body: string): QuizQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: QuizQuestion[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    if (typeof r.q !== "string" || !r.q.trim()) continue;
    if (!Array.isArray(r.o) || r.o.length < 2 || r.o.length > 4) continue;
    const o = r.o.map((c) => (typeof c === "string" ? c.trim() : ""));
    if (o.some((c) => !c)) continue;
    const a = r.a;
    if (typeof a !== "number" || !Number.isInteger(a) || a < 0 || a >= o.length) continue;
    const ev = typeof r.ev === "string" && r.ev.trim() && body.includes(r.ev.trim()) ? r.ev.trim() : "";
    out.push({
      t: r.t === "think" ? "think" : "find",
      q: r.q.trim(),
      en: typeof r.en === "string" ? r.en.trim() : "",
      o,
      a,
      ev,
    });
    if (out.length === MAX_QUESTIONS) break;
  }
  return out;
}

/**
 * Checks a child's answers against the quiz. One list of tries per question: one or two
 * different choices, and a second try only after a wrong first one. Returns null when the
 * answers do not fit the quiz.
 */
export function checkAnswers(quiz: QuizQuestion[], answers: unknown): Tried[] | null {
  if (!Array.isArray(answers) || answers.length !== quiz.length || !quiz.length) return null;
  const out: Tried[] = [];
  for (let i = 0; i < quiz.length; i++) {
    const t = answers[i], q = quiz[i];
    if (!Array.isArray(t) || t.length < 1 || t.length > MAX_TRIES) return null;
    if (!t.every((k) => typeof k === "number" && Number.isInteger(k) && k >= 0 && k < q.o.length)) return null;
    if (new Set(t).size !== t.length) return null;
    if (t.length > 1 && t[0] === q.a) return null;
    out.push(t.slice() as number[]);
  }
  return out;
}

/** How many questions were answered right on the first try. */
export function quizRight(quiz: QuizQuestion[], answers: Tried[]): number {
  return quiz.reduce((n, q, i) => n + (answers[i] && answers[i][0] === q.a ? 1 : 0), 0);
}

/** The sentence of the passage that the proof words come from (or the proof words alone). */
export function evSentence(body: string, ev: string): string {
  if (!ev) return "";
  const sents = body.match(/[^.!?؟»]+[.!?؟»]+|[^.!?؟»]+$/g) || [body];
  return (sents.find((s) => s.includes(ev)) || ev).trim();
}
