import "../styles/base.css";
import "../styles/app.css";
import "../styles/product.css";
import { ApiError, configured, currentSession, studentApi, studentToken, supabase } from "../lib/api.ts";
import { applyDocumentLang, getLang, L, onLangChange, toggleLang } from "../lib/i18n.ts";
import { stopSpeaking } from "../lib/speech.ts";
import { $, installTooltips, toast } from "../lib/util.ts";
import { authForms, authHtml, type AuthPage } from "./auth.ts";
import { joinActions, joinForms, joinHtml, setupJoin } from "./join.ts";
import { privacyHtml } from "./privacy.ts";
import { autoplayDemo, mountDemo, mountStudent, readerActions, rerenderReader, stopAll } from "./reader.ts";
import { mountTeacher, rerenderTeacher, resetTeacher, teacherActions, teacherChanges, teacherForms } from "./teacher.ts";
import { closeDrawer, closeModal, drawerOpen, modalOpen, refreshModal } from "./ui.ts";

type View = "demo" | "join" | "read" | "auth" | "teacher" | "privacy" | "setup";
let view: View = "join";
let authPage: AuthPage = "signin";
const host = () => $("view")!;

/* ---------------- chrome ---------------- */
async function renderChrome(): Promise<void> {
  document.title = L("Talaqa", "طلاقة");
  $("tagline")!.textContent = L("Arabic reading buddy", "رفيقة القراءة بالعربية");
  $("btnLang")!.innerHTML = getLang() === "ar" ? "English" : '<span lang="ar">العربية</span>';
  const signedIn = !!(await currentSession());
  const nav = $("nav")!, topr = $("topr")!;
  if (view === "teacher") {
    nav.innerHTML = "";
    topr.innerHTML = `<button class="btn sm" data-act="signOut">${L("Sign out", "خروج")}</button>`;
  } else if (view === "read") {
    nav.innerHTML = "";
    topr.innerHTML = signedIn ? `<button class="btn sm" data-act="backToTeacher">${L("Back to teacher view", "العودة إلى واجهة المعلّم")}</button>` : "";
  } else {
    nav.innerHTML = `<a href="#/demo" aria-current="${view === "demo"}">${L("Demo", "عرض")}</a><a href="#/join" aria-current="${view === "join"}">${L("Students", "الطلاب")}</a><a href="#/${signedIn ? "t" : "signin"}" aria-current="${view === "auth"}">${L("Teachers", "المعلّمون")}</a>`;
    topr.innerHTML = "";
  }
  $("foot")!.innerHTML = view === "read" ? "" : `<span>${L("Talaqa · stories and artwork are original · benchmarks are provisional", "طلاقة · القصص والرسوم أصلية · المعايير مؤقتة")}</span><a href="#/privacy">${L("Privacy and honest limits", "الخصوصية والحدود")}</a>`;
  document.body.dataset.view = view;
}

function setupHtml(): string {
  return `<div class="authwrap"><div class="panel auth"><h1 class="h1">${L("Almost ready", "على وشك الجاهزية")}</h1>
    <p class="sub">${L("This copy of Talaqa isn't connected to its database yet, so accounts and saved reads are switched off. The demo works now.", "هذه النسخة من «طلاقة» غير متصلة بقاعدة بياناتها بعد، لذا الحسابات وحفظ القراءات معطّلة. العرض التجريبي يعمل الآن.")}</p>
    <a class="btn dark" href="#/demo">${L("Open the demo", "افتح العرض التجريبي")} →</a></div></div>`;
}

/* ---------------- router ---------------- */
let routeRun = 0;
async function route(): Promise<void> {
  const run = ++routeRun;
  const path = location.hash.replace(/^#/, "") || "/";
  const [, a = "", b = ""] = path.split("/");
  const prev = view;
  if (!drawerOpen() || a !== "t") closeDrawer();
  if (modalOpen()) closeModal();
  stopSpeaking();

  const session = configured ? await currentSession() : null;
  if (run !== routeRun) return;
  const go = (h: string) => { location.replace(h); };

  if (a !== "demo" && a !== "read") stopAll();
  if (a === "demo") {
    view = "demo";
    mountDemo(host());
    if (b === "play") autoplayDemo();
  } else if (a === "privacy") {
    view = "privacy";
    host().innerHTML = privacyHtml();
  } else if (!configured) {
    view = "setup";
    host().innerHTML = setupHtml();
  } else if (a === "join") {
    if (studentToken.get()) return go("#/read");
    view = "join";
    host().innerHTML = joinHtml();
  } else if (a === "read") {
    if (!studentToken.get()) return go("#/join");
    view = "read";
    host().innerHTML = `<div class="stage full"><div class="scr solo"><p class="status-line" style="padding:30px"><span class="spin dark"></span></p></div></div>`;
    try {
      const home = await studentApi.me();
      if (run !== routeRun) return;
      mountStudent(host(), home, studentSignOut);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { studentToken.clear(); return go("#/join"); }
      host().innerHTML = `<div class="authwrap"><div class="panel auth"><h1 class="h1">${L("Can't reach Talaqa", "تعذّر الوصول إلى «طلاقة»")}</h1><p class="sub">${L("Check the internet connection, then try again.", "تحقّق من الاتصال بالإنترنت ثم حاول مجددًا.")}</p><button class="btn dark" data-act="retry">${L("Try again", "حاول مجددًا")}</button></div></div>`;
    }
  } else if (["signin", "signup", "forgot", "newpass"].includes(a)) {
    if (session && (a === "signin" || a === "signup")) return go("#/t");
    view = "auth";
    authPage = a as AuthPage;
    host().innerHTML = authHtml(authPage);
  } else if (a === "t") {
    if (!session) return go("#/signin");
    view = "teacher";
    const page = (["students", "library", "settings"].includes(b) ? b : "dash") as "dash" | "students" | "library" | "settings";
    if (prev !== "teacher") host().innerHTML = "";
    await mountTeacher(host(), page, openStudentMode);
  } else {
    return go(session ? "#/t" : studentToken.get() ? "#/read" : "#/signin");
  }
  await renderChrome();
  if (prev !== view) window.scrollTo(0, 0);
}

function rerenderView(): void {
  if (view === "join") host().innerHTML = joinHtml();
  else if (view === "auth") host().innerHTML = authHtml(authPage);
  else if (view === "privacy") host().innerHTML = privacyHtml();
  else if (view === "setup") host().innerHTML = setupHtml();
  else if (view === "teacher") rerenderTeacher();
  else rerenderReader();
}

/* ---------------- student mode ---------------- */
function openStudentMode(token: string): void {
  studentToken.set(token);
  location.hash = "#/read";
}
async function studentSignOut(): Promise<void> {
  try { await studentApi.logout(); } catch { /* the token is dropped either way */ }
  studentToken.clear();
  location.hash = (await currentSession()) ? "#/t/students" : "#/join";
}

/* ---------------- events ---------------- */
const common: Record<string, (a: HTMLElement) => void> = {
  lang: () => toggleLang(),
  closeModal: () => closeModal(),
  print: () => window.print(),
  retry: () => void route(),
  signOut: async () => {
    await supabase?.auth.signOut();
    resetTeacher();
    location.hash = "#/signin";
  },
  backToTeacher: () => {
    stopAll();
    void studentApi.logout().catch(() => {});
    studentToken.clear();
    location.hash = "#/t/students";
  },
};
const actions = { ...common, ...readerActions, ...teacherActions, ...joinActions };
const forms = { ...authForms(() => rerenderView()), ...teacherForms, ...joinForms };

document.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!a || (a as HTMLButtonElement).disabled || a.id === "modal") return;
  const f = actions[a.dataset.act!];
  if (f) { e.preventDefault(); f(a); }
});
document.addEventListener("submit", (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("form[data-form]");
  if (!form) return;
  e.preventDefault();
  const f = forms[form.dataset.form!];
  if (f) f(form, (e as SubmitEvent).submitter ?? form.querySelector("button[type=submit]"));
});
document.addEventListener("change", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLInputElement | HTMLSelectElement>("[data-change]");
  if (el) teacherChanges[el.dataset.change!]?.(el);
});
$("modal")!.addEventListener("click", (e) => { if ((e.target as HTMLElement).id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (modalOpen()) closeModal(); else if (drawerOpen()) teacherActions["t.closeDrawer"]($("drawer")!); }
  if (e.key === "Enter" && (e.target as HTMLElement).matches("tr.row")) teacherActions["t.openStu"](e.target as HTMLElement);
});

onLangChange(() => { void renderChrome(); rerenderView(); refreshModal(); });
supabase?.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") location.hash = "#/newpass";
  if (event === "SIGNED_OUT") resetTeacher();
});
window.addEventListener("hashchange", () => void route());
window.addEventListener("offline", () => toast(L("You're offline. Talaqa needs the internet to listen and to send reads.", "أنت غير متصل. تحتاج «طلاقة» إلى الإنترنت لتُصغي ولترسل القراءات.")));

setupJoin(() => { if (view === "join") host().innerHTML = joinHtml(); }, () => { location.hash = "#/read"; });
applyDocumentLang();
installTooltips();
void route();
