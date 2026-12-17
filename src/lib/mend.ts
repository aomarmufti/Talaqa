// Mends a phrase the cloud listener locked in short. Now and then ElevenLabs closes a phrase with no
// text at all, or with only its end, marked by a leading "..." ("... وبرتقالًا وخبزًا ساخنًا"), though
// its last partial result had shown the whole phrase. Taken as it came, the words before would count
// as skipped. Measured: 5 of 189 phrases.
import { norm, sim } from "../../supabase/functions/_shared/scoring.ts";

const DOTS = /^\s*(?:\.\.\.|…)\s*/;

/** The phrase as locked in (`got`), with what its last partial result showed (`shown`) filling in what it lost. */
export function mend(shown: string, got: string): string {
  const g = got.trim(), s = shown.trim().replace(DOTS, "");
  // Nothing came back: the words shown, the last perhaps still half heard (marked cut off, as the
  // listener marks one: see PIECE in scoring.ts) unless it ended a sentence.
  if (!g) return s && !/[.!?؟،,:;»"]$/.test(s) && !/[-\u0640]$/.test(s) ? s + "-" : s;
  if (!DOTS.test(g)) return g;
  const tail = g.replace(DOTS, "");
  if (!s) return tail;
  const said = s.split(/\s+/), kept = tail.split(/\s+/).map(norm);
  // Where the kept words start in what was shown: the last shown word like the first kept word
  // (the partial may have shown it half heard: وبرتقال for وبرتقالًا), else like the second.
  const like = (a: string, b: string) => !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 2 && (a.startsWith(b) || b.startsWith(a))) || sim(a, b) >= 0.6);
  for (const off of [0, 1]) {
    const want = kept[off];
    for (let i = said.length - 1; i >= 0; i--) if (like(norm(said[i]), want)) return [...said.slice(0, Math.max(0, i - off)), tail].join(" ");
  }
  return [...said, tail].join(" ");
}
