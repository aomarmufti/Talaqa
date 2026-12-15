import "../styles/base.css";
import "../styles/landing.css";
import { applyDocumentLang, ARW, L, onLangChange, toggleLang, getLang } from "../lib/i18n.ts";
import { I } from "../lib/content.ts";
import { $, reduced } from "../lib/util.ts";

let slide = 0;
let minuteTimer: ReturnType<typeof setInterval> | undefined;

function slides(): { tone: string; html: string }[] {
  const wave = Array.from({length:28},(_,i)=>`<i style="animation-delay:${(i*0.07).toFixed(2)}s;animation-duration:${(0.9+(i%5)*0.15).toFixed(2)}s"></i>`).join('');
  return [
   {tone:'sun', html:`<div class="cols"><div>
      <h1>${L('Every reader deserves someone who listens.','كل قارئ يستحق من يُصغي إليه.')}</h1>
      <p class="lead">${L('Talaqa is an AI reading buddy for Arabic. Read aloud, and it follows along word by word, cheering what you got right and helping with what you missed. Children and young people read better, and feel braver every time they do.','«طلاقة» رفيقتك الذكية في قراءة العربية. اقرأ بصوت عالٍ، فتتابعك كلمةً كلمة، تحتفي بما أصبت فيه وتساعدك فيما فاتك. فيقرأ الأطفال والشباب أفضل، وتزداد ثقتهم في كل مرة.')}</p></div>
      <div><div style="font:700 clamp(70px,11vw,150px)/1.2 var(--ar);text-align:center">طَلاقة</div><div class="wave" style="justify-content:center">${wave}</div></div></div>`},
   {tone:'cream', html:`<div class="cols"><div>
      <div class="bignum">${L('7 in 10','7 من 10')}</div>
      <h2 style="margin-top:14px">${L("ten-year-olds in the Middle East and North Africa can't read and understand a simple text.",'أطفال في العاشرة في الشرق الأوسط وشمال أفريقيا لا يستطيعون قراءة نص بسيط وفهمه.')}</h2>
      <p class="src">${L('Source: UNICEF and World Bank, learning poverty estimate, 2022.','المصدر: اليونيسف والبنك الدولي، تقدير فقر التعلّم، 2022.')}</p></div>
      <div class="kids">${Array.from({length:10},(_,i)=>`<span class="kid ${i<7?'lost':''}"></span>`).join('')}</div></div>`},
   {tone:'night', html:`<div class="cols"><div>
      <h2>${L("Reading grows one way: someone reads aloud, and someone listens.","القراءة تنمو بطريقة واحدة: قارئ يقرأ بصوت عالٍ، وأحدٌ يُصغي إليه.")}</h2>
      <p class="lead">${L('Listening to 25 children for 4 minutes each takes 100 minutes: more than two lessons a week, just to hear each one once. So most readers rarely read aloud, and their confidence never gets the chance to grow.','الإصغاء إلى 25 طفلًا لمدة 4 دقائق لكل طفل يستغرق 100 دقيقة، أي أكثر من حصتين كل أسبوع لسماع كل واحد مرة واحدة فقط. لذلك نادرًا ما يقرأ معظم القرّاء بصوت عالٍ، ولا تجد ثقتهم فرصة لتنمو.')}</p></div>
      <div><div class="minutes" id="minutes">${Array.from({length:25},(_,i)=>`<b>${(i+1)*4}′</b>`).join('')}</div><p class="src" style="margin-top:14px">${L('Illustration: 25 readers × 4 minutes.','توضيح: 25 قارئًا × 4 دقائق.')}</p></div></div>`},
   {tone:'cream', html:`<h2>${L('English already has AI reading buddies. Arabic is harder.','للإنجليزية رفاق قراءة بالذكاء الاصطناعي. العربية أصعب.')}</h2>
      <p class="lead" style="max-width:52ch">${L('General speech tools miss the three things that matter most when someone reads Arabic aloud.','أدوات الكلام العامة تُغفل ثلاثة أمور هي الأهم حين يقرأ أحدٌ العربية بصوت عالٍ.')}</p>
      <div class="why3">
        <div><div class="big">كَتَبَ · <em>كُتُب</em></div><h4>${L('Harakat change the word','الحركات تغيّر الكلمة')}</h4><p>${L('Children read vowelled text. Speech-to-text returns bare letters.','يقرأ الأطفال نصًا مشكولًا، بينما يعيد تحويل الكلام إلى نص حروفًا مجرّدة.')}</p></div>
        <div><div class="big">ذَهَبَ · <em>دَهَب</em></div><h4>${L('Home dialect leaks in','لهجة البيت تتسلّل')}</h4><p>${L('A child says the sound of home, not the sound on the page.','يقول الطفل صوت البيت، لا الصوت المكتوب.')}</p></div>
        <div><div class="big">طِين · <em>تِين</em></div><h4>${L('Heavy and light letters','الحروف المفخّمة والمرقّقة')}</h4><p>${L('One letter apart, a different word. Teachers need to know which.','حرف واحد يغيّر الكلمة، ويحتاج المعلّم أن يعرف أيّها.')}</p></div>
      </div>`},
   {tone:'sun', html:`<h2>${L('Meet Talaqa.','تعرّفوا إلى «طلاقة».')}</h2>
      <p class="lead" style="max-width:48ch;margin-bottom:26px">${L('Your Arabic reading buddy. You read, Talaqa listens, and everyone knows what to practise next.','رفيقتكم في قراءة العربية: تقرأ، وتُصغي «طلاقة»، ويعرف الجميع ما الذي يتدرّبون عليه بعد ذلك.')}</p>
      <div class="steps3">
        <div><div class="ic">${I.book}</div><h4>${L('Read','اقرأ')}</h4><p>${L('A levelled book or a story your teacher wrote, read aloud on a tablet or laptop.','كتاب متدرّج أو قصة كتبها معلّمك، تقرؤها بصوت عالٍ على جهاز لوحي أو حاسوب.')}</p></div>
        <div><div class="ic">${I.ear}</div><h4>${L('Listen','تُصغي')}</h4><p>${L('Each word lights up as you read it, and every slip gets a clear, Arabic-specific reason.','تُضيء كل كلمة وأنت تقرؤها، ولكل خطأ سبب عربي واضح.')}</p></div>
        <div><div class="ic">${I.spark}</div><h4>${L('Grow','تنمو')}</h4><p>${L("Readers see their progress. Teachers get tomorrow's groups, and the right story for each.",'يرى القرّاء تقدّمهم، ويحصل المعلّم على مجموعات الغد والقصة المناسبة لكل منها.')}</p></div>
      </div>
      <a class="cta" href="app/#/demo/play">${L('Watch Hala read','شاهدوا هالة وهي تقرأ')} ${ARW()}</a>
      <p class="fine">${L("Hala's read in the demo is scripted to show the experience. In class, Talaqa listens through a fast Arabic speech-to-text service, with a speech model on the device as a fallback.",'قراءة هالة في العرض مُعدّة مسبقًا لعرض التجربة. وفي الصف تُصغي «طلاقة» عبر خدمة سريعة لتحويل الكلام العربي إلى نص، مع نموذج كلام على الجهاز نفسه احتياطًا.')}</p>`},
   {tone:'night', html:`<div class="cols"><div>
      <h2>${L('One more thing.','وشيء آخر.')}</h2>
      <p class="lead">${L("Write the next story for her, right in Talaqa: built around the two sounds she's missing, with a bridge from the Arabic she speaks at home. Want a hand? Claude can polish your draft, or write a first one from scratch.",'اكتبوا قصتها التالية داخل «طلاقة»: مبنية حول الصوتين اللذين ينقصانها، مع جسر من العربية التي تتحدثها في البيت. تحتاجون إلى مساعدة؟ يمكن لـClaude أن ينقّح مسودتكم، أو يصوغ مسودة أولى من البداية.')}</p>
      <a class="cta" href="app/#/signup">${L("Set up your class",'أنشئوا صفّكم')} ${ARW()}</a></div>
      <div class="storycard"><span class="chip">${L('Written for Hala · practises ت / ط','كُتبت لهالة · تدرّب على ت / ط')}</span>
        <div class="t" style="margin-top:12px">يَوْمٌ عَلَى الشَّاطِئِ</div>
        <div class="p">فِي يَوْمِ السَّبْتِ ذَهَبَ <mark>طَارِقٌ</mark> مَعَ أُسْرَتِهِ إِلَى الشَّاطِئِ. بَنَى <mark>طَارِقٌ</mark> بَيْتًا مِنَ الرَّمْلِ، وَرَأَى <mark>طَائِرًا</mark> أَبْيَضَ…</div>
        <span class="chip" style="background:var(--sky-soft);color:var(--sky)">${L('Home word شاف → story word رَأَى','كلمة البيت شاف ← كلمة القصة رَأَى')}</span></div></div>`},
   {tone:'cream', html:`<div class="cols" style="align-items:start"><div>
      <h2>${L('Your books and stories already teach reading. Talaqa gives every one of them a listener.','كتبكم وقصصكم تعلّم القراءة بالفعل. و«طلاقة» تمنح كلًّا منها من يُصغي.')}</h2>
      <p class="lead">${L('Levelled libraries, schools and teachers are already in place. The missing piece is someone to listen: it builds better readers, more confident ones, and the evidence to show it.','المكتبات المتدرّجة والمدارس والمعلّمون موجودون. القطعة الناقصة هي من يُصغي: فهو يصنع قرّاء أفضل وأكثر ثقة، والأدلة التي تُثبت ذلك.')}</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap"><a class="cta" href="app/#/signup">${L('Start free','ابدأوا مجانًا')} ${ARW()}</a><a class="cta" style="background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--ink)" href="app/#/demo">${L('Try a demo read','جرّبوا قراءة تجريبية')}</a></div></div>
      <div class="road">
        <div><b>${L('Weeks 0–6','الأسابيع 0–6')}</b><p>${L('Pilot in 5 schools on existing levelled books, with headsets. The bar: Talaqa agrees with the teacher on 9 slips in 10, and readers say they feel more confident reading aloud.','تجربة في 5 مدارس على الكتب المتدرّجة الحالية مع سماعات رأس. المعيار: أن تتفق «طلاقة» مع المعلّم في 9 أخطاء من كل 10، وأن يقول القرّاء إنهم صاروا أكثر ثقة في القراءة بصوت عالٍ.')}</p></div>
        <div><b>${L('Months 2–6','الأشهر 2–6')}</b><p>${L("Train a speech model on recordings parents consent to, kept in the region and deletable at any time. Every teacher correction makes it better.",'تدريب نموذج كلام على تسجيلات يوافق عليها الأهل، تُحفظ داخل المنطقة ويمكن حذفها في أي وقت. وكل تصحيح من المعلّم يحسّنه.')}</p></div>
        <div><b>${L('Months 6–12','الأشهر 6–12')}</b><p>${L('Score harakat and case endings, and publish the first Arabic reading-fluency norms by grade.','تقييم الحركات والإعراب، ونشر أول معايير لطلاقة القراءة بالعربية حسب الصف.')}</p></div>
        <div><b>${L('Always','دائمًا')}</b><p>${L('Your stories, your call: write your own, and ask Claude to help only if you want it. A person checks every haraka before a child reads it.','قصصكم وقراركم: اكتبوها بأنفسكم، واستعينوا بـClaude إن أردتم فقط. ويراجع شخصٌ كل حركة قبل أن يقرأها أي طفل.')}</p></div>
      </div></div>`},
  ];
}

function renderDeck(): void {
  const sl = slides();
  slide = Math.max(0, Math.min(sl.length - 1, slide));
  $("deckHost")!.innerHTML = `<div class="deck" id="deck" data-tone="${sl[slide].tone}">
    ${sl.map((s, i) => `<section class="slide s-${s.tone} ${i === slide ? "on" : ""}" aria-hidden="${i !== slide}">${s.html}</section>`).join("")}
    <div class="deck-nav"><button class="arrow" data-act="prev" aria-label="${L("Previous", "السابق")}" ${slide === 0 ? "disabled" : ""}><span>←</span></button>
      <div class="dots">${sl.map((_, i) => `<button data-act="goto" data-i="${i}" aria-label="${i + 1}" aria-current="${i === slide}"></button>`).join("")}</div>
      <button class="arrow" data-act="next" aria-label="${L("Next", "التالي")}" ${slide === sl.length - 1 ? "disabled" : ""}><span>→</span></button></div></div>`;
  // Inactive slides stay in the DOM for the cross-fade; keep their links out of the tab order.
  document.querySelectorAll<HTMLElement>('.slide[aria-hidden="true"] a, .slide[aria-hidden="true"] button').forEach((el) => (el.tabIndex = -1));
  clearInterval(minuteTimer);
  const m = $("minutes");
  if (m && slide === 2) {
    const bs = [...m.children];
    if (reduced) bs.forEach((b) => b.classList.add("lit"));
    else {
      let k = 0;
      minuteTimer = setInterval(() => { if (k >= bs.length) return clearInterval(minuteTimer); bs[k++].classList.add("lit"); }, 70);
    }
  }
}

function renderChrome(): void {
  document.title = L("Talaqa · your Arabic reading buddy", "طلاقة · رفيقتك في قراءة العربية");
  $("tagline")!.textContent = L("Arabic reading buddy", "رفيقة القراءة بالعربية");
  $("nav")!.innerHTML = `<a href="app/#/demo">${L("Demo", "عرض")}</a><a href="app/#/join">${L("Students", "الطلاب")}</a><a href="app/#/signin">${L("Teachers", "المعلّمون")}</a>`;
  $("btnLang")!.innerHTML = getLang() === "ar" ? "English" : '<span lang="ar">العربية</span>';
  $("foot")!.innerHTML = `<span>${L("Talaqa · stories and artwork are original · benchmarks are provisional", "طلاقة · القصص والرسوم أصلية · المعايير مؤقتة")}</span><a href="app/#/privacy">${L("Privacy and honest limits", "الخصوصية والحدود")}</a>`;
}

const go = (i: number) => { slide = i; renderDeck(); };
document.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!a || (a as HTMLButtonElement).disabled) return;
  const act = a.dataset.act;
  if (act === "lang") toggleLang();
  else if (act === "prev") go(slide - 1);
  else if (act === "next") go(slide + 1);
  else if (act === "goto") go(Number(a.dataset.i));
});
document.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).matches("input,select,textarea")) return;
  const fwd = getLang() === "ar" ? "ArrowLeft" : "ArrowRight", back = getLang() === "ar" ? "ArrowRight" : "ArrowLeft";
  if (e.key === fwd || e.key === " ") { e.preventDefault(); go(slide + 1); }
  if (e.key === back) { e.preventDefault(); go(slide - 1); }
});

onLangChange(() => { renderChrome(); renderDeck(); });
applyDocumentLang();
renderChrome();
renderDeck();
