// Hala's recorded voice: the parts shared by the browser and scripts/hala-voice.ts (no DOM here).
//
// A clip is one recording of a list of segments (words, or words a demo reader says) joined by
// spaces. The manifest stores each clip under a key made from that text, so the browser finds the
// recording of any passage by its text alone, whatever the story's id.

/** A recording, with when each segment starts and ends, in seconds. */
export interface Clip {
  file: string;
  /** [start, end] per segment, in the order the segments were given. */
  times: [number, number][];
}

export interface Manifest {
  voice: { name: string; id: string; model: string };
  clips: Record<string, Clip>;
}

/** The text that is recorded for a list of segments. */
export function clipText(segments: string[]): string {
  return segments.join(" ").normalize("NFC");
}

/** A short, stable key for a clip's text (FNV-1a, 32 bits, as 8 hex digits, plus the length). */
export function clipKey(segments: string[]): string {
  const s = clipText(segments);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + "-" + s.length;
}

/** ElevenLabs' character alignment, as /with-timestamps returns it. */
export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

/**
 * When each segment is spoken, from the character alignment of `clipText(segments)`.
 * The alignment is matched to the text character by character, skipping anything that differs,
 * so a character the service dropped or changed doesn't shift the words after it.
 */
export function segmentTimes(segments: string[], al: Alignment): [number, number][] {
  const text = clipText(segments);
  // Time of each character of `text`, or undefined when the alignment has no match for it.
  const st: (number | undefined)[] = new Array(text.length);
  const en: (number | undefined)[] = new Array(text.length);
  let j = 0;
  for (let i = 0; i < text.length && j < al.characters.length; i++) {
    // Look a little ahead in the alignment for this character.
    let k = j;
    while (k < al.characters.length && k < j + 4 && al.characters[k] !== text[i]) k++;
    if (k < al.characters.length && al.characters[k] === text[i]) {
      st[i] = al.character_start_times_seconds[k];
      en[i] = al.character_end_times_seconds[k];
      j = k + 1;
    }
  }
  const out: [number, number][] = [];
  let pos = 0, last = 0;
  for (const seg of segments) {
    const a = pos, b = pos + seg.normalize("NFC").length;
    pos = b + 1;
    let s: number | undefined, e: number | undefined;
    for (let i = a; i < b; i++) if (st[i] !== undefined) { s = st[i]; break; }
    for (let i = b - 1; i >= a; i--) if (en[i] !== undefined) { e = en[i]; break; }
    s ??= last;
    e ??= s;
    out.push([round(s), round(Math.max(e, s))]);
    last = Math.max(e, s);
  }
  return out;
}

const round = (x: number) => Math.round(x * 1000) / 1000;
