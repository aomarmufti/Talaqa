import { L } from "../lib/i18n.ts";

export function privacyHtml(): string {
  const li = (en: string, ar: string) => `<li>${L(en, ar)}</li>`;
  return `<div class="tch narrow"><div class="panel prose">
    <h1 class="h1">${L("Privacy and honest limits", "الخصوصية والحدود بصراحة")}</h1>
    <h2>${L("What Talaqa stores", "ما تحفظه «طلاقة»")}</h2><ul>
      ${li("For teachers: name, email and password (handled by Supabase Auth).", "للمعلّمين: الاسم والبريد الإلكتروني وكلمة المرور (تديرها Supabase Auth).")}
      ${li("For children: a first name in English and Arabic, a 4-digit PIN, a reading level and home dialect. No email, no photo, no date of birth.", "للأطفال: الاسم الأول بالإنجليزية والعربية، ورقم سري من 4 أرقام، ومستوى القراءة ولهجة البيت. لا بريد إلكتروني ولا صورة ولا تاريخ ميلاد.")}
      ${li("For each read: the words Talaqa heard (as text), the time taken, and the scores.", "لكل قراءة: الكلمات التي سمعتها «طلاقة» (نصًا)، والوقت المستغرق، والنتائج.")}
    </ul>
    <h2>${L("Recordings of a child's reading", "تسجيلات قراءة الطفل")}</h2><ul>
      ${li("After reading, a child can play back their own reading. That recording stays in the page on their device and is thrown away when they leave the result. It is not uploaded.", "بعد القراءة، يستطيع الطفل الاستماع إلى قراءته. يبقى هذا التسجيل في الصفحة على جهازه ويُحذف عندما يغادر صفحة النتيجة، ولا يُرفع إلى أي مكان.")}
      ${li("Talaqa stores a recording only if the class's teacher has switched recordings on and the child taps \"Send to my teacher\". Recordings are off for every class until its teacher switches them on, which the teacher should do only once the school agrees.", "لا تحفظ «طلاقة» تسجيلًا إلا إذا فعّل معلّم الصف التسجيلات وضغط الطفل «أرسلها إلى معلّمتي». التسجيلات متوقفة في كل صف حتى يفعّلها معلّمه، وعليه ألّا يفعل ذلك إلا بعد موافقة المدرسة.")}
      ${li("A sent recording is kept in a private store in the EU (Frankfurt) that only Talaqa's server can open. Only the class's teacher can play it, through a link that lasts ten minutes. It is never used to identify a child by voice, never shared, and never used to train speech models.", "يُحفظ التسجيل المُرسَل في مخزن خاص في الاتحاد الأوروبي (فرانكفورت) لا يفتحه إلا خادم «طلاقة». ولا يشغّله إلا معلّم الصف، عبر رابط صالح لعشر دقائق. ولا يُستخدم أبدًا للتعرّف على الطفل من صوته، ولا يُشارَك، ولا يُستخدم لتدريب نماذج الكلام.")}
      ${li("Each recording is deleted automatically after the number of days the teacher chose for the class (7, 30 or 90). The teacher can delete one sooner, and deleting a read, a child or a class deletes its recordings.", "يُحذف كل تسجيل تلقائيًا بعد عدد الأيام الذي اختاره المعلّم للصف (7 أو 30 أو 90). ويمكن للمعلّم حذفه قبل ذلك، وحذف القراءة أو الطفل أو الصف يحذف تسجيلاته.")}
      ${li("The school decides how pupils' data is used, and Talaqa acts on its behalf. A child's recorded voice is personal data, so schools should add it to their privacy notice for parents and to their data protection impact assessment before switching recordings on.", "تقرّر المدرسة كيف تُستخدم بيانات طلابها، وتعمل «طلاقة» نيابةً عنها. صوت الطفل المسجَّل بيانات شخصية، لذا على المدارس إضافته إلى إشعار الخصوصية للأهل وإلى تقييم أثر حماية البيانات قبل تفعيل التسجيلات.")}
    </ul>
    <h2>${L("Where it goes", "أين تذهب البيانات")}</h2><ul>
      ${li("Data is stored in a Supabase Postgres database in the EU (Frankfurt). Each teacher can see only their own classes.", "تُحفظ البيانات في قاعدة بيانات Supabase Postgres في الاتحاد الأوروبي (فرانكفورت). لا يرى كل معلّم إلا صفوفه.")}
      ${li("While a child reads, the sound from the microphone is streamed to ElevenLabs' speech-to-text service, which sends back the words it hears. Talaqa keeps only those words. ElevenLabs may keep the audio and text under its own retention policy unless the school's ElevenLabs plan has zero retention, so schools should check this is acceptable under their policy before children read.", "أثناء قراءة الطفل، يُبَثّ صوت الميكروفون إلى خدمة تحويل الكلام إلى نص لدى ElevenLabs، فتعيد الكلمات التي تسمعها. لا تحفظ «طلاقة» إلا هذه الكلمات. قد تحتفظ ElevenLabs بالصوت والنص وفق سياستها ما لم تكن خطة المدرسة لديها بلا احتفاظ، لذا على المدارس التحقّق من أن ذلك مقبول وفق سياستها قبل أن يقرأ الأطفال.")}
      ${li("If that service isn't available, Talaqa listens with its own speech model on the device, and the audio stays there. Where that can't run either, the browser's recogniser is used: Chrome and Edge send the audio to Google or Microsoft, Safari to Apple.", "إذا لم تكن هذه الخدمة متاحة، تستمع «طلاقة» بنموذج كلام خاص بها على الجهاز، فيبقى الصوت عليه. وإن تعذّر ذلك أيضًا، يُستخدم مُعرِّف الكلام في المتصفح: يُرسل Chrome وEdge الصوت إلى Google أو Microsoft، ويُرسله Safari إلى Apple.")}
      ${li("Teachers write their own stories in Talaqa. Claude (Anthropic) is optional: if a teacher asks it to polish a story or draft one, Talaqa sends the level, focus sound and dialect, plus the topic or the teacher's draft. Children's names and reads are never sent.", "يكتب المعلّمون قصصهم داخل «طلاقة». وClaude (Anthropic) اختياري: إن طلب المعلّم منه تنقيح قصة أو صياغتها، تُرسل «طلاقة» المستوى والصوت المستهدف واللهجة، مع الموضوع أو مسودة المعلّم. ولا تُرسل أسماء الأطفال أو قراءاتهم أبدًا.")}
    </ul>
    <h2>${L("Consent and deletion", "الموافقة والحذف")}</h2><ul>
      ${li("Teachers add only children whose school has parents' consent for reading practice with Talaqa.", "يضيف المعلّمون فقط الأطفال الذين لدى مدرستهم موافقة الأهل على التدرّب على القراءة مع «طلاقة».")}
      ${li("A teacher can delete a child at any time, which deletes all of that child's reads and recordings. Deleting a class deletes everything in it.", "يمكن للمعلّم حذف أي طفل في أي وقت، فتُحذف كل قراءاته وتسجيلاته. وحذف الصف يحذف كل ما فيه.")}
    </ul>
    <h2>${L("Honest limits", "حدود بصراحة")}</h2><ul>
      ${li("Speech recognisers are tuned for adults and may quietly 'correct' a misread word or a dialect sound, so some slips go unheard. A speech model trained on children reading Arabic is the next step.", "مُعرِّفات الكلام مضبوطة على البالغين وقد «تصحّح» كلمة مقروءة خطأً أو صوتًا من اللهجة دون إشعار، فتفوتها بعض الأخطاء. الخطوة التالية نموذج كلام مدرّب على أطفال يقرؤون العربية.")}
      ${li("Speech-to-text can't check short vowels or case endings yet. That needs phoneme-level scoring.", "لا يستطيع تحويل الكلام إلى نص فحص الحركات القصيرة والإعراب بعد، فذلك يحتاج إلى تقييم على مستوى الأصوات.")}
      ${li("Classrooms are noisy: a headset with a microphone and a quiet corner work best.", "الصفوف صاخبة: سماعة رأس بميكروفون وركن هادئ هما الأفضل.")}
      ${li("Teachers can overrule any mark. Overruled marks count as correct everywhere.", "يمكن للمعلّم إلغاء أي علامة، وتُحسب العلامات الملغاة صحيحة في كل مكان.")}
      ${li("Benchmarks are provisional until Arabic reading norms by grade exist.", "المعايير مؤقتة حتى توضع معايير القراءة العربية حسب الصف.")}
      ${li("Stories Claude polishes or drafts wait for a person to check the harakat before any child sees them.", "تنتظر القصص التي ينقّحها Claude أو يصوغها أن يراجع شخصٌ الحركات قبل أن يراها أي طفل.")}
    </ul></div></div>`;
}
