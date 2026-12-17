import { describe, expect, it } from "vitest";
import { mend } from "../src/lib/mend.ts";

// Phrases ElevenLabs' realtime listener really locked in short, with the partial result shown just before.
import { scoreRead } from "../supabase/functions/_shared/scoring.ts";

describe("mending a phrase the listener locked in short", () => {
  it("keeps a whole phrase as it came", () => {
    expect(mend("رأى سالم الخضار", "رأى سالم الخضار والفواكه.")).toBe("رأى سالم الخضار والفواكه.");
  });

  it("keeps the words shown when the phrase comes back empty", () => {
    expect(mend("...برتقالا وخب", "")).toBe("برتقالا وخب-"); // the last word perhaps half heard
    expect(mend("رأى سالم الخضار.", "")).toBe("رأى سالم الخضار.");
    expect(mend("", "")).toBe("");
  });

  it("puts back the start of a phrase that came back with only its end", () => {
    expect(mend("...جميلة، اشترا جده طماطم حمراء وبرتقال", "... وبرتقالًا وخبزًا ساخنًا."))
      .toBe("جميلة، اشترا جده طماطم حمراء وبرتقالًا وخبزًا ساخنًا.");
    expect(mend("ابتسم الجد وقال: \"سنعود معاً في الأسبوع", "...القَادِم."))
      .toBe("ابتسم الجد وقال: \"سنعود معاً في الأسبوع القَادِم.");
  });

  it("finds the overlap by the second word when the first was heard differently", () => {
    expect(mend("رأى سالم الخضار والفواكه", "...الزهور والفواكه بألوان جميلة."))
      .toBe("رأى سالم الزهور والفواكه بألوان جميلة.");
  });

  it("counts a word the listener cut off as the start of the word read", () => {
    const story = "ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ";
    expect(scoreRead(story, "ذهب سالم مع جده إلى السو-", 5).errors).toEqual([]);
    expect(scoreRead(story, "ذهب سالم مع جـ... جده إلى السوق", 5).errors).toEqual([]);
    expect(scoreRead(story, "ذهب سالم مع جده إلى السوء-", 5).errors).toHaveLength(1); // not the start of the word
  });
});
