import { describe, expect, it } from "vitest";
import { PUNCT, stripDiacritics, tokenizePassage } from "../supabase/functions/_shared/scoring.ts";
import { DEMO_BOOKS, DEMO_SLIPS } from "../src/app/demo-data.ts";
import { buildSimScript, passageSegments, simSegments } from "../src/app/sim.ts";
import { clipKey, clipText, segmentTimes, type Alignment } from "../src/lib/narration.ts";

/** A fake alignment: one character every 0.1 s. */
function fakeAlignment(text: string, drop: (i: number) => boolean = () => false): Alignment {
  const chars = [...text].map((c, i) => ({ c, i })).filter((x) => !drop(x.i));
  return {
    characters: chars.map((x) => x.c),
    character_start_times_seconds: chars.map((x) => x.i / 10),
    character_end_times_seconds: chars.map((x) => (x.i + 1) / 10),
  };
}

describe("Hala's recordings", () => {
  it("keys a clip by its text alone", () => {
    expect(clipKey(["عِنْدِي", "قِطَّةٌ"])).toBe(clipKey(["عِنْدِي", "قِطَّةٌ"]));
    expect(clipKey(["عِنْدِي", "قِطَّةٌ"])).not.toBe(clipKey(["عِنْدِي", "قِطَّةٌ."]));
    expect(clipKey(["a b"])).toBe(clipKey(["a", "b"]));
  });

  it("times each word from the character alignment", () => {
    const segs = ["ab", "cde", "f"];
    expect(segmentTimes(segs, fakeAlignment(clipText(segs)))).toEqual([[0, 0.2], [0.3, 0.6], [0.7, 0.8]]);
  });

  it("keeps later words in place when the service drops a character", () => {
    const segs = ["ab", "cde", "f"];
    // Drop "c" (index 3): "cde" starts at "d".
    expect(segmentTimes(segs, fakeAlignment(clipText(segs), (i) => i === 3))).toEqual([[0, 0.2], [0.4, 0.6], [0.7, 0.8]]);
  });

  it("times every word of a real passage in order", () => {
    const segs = passageSegments(tokenizePassage(DEMO_BOOKS[2].body));
    const t = segmentTimes(segs, fakeAlignment(clipText(segs)));
    expect(t).toHaveLength(segs.length);
    for (let i = 1; i < t.length; i++) expect(t[i][0]).toBeGreaterThan(t[i - 1][0]);
  });

  it("scripts a demo read with slips, keeping the passage's punctuation", () => {
    const b = { ...DEMO_BOOKS[1], sim: DEMO_SLIPS[DEMO_BOOKS[1].id] };
    const segs = simSegments(buildSimScript(b, tokenizePassage(b.body)).evts);
    expect(segs).toContain("الْحُضَارَ");
    expect(segs).toContain("وَالْفَوَا…");
    expect(segs.some((s) => s.endsWith("الْجُمُعَةِ."))).toBe(true);
    expect(segs.filter((s) => s.startsWith("جَدِّهِ")).length).toBe(2);
  });

  it("has Hala read each demo book perfectly: her read is the story, word for word", () => {
    for (const b of DEMO_BOOKS) {
      const toks = tokenizePassage(b.body);
      expect(Object.keys(b.sim), b.id).toEqual([]);
      expect(buildSimScript(b, toks).evts.map((e) => e.w), b.id).toEqual(toks.map((t) => stripDiacritics(t.disp.replace(PUNCT, ""))));
    }
  });
});

describe("practice words and the microphone", () => {
  it("records every practice word once, each with its own pause", async () => {
    const { practiceSegments } = await import("../src/app/sim.ts");
    const { PRACTICE_WORDS } = await import("../src/lib/pairs.ts");
    const segs = practiceSegments();
    expect(segs).toHaveLength(PRACTICE_WORDS.length);
    expect(new Set(PRACTICE_WORDS).size).toBe(PRACTICE_WORDS.length);
    expect(segs.slice(0, -1).every((s) => s.endsWith("،"))).toBe(true);
  });

  it("says why the microphone wouldn't open", async () => {
    const { micFailure } = await import("../src/lib/mic.ts");
    expect(micFailure({ name: "NotFoundError", message: "Requested device not found" })).toBe("nomic");
    expect(micFailure({ name: "NotReadableError", message: "Could not start audio source" })).toBe("busy");
    expect(micFailure({ name: "NotAllowedError", message: "Permission denied by system" })).toBe("system");
    expect(micFailure({ name: "NotAllowedError", message: "Permission denied" })).toBe("denied");
    expect(micFailure({ name: "TypeError" })).toBe("error");
  });
});
