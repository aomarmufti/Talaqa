import type { ShelfBook } from "../lib/api.ts";
import { LIBRARY_QUIZ } from "../lib/library-quiz.ts";

/** How the scripted demo reader handles a word (keys are normalised words). */
export interface SimMod { sub?: string; say?: string; selfcorrect?: string; scSay?: string; repeat?: boolean; omit?: boolean }
export interface DemoBook extends ShelfBook { pace: number; sim: Record<string, SimMod> }

// Original passages, each with a few typical slips for the scripted demo reader.
const BOOKS: Omit<DemoBook, "quiz">[] = [
 {id:'demo-A', cover:'cat', level:3, band_en:'KG2–Grade 1', band_ar:'الروضة 2 – الصف 1', title:'قِطَّتِي', benchmark_wcpm:35, pace:34,
  body:'عِنْدِي قِطَّةٌ صَغِيرَةٌ. اسْمُهَا لُولُو. لَوْنُهَا أَبْيَضُ. تُحِبُّ لُولُو الْحَلِيبَ. تَنَامُ لُولُو عَلَى سَرِيرِي. أَنَا أُحِبُّ قِطَّتِي كَثِيرًا.',
  sim:{ 'قطه':{sub:'قتة', say:'قِتَّةٌ'}, 'لونها':{selfcorrect:'لونه', scSay:'لَوْنُهُ'}, 'سريري':{repeat:true}, 'كثيرا':{sub:'كتيرا', say:'كَتِيرًا'} } },
 {id:'demo-B', cover:'market', level:8, band_en:'Grade 2–3', band_ar:'الصف 2–3', title:'فِي السُّوقِ', benchmark_wcpm:60, pace:62,
  body:'ذَهَبَ سَالِمٌ مَعَ جَدِّهِ إِلَى السُّوقِ صَبَاحَ يَوْمِ الْجُمُعَةِ. رَأَى سَالِمٌ الْخُضَارَ وَالْفَوَاكِهَ بِأَلْوَانٍ جَمِيلَةٍ. اشْتَرَى جَدُّهُ طَمَاطِمَ حَمْرَاءَ وَبُرْتُقَالًا وَخُبْزًا سَاخِنًا. فِي طَرِيقِ الْعَوْدَةِ، قَالَ سَالِمٌ: «شُكْرًا يَا جَدِّي، كَانَتْ رِحْلَةً مُمْتِعَةً!» ابْتَسَمَ الْجَدُّ وَقَالَ: «سَنَعُودُ مَعًا فِي الْأُسْبُوعِ الْقَادِمِ.»',
  sim:{ 'ذهب':{sub:'دهب', say:'دَهَبَ'}, 'جده':{repeat:true}, 'صباح':{sub:'سباح', say:'سَبَاحَ'}, 'والفواكه':{selfcorrect:'والفواك', scSay:'وَالْفَوَا'}, 'الجد':{omit:true}, 'سنعود':{sub:'سعيد', say:'سَعِيدٌ'} } },
 {id:'demo-C', cover:'bee', level:13, band_en:'Grade 4–5', band_ar:'الصف 4–5', title:'النَّحْلَةُ الْعَامِلَةُ', benchmark_wcpm:90, pace:96,
  body:'تَعِيشُ النَّحْلَةُ فِي خَلِيَّةٍ كَبِيرَةٍ مَعَ آلَافِ النَّحَلَاتِ الْأُخْرَى. وَلِكُلِّ نَحْلَةٍ عَمَلٌ خَاصٌّ بِهَا؛ فَبَعْضُهَا يَجْمَعُ الرَّحِيقَ مِنَ الْأَزْهَارِ، وَبَعْضُهَا يَحْرُسُ بَابَ الْخَلِيَّةِ، وَبَعْضُهَا يَعْتَنِي بِالصِّغَارِ. وَعِنْدَمَا تَجِدُ النَّحْلَةُ حَقْلًا مَلِيئًا بِالْأَزْهَارِ، تَعُودُ إِلَى الْخَلِيَّةِ وَتَرْقُصُ رَقْصَةً خَاصَّةً، فَتَفْهَمُ أَخَوَاتُهَا مَكَانَ الطَّعَامِ. وَهَكَذَا تَتَعَاوَنُ النَّحَلَاتُ لِتَصْنَعَ الْعَسَلَ الَّذِي نُحِبُّهُ جَمِيعًا.',
  sim:{ 'حقلا':{sub:'حقل', say:'حَقْل'}, 'يعتني':{selfcorrect:'يعني', scSay:'يَعْنِي'} } },
 {id:'demo-D', cover:'hello', level:2, band_en:'Non-native · A1', band_ar:'لغير الناطقين · A1', title:'أُقَدِّمُ نَفْسِي', benchmark_wcpm:30, pace:31,
  body:'مَرْحَبًا! اسْمِي آدَمُ. أَنَا مِنْ لَنْدَن. عُمْرِي ثَمَانِي سَنَوَاتٍ. أَدْرُسُ فِي مَدْرَسَةٍ فِي دُبَيّ. أُحِبُّ كُرَةَ الْقَدَمِ وَالرَّسْمَ.',
  sim:{ 'عمري':{sub:'امري', say:'أَمْرِي'}, 'سنوات':{sub:'سنوت', say:'سَنَوَتٍ'}, 'مدرسه':{selfcorrect:'مدرس', scSay:'مُدَرِّس'} } },
];
// The same questions the library stories have in the database.
export const DEMO_BOOKS: DemoBook[] = BOOKS.map((b) => ({ ...b, quiz: LIBRARY_QUIZ[b.cover] ?? [] }));

export const DEMO_KID = { name: "Hala", name_ar: "هَالَة", level: 8 };
