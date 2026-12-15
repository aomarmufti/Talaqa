// Practice pairs for the "Sounds to polish" cards: the story's sound, then the one it was confused with.
// Kept free of the DOM so scripts/hala-voice.ts can record them in Hala's voice.
export const PAIRS: Record<string, [string, string]> = {'ذد':['ذَهَب','دَهَب'],'ذز':['ذَهَب','زَهَب'],'ثت':['ثَوْب','تَوْب'],'ثس':['ثَوْب','سَوْب'],'صس':['صَيْف','سَيْف'],'طت':['طِين','تِين'],'ضد':['ضَار','دَار'],'عا':['عَمَل','أَمَل'],'قك':['قَلْب','كَلْب'],'حه':['حَرَم','هَرَم']};

/** Every practice word, once each, in a fixed order. */
export const PRACTICE_WORDS: string[] = [...new Set(Object.values(PAIRS).flat())];
