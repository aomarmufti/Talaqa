// The scripted demo reader: what Hala says, word by word, with the slips each demo book gives her.
// Pure, so scripts/hala-voice.ts can record exactly the words the reader plays.
import { PUNCT, stripDiacritics, type Token } from "../../supabase/functions/_shared/scoring.ts";
import { PRACTICE_WORDS } from "../lib/pairs.ts";
import type { DemoBook } from "./demo-data.ts";

export interface SimEvent {
  /** Seconds into the scripted read. */
  t: number;
  /** What the listener "hears" (the transcript word). */
  w: string;
  /** What the device voice says for this word. */
  s: string;
  /** What Hala's recording says for this word, with the punctuation that shapes how it sounds. */
  say: string;
}

const tail = (disp: string) => (disp.match(/[.!?؟،؛:]+(?=[«»"“”]*$)/)?.[0] ?? "");

export function buildSimScript(p: DemoBook, tokens: Token[]): { evts: SimEvent[]; end: number } {
  const evts: SimEvent[] = [];
  let t = 0.6;
  const base = 60 / p.pace, used = new Set<string>();
  let seed = p.level * 97 + 7;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  for (const tok of tokens) {
    const mod = !used.has(tok.n) && p.sim[tok.n] ? p.sim[tok.n] : null;
    if (mod) used.add(tok.n);
    const step = base * (0.75 + rnd() * 0.5);
    if (mod?.omit) { t += base * 0.3; continue; }
    if (mod) t += 0.5 + rnd() * 0.8;
    if (mod?.selfcorrect) {
      t += step;
      const s = mod.scSay ?? mod.selfcorrect;
      evts.push({ t, w: mod.selfcorrect, s, say: s + "…" });
      t += 0.7;
    }
    t += step;
    const clean = tok.disp.replace(PUNCT, ""), end = tail(tok.disp);
    const s = mod?.sub ? mod.say ?? mod.sub : clean;
    evts.push({ t, w: mod?.sub ? mod.sub : stripDiacritics(clean), s, say: s + (mod?.repeat ? "،" : end) });
    if (mod?.repeat) { t += step * 0.8; evts.push({ t, w: stripDiacritics(clean), s: clean, say: clean + end }); }
  }
  return { evts, end: t + 0.5 };
}

/** The segments Hala's recording of a demo read is made from. */
export const simSegments = (evts: SimEvent[]) => evts.map((e) => e.say);

/** The segments of Hala's recording of the practice words: each said on its own, with a pause after it. */
export const practiceSegments = () => PRACTICE_WORDS.map((w, i) => w + (i === PRACTICE_WORDS.length - 1 ? "." : "،"));

/** The segments Hala's recording of a passage is made from: its words as written. */
export const passageSegments = (tokens: Token[]) => tokens.map((t) => t.disp);
