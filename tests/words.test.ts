import { beforeAll, describe, expect, it } from "vitest";
import { align, tokenizePassage, tokenizeTranscript } from "../supabase/functions/_shared/scoring.ts";
import { DEMO_BOOKS as BOOKS, DEMO_SLIPS } from "../src/app/demo-data.ts";

// The demo books with the slips Hala used to make, to put the live colours through their paces.
const DEMO_BOOKS = BOOKS.map((b) => ({ ...b, sim: DEMO_SLIPS[b.id] }));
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
  const memo = new Set<string>(), shown: { cls: string }[] = [], green = new Set<number>();
  return evts.map((_, k) => {
    const hyp = tokenizeTranscript(evts.slice(0, k + 1).map((e) => e.w).join(" "));
    return W.keepMarks(shown, W.keepGreen(green, W.liveStates(toks, align(toks, hyp), Infinity, memo))).map((s) => base(s.cls));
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

  it("shows a skipped word while the reader reads straight on, even after a guess had it green", () => {
    // Read without a pause, so the listener never locks a phrase in, and يَا جَدِّي read as يَا alone.
    // For a moment the listener guessed the word it expected (جدي), then heard what was read.
    const book = BOOKS.find((b) => b.id === "demo-B")!;
    const toks = tokenizePassage(book.body), k = toks.findIndex((t) => t.n === "جدي");
    const said = toks.map((t) => t.n);
    const memo = new Set<string>(), shown: { cls: string }[] = [];
    const frame = (hyp: string[]) => W.keepMarks(shown, W.liveStates(toks, align(toks, hyp), 0, memo)).map((s) => base(s.cls));
    for (let i = 1; i <= k + 1; i++) frame(said.slice(0, i));
    expect(frame(said.slice(0, k + 1))[k]).toBe("done ok");
    const skip = [...said.slice(0, k), ...said.slice(k + 1)];
    expect(frame(skip.slice(0, k + 1))[k]).toBe("done ok"); // one word on: too soon to say
    let last: string[] = [];
    for (let i = k + 2; i <= k + 6; i++) last = frame(skip.slice(0, i));
    expect(last[k]).toBe("done omit");
    expect(last.slice(0, k).every((c) => c === "done ok")).toBe(true);
  });
});

describe("live word colours from the microphone", () => {
  it("doesn't turn the word being spoken red until the reader has read on past it", () => {
    // The listener's half-heard guess at the newest word, twice in a row: still being read, so not red.
    const book = BOOKS.find((b) => b.id === "demo-B")!;
    const toks = tokenizePassage(book.body);
    const memo = new Set<string>(), shown: { cls: string }[] = [];
    const frame = (said: string) => W.keepMarks(shown, W.liveStates(toks, align(toks, tokenizeTranscript(said)), 0, memo)).map((s) => base(s.cls));
    frame("ذهب سالم مع جدو");
    expect(frame("ذهب سالم مع جدو")[3]).toBe("");
    // Heard right in the end: green, never red on the way.
    expect(frame("ذهب سالم مع جده إلى")[3]).toBe("done ok");
    // A real slip the reader has read past is shown.
    frame("ذهب سالم مع جده إلى السوء صباح");
    expect(frame("ذهب سالم مع جده إلى السوء صباح يوم")[5]).toBe("done bad");
  });
});

describe("when each word was said", () => {
  it("uses the listener's word times, joining a lone و to its word as the transcript does", () => {
    const t = W.wordTimes(3, [{ w: "قال", s: 0, e: 400 }, { w: "و", s: 500, e: 550 }, { w: "ابتسم", s: 560, e: 1000 }, { w: "الجد.", s: 1100, e: 1500 }], []);
    expect(t).toEqual([[0, 400], [500, 1000], [1100, 1500]]);
  });

  it("falls back to when each word showed up, a little before", () => {
    const t = W.wordTimes(2, null, [2000, NaN]);
    expect(t[0]![1]).toBeLessThan(2000);
    expect(t[0]![0]).toBeLessThan(t[0]![1]);
    expect(t[1]).toBeNull();
  });

  it("ignores the listener's times when its words don't match the transcript", () => {
    const t = W.wordTimes(2, [{ w: "قال", s: 0, e: 400 }], [1000, 2000]);
    expect(t[0]![1]).toBeLessThan(1000);
  });
});

describe("a second listener", () => {
  const toks = tokenizePassage("ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ");
  const live = (heard: string, tent = Infinity) => W.liveStates(toks, align(toks, tokenizeTranscript(heard)), tent);
  const boost = (st: ReturnType<Words["liveStates"]>, heard: string) => W.boostStates(st, align(toks, tokenizeTranscript(heard)));

  it("greens words it heard first, and moves the reader on", () => {
    const st = boost(live("ذهب سالم"), "ذهب سالم مع جده");
    expect(st.slice(0, 4).map((s) => base(s.cls))).toEqual(["done ok", "done ok", "done ok", "done ok"]);
    expect(st[3].cls).toMatch(/\bcur\b/);
    expect(st.filter((s) => /\bcur\b/.test(s.cls))).toHaveLength(1);
  });

  it("never runs far past the first listener", () => {
    const st = boost(live("ذهب"), "ذهب سالم مع جده إلى السوق صباح يوم");
    expect(st.map((s) => base(s.cls)).lastIndexOf("done ok")).toBe(4);
  });

  it("turns a word green that the first listener misheard or missed, when it heard the word right", () => {
    const st = boost(live("ذهب سالم مع جده إلى السوء صباح"), "ذهب سالم مع جده إلى السوق صباح");
    expect(base(st[5].cls)).toBe("done ok");
    expect(st[5].tip).toBeUndefined();
    const sk = boost(live("ذهب سالم جده إلى"), "ذهب سالم مع جده إلى");
    expect(base(sk[2].cls)).toBe("done ok");
  });

  it("leaves a red mark alone when it heard the word wrong too", () => {
    const st = boost(live("ذهب سالم مع جده إلى السوء صباح"), "ذهب سالم مع جده إلى الثوب صباح");
    expect(base(st[5].cls)).toBe("done bad");
  });

  it("never marks a word red itself", () => {
    const st = boost(live("ذهب سالم"), "ذهب سالم معا جده");
    expect(st.some((s) => /\b(bad|omit)\b/.test(s.cls))).toBe(false);
  });
});

describe("a word once green", () => {
  const toks = tokenizePassage("رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ. اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا.");
  const live = (heard: string) => W.liveStates(toks, align(toks, tokenizeTranscript(heard)));

  // From a recorded read: the second listener heard each word right and turned it green; the first
  // listener's phrase came back later as "واسألي من الخضارة والفواكه في ألوان جميلة اشتراك جدة طماطم
  // حمراء والبرتقال وأخذ تسخين", which turned those words red.
  it("stays green when a listener later hears it wrong", () => {
    const green = new Set<number>(), shown: { cls: string }[] = [];
    const show = (st: ReturnType<Words["liveStates"]>) => W.keepMarks(shown, W.keepGreen(green, st)).map((s) => base(s.cls));
    show(live("رأى سالم الخضار والفواكه بألوان جميلة"));
    show(live("رأى سالم الخضار والفواكه بألوان جميلة اشترى جده طماطم حمراء وبرتقالا وخبزا ساخنا"));
    const end = show(live("واسألي من الخضارة والفواكه في ألوان جميلة اشتراك جدة طماطم حمراء والبرتقال وأخذ تسخين"));
    expect(end.every((c) => c === "done ok")).toBe(true);
    expect([...green].sort((a, b) => a - b)).toEqual(toks.map((_, k) => k));
  });

  it("does not turn a word green that no listener heard right", () => {
    const green = new Set<number>();
    const st = W.keepGreen(green, live("رأى سالم الخضار والفواكه في ألوان"));
    expect(base(st[4].cls)).toBe("done bad");
    expect(green.has(4)).toBe(false);
  });
});
