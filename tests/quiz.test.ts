import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkAnswers, cleanQuiz, evSentence, quizRight, type QuizQuestion } from "../supabase/functions/_shared/quiz.ts";
import { LIBRARY_QUIZ } from "../src/lib/library-quiz.ts";
import { DEMO_BOOKS } from "../src/app/demo-data.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const LIBRARY = read("../supabase/migrations/20261215000100_library.sql");
const COMPREHENSION = read("../supabase/migrations/20261216000000_comprehension.sql");

/** Library bodies by cover, from the library migration. */
function libraryBodies(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of LIBRARY.matchAll(/\(null, '[^']*',\s*'([^']*)',\s*\d+, '[^']*', '[^']*', '(\w+)'/g)) out[m[2]] = m[1];
  return out;
}

const Q: QuizQuestion = { t: "find", q: "س؟", en: "", o: ["أ", "ب", "ج"], a: 1, ev: "" };

describe("library quizzes", () => {
  const bodies = libraryBodies();

  it("cover every library story", () => {
    expect(Object.keys(bodies).sort()).toEqual(Object.keys(LIBRARY_QUIZ).sort());
  });

  it("are well formed, and every proof is copied exactly from its story", () => {
    for (const [cover, quiz] of Object.entries(LIBRARY_QUIZ)) {
      expect(cleanQuiz(quiz, bodies[cover]), cover).toEqual(quiz);
      for (const q of quiz) expect(q.ev, `${cover}: ${q.q}`).not.toBe("");
    }
  });

  it("match the database migration", () => {
    const sql: Record<string, unknown> = {};
    for (const m of COMPREHENSION.matchAll(/set quiz = '((?:[^']|'')*)'::jsonb,[\s\S]*?cover = '(\w+)'/g)) {
      sql[m[2]] = JSON.parse(m[1].replace(/''/g, "'"));
    }
    expect(sql).toEqual(LIBRARY_QUIZ);
  });

  it("fit the demo books", () => {
    for (const b of DEMO_BOOKS) {
      for (const q of LIBRARY_QUIZ[b.cover] ?? []) expect(b.body.includes(q.ev), `${b.id}: ${q.ev}`).toBe(true);
    }
  });
});

describe("cleanQuiz", () => {
  it("keeps good questions and drops broken ones", () => {
    const raw = [
      { t: "think", q: " لماذا؟ ", en: "Why?", o: ["x", "y"], a: 0, ev: "ذهب" },
      { q: "no choices", o: [], a: 0 },
      { q: "bad index", o: ["x", "y"], a: 2 },
      { q: "too many", o: ["1", "2", "3", "4", "5"], a: 0 },
      { q: "empty choice", o: ["x", " "], a: 0 },
      { t: "odd", q: "proof not in story", o: ["x", "y"], a: 1, ev: "طار" },
      null,
      "text",
    ];
    expect(cleanQuiz(raw, "ذهب سالم")).toEqual([
      { t: "think", q: "لماذا؟", en: "Why?", o: ["x", "y"], a: 0, ev: "ذهب" },
      { t: "find", q: "proof not in story", en: "", o: ["x", "y"], a: 1, ev: "" },
    ]);
    expect(cleanQuiz("nope", "")).toEqual([]);
  });

  it("keeps at most four questions", () => {
    expect(cleanQuiz(Array(6).fill(Q), "")).toHaveLength(4);
  });
});

describe("answers", () => {
  const quiz = [Q, { ...Q, a: 0 }];

  it("count only the first try", () => {
    const a = checkAnswers(quiz, [[1], [2, 0]]);
    expect(a).toEqual([[1], [2, 0]]);
    expect(quizRight(quiz, a!)).toBe(1);
    expect(quizRight(quiz, [[0, 1], [0]])).toBe(1);
  });

  it("reject answers that do not fit the quiz", () => {
    expect(checkAnswers(quiz, [[1]])).toBeNull(); // one list per question
    expect(checkAnswers(quiz, [[1], []])).toBeNull(); // at least one try
    expect(checkAnswers(quiz, [[1], [2, 1, 0]])).toBeNull(); // at most two
    expect(checkAnswers(quiz, [[1], [2, 2]])).toBeNull(); // different choices
    expect(checkAnswers(quiz, [[1], [0, 2]])).toBeNull(); // no second try after a right answer
    expect(checkAnswers(quiz, [[1], [3]])).toBeNull(); // a real choice
    expect(checkAnswers(quiz, [[1], ["0"]])).toBeNull();
    expect(checkAnswers([], [])).toBeNull();
    expect(checkAnswers(quiz, "x")).toBeNull();
  });
});

describe("evSentence", () => {
  it("finds the sentence the proof comes from", () => {
    const body = "عِنْدِي قِطَّةٌ. اسْمُهَا لُولُو. لَوْنُهَا أَبْيَضُ.";
    expect(evSentence(body, "لُولُو")).toBe("اسْمُهَا لُولُو.");
    expect(evSentence(body, "")).toBe("");
    expect(evSentence(body, "غائب")).toBe("غائب");
  });
});
