import { describe, expect, it } from "vitest";
import {
  adjusted,
  align,
  band,
  classify,
  norm,
  readOutcome,
  scoreRead,
  tokenizePassage,
  tokenizeTranscript,
} from "../supabase/functions/_shared/scoring.ts";

const MARKET =
  "ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ. رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ.";

describe("normalisation", () => {
  it("strips harakat and punctuation and unifies hamza seats and ta marbuta", () => {
    expect(norm("الْجُمُعَةِ.")).toBe("الجمعه");
    expect(norm("«شُكْرًا")).toBe("شكرا");
    expect(norm("إِلَى")).toBe("الي");
  });

  it("ignores invisible marks and odd letter forms a recogniser adds, so the word still matches", () => {
    const ok = (said: string) => scoreRead("ذَهَبَ سَالِمٌ", said, 5).errors;
    expect(ok("\u061Cذهب سالم")).toEqual([]); // Arabic letter mark
    expect(ok("\u200Fذهب\u200F سالم")).toEqual([]); // right-to-left marks
    expect(ok("ذ\u200Cهب سالم")).toEqual([]); // zero-width non-joiner
    expect(ok("\uFEBB\uFEEB\uFE91 سالم".replace("\uFEBB", "\uFEAB"))).toEqual([]); // presentation forms
    expect(ok("ذھب سالم")).toEqual([]); // Urdu heh
    expect(ok("دهب سالم")).toHaveLength(1); // a real slip is still a slip
  });

  it("re-attaches a split conjunction و", () => {
    expect(tokenizeTranscript("و الفواكه")).toEqual(["والفواكه"]);
  });
});

describe("classify", () => {
  it("reads ذ as د as a home-dialect sound, with the Standard letter first", () => {
    expect(classify("ذهب", "دهب")).toEqual({ cat: "dialect", a: "ذ", b: "د" });
  });
  it("treats the reverse swap as a heavy/light or dots slip, not dialect", () => {
    expect(classify("دهب", "ذهب").cat).toBe("dots");
  });
  it("finds emphatic swaps", () => {
    expect(classify("صباح", "سباح")).toEqual({ cat: "emphatic", a: "ص", b: "س" });
  });
  it("finds a dropped ending", () => {
    expect(classify("حقلا", "حقل").cat).toBe("ending");
  });
  it("finds a dropped long vowel", () => {
    expect(classify("سنوات", "سنوت").cat).toBe("longvowel");
  });
  it("marks a skipped word as omission", () => {
    expect(classify("الجد", undefined).cat).toBe("omission");
  });
});

describe("align and score", () => {
  it("scores a perfect read", () => {
    const words = tokenizePassage(MARKET).length;
    const r = scoreRead(MARKET, MARKET, 60);
    expect(r.reached).toBe(words);
    expect(r.correct).toBe(words);
    expect(r.errors).toHaveLength(0);
    expect(r.accuracy).toBe(1);
    expect(r.wcpm).toBe(words);
  });

  it("does not count unread words at the end as errors", () => {
    const r = scoreRead(MARKET, "ذهب سالم مع جده", 10);
    expect(r.reached).toBe(4);
    expect(r.errors).toHaveLength(0);
  });

  it("classifies a dialect substitution and a skipped word", () => {
    const r = scoreRead(MARKET, "دهب سالم مع جده الى السوق سباح الجمعه", 30);
    const cats = r.errors.map((e) => e.cat);
    expect(cats).toContain("dialect");
    expect(cats).toContain("emphatic");
    expect(cats).toContain("omission"); // يوم was skipped
    expect(r.errors.find((e) => e.cat === "dialect")).toMatchObject({ ref: "ذَهَبَ", said: "دهب", k: 0 });
  });

  it("does not penalise repetitions or self-corrections", () => {
    const toks = tokenizePassage("ذَهَبَ سَالِمٌ مَعَ جَدِّهِ");
    const ops = align(toks, tokenizeTranscript("ذهب سالم سالم مع جد جده"));
    const extras = ops.filter((o) => o.type === "ins").map((o) => (o.type === "ins" ? o.kind : ""));
    expect(extras).toEqual(["repetition", "self-correction"]);
    const r = scoreRead("ذَهَبَ سَالِمٌ مَعَ جَدِّهِ", "ذهب سالم سالم مع جد جده", 6);
    expect(r.errors).toHaveLength(0);
    expect(r.repetitions).toBe(1);
    expect(r.selfCorrections).toBe(1);
  });
  it("accepts a silent ال in connected speech (إِلَى السُّوقِ said ila-s-sūq)", () => {
    const r = scoreRead("إِلَى السُّوقِ صَبَاحَ", "الى سوق صباح", 3);
    expect(r.errors).toHaveLength(0);
    expect(scoreRead("وَالْفَوَاكِهَ", "وفواكه", 1).errors).toHaveLength(0);
  });

  it("still flags a different word that happens to start with ال", () => {
    const r = scoreRead("ذَهَبَ إِلَى السُّوقِ", "ذهب الى البيت", 3);
    expect(r.errors.map((e) => e.ref)).toEqual(["السُّوقِ"]);
  });

  it("accepts a word boundary heard in the wrong place (مَعًا فِي → مع انف)", () => {
    const r = scoreRead("سَنَعُودُ مَعًا فِي الْأُسْبُوعِ", "سنعود مع انف الاسبوع", 4);
    expect(r.errors).toHaveLength(0);
  });

  it("keeps two real misreads in a row as errors", () => {
    const r = scoreRead("صَبَاحَ يَوْمِ الْجُمُعَةِ", "سباح نوم الجمعه", 3);
    expect(r.errors.map((e) => e.ref)).toEqual(["صَبَاحَ", "يَوْمِ"]);
  });
});

describe("bands and overrules", () => {
  it("bands accuracy like a running record", () => {
    expect(band(96)).toBe("independent");
    expect(band(92)).toBe("instructional");
    expect(band(85)).toBe("frustration");
  });
  it("judges a read against its benchmark", () => {
    expect(readOutcome(0.97, 70, 60)).toBe("good");
    expect(readOutcome(0.97, 50, 60)).toBe("warn");
    expect(readOutcome(0.8, 70, 60)).toBe("crit");
  });
  it("adds overruled marks back as correct", () => {
    const a = adjusted({
      reached: 10,
      correct: 8,
      seconds: 30,
      errors: [{ k: 1, ref: "x", cat: "other", overruled: true }, { k: 2, ref: "y", cat: "other" }],
    });
    expect(a.correct).toBe(9);
    expect(a.accuracy).toBeCloseTo(0.9);
    expect(a.wcpm).toBeCloseTo(18);
  });
});

describe("repeated words", () => {
  const CAT = "عِنْدِي قِطَّةٌ صَغِيرَةٌ. اسْمُهَا لُولُو. لَوْنُهَا أَبْيَضُ. تُحِبُّ لُولُو الْحَلِيبَ. تَنَامُ لُولُو عَلَى سَرِيرِي.";

  it("matches a repeated word to the copy the reader is at, not a later one", () => {
    const r = scoreRead(CAT, "عندي قطه صغيره اسمها لولو", 10);
    expect(r.reached).toBe(5);
    expect(r.correct).toBe(5);
    expect(r.errors).toEqual([]);
  });

  it("gives each matched word the index of the word heard", () => {
    const tokens = tokenizePassage(CAT);
    const ops = align(tokens, tokenizeTranscript("عندي قطه سغيره"));
    const matched = ops.filter((o) => o.type === "ok" || o.type === "sub");
    expect(matched.map((o) => ("hi" in o ? o.hi : -1))).toEqual([0, 1, 2]);
  });
});

describe("a story read right, however the listener spells it", () => {
  const errs = (said: string) => scoreRead(MARKET, said, 20).errors.map((e) => `${e.ref}←${e.said ?? ""}`);
  const RIGHT = "ذهب سالم مع جده إلى السوق صباح يوم الجمعة. رأى سالم الخضار والفواكه بألوان جميلة.";

  it("reads the story right as no errors", () => {
    expect(errs(RIGHT)).toEqual([]);
  });

  it("accepts a word the listener heard in two pieces, closing a phrase inside it", () => {
    // The hold of the doubled د in جَدِّهِ and the catch of the hamza in رَأَى.
    expect(errs(RIGHT.replace("جده", "جد ه").replace("رأى", "رأ ى"))).toEqual([]);
  });

  it("accepts two words the listener ran together", () => {
    expect(errs(RIGHT.replace("يوم الجمعة", "يومالجمعة"))).toEqual([]);
  });

  it("accepts the other ways a word read right is written", () => {
    expect(errs(RIGHT.replace(/سالم/g, "سالمن"))).toEqual([]); // tanween written as ن
    expect(errs(RIGHT.replace("جده", "جدهي"))).toEqual([]); // the -hi of جَدِّهِ written long
    expect(errs(RIGHT.replace("رأى", "رءا"))).toEqual([]);
    expect(errs(RIGHT.replace("رأى", "رآ"))).toEqual([]);
    expect(errs(RIGHT.replace("الخضار", "الخضارة"))).toEqual([]); // the -a of الْخُضَارَ heard as ة
    expect(scoreRead("اشْتَرَى بُرْتُقَالًا وَخُبْزًا سَاخِنًا", "اشترى برتقال وخبز ساخن", 5).errors).toEqual([]);
  });

  it("accepts words run together as connected speech runs them", () => {
    // سَالِمٌ مَعَ جَدِّهِ is said sālimum-maʿa jaddihi, and إِلَى السُّوقِ ilas-sūq.
    expect(errs(RIGHT.replace("سالم مع", "سالممع"))).toEqual([]);
    expect(errs(RIGHT.replace("سالم مع جده", "سالممعجده"))).toEqual([]);
    expect(errs(RIGHT.replace("إلى السوق", "للسوق"))).toEqual([]);
    expect(errs(RIGHT.replace("إلى السوق", "لسوق"))).toEqual([]);
    // But a word skipped is still skipped.
    expect(errs(RIGHT.replace("مع ", ""))).toEqual(["مَعَ←"]);
    expect(errs(RIGHT.replace("سالم مع", "سالم"))).toEqual(["مَعَ←"]);
  });

  it("ignores sound tags and words in another script", () => {
    expect(errs(RIGHT.replace("الخضار", "[صوت ضحك] الخضار (music) OK"))).toEqual([]);
    expect(tokenizeTranscript("عمري ٨ سنوات")).toEqual(["عمري", "ثماني", "سنوات"]);
  });

  it("still marks real slips", () => {
    const slip = (ref: string, said: string) => scoreRead(`${ref} كَانَ`, `${said} كان`, 5).errors.length;
    for (const [ref, said] of [
      ["الْحَلِيبَ", "الجليب"], ["الْخُضَارَ", "الحضار"], ["يَحْرُسُ", "يجرس"], ["كَثِيرًا", "كبيرا"], ["سَنَعُودُ", "سعيد"],
      ["لَنْدَن", "لبنان"], ["سَنَوَاتٍ", "ساعات"], ["ذَهَبَ", "دهب"], ["صَبَاحَ", "سباح"], ["جَدِّهِ", "جدي"], ["سَالِمٌ", "سليم"],
    ]) expect(slip(ref, said), `${ref} read as ${said}`).toBe(1);
  });
});

describe("words shown green during the read", () => {
  const STORY = "ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ. رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ. اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا.";
  // What the first listener heard in a recorded read, where every word was read right.
  const HEARD = "ذهب سالم مع الجدية إلى السوق صباح يوم الجمعة واسألي من الخضارة والفواكه في ألوان جميلة اشتراك جدة طماطم حمراء والبرتقال وأخذ تسخين";

  it("count as right, though the first listener heard them wrong", () => {
    const alone = scoreRead(STORY, HEARD, 30);
    expect(alone.errors.map((e) => e.ref)).toEqual(["رَأَى", "سَالِمٌ", "بِأَلْوَانٍ", "اشْتَرَى", "وَخُبْزًا", "سَاخِنًا"]);
    // Words 9, 10, 13, 15, 20 and 21 were heard right some other way (shown green, or by the check).
    const both = scoreRead(STORY, HEARD, 30, [9, 10, 13, 15, 20, 21]);
    expect(both.errors).toEqual([]);
    expect(both.correct).toBe(both.reached);
    const one = scoreRead(STORY, HEARD, 30, [9, 10]);
    expect(one.errors.map((e) => e.ref)).toEqual(["بِأَلْوَانٍ", "اشْتَرَى", "وَخُبْزًا", "سَاخِنًا"]);
  });

  it("count as read where the listener lost the end of the read", () => {
    const r = scoreRead(STORY, "ذهب سالم مع جده", 5, [20, 21]);
    expect(r.reached).toBe(6);
    expect(r.correct).toBe(6);
    expect(r.errors).toEqual([]);
  });
});

describe("a short vowel heard long", () => {
  it("inside a word, as when a child reads slowly, is the word read right", () => {
    expect(scoreRead("مَعَ جَدِّهِ", "مع الجدية", 3).errors).toEqual([]);
    expect(scoreRead("مَعَ جَدِّهِ", "مع جديه", 3).errors).toEqual([]);
    expect(scoreRead("ذَهَبَ سَالِمٌ", "ذهب ساليم", 3).errors).toEqual([]);
  });

  it("is still a slip where the vowel is a different one", () => {
    expect(scoreRead("مَعَ جَدِّهِ", "مع جداه", 3).errors.map((e) => e.ref)).toEqual(["جَدِّهِ"]);
  });
});
