/**
 * Reading buddies: the classmate (or teacher) whose voice reads the model reading, the words
 * and the questions, and every line they say that is not from a story.
 *
 * No imports and no browser APIs, so tools/voice-lines.mjs can read it to write the recording
 * script. Children have no gender in Talaqa, so every line spoken to the child is worded to
 * suit a girl or a boy.
 */

export type BuddyKind = "girl" | "boy" | "adult";

export interface Buddy {
  id: string;
  en: string;
  /** Vowelled Arabic name. */
  ar: string;
  roleEn: string;
  roleAr: string;
  kind: BuddyKind;
  col: string;
  /** Said when the child picks this buddy. */
  hello: string;
}

export const BUDDIES: Buddy[] = [
  { id: "salma", en: "Salma", ar: "سَلْمَى", roleEn: "Classmate", roleAr: "زميلة في الصف", kind: "girl", col: "#E5384F",
    hello: "مَرْحَبًا! أَنَا سَلْمَى. هَيَّا نَقْرَأُ مَعًا!" },
  { id: "omar", en: "Omar", ar: "عُمَر", roleEn: "Classmate", roleAr: "زميل في الصف", kind: "boy", col: "#2E7CF6",
    hello: "أَهْلًا! أَنَا عُمَرُ. أُحِبُّ الْقِصَصَ كَثِيرًا!" },
  { id: "huda", en: "Ms Huda", ar: "الْمُعَلِّمَةُ هُدَى", roleEn: "Teacher", roleAr: "المعلّمة", kind: "adult", col: "#14A06B",
    hello: "مَرْحَبًا. أَنَا الْمُعَلِّمَةُ هُدَى. سَأَقْرَأُ الْقِصَّةَ بِهُدُوءٍ." },
];

/** After a right answer, in turn. */
export const PRAISE = ["رَائِعٌ! إِجَابَةٌ صَحِيحَةٌ.", "مُمْتَازٌ!", "إِجَابَةٌ جَمِيلَةٌ!"];
/** After a first wrong answer. */
export const RETRY = "لَا بَأْسَ. لِنَبْحَثْ فِي الْقِصَّةِ مَعًا.";
/** At the end of the questions: every one right first time, or not. */
export const QUIZ_END = { all: "رَائِعٌ! كُلُّ الْإِجَابَاتِ صَحِيحَةٌ.", some: "جَمِيلٌ! كُلُّ إِجَابَةٍ مَوْجُودَةٌ فِي الْقِصَّةِ." };

/** Buddies who speak in Hala's recorded voice (a young woman's): Salma and Ms Huda. */
export const halaVoiced = (b: Buddy): boolean => b.kind !== "boy";

export const buddyById = (id: string | null | undefined): Buddy => BUDDIES.find((b) => b.id === id) ?? BUDDIES[0];

/** A buddy's name for the page: English, or Arabic without harakat. */
export const buddyName = (b: Buddy, ar: boolean): string => (ar ? b.ar.replace(/[ً-ْٰ]/g, "") : b.en);

/** The text a recording is matched on: quotes and extra spaces do not count. */
export const clipKey = (t: string): string => String(t).replace(/[«»"“”]/g, "").replace(/\s+/g, " ").trim();

/** "Listen first" reads a story in short phrases: to a stop or comma, or six words at most. */
export function phrasesOf(toks: { disp: string }[]): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  toks.forEach((t, k) => {
    cur.push(k);
    if (/[.!?؟،؛:»]$/.test(t.disp) || cur.length >= 6) { out.push(cur); cur = []; }
  });
  if (cur.length) out.push(cur);
  return out;
}
