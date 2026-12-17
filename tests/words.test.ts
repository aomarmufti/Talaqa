import { beforeAll, describe, expect, it } from "vitest";
import { align, scoreOps, tokenizePassage, tokenizeTranscript } from "../supabase/functions/_shared/scoring.ts";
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

  // A listener showed each word right first (green); later the phrase came back as "واسألي من الخضارة
  // والفواكه في ألوان جميلة اشتراك جدة طماطم حمراء والبرتقال وأخذ تسخين" (the browser's recogniser,
  // in a recorded read without a slip), which would have turned those words red.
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

describe("checking a read with the full model", () => {
  const MARKET = "ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ. رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ. اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا. فِي طَرِيقِ الْعَوْدَةِ، قَالَ سَالِمٌ: «شُكْرًا يَا جَدِّي، كَانَتْ رِحْلَةً مُمْتِعَةً!» ابْتَسَمَ الْجَدُّ وَقَالَ: «سَنَعُودُ مَعًا فِي الْأُسْبُوعِ الْقَادِمِ.»";
  const toks = tokenizePassage(MARKET);
  // A real read of the story, every word right. The browser's own recogniser heard it like this:
  const LIVE = "ذهب سالم مع الجدية إلى السوق صباح يوم الجمعة واسألي من الخضارة والفواكه في ألوان جميلة اشتراك جدة طماطم حمراء والبرتقال وأخذ تسخين في طريق العودة قال سالم شكرا يا جدي كانت رحلة ممتعة ابتسم الجد وقال سنعود معا في الأسبوع القادم";
  // ElevenLabs' full model (Scribe v2) heard the recording of the same read like this, with each word's times in seconds:
  const CHECK: [string, number, number][] = [["ذهب", 1.64, 2.02], ["سالم", 2.2, 2.7], ["مع", 3.14, 3.46], ["جده", 3.54, 4.2], ["إلى", 4.56, 4.74], ["السوق", 4.8, 5.38], ["صباح", 5.8, 6.2], ["يوم", 6.44, 6.78], ["الجمعة.", 6.8, 7.52], ["رأى", 10.42, 10.82], ["سالم", 10.98, 11.5], ["الخضار", 11.92, 12.98], ["والفواكه", 13.06, 14.04], ["بألوان", 14.32, 15.08], ["جميلة.", 15.28, 15.82], ["اشترى", 17.02, 17.66], ["جده", 17.78, 18.26], ["طماطم", 18.52, 19.2], ["حمراء", 19.56, 20.22], ["وبرتقالًا", 20.88, 22.5], ["وخبزًا", 22.72, 23.4], ["ساخنًا.", 23.72, 24.3], ["في", 24.96, 25.16], ["طريق", 25.26, 25.72], ["العودة", 25.78, 26.48], ["قال", 28.48, 28.72], ["سالم:", 28.9, 29.3], ["\"شكرًا", 29.32, 30.58], ["يا", 30.66, 30.84], ["جدي،", 30.94, 31.4], ["كانت", 32.1, 32.64], ["رحلة", 32.7, 33.28], ["ممتعة\".", 33.44, 34.02], ["ابتسم", 34.64, 35.32], ["الجد", 35.38, 35.92], ["وقال:", 36.08, 36.66], ["\"سنعود", 36.66, 37.94], ["معًا", 38.02, 38.4], ["في", 38.68, 38.82], ["الأسبوع", 38.84, 39.76], ["القادم\".", 39.76, 40.44]];
  const words = CHECK.map(([w, s, e]) => ({ w, s, e }));

  it("hears every word of a read without a slip, where the live listener marked many wrong", () => {
    const live = scoreOps(toks, align(toks, tokenizeTranscript(LIVE)), 42);
    expect(live.errors.length).toBeGreaterThan(5);
    const c = W.checkedRead(toks, words, 1000);
    expect(c.right.size).toBe(toks.length);
    const checked = scoreOps(toks, align(toks, tokenizeTranscript(LIVE)), 42, c.right);
    expect(checked.errors).toEqual([]);
    expect(checked.correct).toBe(41);
  });

  it("times each word in the recording, for playing it back", () => {
    const c = W.checkedRead(toks, words, 1000);
    expect(c.said[0]).toEqual([1000 + 1640, 1000 + 2020]);
    expect(c.said[13]).toEqual([1000 + 14320, 1000 + 15080]); // بِأَلْوَانٍ
    expect(c.said.every((w) => w !== null)).toBe(true);
  });

  it("leaves a real slip red: a word the full model also heard wrong", () => {
    const slip = words.map((x, i) => (i === 13 ? { ...x, w: "بالوانه" } : i === 15 ? { ...x, w: "اشتراك" } : x));
    const c = W.checkedRead(toks, slip, 0);
    const checked = scoreOps(toks, align(toks, tokenizeTranscript(LIVE)), 42, c.right);
    expect(checked.errors.map((e) => e.ref)).toEqual(["بِأَلْوَانٍ", "اشْتَرَى"]);
  });

  // The cloud listener (ElevenLabs realtime) on the same real read, replayed: as near as heard right.
  const CLOUD = 'ذهب سالمٌ مع جده إلى السوق صباح يوم الجمعة. رأى سالمٌ الخضار والفواكه بألوانٍ جميلة. اشترى جده طماطمًا حمراءً وبرتقالًا وخبزًا ساخنًا. في طريق العودة. قال سالمٌ: "شكرًا يا جدي". كانت رحلةً ممتعة. ابتسم الجد وقال: "سنعود معًا في الأسبوع القادم".';

  it("keeps a read without a slip whole when the cloud listener heard it", () => {
    const ops = align(toks, tokenizeTranscript(CLOUD));
    const right = W.checkCanClear(ops, W.checkedRead(toks, words, 0).right, true);
    expect(scoreOps(toks, ops, 42, right).errors).toEqual([]);
  });

  // A read of the story with five slips, spoken by a synthetic voice: زَهَبَ for ذَهَبَ, الشُّوقِ for السُّوقِ,
  // تَمَاتِمَ for طَمَاطِمَ, حَمْرَاءَ skipped, كَتَبَتْ for كَانَتْ. What the cloud listener heard, and what the
  // check heard (the live listen function's reply). The check wrote السوق: it heard the word it expected.
  const SLIP_CLOUD = 'ذهب سالم مع جده إلى الشوق صباح يوم الجمعة. رأى سالم الخضار والفواكه بألوان جميلة. اشترى جده تماثيمًا وبرتقالًا وخبزًا ساخنًا. في طريق العودة. قال سالم: "شكرا يا جدي، كتبت رحلة ممتعة." ابتسم الجد وقال... سنعود معاً في الأسبوع القادم.';
  const SLIP_CHECK = "ذهب سالم مع جده إلى السوق صباح يوم الجمعة. رأى سالم الخضار والفواكه بألوان جميلة. اشترى جده تماتما وبرتقالا وخبزا ساخنا. في طريق العودة، قال سالم: شكرًا يا جدي. كتبت رحلة ممتعة. ابتسم الجد وقال: سنعود معًا في الأسبوع القادم."
    .split(" ").map((w, i) => ({ w, s: i, e: i + 0.5 }));

  it("lets a letter swap the cloud listener heard stand, where the check heard the word it expected", () => {
    const ops = align(toks, tokenizeTranscript(SLIP_CLOUD));
    const c = W.checkedRead(toks, SLIP_CHECK, 0);
    expect(c.right.has(5)).toBe(true); // the check wrote السوق
    const errs = scoreOps(toks, ops, 40, W.checkCanClear(ops, c.right, true)).errors.map((e) => [e.ref, e.cat]);
    expect(errs).toEqual([["السُّوقِ", "dots"], ["طَمَاطِمَ", "other"], ["حَمْرَاءَ", "omission"], ["كَانَتْ", "guess"]]);
  });

  it("lets the check overrule every mark of a listener that hears Arabic poorly", () => {
    const ops = align(toks, tokenizeTranscript(SLIP_CLOUD));
    const c = W.checkedRead(toks, SLIP_CHECK, 0);
    const errs = scoreOps(toks, ops, 40, W.checkCanClear(ops, c.right, false)).errors.map((e) => e.ref);
    expect(errs).toEqual(["طَمَاطِمَ", "حَمْرَاءَ", "كَانَتْ"]);
  });

  it("checks nothing when the full model heard nothing", () => {
    const c = W.checkedRead(toks, [], 0);
    expect(c.right.size).toBe(0);
  });
});

describe("a listener that hears Arabic poorly", () => {
  const toks = tokenizePassage("رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ.");
  it("turns words green but none red while the child reads", () => {
    const st = W.greenOnly(W.liveStates(toks, align(toks, tokenizeTranscript("واسألي من الخضارة والفواكه في ألوان"))));
    expect(st.map((s) => base(s.cls))).not.toContain("done bad");
    expect(st.map((s) => base(s.cls))).not.toContain("done omit");
    expect(base(st[2].cls)).toBe("done ok");
    expect(st.filter((s) => /\bcur\b/.test(s.cls))).toHaveLength(1);
  });
});
