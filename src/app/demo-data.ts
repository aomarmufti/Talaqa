import type { ShelfBook } from "../lib/api.ts";
import { LIBRARY_QUIZ } from "../lib/library-quiz.ts";

/** How the scripted demo reader handles a word (keys are normalised words). */
export interface SimMod { sub?: string; say?: string; selfcorrect?: string; scSay?: string; repeat?: boolean; omit?: boolean }
export interface DemoBook extends ShelfBook { pace: number; sim: Record<string, SimMod> }

// Original passages. Hala, the scripted demo reader, reads each one perfectly. The typical slips each
// book used to give her are kept in DEMO_SLIPS, for the tests of the live word colours.
const BOOKS: Omit<DemoBook, "quiz">[] = [
 {id:'demo-A', cover:'cat', level:3, band_en:'KG2–Grade 1', band_ar:'الروضة 2 – الصف 1', title:'قِطَّتِي', benchmark_wcpm:35, pace:34,
  body:'عِنْدِي قِطَّةٌ صَغِيرَةٌ. اسْمُهَا لُولُو. لَوْنُهَا أَبْيَضُ. تُحِبُّ لُولُو الْحَلِيبَ. تَنَامُ لُولُو عَلَى سَرِيرِي. أَنَا أُحِبُّ قِطَّتِي كَثِيرًا.',
  sim:{} },
 {id:'demo-B', cover:'market', level:8, band_en:'Grade 2–3', band_ar:'الصف 2–3', title:'فِي السُّوقِ', benchmark_wcpm:60, pace:62,
  body:'ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ. رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ. اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا. فِي طَرِيقِ الْعَوْدَةِ، قَالَ سَالِمٌ: «شُكْرًا يَا جَدِّي، كَانَتْ رِحْلَةً مُمْتِعَةً!» ابْتَسَمَ الْجَدُّ وَقَالَ: «سَنَعُودُ مَعًا فِي الْأُسْبُوعِ الْقَادِمِ.»',
  sim:{} },
 {id:'demo-C', cover:'bee', level:13, band_en:'Grade 4–5', band_ar:'الصف 4–5', title:'النَّحْلَةُ الْعَامِلَةُ', benchmark_wcpm:90, pace:96,
  body:'تَعِيشُ النَّحْلَةُ فِي خَلِيَّةٍ كَبِيرَةٍ مَعَ آلَافِ النَّحَلَاتِ الْأُخْرَى. وَلِكُلِّ نَحْلَةٍ عَمَلٌ خَاصٌّ بِهَا؛ فَبَعْضُهَا يَجْمَعُ الرَّحِيقَ مِنَ الْأَزْهَارِ، وَبَعْضُهَا يَحْرُسُ بَابَ الْخَلِيَّةِ، وَبَعْضُهَا يَعْتَنِي بِالصِّغَارِ. وَعِنْدَمَا تَجِدُ النَّحْلَةُ حَقْلًا مَلِيئًا بِالْأَزْهَارِ، تَعُودُ إِلَى الْخَلِيَّةِ وَتَرْقُصُ رَقْصَةً خَاصَّةً، فَتَفْهَمُ أَخَوَاتُهَا مَكَانَ الطَّعَامِ. وَهَكَذَا تَتَعَاوَنُ النَّحَلَاتُ لِتَصْنَعَ الْعَسَلَ الَّذِي نُحِبُّهُ جَمِيعًا.',
  sim:{} },
 {id:'demo-D', cover:'hello', level:2, band_en:'Non-native · A1', band_ar:'لغير الناطقين · A1', title:'أُقَدِّمُ نَفْسِي', benchmark_wcpm:30, pace:31,
  body:'مَرْحَبًا! اسْمِي آدَمُ. أَنَا مِنْ لَنْدَن. عُمْرِي ثَمَانِي سَنَوَاتٍ. أَدْرُسُ فِي مَدْرَسَةٍ فِي دُبَيّ. أُحِبُّ كُرَةَ الْقَدَمِ وَالرَّسْمَ.',
  sim:{} },
];
// The same questions the library stories have in the database.
export const DEMO_BOOKS: DemoBook[] = BOOKS.map((b) => ({ ...b, quiz: LIBRARY_QUIZ[b.cover] ?? [] }));

/** The slips Hala used to make in each demo book (by id): the tests replay them through the live word colours. */
export const DEMO_SLIPS: Record<string, Record<string, SimMod>> = {
 'demo-A':{ 'لونها':{selfcorrect:'لونه', scSay:'لَوْنُهُ'}, 'الحليب':{sub:'الجليب', say:'الْجَلِيبَ'}, 'سريري':{repeat:true}, 'كثيرا':{sub:'كبيرا', say:'كَبِيرًا'} },
 'demo-B':{ 'جده':{repeat:true}, 'الخضار':{sub:'الحضار', say:'الْحُضَارَ'}, 'والفواكه':{selfcorrect:'والفواك', scSay:'وَالْفَوَا'}, 'الجد':{omit:true}, 'سنعود':{sub:'سعيد', say:'سَعِيدٌ'} },
 'demo-C':{ 'يحرس':{sub:'يجرس', say:'يَجْرُسُ'}, 'يعتني':{selfcorrect:'يعني', scSay:'يَعْنِي'} },
 'demo-D':{ 'لندن':{sub:'لبنان', say:'لُبْنَانَ'}, 'سنوات':{sub:'ساعات', say:'سَاعَاتٍ'}, 'مدرسه':{selfcorrect:'مدرس', scSay:'مُدَرِّس'} },
};

export const DEMO_KID = { name: "Hala", name_ar: "هَالَة", level: 8 };
