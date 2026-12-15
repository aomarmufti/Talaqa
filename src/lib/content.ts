import type { ErrorCategory, ReadError } from "../../supabase/functions/_shared/scoring.ts";
import { getLang, L } from "./i18n.ts";

/* ================= Arabic error taxonomy: labels and teaching tips ================= */
export const CATS: Record<ErrorCategory, { label: string; ar: string; tip: string; tipAr: string }> = {
  dialect:  {label:'Home-dialect sound', ar:'صوت من لهجة البيت',
             tip:'Spoken dialect is replacing the Standard Arabic sound. Contrast them aloud: ثَوْب / تَوْب, ذَهَب / دَهَب, قَلَم / ءَلَم. Model it, then have the child echo-read.',
             tipAr:'اللهجة المحكية تحلّ محلّ صوت الفصحى. قارنوا بينهما بصوت عالٍ: ثَوْب / تَوْب، ذَهَب / دَهَب، قَلَم / ءَلَم. قدّم النطق نموذجًا، ثم اطلب من الطفل الترديد.'},
  emphatic: {label:'Emphatic vs plain letter', ar:'حرف مفخّم مقابل مرقّق',
             tip:'Minimal-pair practice: تِين / طِين, سَيْف / صَيْف, دَار / ضَار. Show where the tongue sits for the heavy letters.',
             tipAr:'تدريب على الأزواج المتقابلة: تِين / طِين، سَيْف / صَيْف، دَار / ضَار. وضّح موضع اللسان مع الحروف المفخّمة.'},
  dots:     {label:'Look-alike letter (dots)', ar:'حروف متشابهة (النقاط)',
             tip:'Visual discrimination: sort cards for ب ت ث ن ي and ج ح خ. Trace the dots while saying the sound.',
             tipAr:'تمييز بصري: صنّف بطاقات ب ت ث ن ي و ج ح خ. تتبّع النقاط بالإصبع مع نطق الصوت.'},
  longvowel:{label:'Long vowel added or dropped', ar:'إضافة حرف مدّ أو حذفه',
             tip:'Mark long vowels (ا و ي) in the text. Clap short vs long syllables: كَتَبَ / كَاتِب.',
             tipAr:'ضع علامة على حروف المدّ (ا و ي) في النص. صفّق للمقاطع القصيرة والطويلة: كَتَبَ / كَاتِب.'},
  ending:   {label:'Word ending / case ending', ar:'آخر الكلمة / الحركة الإعرابية',
             tip:'Read the word endings slowly. Point to the last letter and its haraka before moving on.',
             tipAr:'اقرأ أواخر الكلمات ببطء. أشر إلى الحرف الأخير وحركته قبل الانتقال.'},
  guess:    {label:'Guessing from the first letter', ar:'التخمين من الحرف الأول',
             tip:'The child decodes the first letter, then guesses. Cover the word and reveal it syllable by syllable.',
             tipAr:'يفكّ الطفل الحرف الأول ثم يخمّن. غطِّ الكلمة واكشفها مقطعًا مقطعًا.'},
  omission: {label:'Skipped word', ar:'كلمة متروكة',
             tip:'Finger-point tracking. Re-read the sentence with the child, one word at a time.',
             tipAr:'تتبّع الكلمات بالإصبع. أعد قراءة الجملة مع الطفل كلمةً كلمة.'},
  other:    {label:'Other misread', ar:'قراءة خاطئة أخرى',
             tip:'Listen to the recording. Decide whether it is a decoding or a vocabulary gap.',
             tipAr:'استمع إلى التسجيل. حدّد هل هي فجوة في فكّ الرموز أم في المفردات.'},
};
export const catLabel = (k: ErrorCategory): string => L(CATS[k].label, CATS[k].ar);
export const catTip = (k: ErrorCategory): string => L(CATS[k].tip, CATS[k].tipAr);
export function detailOf(c: Pick<ReadError, "cat" | "a" | "b">): string {
  if (!c.a || !c.b) return "";
  if (getLang() === "ar") return c.cat === "dialect" ? `${c.a} نُطقت ${c.b}` : `${c.a} / ${c.b}`;
  return c.cat === "dialect" ? `${c.a} read as ${c.b}` : `${c.a} / ${c.b}`;
}

/** Minimal pairs a child can tap to hear: the story's word first, then the slip. */
export const PAIRS: Record<string, [string, string]> = {'ذد':['ذَهَب','دَهَب'],'ذز':['ذَهَب','زَهَب'],'ثت':['ثَوْب','تَوْب'],'ثس':['ثَوْب','سَوْب'],'صس':['صَيْف','سَيْف'],'طت':['طِين','تِين'],'ضد':['ضَار','دَار'],'عا':['عَمَل','أَمَل'],'قك':['قَلْب','كَلْب'],'حه':['حَرَم','هَرَم']};
export const SYM: Record<ErrorCategory, string> = {dialect:'ث ذ ق', emphatic:'ط ص ض', dots:'ب ت ث', longvowel:'ا و ي', ending:'ـُ ـَ ـِ', guess:'كَلِمَة', omission:'…', other:'؟'};

/** A 15-minute small-group lesson for each kind of slip. */
export const miniLesson = (k: ErrorCategory): string => ({
  dialect: L('Fusha vs home sounds, with echo-reading','أصوات الفصحى مقابل البيت، مع القراءة بالترديد'),
  emphatic: L('Heavy vs light letters, minimal pairs','المفخّم والمرقّق، أزواج متقابلة'),
  dots: L('Dot-sorting cards, then trace and say','بطاقات تصنيف النقاط، ثم التتبّع والنطق'),
  longvowel: L('Clap short and long syllables','التصفيق للمقاطع القصيرة والطويلة'),
  ending: L('Slow reading of word endings','قراءة أواخر الكلمات ببطء'),
  guess: L('Syllable-by-syllable decoding','فكّ الكلمة مقطعًا مقطعًا'),
  omission: L('Finger tracking and phrasing','التتبّع بالإصبع والقراءة بالعبارات'),
  other: L('Listen back together','الاستماع للتسجيل معًا'),
})[k];

/** A five-minute activity for home, in English and Arabic. */
export const HOME_TIP: Record<ErrorCategory, { en: string; ar: string }> = {
  dialect: { en: 'When reading together, gently model the Fusha sound (ذَهَبَ, not "dahab").', ar: 'أثناء القراءة، انطقوا الحرف بالفصحى أمام طفلكم (ذَهَبَ وليس "دهب").' },
  emphatic: { en: 'Play "heavy or light?": say تِين / طِين and ask which one is heavy.', ar: 'العبوا لعبة "ثقيل أم خفيف؟": تِين / طِين.' },
  dots: { en: 'Point to the dots under and over each letter as you read.', ar: 'أشيروا إلى النقاط فوق الحروف وتحتها أثناء القراءة.' },
  longvowel: { en: 'Stretch the long vowels together.', ar: 'مدّوا حروف المدّ معًا عند القراءة.' },
  ending: { en: 'Read the last sound of each word slowly together.', ar: 'اقرؤوا آخر كل كلمة ببطء معًا.' },
  guess: { en: 'Ask your child to sound out the whole word first.', ar: 'اطلبوا من طفلكم تهجئة الكلمة كاملة قبل نطقها.' },
  omission: { en: 'Let your child run a finger under each word.', ar: 'دعوا طفلكم يمرّر إصبعه تحت كل كلمة.' },
  other: { en: 'Re-read the story together tonight.', ar: 'أعيدوا قراءة القصة معًا الليلة.' },
};

export const DIALECTS: { key: string; en: string; ar: string }[] = [
  { key: 'levantine', en: 'Levantine (Jordan, Palestine, Syria, Lebanon)', ar: 'شامية (الأردن، فلسطين، سوريا، لبنان)' },
  { key: 'gulf', en: 'Gulf (UAE, Kuwait, Qatar, Bahrain, Oman)', ar: 'خليجية (الإمارات، الكويت، قطر، البحرين، عُمان)' },
  { key: 'saudi', en: 'Saudi (Najdi / Hijazi)', ar: 'سعودية (نجدية / حجازية)' },
  { key: 'egyptian', en: 'Egyptian', ar: 'مصرية' },
  { key: 'maghrebi', en: 'Maghrebi', ar: 'مغاربية' },
  { key: 'iraqi', en: 'Iraqi', ar: 'عراقية' },
  { key: 'other', en: 'Other', ar: 'أخرى' },
];
export const dialectName = (k: string): string => { const d = DIALECTS.find((x) => x.key === k); return d ? L(d.en, d.ar) : k; };

/* ================= icons ================= */
export const I = {
  play:'<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  stop:'<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  mic:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  back:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  close:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  flame:'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-4-1-6 1-9z" fill="#FF7F1E"/><path d="M12 13c.6 2 3 2.6 3 5a3 3 0 0 1-6 0c0-1.5 1-2.3 1.6-2.8.1 1 .6 1.5 1.1 1.5-.2-1.5-.4-2.6.3-3.7z" fill="#FFC93C"/></svg>',
  star:'<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.8-4.9 4.6 1.3 6.5L12 17.2 6.1 20.4l1.3-6.5L2.5 9.3l6.6-.8z" fill="#FFC93C"/></svg>',
  bigstar:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.8-4.9 4.6 1.3 6.5L12 17.2 6.1 20.4l1.3-6.5L2.5 9.3l6.6-.8z" fill="#FFC93C"/></svg>',
  speaker:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg>',
  check:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  book:'<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5C6 4 9 4 12 6c3-2 6-2 9-.5V19c-3-1.5-6-1.5-9 .5-3-2-6-2-9-.5z"/><path d="M12 6v13.5"/></svg>',
  ear:'<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 12h1M7.5 8v8M11 5v14M14.5 8.5v7M18 10.5v3M21 12h-.5"/></svg>',
  spark:'<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2 6.5L20.5 10 14 12l-2 7-2-7-6.5-2L10 8.5z"/><circle cx="19" cy="19" r="2"/></svg>',
};

export const FACE_COLORS = ['#2E7CF6','#6A5CFF','#14A06B','#FF7F1E','#E5384F','#0EA5B7','#B45CE0','#D99A00'];

/* ================= covers (drawn, original artwork) ================= */
let coverN = 0;
export function cover(kind: string): string {
  const id = 'g'+(coverN++);
  const fruit = (x: number, c: string)=>`<circle cx="${x}" cy="112" r="10.5" fill="${c}"/><circle cx="${x-3}" cy="108" r="3" fill="#fff" opacity=".35"/>`;
  const svg = ({
    market:`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFCB8A"/><stop offset="1" stop-color="#FFF1DE"/></linearGradient></defs>
      <rect width="290" height="200" fill="url(#${id})"/><circle cx="236" cy="42" r="24" fill="#FFB938"/>
      <rect y="152" width="290" height="48" fill="#F0BE8C"/><rect y="152" width="290" height="6" fill="#E3A673"/>
      <rect x="44" y="70" width="8" height="92" fill="#7A3F22"/><rect x="238" y="70" width="8" height="92" fill="#7A3F22"/>
      ${[0,1,2,3,4,5,6,7].map(i=>`<rect x="${29+i*29}" y="50" width="29" height="34" fill="${i%2?'#FFF8F0':'#FF7F1E'}"/><circle cx="${43.5+i*29}" cy="84" r="14.5" fill="${i%2?'#FFF8F0':'#FF7F1E'}"/>`).join('')}
      <rect x="29" y="46" width="232" height="8" rx="4" fill="#D95E00"/>
      <rect x="38" y="118" width="214" height="40" rx="8" fill="#B5693B"/><rect x="38" y="118" width="214" height="8" rx="4" fill="#CC8552"/>
      ${fruit(62,'#FF8A1F')+fruit(84,'#FF8A1F')+fruit(73,'#FF9A3D')+fruit(118,'#E5384F')+fruit(140,'#E5384F')+fruit(129,'#F04E62')+fruit(176,'#FFC93C')+fruit(198,'#FFC93C')+fruit(220,'#8BC34A')}
      <ellipse cx="145" cy="182" rx="120" ry="6" fill="#D99A66" opacity=".5"/>`,
    cat:`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#BFD7FF"/><stop offset="1" stop-color="#E6F0FF"/></linearGradient></defs>
      <rect width="290" height="200" fill="url(#${id})"/>
      <rect x="196" y="26" width="64" height="64" rx="10" fill="#2E3A6B"/><circle cx="236" cy="50" r="13" fill="#FFE9A8"/><circle cx="231" cy="46" r="11" fill="#2E3A6B"/>
      <rect x="20" y="132" width="250" height="44" rx="14" fill="#6A5CFF"/><rect x="20" y="124" width="250" height="18" rx="9" fill="#FFF8F0"/>
      <ellipse cx="86" cy="126" rx="38" ry="12" fill="#FFB3C1"/>
      <ellipse cx="150" cy="112" rx="40" ry="22" fill="#FFFFFF"/><circle cx="118" cy="92" r="20" fill="#FFFFFF"/>
      <path d="M102 80l2-18 12 12zM122 74l10-14 3 18z" fill="#FFFFFF"/><path d="M188 116c18-2 22-22 8-30" stroke="#FFFFFF" stroke-width="9" fill="none" stroke-linecap="round"/>
      <circle cx="112" cy="92" r="2.6" fill="#1E1A33"/><circle cx="124" cy="92" r="2.6" fill="#1E1A33"/><path d="M116 98q2 2 4 0" stroke="#E5384F" stroke-width="2" fill="none"/>
      <ellipse cx="150" cy="132" rx="46" ry="4" fill="#4A3FD1" opacity=".35"/>`,
    bee:`<rect width="290" height="200" fill="#FFE39A"/>
      ${[[30,40],[62,58],[30,76],[62,94],[30,112],[62,130],[94,40],[94,76]].map(([x,y]: number[])=>`<path d="M${x} ${y-16}l14 8v16l-14 8-14-8v-16z" fill="${(x+y)%3?'#FFC93C':'#F2A80F'}" stroke="#FFE39A" stroke-width="3"/>`).join('')}
      <path d="M120 150c30-40 60 10 90-30s40-30 60-20" stroke="#B37400" stroke-width="2" stroke-dasharray="4 6" fill="none"/>
      <circle cx="230" cy="162" r="14" fill="#FF7F1E"/><circle cx="230" cy="162" r="6" fill="#FFC93C"/><circle cx="194" cy="172" r="11" fill="#E5384F"/><circle cx="194" cy="172" r="4.5" fill="#FFC93C"/>
      <rect x="226" y="174" width="3" height="26" fill="#14A06B"/><rect x="192" y="182" width="3" height="18" fill="#14A06B"/>
      <ellipse cx="170" cy="76" rx="18" ry="12" fill="#fff" opacity=".85" transform="rotate(-25 170 76)"/><ellipse cx="190" cy="72" rx="16" ry="11" fill="#fff" opacity=".75" transform="rotate(20 190 72)"/>
      <ellipse cx="180" cy="96" rx="30" ry="20" fill="#FFC93C"/><path d="M168 78v36M182 77v38M196 80v32" stroke="#1E1A33" stroke-width="7"/>
      <circle cx="208" cy="94" r="12" fill="#1E1A33"/><circle cx="212" cy="91" r="3" fill="#fff"/><path d="M150 96l-10 2" stroke="#1E1A33" stroke-width="3" stroke-linecap="round"/>`,
    hello:`<rect width="290" height="200" fill="#CFF1E1"/>
      ${[[18,110,34,90,'#2E7CF6'],[56,80,28,120,'#14A06B'],[88,120,40,80,'#0EA5B7'],[134,60,22,140,'#1E1A33'],[160,100,36,100,'#6A5CFF'],[200,90,30,110,'#2E7CF6'],[234,124,40,76,'#14A06B']].map(([x,y,w,h,c]: (number|string)[])=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${c}" opacity=".9"/>`).join('')}
      <path d="M145 60l0-40" stroke="#1E1A33" stroke-width="4"/>
      <rect x="40" y="18" width="150" height="58" rx="22" fill="#fff"/><path d="M78 74l-10 18 26-16z" fill="#fff"/>
      <text x="115" y="58" text-anchor="middle" font-family="Noto Naskh Arabic, serif" font-size="30" font-weight="700" fill="#1E1A33">مَرْحَبًا</text>`,
    beach:`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9FD3FF"/><stop offset="1" stop-color="#DDF0FF"/></linearGradient></defs>
      <rect width="290" height="200" fill="url(#${id})"/><circle cx="60" cy="44" r="22" fill="#FFC93C"/>
      <path d="M0 110q36-10 72 0t72 0 72 0 74 0V150H0z" fill="#2E7CF6"/><path d="M0 122q36-8 72 0t72 0 72 0 74 0V150H0z" fill="#5C9DFF"/>
      <rect y="140" width="290" height="60" fill="#F7D9A6"/>
      <path d="M190 160h60v-22h-10v-14h-10v14h-10v-22h-10v22h-10v-14h-10z" fill="#E9B970"/><path d="M216 102v-14l14 6z" fill="#E5384F"/>
      <path d="M120 60q10-8 20 0M150 50q8-6 16 0" stroke="#1E1A33" stroke-width="2.5" fill="none" stroke-linecap="round"/>
      <circle cx="70" cy="172" r="6" fill="#FFB3C1"/><circle cx="96" cy="180" r="5" fill="#FFF"/>`,
    book:`<rect width="290" height="200" fill="#FFE7D1"/><circle cx="240" cy="44" r="20" fill="#FFC93C"/>
      <path d="M60 60q42-14 85 6v104q-43-20-85-6z" fill="#fff" stroke="#D95E00" stroke-width="3" stroke-linejoin="round"/>
      <path d="M230 60q-42-14-85 6v104q43-20 85-6z" fill="#FFF8F0" stroke="#D95E00" stroke-width="3" stroke-linejoin="round"/>
      <path d="M78 84q28-8 52 2M78 104q28-8 52 2M78 124q28-8 52 2M160 86q24-10 52-2M160 106q24-10 52-2M160 126q24-10 52-2" stroke="#FF9A3D" stroke-width="3" fill="none" stroke-linecap="round"/>
      <text x="145" y="50" text-anchor="middle" font-family="Noto Naskh Arabic, serif" font-size="26" font-weight="700" fill="#D95E00">ط</text>`
  } as Record<string, string>)[kind] || '';
  return `<svg viewBox="0 0 290 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${svg}</svg>`;
}
