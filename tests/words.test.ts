import { beforeAll, describe, expect, it } from "vitest";
import { align, tokenizePassage, tokenizeTranscript } from "../supabase/functions/_shared/scoring.ts";
import { DEMO_BOOKS } from "../src/app/demo-data.ts";
import { buildSimScript } from "../src/app/sim.ts";

// words.ts reads the page's language and motion settings when it loads.
type Words = typeof import("../src/app/words.ts");
let W: Words;
beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  g.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  W = await import("../src/app/words.ts");
});

const base = (cls: string) => cls.replace(/\s*\bcur\b/, "").trim();

/** Plays a demo read word by word, as the reading screen does, and returns every screen of colours. */
function frames(book: (typeof DEMO_BOOKS)[number]): string[][] {
  const toks = tokenizePassage(book.body);
  const { evts } = buildSimScript(book, toks);
  const memo = new Set<string>(), shown: { cls: string }[] = [];
  return evts.map((_, k) => {
    const hyp = tokenizeTranscript(evts.slice(0, k + 1).map((e) => e.w).join(" "));
    return W.keepMarks(shown, W.liveStates(toks, align(toks, hyp), Infinity, memo)).map((s) => base(s.cls));
  });
}

describe("live word colours", () => {
  it("never takes a word's colour away during a demo read, except to correct it", () => {
    for (const book of DEMO_BOOKS) {
      const fs = frames(book);
      for (let f = 1; f < fs.length; f++) {
        fs[f].forEach((cls, k) => {
          const was = fs[f - 1][k];
          if (!was) return;
          expect(cls, `${book.id} word ${k} at step ${f}`).not.toBe("");
          // The only change once marked: a self-corrected word turning from red to green.
          if (cls !== was) expect([was, cls], `${book.id} word ${k} at step ${f}`).toEqual(["done bad", "done ok"]);
        });
      }
    }
  });

  it("doesn't mark words ahead when a repeated word is matched further on", () => {
    // The cat story: "… عَلَى سَرِيرِي سَرِيرِي" once matched the repeat to كَثِيرًا and marked three
    // words in between as skipped.
    const cat = DEMO_BOOKS.find((b) => b.body.includes("سَرِيرِي"))!;
    expect(Object.values(cat.sim).some((m) => m.omit)).toBe(false);
    for (const f of frames(cat)) expect(f.filter((c) => c === "done omit"), f.join("|")).toEqual([]);
  });

  it("shows each demo slip in red by the end", () => {
    for (const book of DEMO_BOOKS) {
      const last = frames(book).at(-1)!;
      const toks = tokenizePassage(book.body);
      const marked = new Set(toks.map((t, k) => (last[k] === "done bad" || last[k] === "done omit" ? t.n : "")).filter(Boolean));
      const slips = Object.entries(book.sim).filter(([, m]) => m.sub || m.omit).map(([n]) => n);
      expect([...marked].sort(), book.id).toEqual(slips.sort());
    }
  });

  it("keeps a mark while the listener is unsure, and changes it when the word is marked again", () => {
    const shown: { cls: string }[] = [];
    W.keepMarks(shown, [{ cls: "done ok" }, { cls: "done ok cur" }]);
    expect(W.keepMarks(shown, [{ cls: "done ok" }, { cls: "" }]).map((s) => s.cls)).toEqual(["done ok", "done ok"]);
    expect(W.keepMarks(shown, [{ cls: "done ok" }, { cls: "done bad cur" }]).map((s) => s.cls)).toEqual(["done ok", "done bad cur"]);
  });
});
