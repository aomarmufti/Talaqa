import { L } from "../lib/i18n.ts";

export function privacyHtml(): string {
  const li = (en: string, ar: string) => `<li>${L(en, ar)}</li>`;
  return `<div class="tch narrow"><div class="panel prose">
    <h1 class="h1">${L("Privacy and honest limits", "الخصوصية والحدود بصراحة")}</h1>
    <h2>${L("What Talaqa stores", "ما تحفظه «طلاقة»")}</h2><ul>
      ${li("For teachers: name, email and password (handled by Supabase Auth).", "للمعلّمين: الاسم والبريد الإلكتروني وكلمة المرور (تديرها Supabase Auth).")}
      ${li("For children: a first name in English and Arabic, a 4-digit PIN, a reading level and home dialect. No email, no photo, no date of birth.", "للأطفال: الاسم الأول بالإنجليزية والعربية، ورقم سري من 4 أرقام، ومستوى القراءة ولهجة البيت. لا بريد إلكتروني ولا صورة ولا تاريخ ميلاد.")}
      ${li("For each read: the words Talaqa heard (as text), the time taken, and the scores. Talaqa does not record or store audio.", "لكل قراءة: الكلمات التي سمعتها «طلاقة» (نصًا)، والوقت المستغرق، والنتائج. لا تسجّل «طلاقة» الصوت ولا تحفظه.")}
    </ul>
    <h2>${L("Where it goes", "أين تذهب البيانات")}</h2><ul>
      ${li("Data is stored in a Supabase Postgres database in the EU (Frankfurt). Each teacher can see only their own classes.", "تُحفظ البيانات في قاعدة بيانات Supabase Postgres في الاتحاد الأوروبي (فرانكفورت). لا يرى كل معلّم إلا صفوفه.")}
      ${li("Talaqa listens with an open Arabic speech model that runs on the device, so the audio stays on the device. If that model can't run, Talaqa falls back to the browser's speech recogniser: in Chrome and Edge the browser sends the audio to Google's or Microsoft's speech service, in Safari to Apple's. Schools should check this is acceptable under their policy before children read.", "تُصغي «طلاقة» بنموذج كلام عربي مفتوح يعمل على الجهاز نفسه، فيبقى الصوت على الجهاز. وإن تعذّر تشغيله، تعود «طلاقة» إلى مُعرِّف الكلام في المتصفح: في Chrome وEdge يُرسل المتصفح الصوت إلى خدمة الكلام لدى Google أو Microsoft، وفي Safari إلى Apple. على المدارس التحقّق من أن ذلك مقبول وفق سياستها قبل أن يقرأ الأطفال.")}
      ${li("Teachers write their own stories in Talaqa. Claude (Anthropic) is optional: if a teacher asks it to polish a story or draft one, Talaqa sends the level, focus sound and dialect, plus the topic or the teacher's draft. Children's names and reads are never sent.", "يكتب المعلّمون قصصهم داخل «طلاقة». وClaude (Anthropic) اختياري: إن طلب المعلّم منه تنقيح قصة أو صياغتها، تُرسل «طلاقة» المستوى والصوت المستهدف واللهجة، مع الموضوع أو مسودة المعلّم. ولا تُرسل أسماء الأطفال أو قراءاتهم أبدًا.")}
    </ul>
    <h2>${L("Consent and deletion", "الموافقة والحذف")}</h2><ul>
      ${li("Teachers add only children whose school has parents' consent for reading practice with Talaqa.", "يضيف المعلّمون فقط الأطفال الذين لدى مدرستهم موافقة الأهل على التدرّب على القراءة مع «طلاقة».")}
      ${li("A teacher can delete a child at any time, which deletes all of that child's reads. Deleting a class deletes everything in it.", "يمكن للمعلّم حذف أي طفل في أي وقت، فتُحذف كل قراءاته. وحذف الصف يحذف كل ما فيه.")}
    </ul>
    <h2>${L("Honest limits", "حدود بصراحة")}</h2><ul>
      ${li("Talaqa's speech model is small and was not trained on children reading, and it may quietly 'correct' dialect sounds, so some slips go unheard. A speech model trained on children reading Arabic is the next step.", "نموذج الكلام في «طلاقة» صغير ولم يُدرَّب على أطفال يقرؤون، وقد «يصحّح» أصوات اللهجة دون إشعار، فتفوته بعض الأخطاء. الخطوة التالية نموذج كلام مدرّب على أطفال يقرؤون العربية.")}
      ${li("Speech-to-text can't check short vowels or case endings yet. That needs phoneme-level scoring.", "لا يستطيع تحويل الكلام إلى نص فحص الحركات القصيرة والإعراب بعد، فذلك يحتاج إلى تقييم على مستوى الأصوات.")}
      ${li("Classrooms are noisy: a headset with a microphone and a quiet corner work best.", "الصفوف صاخبة: سماعة رأس بميكروفون وركن هادئ هما الأفضل.")}
      ${li("Teachers can overrule any mark. Overruled marks count as correct everywhere.", "يمكن للمعلّم إلغاء أي علامة، وتُحسب العلامات الملغاة صحيحة في كل مكان.")}
      ${li("Benchmarks are provisional until Arabic reading norms by grade exist.", "المعايير مؤقتة حتى توضع معايير القراءة العربية حسب الصف.")}
      ${li("Stories Claude polishes or drafts wait for a person to check the harakat before any child sees them.", "تنتظر القصص التي ينقّحها Claude أو يصوغها أن يراجع شخصٌ الحركات قبل أن يراها أي طفل.")}
    </ul></div></div>`;
}
