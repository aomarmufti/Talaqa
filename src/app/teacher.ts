// The teacher's workspace: tomorrow's plan, the class, each reader's evidence, the roster,
// the library with its review queue, and class settings. Everything is read from and written
// to Supabase; row level security keeps each teacher to their own classes.
import { stripDiacritics, tokenizePassage, type ErrorCategory, type ReadError } from "../../supabase/functions/_shared/scoring.ts";
import { cleanQuiz, MAX_QUESTIONS, type QuizQuestion } from "../../supabase/functions/_shared/quiz.ts";
import * as api from "../lib/api.ts";
import type { ClassData, ClassRow, Passage, ReadRow, StudentRow } from "../lib/api.ts";
import { CATS, catLabel, catTip, cover, detailOf, DIALECTS, dialectName, FACE_COLORS, HOME_TIP, I, miniLesson, SYM } from "../lib/content.ts";
import { ARW, getLang, L, locale } from "../lib/i18n.ts";
import { bidi, copyText, esc, store, toast } from "../lib/util.ts";
import { classSummary, readerStats, topError, type ReaderStats, type Status } from "./stats.ts";
import { busy, closeDrawer, closeModal, drawerOpen, openDrawer, openModal, refreshModal } from "./ui.ts";
import { finalStates, wordsHtml } from "./words.ts";

type Page = "dash" | "students" | "library" | "settings";
interface TeacherState {
  classes: ClassRow[];
  cls: ClassRow | null;
  data: ClassData | null;
  stats: ReaderStats[];
  page: Page;
  drawer: { sid: string; readId: string | null } | null;
  showErrTable: boolean;
  libTab: "review" | "class" | "library";
  harakat: boolean;
  loading: boolean;
  error: string | null;
  /** A link to play a child's recording, fetched when the teacher taps Listen (it lasts ten minutes). */
  rec: { readId: string; url: string } | null;
}

const T: TeacherState = {
  classes: [], cls: null, data: null, stats: [], page: "dash", drawer: null,
  showErrTable: false, libTab: "class", harakat: true, loading: true, error: null, rec: null,
};
let host: HTMLElement | null = null;
/** Called to open student mode for a child on this device. */
let openStudentMode: (token: string) => void = () => {};

/* ---------------- loading ---------------- */
export async function mountTeacher(el: HTMLElement, page: Page, onStudentMode: (token: string) => void): Promise<void> {
  host = el;
  openStudentMode = onStudentMode;
  T.page = page;
  if (!T.data) {
    T.loading = true;
    render();
    await load();
  } else render();
}

export function resetTeacher(): void {
  Object.assign(T, { classes: [], cls: null, data: null, stats: [], drawer: null, loading: true, error: null });
}

async function load(classId?: string): Promise<void> {
  try {
    T.classes = await api.myClasses();
    const want = classId ?? store.get("talaqa_class");
    T.cls = T.classes.find((c) => c.id === want) ?? T.classes[0] ?? null;
    if (T.cls) {
      store.set("talaqa_class", T.cls.id);
      T.data = await api.loadClass(T.cls);
      T.stats = readerStats(T.data);
    } else {
      T.data = null;
      T.stats = [];
    }
    T.error = null;
  } catch (e) {
    T.error = e instanceof Error ? e.message : String(e);
  }
  T.loading = false;
  render();
  if (T.drawer) renderDrawer();
}

const reload = () => load(T.cls?.id);

export function rerenderTeacher(): void {
  if (host && document.body.contains(host)) render();
  if (T.drawer && drawerOpen()) renderDrawer();
}

/* ---------------- helpers ---------------- */
const nameOf = (s: StudentRow) => L(s.name, s.name_ar || s.name);
const face = (s: StudentRow, i?: number) => {
  const idx = i ?? T.data?.students.findIndex((x) => x.id === s.id) ?? 0;
  return `<span class="face" style="background:${FACE_COLORS[Math.max(0, idx) % FACE_COLORS.length]}" lang="ar">${esc([...stripDiacritics(s.name_ar || s.name)][0] ?? "?")}</span>`;
};
const bidiIf = (s: string) => (getLang() === "ar" ? esc(s) : bidi(esc(s)));
const fmtDate = (iso: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString(locale(), o);
const statusChip = (st: Status) => {
  const m = {
    crit: { icon: "!", label: L("Needs you", "بحاجة إليك") },
    warn: { icon: "–", label: L("Watch", "للمتابعة") },
    good: { icon: "✓", label: L("On track", "على المسار") },
    none: { icon: "·", label: L("No reads yet", "لا قراءات بعد") },
  }[st];
  return `<span class="st ${st}"><i>${m.icon}</i>${m.label}</span>`;
};
const moveTxt = (x: ReaderStats) => {
  if (!x.move) return "–";
  const { dir, to } = x.move;
  return dir > 0 ? L(`Up to L${to}`, `صعود إلى م${to}`) : dir < 0 ? L(`Down to L${to}`, `نزول إلى م${to}`) : L(`Stay at L${to}`, `يبقى في م${to}`);
};
const moveWhy = (dir: number) =>
  dir > 0 ? L("Accuracy is 95% or more and speed meets the benchmark.", "الدقة 95% فأكثر والسرعة تحقق المعيار.")
  : dir < 0 ? L("Accuracy is under 90%, so this level is too hard for reading alone.", "الدقة أقل من 90%، فهذا المستوى صعب للقراءة المستقلة.")
  : L("Accuracy is 90–94%: the right level for guided practice.", "الدقة بين 90 و94%: المستوى المناسب للتدريب الموجّه.");
const errMsg = (e: unknown) => {
  if (e instanceof api.ApiError) {
    const m: Record<string, string> = {
      offline: L("You seem to be offline. Check the connection and try again.", "يبدو أنك غير متصل. تحقّق من الاتصال وحاول مجددًا."),
      ai_not_configured: L("The story writer isn't switched on for this school yet. An administrator adds an Anthropic API key to the project.", "كاتب القصص غير مفعّل لهذه المدرسة بعد. يضيف المسؤول مفتاح Anthropic API إلى المشروع."),
      too_many_stories: L("That's a lot of stories this hour. Try again a little later.", "كتبتَ قصصًا كثيرة هذه الساعة. حاول بعد قليل."),
      ai_busy: L("Claude is busy right now. Try again in a minute.", "Claude مشغول الآن. حاول بعد دقيقة."),
      declined: L("Claude declined to write this one. Try a different topic.", "اعتذر Claude عن كتابة هذه القصة. جرّب موضوعًا آخر."),
      bad_story: L("The story came back incomplete. Try again.", "وصلت القصة ناقصة. حاول مجددًا."),
      not_signed_in: L("Your session has ended. Sign in again.", "انتهت جلستك. سجّل الدخول مجددًا."),
    };
    return m[e.code] ?? L(`Something went wrong (${e.code}). Try again.`, `حدث خطأ (${e.code}). حاول مجددًا.`);
  }
  return L("Something went wrong. Try again.", "حدث خطأ. حاول مجددًا.");
};

function sparkline(vals: number[], bench: number, w = 96, h = 30): string {
  if (vals.length < 2) return vals.length ? `<span class="meta">${vals[0]}</span>` : "";
  const p = 3, mn = Math.min(...vals, bench) - 4, mx = Math.max(...vals, bench) + 4;
  const x = (i: number) => p + (i * (w - 2 * p)) / (vals.length - 1), y = (v: number) => h - p - ((v - mn) / (mx - mn)) * (h - 2 * p);
  const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return `<svg width="${w}" height="${h}" role="img" aria-label="${vals.join(", ")}"><line x1="${p}" x2="${w - p}" y1="${y(bench)}" y2="${y(bench)}" stroke="#D8D2C8" stroke-dasharray="3 3"/><path d="${d}" fill="none" stroke="var(--sky)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(vals.length - 1)}" cy="${y(vals[vals.length - 1])}" r="3.4" fill="var(--sky)" stroke="#fff" stroke-width="1.5"/></svg>`;
}

function trendChart(x: ReaderStats): string {
  const v = x.hist.map((h) => h.v), bench = x.last?.benchmark_wcpm ?? T.cls!.benchmark_wcpm;
  if (v.length < 2) return `<p class="sub" style="margin:0">${L("The trend appears after the second read.", "يظهر الاتجاه بعد القراءة الثانية.")}</p>`;
  const W = 540, H = 170, pl = 34, pr = 16, pt = 16, pb = 28, mn = Math.min(...v, bench) - 6, mx = Math.max(...v, bench) + 6;
  const xx = (i: number) => pl + (i * (W - pl - pr)) / (v.length - 1), y = (t: number) => pt + (1 - (t - mn) / (mx - mn)) * (H - pt - pb);
  const d = v.map((t, i) => `${i ? "L" : "M"}${xx(i)},${y(t)}`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(L("Words a minute, latest reads", "الكلمات في الدقيقة، آخر القراءات"))}: ${v.join(", ")}">
    <line x1="${pl}" x2="${W - pr}" y1="${y(bench)}" y2="${y(bench)}" stroke="#D8D2C8" stroke-dasharray="4 4"/>
    <text x="${W - pr}" y="${y(bench) - 6}" text-anchor="end" font-size="12" fill="#938DA3">${L("provisional benchmark", "معيار مؤقت")} ${bench}</text>
    <path d="${d} L${xx(v.length - 1)},${H - pb} L${xx(0)},${H - pb}Z" fill="var(--sky)" opacity=".08"/>
    <path d="${d}" fill="none" stroke="var(--sky)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${v.map((t, i) => `<circle cx="${xx(i)}" cy="${y(t)}" r="${i === v.length - 1 ? 5 : 3.5}" fill="${i === v.length - 1 ? "var(--sky)" : "#fff"}" stroke="var(--sky)" stroke-width="2"/><text x="${xx(i)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#938DA3">${esc(fmtDate(x.hist[i].at))}</text>`).join("")}
    <text x="${xx(v.length - 1)}" y="${y(v[v.length - 1]) - 12}" text-anchor="middle" font-size="14" font-weight="600" fill="#1E1A33">${v[v.length - 1]}</text></svg>`;
}

/* ---------------- shell ---------------- */
function render(): void {
  if (!host) return;
  if (T.loading) { host.innerHTML = `<div class="tch"><p class="status-line"><span class="spin dark"></span> ${L("Loading your class…", "جارٍ تحميل صفّك…")}</p></div>`; return; }
  if (T.error) {
    host.innerHTML = `<div class="tch"><div class="panel"><h2>${L("Couldn't load your class", "تعذّر تحميل صفّك")}</h2><p class="sub">${esc(T.error)}</p><button class="btn dark" data-act="t.reload">${L("Try again", "حاول مجددًا")}</button></div></div>`;
    return;
  }
  if (!T.cls || !T.data) { host.innerHTML = onboardingHtml(); return; }
  const tabs: [Page, string][] = [["dash", L("Today", "اليوم")], ["students", L("Students", "الطلاب")], ["library", L("Library", "المكتبة")], ["settings", L("Settings", "الإعدادات")]];
  const review = T.data.passages.filter((p) => p.status === "in_review").length;
  const body = { dash: dashHtml, students: studentsHtml, library: libraryHtml, settings: settingsHtml }[T.page]();
  host.innerHTML = `<div class="tch">
    <div class="tbar">
      ${T.classes.length > 1
        ? `<select id="classPick" data-change="t.pickClass" aria-label="${L("Class", "الصف")}">${T.classes.map((c) => `<option value="${c.id}" ${c.id === T.cls!.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>`
        : `<b class="cname">${esc(T.cls.name)}</b>`}
      <nav class="tabs">${tabs.map(([k, t]) => `<a href="#/t${k === "dash" ? "" : "/" + k}" aria-current="${T.page === k}">${t}${k === "library" && review ? ` <span class="badge">${review}</span>` : ""}</a>`).join("")}</nav>
    </div>
    ${body}</div>`;
}

function onboardingHtml(): string {
  return `<div class="tch narrow"><div class="panel">
    <h1 class="h1">${L("Set up your first class", "أنشئ صفّك الأول")}</h1>
    <p class="sub">${L("Give it a name your pupils will recognise. You'll add the children next.", "اختر اسمًا يعرفه طلابك. ستضيف الأطفال بعد ذلك.")}</p>
    <form data-form="t.createClass" class="stack">
      <label>${L("Class name", "اسم الصف")}<input name="name" required maxlength="80" placeholder="${L("Grade 3B · Arabic", "الصف الثالث (ب) · العربية")}"></label>
      <button class="btn dark" type="submit">${L("Create class", "أنشئ الصف")}</button>
    </form></div></div>`;
}

/* ---------------- dashboard ---------------- */
function dashHtml(): string {
  const d = T.data!, sum = classSummary(T.stats, d), today = new Date().toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
  if (!T.stats.length) return emptyHtml(L("No students yet", "لا طلاب بعد"), L("Add your class list, then hand each child their login card.", "أضف قائمة صفّك، ثم أعطِ كل طفل بطاقة الدخول."), `<a class="btn dark" href="#/t/students">${L("Add students", "أضف الطلاب")} ${ARW()}</a>`);
  const groups = sum.groups.map(([k, arr]) => `<div class="grp"><div class="gh"><span class="sym" lang="ar">${SYM[k]}</span><div><h3>${catLabel(k)}</h3><span>${L(`${arr.length} reader${arr.length > 1 ? "s" : ""} · 15 minutes`, `${arr.length} قرّاء · 15 دقيقة`)}</span></div></div>
      <div class="faces">${arr.slice(0, 10).map((x) => face(x.s)).join("")}</div>
      <div class="mini">${miniLesson(k)}</div>
      <button class="btn dark sm" data-act="t.addPassage" data-cat="${k}" data-sids="${arr.map((x) => x.s.id).join(",")}">${L("Write a practice story", "اكتب قصة تدريب")}</button></div>`).join("");
  const order: Record<Status, number> = { crit: 0, warn: 1, good: 2, none: 3 };
  const rows = [...T.stats].sort((a, b) => Number(b.readToday) - Number(a.readToday) || order[a.status] - order[b.status] || (a.last?.wcpm ?? 0) - (b.last?.wcpm ?? 0));
  const sumE = sum.errorMix.reduce((a, [, v]) => a + v, 0), maxE = sum.errorMix[0]?.[1] ?? 1;
  const noReads = sum.withReads === 0;
  return `<div class="thead"><div><h1>${L("Today", "اليوم")}</h1><p>${esc(today)} · ${L(`${sum.readers} readers · ${sum.totalReads} reads so far`, `${sum.readers} قارئًا · ${sum.totalReads} قراءة حتى الآن`)}</p></div>
     <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="t.pack" ${noReads ? "disabled" : ""}>${L("Inspection evidence pack", "ملف أدلة التفتيش")}</button></div></div>
   ${noReads ? `<div class="notice" style="margin:0 0 20px">${L(`No reads yet. Children sign in at this site with the class code <b>${esc(d.cls.join_code)}</b> and their PIN, or open student mode for a child from the Students tab.`, `لا قراءات بعد. يدخل الأطفال إلى هذا الموقع برمز الصف <b>${esc(d.cls.join_code)}</b> ورقمهم السري، أو افتح وضع الطالب لطفل من صفحة الطلاب.`)}</div>` : ""}
   <section class="plan"><h2>${L("Tomorrow's plan", "خطة الغد")}</h2><p>${L("Talaqa grouped the readers who need you by the sound they're missing.", "جمّعت «طلاقة» القرّاء الذين يحتاجونك حسب الصوت الذي ينقصهم.")}</p>
     <div class="groups">${groups || `<div class="grp">${noReads ? L("Groups appear once children have read.", "تظهر المجموعات بعد أن يقرأ الأطفال.") : L("Everyone is on track.", "الجميع على المسار.")}</div>`}</div></section>
   <div class="kpis">
     <div class="kpi"><div class="k">${L("Median words a minute", "وسيط الكلمات في الدقيقة")}</div><div class="v">${sum.withReads ? sum.medianNow : "–"}</div><div class="d">${sum.withReads ? `<span class="up" dir="ltr">${sum.medianNow - sum.medianFirst >= 0 ? "▲" : "▼"} ${Math.abs(sum.medianNow - sum.medianFirst)}</span> ${L("since each child's first read", "منذ أول قراءة لكل طفل")}` : ""}</div></div>
     <div class="kpi"><div class="k">${L("At or above benchmark", "عند المعيار أو أعلى")}</div><div class="v">${sum.atBenchNow}<small> / ${sum.withReads}</small></div><div class="d">${L(`${sum.atBenchFirst} on their first read`, `${sum.atBenchFirst} في أول قراءة`)}</div></div>
     <div class="kpi"><div class="k">${L("Need you this week", "يحتاجونك هذا الأسبوع")}</div><div class="v">${sum.needYou}</div><div class="d">${L("below 90% accuracy or well under benchmark", "دقة أقل من 90% أو أقل بكثير من المعيار")}</div></div>
     <div class="kpi"><div class="k">${L("Level changes ready", "تغييرات مستوى جاهزة")}</div><div class="v">${sum.levelChanges.up + sum.levelChanges.down}</div><div class="d">${L(`${sum.levelChanges.up} up · ${sum.levelChanges.down} down · one tap to approve`, `${sum.levelChanges.up} صعود · ${sum.levelChanges.down} نزول · بنقرة واحدة`)}</div></div>
   </div>
   <div class="two">
     <section class="panel"><h2>${L("Readers", "القرّاء")}</h2><p class="sub">${L("Tap a reader to see their latest read and what to do next.", "اضغط على قارئ لترى آخر قراءة له وما الخطوة التالية.")}</p>
       <div class="tw"><table><thead><tr><th>${L("Reader", "القارئ")}</th><th>${L("Status", "الحالة")}</th><th class="n">${L("First", "الأولى")}</th><th class="n">${L("Now", "الآن")}</th><th>${L("Trend", "الاتجاه")}</th><th class="n">${L("Accuracy", "الدقة")}</th><th>${L("Next level", "المستوى التالي")}</th></tr></thead><tbody>
       ${rows.map((x) => `<tr class="row" data-act="t.openStu" data-id="${x.s.id}" tabindex="0"><td><span class="who">${face(x.s)}<span>${esc(nameOf(x.s))}${x.readToday ? `<span class="live">${L("read today", "قرأ اليوم")}</span>` : ""}<small>${L(`Level ${x.s.level}`, `المستوى ${x.s.level}`)}</small></span></span></td>
           <td>${statusChip(x.status)}</td><td class="n">${x.first ? Math.round(x.first.wcpm) : "–"}</td><td class="n"><b>${x.last ? Math.round(x.last.wcpm) : "–"}</b></td><td>${sparkline(x.hist.map((h) => h.v), x.last?.benchmark_wcpm ?? d.cls.benchmark_wcpm)}</td><td class="n">${x.last ? Math.round(x.last.accuracy * 100) + "%" : "–"}</td>
           <td>${!x.move ? "–" : x.decided ? `<span class="mv">${I.check} ${L("Decided", "تم القرار")}</span>` : `<span class="mv ${x.move.dir > 0 ? "up" : x.move.dir < 0 ? "down" : ""}">${moveTxt(x)}</span>`}</td></tr>`).join("")}
       </tbody></table></div></section>
     <section class="panel"><h2>${L("Where the slips come from", "من أين تأتي الأخطاء")}</h2><p class="sub">${L("Share of all misreads in the last 60 days, by Arabic error type", "نسبة كل الأخطاء في آخر 60 يومًا، حسب نوع الخطأ العربي")}</p>
       ${sum.errorMix.length ? `<div class="erbars">${sum.errorMix.map(([k, v]) => `<div class="erow" data-tip="${esc(L(`${CATS[k].label}: ${v} misreads`, `${CATS[k].ar}: ${v} خطأ`))}"><span>${catLabel(k)}</span><span class="pc">${Math.round((v / sumE) * 100)}%</span><div class="tr"><div class="fl" style="width:${(v / maxE) * 100}%"></div></div></div>`).join("")}</div>
       <button class="linkb" data-act="t.errTable">${T.showErrTable ? L("Hide the numbers", "إخفاء الأرقام") : L("Show the numbers as a table", "عرض الأرقام في جدول")}</button>
       ${T.showErrTable ? `<div class="tw ertable"><table><thead><tr><th>${L("Error type", "نوع الخطأ")}</th><th class="n">${L("Misreads", "الأخطاء")}</th><th class="n">${L("Share", "النسبة")}</th></tr></thead><tbody>${sum.errorMix.map(([k, v]) => `<tr><td>${catLabel(k)}</td><td class="n">${v}</td><td class="n">${((v / sumE) * 100).toFixed(1)}%</td></tr>`).join("")}</tbody></table></div>` : ""}`
       : `<p class="sub">${L("No slips recorded yet.", "لا أخطاء مسجّلة بعد.")}</p>`}
     </section>
   </div>`;
}

const emptyHtml = (h: string, p: string, cta: string) => `<div class="panel empty"><h2>${h}</h2><p class="sub">${p}</p>${cta}</div>`;

/* ---------------- reader drawer ---------------- */
function parentMsg(s: StudentRow, r: ReadRow): { en: string; ar: string } {
  const cor = r.words_correct + r.errors.filter((e) => e.overruled).length;
  const out = r.accuracy >= 0.95 && r.wcpm >= r.benchmark_wcpm ? "good" : r.accuracy < 0.9 ? "crit" : "warn";
  const f = topError(Object.fromEntries(Object.entries(r.errors.filter((e) => !e.overruled).reduce((m, e) => ((m[e.cat] = (m[e.cat] ?? 0) + 1), m), {} as Record<string, number>))));
  const t = stripDiacritics(r.passage_title);
  const q = r.answers && r.quiz_right != null && r.quiz_total ? { n: r.quiz_right, of: r.quiz_total } : null;
  const qEn = q ? `\nUnderstanding: ${q.n} of ${q.of} questions about the story right on the first try.${q.n < q.of ? " Ask them to tell you the story in their own words." : ""}` : "";
  const qAr = q ? `\nالفهم: ${q.n} من ${q.of} أسئلة عن القصة صحيحة من المحاولة الأولى.${q.n < q.of ? " اطلبوا منه أن يحكي لكم القصة بكلماته." : ""}` : "";
  const en = `Hello! Today ${s.name} read "${t}" (Level ${r.passage_level}) aloud: ${cor} of ${r.words_reached} words correct, at ${Math.round(r.wcpm)} words a minute.${qEn}\n${out === "good" ? "Great progress: ready for the next level!" : out === "crit" ? "We will practise at an easier level for a little while." : "We are practising at this level this week."}${f ? `\nThis week's focus: ${CATS[f].label.toLowerCase()}.\nAt home (5 minutes): ${HOME_TIP[f].en}` : ""}`;
  const ar = `مرحبًا! نتيجة قراءة ${s.name_ar || s.name} اليوم لقصة «${t}» (المستوى ${r.passage_level}) بصوت عالٍ: ${cor} من ${r.words_reached} كلمة صحيحة، بسرعة ${Math.round(r.wcpm)} كلمة في الدقيقة.${qAr}\n${out === "good" ? "تقدّم رائع: جاهز للمستوى التالي!" : out === "crit" ? "سنتدرّب في مستوى أسهل لفترة قصيرة." : "نتدرّب في هذا المستوى هذا الأسبوع."}${f ? `\nتركيز هذا الأسبوع: ${CATS[f].ar}.\nفي البيت (٥ دقائق): ${HOME_TIP[f].ar}` : ""}`;
  return { en, ar };
}

/** Understanding: the questions after a read, and what the child chose. */
function understandingSec(r: ReadRow): string {
  const qs = r.quiz ?? [];
  if (!qs.length) return "";
  const h = `<h3>${L("Understanding", "الفهم")}`;
  if (!r.answers) return `<div class="dsec">${h}</h3><p class="sub" style="margin:0">${L(`Not answered. After reading, ${qs.length} questions check that the story was understood.`, `لم يُجب بعد. بعد القراءة، تتحقق ${qs.length} أسئلة من فهم القصة.`)}</p></div>`;
  const ans = r.answers, n = r.quiz_right ?? 0;
  const missedThink = qs.some((q, k) => q.t === "think" && ans[k]?.[0] !== q.a);
  const flag = r.accuracy >= 0.93 && n / qs.length < 0.6
    ? L("Reads the words well but missed the meaning. Ask for a retelling of the story in the child's own words.", "يقرأ الكلمات جيدًا لكنه لم يفهم المعنى. اطلب منه أن يعيد سرد القصة بكلماته.")
    : missedThink
      ? L('Facts written in the story are secure. Questions that have to be worked out are the next step: ask "why?" and "how do you know?".', "يجد المعلومات المكتوبة في القصة بثقة. الخطوة التالية أسئلة الاستنتاج: اسأله «لماذا؟» و«كيف عرفت؟».")
      : n === qs.length ? L("Understood everything on the first try.", "فهم كل شيء من المحاولة الأولى.") : L("Found the answers after a second look in the story.", "وجد الإجابات بعد نظرة ثانية في القصة.");
  const hk = (t: string) => (T.harakat ? t : stripDiacritics(t));
  return `<div class="dsec">${h} · ${L(`${n} of ${qs.length} on the first try`, `${n} من ${qs.length} من المحاولة الأولى`)}</h3>
    <p class="sub" style="margin:0 0 6px">${flag}</p>
    ${qs.map((q, k) => {
      const t = ans[k] ?? [], ok = t[0] === q.a;
      return `<div class="qrow"><i style="background:${ok ? "var(--mint)" : "var(--warn)"}">${ok ? "✓" : "↻"}</i><span class="qt"><span lang="ar">${esc(hk(q.q))}</span>${!ok && t.length ? `<small dir="${getLang() === "ar" ? "rtl" : "ltr"}">${L("First chose", "اختار أولًا")}: <bdi lang="ar">${esc(hk(q.o[t[0]] ?? ""))}</bdi></small>` : ""}</span><span class="qtag ${q.t === "think" ? "think" : ""}">${q.t === "think" ? L("Inference", "استنتاج") : L("Literal", "حرفي")}</span></div>`;
    }).join("")}</div>`;
}

const hasRecording = (r: ReadRow) => !!r.recording_path && !!r.recording_until && new Date(r.recording_until) > new Date();

/** The child's own recording of this read, if they sent one. */
function recordingSec(s: StudentRow, r: ReadRow): string {
  if (!hasRecording(r)) return "";
  const until = esc(fmtDate(r.recording_until!, { day: "numeric", month: "short" }));
  const player = T.rec?.readId === r.id
    ? `<audio controls autoplay preload="auto" src="${esc(T.rec.url)}" style="width:100%"></audio>`
    : `<button class="btn sm dark" data-act="t.playRec" data-id="${r.id}">${I.play} ${L("Listen", "استمع")}</button>`;
  return `<div class="recbox"><p class="sub" style="margin:0 0 8px">${I.ear} ${L(`${esc(s.name)} sent you a recording of this read. It is deleted on ${until}.`, `أرسل ${esc(s.name_ar || s.name)} تسجيلًا لهذه القراءة، ويُحذف في ${until}.`)}</p>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${player}<button class="btn sm" data-act="t.delRec" data-id="${r.id}">${L("Delete now", "احذفه الآن")}</button></div></div>`;
}

function renderDrawer(): void {
  if (!T.drawer || !T.data) return closeDrawer();
  const x = T.stats.find((y) => y.s.id === T.drawer!.sid);
  if (!x) return closeDrawer();
  const s = x.s, R = (T.drawer.readId && x.reads.find((r) => r.id === T.drawer!.readId)) || x.last, te = topError(x.errs);
  let readSec = "";
  if (R) {
    const tokens = tokenizePassage(R.passage_body);
    const nOv = R.errors.filter((e) => e.overruled).length;
    const words = wordsHtml(tokens, finalStates(tokens, R.words_reached, R.errors), T.harakat);
    const older = [...x.reads].reverse().slice(0, 12);
    readSec = `<div class="dsec"><h3>${R === x.last ? L("Latest read", "آخر قراءة") : L("Read", "قراءة")} · <span lang="ar">${esc(R.passage_title)}</span> <span class="meta">· ${esc(fmtDate(R.created_at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</span></h3>
      <p class="sub" style="margin:0 0 10px">${L(`${Math.round(R.wcpm)} words a minute · ${Math.round(R.accuracy * 100)}% accuracy · ${R.self_corrections} self-correction${R.self_corrections === 1 ? "" : "s"} and ${R.repetitions} repetition${R.repetitions === 1 ? "" : "s"}, not counted as errors${nOv ? ` · ${nOv} mark${nOv > 1 ? "s" : ""} overruled by you` : ""}`, `${Math.round(R.wcpm)} كلمة في الدقيقة · دقة ${Math.round(R.accuracy * 100)}% · تصحيح ذاتي: ${R.self_corrections} · تكرار: ${R.repetitions} (لا تُحسب أخطاءً)${nOv ? ` · ${nOv} علامة ألغيتَها` : ""}`)}</p>
      <div class="page" lang="ar">${words}</div>
      ${R.transcript ? `<details class="heardlog"><summary>${L("What Talaqa heard", "ما سمعته «طلاقة»")}</summary><p lang="ar" dir="rtl">${esc(R.transcript)}</p></details>` : ""}
      ${recordingSec(s, R)}
      ${older.length > 1 ? `<div class="readpick">${older.map((r) => `<button class="chipbtn ${r.id === R.id ? "on" : ""}" data-act="t.pickRead" data-id="${r.id}">${hasRecording(r) ? `<span aria-label="${L("recording", "تسجيل")}">${I.ear}</span> ` : ""}${esc(fmtDate(r.created_at))} · ${Math.round(r.wcpm)}</button>`).join("")}</div>` : ""}</div>
      <div class="dsec"><h3>${L("Every slip, with a reason", "كل خطأ، مع سببه")}</h3>${R.errors.length ? `<ul class="elist">${R.errors.map((e: ReadError, i: number) => `<li class="${e.overruled ? "overruled" : ""}"><div class="wp" lang="ar">${e.said === undefined ? `<s>${esc(e.ref)}</s>` : `${esc(e.ref)} ← <s>${esc(e.said)}</s>`}</div>
        <div><div class="c">${catLabel(e.cat)}${detailOf(e) ? `<span class="tag">${bidiIf(detailOf(e))}</span>` : ""}</div><div class="tp">${bidiIf(catTip(e.cat))}<br><button class="ovr" data-act="t.overrule" data-i="${i}">${e.overruled ? `${I.check} ${L("Marked correct by you", "علّمتَها صحيحة")}` : L("Not a mistake", "ليست خطأ")}</button></div></div></li>`).join("")}</ul>` : `<p class="sub" style="margin:0">${L("No slips on this read.", "لا أخطاء في هذه القراءة.")}</p>`}</div>
      ${understandingSec(R)}`;
  } else {
    readSec = `<div class="dsec"><h3>${L("No reads yet", "لا قراءات بعد")}</h3><p class="sub" style="margin:0">${L("Open student mode on this device, or give the child their login card.", "افتح وضع الطالب على هذا الجهاز، أو أعطِ الطفل بطاقة الدخول.")}</p></div>`;
  }
  const pm = R ? parentMsg(s, R) : null;
  const mv = x.move;
  const st = x.status;
  openDrawer(`<div class="dh">${face(s)}<div><h2>${esc(nameOf(s))}</h2><p>${L(`Level ${s.level}`, `المستوى ${s.level}`)} · ${statusChip(st)}</p></div><button class="iconbtn" data-act="t.closeDrawer" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
    <div class="dsec"><h3>${L("Next step", "الخطوة التالية")}</h3><div class="decide">
      ${mv ? `<p><b>${moveTxt(x)}.</b> ${moveWhy(mv.dir)}</p>
        ${x.decided ? `<span class="pill" style="background:var(--mint-soft);color:#0B6E48">${I.check} ${L("Decided", "تم القرار")}</span>` : `<button class="btn dark" data-act="t.approve" data-id="${s.id}">${mv.dir === 0 ? L("Keep level", "إبقاء المستوى") : L("Approve", "موافقة")}</button>`}`
        : `<p>${L("Talaqa suggests a level after the first read.", "تقترح «طلاقة» مستوى بعد أول قراءة.")}</p>`}
      ${te ? `<button class="btn" data-act="t.addPassage" data-cat="${te}" data-sids="${s.id}">${L("Practice story", "قصة تدريب")}</button>` : ""}
      <button class="btn" data-act="t.kiosk" data-id="${s.id}">${L("Student mode on this device", "وضع الطالب على هذا الجهاز")}</button></div></div>
    <div class="dsec chart"><h3>${L("Words a minute", "الكلمات في الدقيقة")}</h3>${trendChart(x)}</div>
    ${readSec}
    ${pm ? `<div class="dsec"><h3>${L("Message home", "رسالة إلى البيت")}</h3><div class="msg">${getLang() === "ar" ? `<span class="a" lang="ar">${esc(pm.ar)}</span><span class="e">${esc(pm.en)}</span>` : `<span style="display:block">${esc(pm.en)}</span><span class="a" lang="ar" style="margin-top:10px">${esc(pm.ar)}</span>`}</div>
      <div style="margin-top:10px"><button class="btn sm" data-act="t.copyMsg">${L("Copy message", "نسخ الرسالة")}</button></div></div>` : ""}
    <div style="height:20px"></div>`);
}

/* ---------------- evidence pack ---------------- */
function packSheet(): string {
  const d = T.data!, sum = classSummary(T.stats, d);
  const crit = T.stats.filter((x) => x.status === "crit");
  const today = new Date().toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
  const since = d.reads[0] ? fmtDate(d.reads[0].created_at, { day: "numeric", month: "long", year: "numeric" }) : "–";
  const sumE = sum.errorMix.reduce((a, [, v]) => a + v, 0);
  const top3 = sum.errorMix.slice(0, 3).map(([k, v]) => `<b>${catLabel(k)}</b> (${Math.round((v / sumE) * 100)}%)`).join(" · ") || "–";
  const decided = d.decisions.filter((x) => new Date(x.created_at).getTime() > Date.now() - 90 * 86400_000).length;
  const signed = (n: number) => `<span dir="ltr">${n >= 0 ? "+" : ""}${n}</span>`;
  return `<div class="bar"><button class="btn sm" data-act="print">${L("Print or save as PDF", "طباعة أو حفظ PDF")}</button><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
   <h1>${L("Arabic reading: evidence of progress", "القراءة بالعربية: أدلة على التقدّم")}</h1>
   <div class="meta">${esc(d.cls.name)} · ${L(`reads from ${since} · generated ${today}`, `القراءات منذ ${since} · أُنشئ في ${today}`)}</div>
   <h4>${L("1. Attainment and progress", "1. التحصيل والتقدّم")}</h4>
   <div class="tw"><table><thead><tr><th>${L("Measure", "المقياس")}</th><th class="n">${L("First read", "أول قراءة")}</th><th class="n">${L("Latest read", "آخر قراءة")}</th><th class="n">${L("Change", "التغيّر")}</th></tr></thead><tbody>
    <tr><td>${L("Median words correct per minute", "وسيط الكلمات الصحيحة في الدقيقة")}</td><td class="n">${sum.medianFirst}</td><td class="n">${sum.medianNow}</td><td class="n">${signed(sum.medianNow - sum.medianFirst)}</td></tr>
    <tr><td>${L("Readers at or above their book's benchmark", "القرّاء عند معيار كتابهم أو أعلى")}</td><td class="n">${sum.atBenchFirst}</td><td class="n">${sum.atBenchNow}</td><td class="n">${signed(sum.atBenchNow - sum.atBenchFirst)}</td></tr>
    <tr><td>${L("Read-aloud checks recorded", "فحوص القراءة الجهرية المسجّلة")}</td><td class="n">–</td><td class="n">${sum.totalReads}</td><td></td></tr></tbody></table></div>
   <h4>${L("2. Diagnosed needs (Arabic-specific)", "2. الاحتياجات المشخّصة (الخاصة بالعربية)")}</h4><p>${top3}</p>
   <h4>${L("3. Targeted support in place", "3. الدعم الموجّه القائم")}</h4>
   <p>${crit.length ? L(`${crit.length} reader${crit.length > 1 ? "s" : ""} in intervention groups: ${esc(crit.map((x) => x.s.name).join(", "))}. Each group has a weekly mini-lesson and practice stories matched to its error type.`, `عدد القرّاء في مجموعات التدخّل: ${crit.length} (${esc(crit.map((x) => x.s.name_ar || x.s.name).join("، "))}). لكل مجموعة درس قصير أسبوعي وقصص تدريب تناسب نوع خطئها.`) : L("No readers currently need intervention.", "لا يحتاج أي قارئ إلى تدخّل حاليًا.")}</p>
   <h4>${L("4. Reading levels kept current", "4. مستويات قراءة محدّثة باستمرار")}</h4>
   <p>${L(`${decided} level decision${decided === 1 ? "" : "s"} made in the last 90 days from running-record accuracy bands; ${sum.levelChanges.up + sum.levelChanges.down} more ready to review.`, `${decided} قرار مستوى في آخر 90 يومًا بناءً على نطاقات دقة سجل القراءة، و${sum.levelChanges.up + sum.levelChanges.down} جاهزة للمراجعة.`)}</p>
   <h4>${L("5. Partnership with families", "5. الشراكة مع الأسرة")}</h4>
   <p>${L("A bilingual message is ready after every read, with a 5-minute home activity matched to the slip.", "رسالة ثنائية اللغة جاهزة بعد كل قراءة، مع نشاط منزلي من 5 دقائق يناسب نوع الخطأ.")}</p>
   <p class="meta">${L("Benchmarks are provisional until Arabic reading norms by grade are established. Teachers can overrule any mark; overruled marks count as correct here.", "المعايير مؤقتة حتى توضع معايير القراءة العربية حسب الصف. يمكن للمعلّم إلغاء أي علامة، وتُحسب العلامات الملغاة صحيحة هنا.")}</p>`;
}

/* ---------------- stories: the teacher writes; Claude is an optional helper ---------------- */
interface StudioCtx { cat: ErrorCategory | null; sids: string[]; busy: boolean; error: string | null; title: string; body: string; level: number; bench: number }
let studio: StudioCtx = newStudio(null, []);

function newStudio(cat: ErrorCategory | null, sids: string[]): StudioCtx {
  const kids = T.data?.students.filter((s) => sids.includes(s.id)) ?? [];
  const level = kids.length ? Math.round(kids.reduce((a, s) => a + s.level, 0) / kids.length) : 6;
  return { cat, sids, busy: false, error: null, title: "", body: "", level, bench: T.cls?.benchmark_wcpm ?? 60 };
}
const studioFrom = (a: HTMLElement) => newStudio((a.dataset.cat || null) as ErrorCategory | null, (a.dataset.sids ?? "").split(",").filter(Boolean));
const studioKids = () => T.data!.students.filter((s) => studio.sids.includes(s.id));
const studioDialect = () => studioKids()[0]?.dialect ?? T.data!.students.find((s) => !s.archived)?.dialect ?? "levantine";
const forKids = () => { const kids = studioKids(); return kids.length ? `<p class="meta">${L("For", "لـ")}: ${kids.map((s) => esc(nameOf(s))).join(getLang() === "ar" ? "، " : ", ")}</p>` : ""; };
const studioDataset = () => `data-cat="${studio.cat ?? ""}" data-sids="${studio.sids.join(",")}"`;

function studioSheet(): string {
  const level = studio.level, dialect = studioDialect();
  const focusOpts = (Object.keys(CATS) as ErrorCategory[]).map((k) => `<option value="${k}" ${k === (studio.cat ?? "dialect") ? "selected" : ""}>${esc(catLabel(k))}</option>`).join("");
  return `<div class="bar"><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
   <h1>${L("Draft a story with Claude", "صُغ قصة مع Claude")}${studio.cat ? ` · ${catLabel(studio.cat)}` : ""}</h1>
   <p class="status-line">${L("Claude drafts a fully vowelled story from scratch, aimed at the sounds your readers are practising. It waits in your review queue, where you can edit it and check every haraka before any child sees it.", "يصوغ Claude مسودة قصة مشكولة بالكامل من البداية، تستهدف الأصوات التي يتدرّب عليها قرّاؤك. تنتظر في قائمة المراجعة، حيث يمكنك تعديلها ومراجعة كل حركة قبل أن يراها أي طفل.")}</p>
   ${forKids()}
   ${studio.error ? `<div class="notice" style="margin:10px 0">${esc(studio.error)}</div>` : ""}
   <form data-form="t.write" class="stack two-col">
     <label>${L("Reading level", "مستوى القراءة")}<select name="level">${Array.from({ length: 23 }, (_, i) => `<option value="${i + 1}" ${i + 1 === level ? "selected" : ""}>${L("Level", "المستوى")} ${i + 1}</option>`).join("")}</select></label>
     <label>${L("Topic", "الموضوع")}<input name="topic" maxlength="120" value="${esc(L("A day at the beach", "يوم على الشاطئ"))}"></label>
     <label>${L("Sounds to practise", "الأصوات المستهدفة")}<select name="focus">${focusOpts}</select></label>
     <label>${L("Home dialect", "لهجة البيت")}<select name="dialect">${DIALECTS.map((x) => `<option value="${x.key}" ${x.key === dialect ? "selected" : ""}>${esc(L(x.en, x.ar))}</option>`).join("")}</select></label>
     <button class="btn dark" type="submit" id="btnGen" style="justify-content:center" ${studio.busy ? "disabled" : ""}>${studio.busy ? `<span class="spin"></span> ${L("Writing… about a minute", "جارٍ الكتابة… نحو دقيقة")}` : L("Draft with Claude", "صُغها مع Claude")}</button>
   </form>
   <p class="meta" style="margin-top:12px">${L("Prefer to write it yourself?", "تفضّل أن تكتبها بنفسك؟")} <button class="linkb" type="button" data-act="t.addPassage" ${studioDataset()}>${L("Write a story", "اكتب قصة")}</button></p>`;
}

interface ReviewCtx { id: string; sids: string[]; error: string | null }
let review: ReviewCtx = { id: "", sids: [], error: null };

const AB = ["أ", "ب", "ج", "د"];
const BLANK: QuizQuestion = { t: "find", q: "", en: "", o: ["", "", ""], a: 0, ev: "" };

/** The questions, as a list to check (library stories) or a form to correct (the class's own). */
function quizEditor(p: Passage, editable: boolean): string {
  const qs = p.quiz ?? [];
  if (!editable) {
    return qs.length ? `<h4>${L("Questions after reading", "أسئلة بعد القراءة")}</h4><ol class="qs mcq" lang="ar">${qs.map((q) => `<li>${esc(q.q)}<ul>${q.o.map((o, k) => `<li class="${k === q.a ? "right" : ""}">${AB[k]}. ${esc(o)}${k === q.a ? ` <span class="ok" lang="en">✓</span>` : ""}</li>`).join("")}</ul>${q.ev ? `<small>${L("Proof", "الدليل")}: «${esc(q.ev)}»</small>` : ""}</li>`).join("")}</ol>` : "";
  }
  return `<h4>${L("Questions after reading", "أسئلة بعد القراءة")}</h4>
    <p class="meta" style="margin:0 0 8px">${L("Tick the right answer. Check the harakat here too.", "علّم الإجابة الصحيحة. راجِع الحركات هنا أيضًا.")}</p>
    <input type="hidden" name="qcount" value="${qs.length}">
    ${qs.map(qBlock).join("")}
    <button class="btn sm" type="button" data-act="t.addQuestion" ${qs.length >= MAX_QUESTIONS ? "hidden" : ""}>${L("Add a question", "أضف سؤالًا")}</button>`;
}

function qBlock(q: QuizQuestion, i: number): string {
  return `<fieldset class="qedit"><legend>${L(`Question ${i + 1}`, `السؤال ${i + 1}`)}</legend>
      <input name="q_${i}" lang="ar" dir="rtl" value="${esc(q.q)}" maxlength="300" aria-label="${L("Question", "السؤال")}">
      <div class="qopts">${[0, 1, 2, 3].slice(0, Math.max(3, q.o.length)).map((k) => `<label class="qopt"><input type="radio" name="a_${i}" value="${k}" ${k === q.a ? "checked" : ""} aria-label="${L("Right answer", "الإجابة الصحيحة")}"><span>${AB[k]}</span><input name="o_${i}_${k}" lang="ar" dir="rtl" value="${esc(q.o[k] ?? "")}" maxlength="200"></label>`).join("")}</div>
      <label>${L("Proof: words copied from the story", "الدليل: كلمات منسوخة من القصة")}<input name="ev_${i}" lang="ar" dir="rtl" value="${esc(q.ev)}" maxlength="300"></label>
      <div class="qeditfoot"><select name="t_${i}"><option value="find" ${q.t === "find" ? "selected" : ""}>${L("Find it in the story", "ابحث في القصة")}</option><option value="think" ${q.t === "think" ? "selected" : ""}>${L("Think about it", "فكّر")}</option></select>
      <input type="hidden" name="en_${i}" value="${esc(q.en)}">
      <label class="check"><input type="checkbox" name="del_${i}"> ${L("Remove", "احذف")}</label></div></fieldset>`;
}

/** Reads the question form. Incomplete questions are left out; proof words must be in the story. */
function quizFromForm(fd: FormData, body: string): { quiz: QuizQuestion[]; dropped: number; noProof: number } {
  const n = Number(fd.get("qcount")) || 0, raw: unknown[] = [];
  let blank = 0;
  for (let i = 0; i < n; i++) {
    if (fd.get(`del_${i}`)) continue;
    const q = String(fd.get(`q_${i}`) ?? "").trim();
    const o = [0, 1, 2, 3].map((k) => String(fd.get(`o_${i}_${k}`) ?? "").trim());
    if (!q && o.every((x) => !x)) { blank++; continue; }
    const a = Number(fd.get(`a_${i}`) ?? 0);
    // Empty choice boxes are dropped; the right answer keeps its place among the rest.
    const kept = o.map((x, k) => [x, k] as const).filter(([x]) => x);
    raw.push({ t: fd.get(`t_${i}`), q, en: fd.get(`en_${i}`), o: kept.map(([x]) => x), a: kept.findIndex(([, k]) => k === a), ev: String(fd.get(`ev_${i}`) ?? "") });
  }
  const quiz = cleanQuiz(raw, body);
  const noProof = raw.filter((x) => String((x as { ev: string }).ev).trim()).length - quiz.filter((q) => q.ev).length;
  return { quiz, dropped: raw.length - quiz.length, noProof: Math.max(0, noProof) };
}

function reviewSheet(): string {
  const p = T.data!.passages.find((x) => x.id === review.id);
  if (!p) return `<p>${L("This story is no longer here.", "لم تعد هذه القصة موجودة.")}</p>`;
  const kids = T.data!.students.filter((s) => !s.archived);
  const words = tokenizePassage(p.body).length;
  const editable = p.class_id !== null;
  return `<div class="bar"><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
   <h1>${p.status === "in_review" ? L("Check, then assign", "راجِع ثم أرسِل") : L("Story", "القصة")}</h1>
   <p class="status-line">${p.source === "claude" ? (p.band_en === "Class story" ? L("Claude polished your draft. AI still makes harakat mistakes: read every word before approving.", "نقّح Claude مسودتك. ما زال الذكاء الاصطناعي يخطئ في الحركات: اقرأ كل كلمة قبل الموافقة.") : L("Claude drafted this story. AI still makes harakat mistakes: read every word before approving.", "صاغ Claude هذه القصة. ما زال الذكاء الاصطناعي يخطئ في الحركات: اقرأ كل كلمة قبل الموافقة.")) : p.source === "library" ? L("From the Talaqa library.", "من مكتبة «طلاقة».") : L("Added by your school.", "أضافتها مدرستك.")}</p>
   ${review.error ? `<div class="notice" style="margin:10px 0">${esc(review.error)}</div>` : ""}
   <form data-form="t.approve" class="studio">
     <div>
       ${editable ? `<label>${L("Title", "العنوان")}<input name="title" lang="ar" dir="rtl" class="gt-in" value="${esc(p.title)}" required maxlength="120"></label>
       <label>${L("Story text (fully vowelled)", "نص القصة (مشكول بالكامل)")}<textarea name="body" lang="ar" dir="rtl" class="page-in" rows="9" required maxlength="6000">${esc(p.body)}</textarea></label>`
       : `<div class="gt" lang="ar">${esc(p.title)}</div><div class="page" lang="ar">${esc(p.body)}</div>`}
       <p class="meta" style="margin:8px 0 0">${L(`Level ${p.level} · ${words} words`, `المستوى ${p.level} · ${words} كلمة`)}${p.focus ? ` · ${L("focus", "التركيز")} ${esc(catLabel(p.focus))}` : ""}${p.dialect ? ` · ${L("bridge from", "الجسر من")} ${esc(dialectName(p.dialect))}` : ""}</p>
       ${p.glossary.length ? `<h4>${L("Home word → story word", "كلمة البيت ← كلمة القصة")}</h4><table class="gloss"><tbody>${p.glossary.map((x) => `<tr><td class="ar" lang="ar">${esc(x.dialect)}</td><td>${ARW()}</td><td class="ar" lang="ar">${esc(x.msa)}</td><td dir="ltr" style="color:var(--ink-2)">${esc(x.en)}</td></tr>`).join("")}</tbody></table>` : ""}
       ${editable && !p.quiz?.length && p.questions.length ? `<h4>${L("Earlier questions (not multiple choice)", "أسئلة سابقة (ليست اختيارًا من متعدد)")}</h4><ol class="qs" lang="ar">${p.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ol>` : ""}
       ${quizEditor(p, editable)}
     </div>
     <div>
       <h4 style="margin-top:0">${L("Assign to", "أرسِل إلى")}</h4>
       <div class="checks">${kids.map((s) => `<label class="check"><input type="checkbox" name="sid" value="${s.id}" ${review.sids.includes(s.id) ? "checked" : ""}> ${esc(nameOf(s))} <small>${L("L", "م")}${s.level}</small></label>`).join("") || `<p class="meta">${L("No students yet.", "لا طلاب بعد.")}</p>`}</div>
       ${p.status === "in_review" ? `<label class="check strong"><input type="checkbox" name="checked" required> ${L("I have read every word and corrected the harakat.", "قرأتُ كل كلمة وصحّحتُ الحركات.")}</label>` : ""}
       <button class="btn sun" type="submit" style="width:100%;justify-content:center;margin-top:10px">${p.status === "in_review" ? L("Approve and assign", "اعتمِد وأرسِل") : L("Save and assign", "احفظ وأرسِل")}</button>
       ${editable ? `<button class="btn" type="button" data-act="t.archivePassage" data-id="${p.id}" style="width:100%;justify-content:center;margin-top:8px">${p.status === "in_review" ? L("Discard this story", "احذف هذه القصة") : L("Remove from library", "أزِل من المكتبة")}</button>` : ""}
     </div>
   </form>`;
}

/* ---------------- students ---------------- */
function studentsHtml(): string {
  const d = T.data!, active = d.students.filter((s) => !s.archived), archived = d.students.filter((s) => s.archived);
  const row = (s: StudentRow) => `<tr><td><span class="who">${face(s)}<span>${esc(s.name)}<small lang="ar">${esc(s.name_ar)}</small></span></span></td>
      <td><select data-change="t.setLevel" data-id="${s.id}" aria-label="${L("Level", "المستوى")}">${Array.from({ length: 23 }, (_, i) => `<option ${i + 1 === s.level ? "selected" : ""}>${i + 1}</option>`).join("")}</select></td>
      <td><select data-change="t.setDialect" data-id="${s.id}" aria-label="${L("Home dialect", "لهجة البيت")}">${DIALECTS.map((x) => `<option value="${x.key}" ${x.key === s.dialect ? "selected" : ""}>${esc(L(x.en.split(" (")[0], x.ar.split(" (")[0]))}</option>`).join("")}</select></td>
      <td class="n"><code class="pin">${esc(s.pin)}</code></td>
      <td class="acts">${s.archived
        ? `<button class="btn sm" data-act="t.unarchive" data-id="${s.id}">${L("Restore", "استعادة")}</button><button class="btn sm" data-act="t.deleteStudent" data-id="${s.id}">${L("Delete for good", "حذف نهائي")}</button>`
        : `<button class="btn sm" data-act="t.kiosk" data-id="${s.id}">${L("Student mode", "وضع الطالب")}</button><button class="btn sm" data-act="t.newPin" data-id="${s.id}">${L("New PIN", "رقم جديد")}</button><button class="btn sm" data-act="t.archive" data-id="${s.id}">${L("Archive", "أرشفة")}</button>`}</td></tr>`;
  return `<div class="thead"><div><h1>${L("Students", "الطلاب")}</h1><p>${L(`Children sign in with the class code <b class="code">${esc(d.cls.join_code)}</b> and their own 4-digit PIN.`, `يدخل الأطفال برمز الصف <b class="code">${esc(d.cls.join_code)}</b> ورقمهم السري المكوّن من 4 أرقام.`)}</p></div>
     <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="t.cards" ${active.length ? "" : "disabled"}>${L("Print login cards", "اطبع بطاقات الدخول")}</button></div></div>
   <div class="two">
     <section class="panel">${active.length ? `<div class="tw"><table><thead><tr><th>${L("Name", "الاسم")}</th><th>${L("Level", "المستوى")}</th><th>${L("Home dialect", "لهجة البيت")}</th><th class="n">PIN</th><th></th></tr></thead><tbody>${active.map(row).join("")}</tbody></table></div>`
       : `<h2>${L("No students yet", "لا طلاب بعد")}</h2><p class="sub">${L("Add your class list on the right.", "أضف قائمة الصف من النموذج.")}</p>`}
       ${archived.length ? `<details style="margin-top:16px"><summary>${L(`Archived (${archived.length})`, `المؤرشفون (${archived.length})`)}</summary><div class="tw"><table><tbody>${archived.map(row).join("")}</tbody></table></div><p class="meta">${L("Archived children can't sign in. Their reads stay in your reports until you delete them for good.", "لا يستطيع الأطفال المؤرشفون الدخول. تبقى قراءاتهم في تقاريرك حتى تحذفهم نهائيًا.")}</p></details>` : ""}
     </section>
     <section class="panel"><h2>${L("Add students", "أضف طلابًا")}</h2>
       <p class="sub">${L("One child per line: English name, then Arabic name after a comma. Each gets a PIN.", "طفل في كل سطر: الاسم بالإنجليزية ثم الاسم بالعربية بعد فاصلة. يحصل كل طفل على رقم سري.")}</p>
       <form data-form="t.addStudents" class="stack">
         <textarea name="names" rows="7" required placeholder="Hala, هالة&#10;Omar, عمر&#10;Maryam, مريم"></textarea>
         <div class="two-col"><label>${L("Starting level", "مستوى البداية")}<select name="level">${Array.from({ length: 23 }, (_, i) => `<option ${i + 1 === 5 ? "selected" : ""}>${i + 1}</option>`).join("")}</select></label>
         <label>${L("Home dialect", "لهجة البيت")}<select name="dialect">${DIALECTS.map((x) => `<option value="${x.key}">${esc(L(x.en.split(" (")[0], x.ar.split(" (")[0]))}</option>`).join("")}</select></label></div>
         <button class="btn dark" type="submit">${L("Add to class", "أضف إلى الصف")}</button>
       </form></section>
   </div>`;
}

function cardsSheet(): string {
  const d = T.data!, url = location.href.split("#")[0] + "#/join";
  return `<div class="bar"><button class="btn sm" data-act="print">${L("Print", "طباعة")}</button><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
   <h1>${L("Login cards", "بطاقات الدخول")}</h1><p class="meta">${esc(url)}</p>
   <div class="cards">${d.students.filter((s) => !s.archived).map((s, i) => `<div class="lcard">${face(s, i)}<b>${esc(s.name)}</b><span lang="ar">${esc(s.name_ar)}</span>
     <dl><dt>${L("Class code", "رمز الصف")}</dt><dd>${esc(d.cls.join_code)}</dd><dt>PIN</dt><dd>${esc(s.pin)}</dd></dl></div>`).join("")}</div>`;
}

/* ---------------- library ---------------- */
function libraryHtml(): string {
  const d = T.data!;
  const inReview = d.passages.filter((p) => p.status === "in_review");
  const mine = d.passages.filter((p) => p.class_id && p.status === "approved");
  const lib = d.passages.filter((p) => !p.class_id);
  const tab = inReview.length && T.libTab === "class" && !mine.length ? "review" : T.libTab;
  const list = tab === "review" ? inReview : tab === "class" ? mine : lib;
  const assignedCount = (p: Passage) => d.assignments.filter((a) => a.passage_id === p.id).length;
  const book = (p: Passage) => `<button class="book" data-act="t.review" data-id="${p.id}"><span class="cover">${cover(p.cover)}</span><b lang="ar">${esc(p.title)}</b>
      <span>${L("Level", "المستوى")} ${p.level} · ${p.status === "in_review" ? `<span class="chip">${L("Needs review", "بحاجة إلى مراجعة")}</span>` : esc(L(p.band_en || "Class story", p.band_ar || "قصة الصف"))}${assignedCount(p) ? ` · ${L(`${assignedCount(p)} assigned`, `أُرسلت إلى ${assignedCount(p)}`)}` : ""}</span></button>`;
  const tabs: [TeacherState["libTab"], string, number][] = [["review", L("Needs review", "بحاجة إلى مراجعة"), inReview.length], ["class", L("Class stories", "قصص الصف"), mine.length], ["library", L("Talaqa library", "مكتبة «طلاقة»"), lib.length]];
  return `<div class="thead"><div><h1>${L("Library", "المكتبة")}</h1><p>${L("Children see approved stories near their level, and anything you assign them.", "يرى الأطفال القصص المعتمدة القريبة من مستواهم، وما ترسله إليهم.")}</p></div>
     <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn dark" data-act="t.addPassage" data-cat="" data-sids="">${L("Write a story", "اكتب قصة")}</button><button class="btn" data-act="t.studio" data-cat="" data-sids="">${L("Draft with Claude", "صُغ قصة مع Claude")}</button></div></div>
   <nav class="tabs sub">${tabs.map(([k, t, n]) => `<button data-act="t.libTab" data-tab="${k}" aria-current="${tab === k}">${t} <span class="badge ${k === "review" && n ? "" : "muted"}">${n}</span></button>`).join("")}</nav>
   ${list.length ? `<div class="shelf lib">${list.map(book).join("")}</div>`
     : emptyHtml(tab === "review" ? L("Nothing to review", "لا شيء للمراجعة") : L("No class stories yet", "لا قصص للصف بعد"), tab === "review" ? L("Stories Claude polishes or drafts wait here until you approve them.", "تنتظر هنا القصص التي ينقّحها Claude أو يصوغها حتى توافق عليها.") : L("Write a story, or paste one you already use. Claude can help if you'd like.", "اكتب قصة، أو الصق قصة تستخدمها. ويمكن لـClaude أن يساعدك إن أردت."), "")}`;
}

function addPassageSheet(): string {
  const st = studio;
  return `<div class="bar"><button class="iconbtn" data-act="closeModal" aria-label="${L("Close", "إغلاق")}">${I.close}</button></div>
   <h1>${L("Write a story", "اكتب قصة")}${st.cat ? ` · ${catLabel(st.cat)}` : ""}</h1>
   <p class="status-line">${L("Write or paste your story, fully vowelled. Talaqa follows the reader through it word by word.", "اكتب قصتك أو الصقها، مشكولة بالكامل. تتابع «طلاقة» القارئ فيها كلمةً كلمة.")}${st.cat ? ` ${L(`Use plenty of words that practise ${catLabel(st.cat)}.`, `أكثِر من الكلمات التي تدرّب على: ${catLabel(st.cat)}.`)}` : ""}</p>
   ${forKids()}
   ${st.error ? `<div class="notice" style="margin:10px 0">${esc(st.error)}</div>` : ""}
   <form data-form="t.addPassage" class="stack">
     <label>${L("Title", "العنوان")}<input name="title" lang="ar" dir="rtl" required maxlength="120" value="${esc(st.title)}"></label>
     <label>${L("Story text", "نص القصة")}<textarea name="body" lang="ar" dir="rtl" rows="8" required maxlength="6000" class="page-in">${esc(st.body)}</textarea></label>
     <div class="two-col"><label>${L("Reading level", "مستوى القراءة")}<select name="level">${Array.from({ length: 23 }, (_, i) => `<option value="${i + 1}" ${i + 1 === st.level ? "selected" : ""}>${i + 1}</option>`).join("")}</select></label>
     <label>${L("Benchmark (words a minute)", "المعيار (كلمة في الدقيقة)")}<input name="bench" type="number" min="10" max="250" value="${st.bench}"></label></div>
     <div style="display:flex;gap:8px;flex-wrap:wrap">
       <button class="btn dark" type="submit" ${st.busy ? "disabled" : ""}>${st.sids.length ? L("Add and assign", "أضف وأرسِل") : L("Add to class stories", "أضف إلى قصص الصف")}</button>
       <button class="btn" type="button" data-act="t.polish" ${st.busy ? "disabled" : ""}>${st.busy ? `<span class="spin"></span> ${L("Polishing… about a minute", "جارٍ التنقيح… نحو دقيقة")}` : L("Polish with Claude", "نقّحها مع Claude")}</button>
     </div>
   </form>
   <p class="meta" style="margin-top:12px">${L("Claude is optional. It can add harakat, fix slips and fit your story to the level, and you check every word before a child reads it.", "Claude اختياري: يمكنه إضافة الحركات وتصحيح الأخطاء وملاءمة قصتك للمستوى، وتراجع أنت كل كلمة قبل أن يقرأها أي طفل.")} <button class="linkb" type="button" data-act="t.studio" ${studioDataset()}>${L("Or have Claude draft one from scratch", "أو دع Claude يصوغ قصة من البداية")}</button></p>`;
}

/* ---------------- settings ---------------- */
function settingsHtml(): string {
  const c = T.cls!;
  return `<div class="thead"><div><h1>${L("Settings", "الإعدادات")}</h1></div></div>
   <div class="two">
    <section class="panel"><h2>${L("Class", "الصف")}</h2>
      <form data-form="t.saveClass" class="stack">
        <label>${L("Class name", "اسم الصف")}<input name="name" value="${esc(c.name)}" required maxlength="80"></label>
        <label>${L("Default benchmark for your own stories (words correct per minute)", "المعيار الافتراضي لقصصك (كلمات صحيحة في الدقيقة)")}<input name="bench" type="number" min="10" max="250" value="${c.benchmark_wcpm}"></label>
        <p class="meta">${L("Benchmarks are provisional until Arabic reading norms by grade exist.", "المعايير مؤقتة حتى توضع معايير القراءة العربية حسب الصف.")}</p>
        <button class="btn dark" type="submit">${L("Save", "حفظ")}</button>
      </form>
      <h4>${L("Class code", "رمز الصف")}</h4><p><code class="pin big">${esc(c.join_code)}</code> <button class="btn sm" data-act="t.copyCode">${L("Copy", "نسخ")}</button></p>
    </section>
    <section class="panel"><h2>${L("Recordings of reads", "تسجيلات القراءة")}</h2>
      <p class="sub">${L("When this is on, a child can choose to send you a recording of a read, to listen to later. Nothing is recorded for you unless the child taps Send.", "عند تفعيل هذا الخيار، يستطيع الطفل أن يختار إرسال تسجيل لقراءته إليك لتستمع إليه لاحقًا. لا يصلك أي تسجيل ما لم يضغط الطفل «إرسال».")}</p>
      <form data-form="t.saveRecordings" class="stack">
        <label class="check"><input type="checkbox" name="on" ${c.recordings_on ? "checked" : ""}> ${L("Let children send me recordings", "اسمح للأطفال بإرسال التسجيلات إليّ")}</label>
        <label>${L("Delete each recording after", "احذف كل تسجيل بعد")}<select name="days">${[7, 30, 90].map((d) => `<option value="${d}" ${c.recording_days === d ? "selected" : ""}>${L(`${d} days`, `${d} يومًا`)}</option>`).join("")}</select></label>
        <p class="meta">${L("A child's voice is personal data. Switch this on only once your school agrees: its data protection lead may want it in the school's privacy notice and impact assessment. Only you can play the recordings; you can delete one at any time; deleting a read, a child or this class deletes its recordings too.", "صوت الطفل بيانات شخصية. فعّل هذا الخيار فقط بعد موافقة مدرستك، فقد يرغب مسؤول حماية البيانات فيها في ذكره في إشعار الخصوصية وتقييم الأثر. لا يشغّل التسجيلات غيرك، ويمكنك حذف أي تسجيل متى شئت، وحذف القراءة أو الطفل أو هذا الصف يحذف تسجيلاته أيضًا.")}</p>
        <button class="btn dark" type="submit">${L("Save", "حفظ")}</button>
      </form>
    </section>
    <section class="panel"><h2>${L("More", "المزيد")}</h2>
      <p><button class="btn" data-act="t.newClass">${L("Add another class", "أضف صفًا آخر")}</button></p>
      <p class="sub">${L("Deleting a class deletes its students, their reads and its stories. It can't be undone.", "حذف الصف يحذف طلابه وقراءاتهم وقصصه، ولا يمكن التراجع عنه.")}</p>
      <button class="btn danger" data-act="t.deleteClass">${L("Delete this class", "احذف هذا الصف")}</button>
    </section>
   </div>`;
}

/* ---------------- actions ---------------- */
const stu = (id: string | undefined) => T.data?.students.find((s) => s.id === id);
const run = async (f: () => Promise<void>) => { try { await f(); } catch (e) { toast(errMsg(e)); } };

export const teacherActions: Record<string, (a: HTMLElement) => void> = {
  "t.reload": () => { T.loading = true; render(); void reload(); },
  "t.openStu": (a) => { T.drawer = { sid: a.dataset.id!, readId: null }; renderDrawer(); },
  "t.closeDrawer": () => { T.drawer = null; closeDrawer(); },
  "t.pickRead": (a) => { if (T.drawer) { T.drawer.readId = a.dataset.id!; renderDrawer(); } },
  "t.errTable": () => { T.showErrTable = !T.showErrTable; render(); },
  "t.pack": () => openModal(packSheet),
  "t.libTab": (a) => { T.libTab = a.dataset.tab as TeacherState["libTab"]; render(); },
  "t.review": (a) => {
    const p = T.data?.passages.find((x) => x.id === a.dataset.id);
    review = { id: a.dataset.id!, sids: p ? T.data!.assignments.filter((x) => x.passage_id === p.id).map((x) => x.student_id) : [], error: null };
    openModal(reviewSheet);
  },
  "t.studio": (a) => { studio = studioFrom(a); openModal(studioSheet); },
  "t.addPassage": (a) => { studio = studioFrom(a); openModal(addPassageSheet); },
  "t.polish": (a) => {
    const fd = new FormData(a.closest("form")!);
    studio.title = String(fd.get("title") ?? "").trim();
    studio.body = String(fd.get("body") ?? "").trim();
    studio.level = Number(fd.get("level")) || studio.level;
    studio.bench = Number(fd.get("bench")) || studio.bench;
    studio.error = studio.body ? null : L("Write a draft first, or have Claude draft one from scratch.", "اكتب مسودة أولًا، أو دع Claude يصوغ قصة من البداية.");
    studio.busy = !!studio.body;
    refreshModal();
    if (!studio.body) return;
    api.writeStory({ class_id: T.cls!.id, level: studio.level, topic: "", focus: studio.cat ?? "other", dialect: studioDialect(), draft: studio.body, title: studio.title })
      .then((p) => {
        studio.busy = false;
        T.data!.passages.push(p);
        review = { id: p.id, sids: studio.sids, error: null };
        render();
        openModal(reviewSheet);
      })
      .catch((e) => { studio.busy = false; studio.error = errMsg(e); refreshModal(); });
  },
  "t.cards": () => openModal(cardsSheet),
  "t.copyCode": () => void copyText(T.cls?.join_code ?? "").then((ok) => toast(ok ? L("Copied", "تم النسخ") : T.cls?.join_code ?? "")),
  "t.copyMsg": () => {
    const x = T.stats.find((y) => y.s.id === T.drawer?.sid);
    const r = x && ((T.drawer?.readId && x.reads.find((q) => q.id === T.drawer!.readId)) || x.last);
    if (!x || !r) return;
    const m = parentMsg(x.s, r);
    void copyText(getLang() === "ar" ? m.ar + "\n\n" + m.en : m.en + "\n\n" + m.ar).then((ok) => toast(ok ? L("Copied", "تم النسخ") : L("Copy is blocked here. Select the text instead.", "النسخ محظور هنا. حدّد النص بدلًا من ذلك.")));
  },
  "t.overrule": (a) => run(async () => {
    const x = T.stats.find((y) => y.s.id === T.drawer?.sid);
    const r = x && ((T.drawer?.readId && x.reads.find((q) => q.id === T.drawer!.readId)) || x.last);
    if (!r) return;
    const i = Number(a.dataset.i);
    const errors = r.errors.map((e, j) => (j === i ? { ...e, overruled: !e.overruled } : e));
    const saved = await api.setOverrules({ ...r, errors });
    const idx = T.data!.reads.findIndex((q) => q.id === r.id);
    T.data!.reads[idx] = saved;
    T.stats = readerStats(T.data!);
    render();
    renderDrawer();
  }),
  "t.approve": (a) => run(async () => {
    const x = T.stats.find((y) => y.s.id === a.dataset.id);
    if (!x?.move) return;
    await api.decideLevel(x.s.id, x.s.level, x.move.to);
    toast(x.move.dir === 0 ? L("Level kept", "تم إبقاء المستوى") : L("Level change approved", "تمت الموافقة على تغيير المستوى"));
    await reload();
  }),
  "t.kiosk": (a) => run(async () => {
    const s = stu(a.dataset.id);
    if (!s) return;
    const { token } = await api.studentApi.kiosk(s.id);
    closeDrawer();
    T.drawer = null;
    openStudentMode(token);
  }),
  "t.newPin": (a) => run(async () => {
    const s = stu(a.dataset.id);
    if (!s) return;
    const pin = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
    await api.updateStudent(s.id, { pin });
    s.pin = pin;
    render();
    toast(L(`New PIN for ${s.name}: ${pin}`, `الرقم الجديد لـ${s.name_ar || s.name}: ${pin}`));
  }),
  "t.archive": (a) => run(async () => { await api.updateStudent(a.dataset.id!, { archived: true }); await reload(); }),
  "t.unarchive": (a) => run(async () => { await api.updateStudent(a.dataset.id!, { archived: false }); await reload(); }),
  "t.playRec": (a) => run(async () => {
    const id = a.dataset.id!;
    a.setAttribute("disabled", "");
    const r = await api.recordingUrl(id);
    T.rec = { readId: id, url: r.url };
    renderDrawer();
  }),
  "t.delRec": (a) => {
    if (!confirm(L("Delete this recording for good?", "حذف هذا التسجيل نهائيًا؟"))) return;
    void run(async () => { await api.deleteRecording(a.dataset.id!); T.rec = null; toast(L("Recording deleted", "حُذف التسجيل")); await reload(); });
  },
  "t.deleteStudent": (a) => {
    const s = stu(a.dataset.id);
    if (!s || !confirm(L(`Delete ${s.name} and all their reads for good?`, `حذف ${s.name_ar || s.name} وكل قراءاته نهائيًا؟`))) return;
    void run(async () => { await api.deleteStudent(s.id); await reload(); });
  },
  "t.addQuestion": (a) => {
    // Added in place, so what the teacher has typed so far stays.
    const f = a.closest("form"), count = f?.querySelector<HTMLInputElement>('input[name="qcount"]');
    if (!f || !count) return;
    const n = Number(count.value) || 0;
    if (n >= MAX_QUESTIONS) return;
    a.insertAdjacentHTML("beforebegin", qBlock(BLANK, n));
    count.value = String(n + 1);
    a.hidden = n + 1 >= MAX_QUESTIONS;
    f.querySelector<HTMLInputElement>(`input[name="q_${n}"]`)?.focus();
  },
  "t.archivePassage": (a) => run(async () => {
    await api.updatePassage(a.dataset.id!, { status: "archived" });
    closeModal();
    await reload();
  }),
  "t.newClass": () => {
    const name = prompt(L("Name of the new class", "اسم الصف الجديد"));
    if (name?.trim()) void run(async () => { const c = await api.createClass(name.trim()); await load(c.id); location.hash = "#/t"; });
  },
  "t.deleteClass": () => {
    const c = T.cls;
    if (!c) return;
    const typed = prompt(L(`Type the class name to delete it for good: ${c.name}`, `اكتب اسم الصف لحذفه نهائيًا: ${c.name}`));
    if (typed !== c.name) return;
    void run(async () => { await api.deleteClass(c.id); store.del("talaqa_class"); await load(); location.hash = "#/t"; });
  },
};

export const teacherChanges: Record<string, (el: HTMLInputElement | HTMLSelectElement) => void> = {
  "t.pickClass": (el) => { T.drawer = null; closeDrawer(); T.loading = true; render(); void load(el.value); },
  "t.setLevel": (el) => void run(async () => { await api.updateStudent(el.dataset.id!, { level: Number(el.value) }); const s = stu(el.dataset.id); if (s) s.level = Number(el.value); toast(L("Level saved", "تم حفظ المستوى")); }),
  "t.setDialect": (el) => void run(async () => { await api.updateStudent(el.dataset.id!, { dialect: el.value }); const s = stu(el.dataset.id); if (s) s.dialect = el.value; }),
};

export const teacherForms: Record<string, (f: HTMLFormElement, btn: HTMLElement | null) => void> = {
  "t.createClass": (f, btn) => void run(() => busy(btn, L("Creating…", "جارٍ الإنشاء…"), async () => {
    const c = await api.createClass(String(new FormData(f).get("name")).trim());
    await load(c.id);
    location.hash = "#/t/students";
  })),
  "t.addStudents": (f, btn) => void run(() => busy(btn, L("Adding…", "جارٍ الإضافة…"), async () => {
    const fd = new FormData(f);
    const rows = String(fd.get("names")).split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [en, ar] = l.split(/[,،\t]/).map((x) => x.trim());
      const isAr = /[؀-ۿ]/.test(en ?? "");
      return { name: (isAr ? ar || en : en).slice(0, 60), name_ar: (isAr ? en : ar ?? "").slice(0, 60), level: Number(fd.get("level")), dialect: String(fd.get("dialect")) };
    }).filter((r) => r.name);
    if (!rows.length) return;
    await api.addStudents(T.cls!.id, rows);
    toast(L(`Added ${rows.length} student${rows.length > 1 ? "s" : ""}`, `أُضيف ${rows.length} طالبًا`));
    await reload();
  })),
  "t.write": (f, btn) => {
    const fd = new FormData(f);
    studio.busy = true;
    studio.error = null;
    if (btn) btn.innerHTML = `<span class="spin"></span> ${L("Writing… about a minute", "جارٍ الكتابة… نحو دقيقة")}`;
    (btn as HTMLButtonElement | null)?.setAttribute("disabled", "");
    api.writeStory({ class_id: T.cls!.id, level: Number(fd.get("level")), topic: String(fd.get("topic")), focus: String(fd.get("focus")), dialect: String(fd.get("dialect")) })
      .then(async (p) => {
        studio.busy = false;
        T.data!.passages.push(p);
        review = { id: p.id, sids: studio.sids, error: null };
        render();
        openModal(reviewSheet);
      })
      .catch((e) => { studio.busy = false; studio.error = errMsg(e); refreshModal(); });
  },
  "t.approve": (f, btn) => void run(() => busy(btn, L("Saving…", "جارٍ الحفظ…"), async () => {
    const p = T.data!.passages.find((x) => x.id === review.id);
    if (!p) return;
    const fd = new FormData(f);
    const sids = fd.getAll("sid").map(String);
    if (p.class_id) {
      const title = String(fd.get("title") ?? p.title).trim(), body = String(fd.get("body") ?? p.body).trim();
      if (!tokenizePassage(body).length) { review.error = L("The story is empty.", "القصة فارغة."); refreshModal(); return; }
      const { quiz, dropped, noProof } = quizFromForm(fd, body);
      if (dropped) {
        review.error = L("A question needs its text, at least two choices, and the right answer ticked.", "يحتاج كل سؤال إلى نصّه، وخيارين على الأقل، وتعليم الإجابة الصحيحة.");
        refreshModal();
        return;
      }
      await api.updatePassage(p.id, { title, body, status: "approved", quiz, questions: quiz.length ? quiz.map((q) => q.q) : p.questions });
      if (noProof) toast(L("Some proof words weren't found in the story, so they were left out.", "لم تُوجد بعض كلمات الدليل في القصة، فلم تُحفظ."));
    }
    await api.assign(p.id, sids);
    closeModal();
    toast(sids.length ? L(`Assigned to ${sids.length} reader${sids.length > 1 ? "s" : ""}`, `أُرسلت إلى ${sids.length} قارئ`) : L("Saved", "تم الحفظ"));
    T.libTab = "class";
    await reload();
  })),
  "t.addPassage": (f, btn) => void run(() => busy(btn, L("Adding…", "جارٍ الإضافة…"), async () => {
    const fd = new FormData(f);
    const p = await api.addPassage({ class_id: T.cls!.id, title: String(fd.get("title")).trim(), body: String(fd.get("body")).trim(), level: Number(fd.get("level")), benchmark_wcpm: Number(fd.get("bench")) || 60, band_en: "Class story", band_ar: "قصة الصف" });
    await api.assign(p.id, studio.sids);
    closeModal();
    if (studio.sids.length) toast(L(`Assigned to ${studio.sids.length} reader${studio.sids.length > 1 ? "s" : ""}`, `أُرسلت إلى ${studio.sids.length} قارئ`));
    T.libTab = "class";
    await reload();
  })),
  "t.saveRecordings": (f, btn) => void run(() => busy(btn, L("Saving…", "جارٍ الحفظ…"), async () => {
    const fd = new FormData(f);
    const on = fd.get("on") === "on", days = Number(fd.get("days")) || 30;
    if (on && !T.cls!.recordings_on && !confirm(L("Has your school agreed that children may send you recordings of their reading?", "هل وافقت مدرستك على أن يرسل الأطفال إليك تسجيلات لقراءتهم؟"))) return;
    await api.updateClass(T.cls!.id, { recordings_on: on, recording_days: days });
    toast(on ? L("Children can now send you recordings", "يستطيع الأطفال الآن إرسال التسجيلات إليك") : L("Recordings are off. Ones already sent are kept until their date.", "التسجيلات متوقفة. ما أُرسل منها يبقى حتى موعد حذفه."));
    await reload();
  })),
  "t.saveClass": (f, btn) => void run(() => busy(btn, L("Saving…", "جارٍ الحفظ…"), async () => {
    const fd = new FormData(f);
    await api.updateClass(T.cls!.id, { name: String(fd.get("name")).trim(), benchmark_wcpm: Number(fd.get("bench")) || 60 });
    toast(L("Saved", "تم الحفظ"));
    await reload();
  })),
};

