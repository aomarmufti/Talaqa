// Teacher accounts: sign in, create an account, reset a forgotten password.
import { supabase } from "../lib/api.ts";
import { L } from "../lib/i18n.ts";
import { esc, toast } from "../lib/util.ts";
import { busy } from "./ui.ts";

export type AuthPage = "signin" | "signup" | "forgot" | "newpass";
let notice: { kind: "ok" | "err"; text: string } | null = null;

const appUrl = () => location.origin + location.pathname;

export function authHtml(page: AuthPage): string {
  const n = notice ? `<div class="notice ${notice.kind === "err" ? "err" : "ok"}">${esc(notice.text)}</div>` : "";
  notice = null;
  const shell = (title: string, sub: string, body: string) => `<div class="authwrap"><div class="panel auth">
    <div class="brand big"><div class="mk">ط</div></div><h1 class="h1">${title}</h1><p class="sub">${sub}</p>${n}${body}</div></div>`;
  if (page === "signup") return shell(
    L("Set up Talaqa for your class", "جهّز «طلاقة» لصفّك"),
    L("Free for teachers. Your pupils don't need email addresses.", "مجاني للمعلّمين. لا يحتاج طلابك إلى بريد إلكتروني."),
    `<form data-form="a.signup" class="stack">
      <label>${L("Your name", "اسمك")}<input name="name" autocomplete="name" required maxlength="80"></label>
      <label>${L("School email", "البريد الإلكتروني للمدرسة")}<input name="email" type="email" autocomplete="email" required dir="ltr"></label>
      <label>${L("Password (at least 8 characters)", "كلمة المرور (8 أحرف على الأقل)")}<input name="password" type="password" autocomplete="new-password" minlength="8" required dir="ltr"></label>
      <label class="check"><input type="checkbox" name="consent" required> ${L("I will only add children whose school has parents' consent for reading practice with Talaqa.", "لن أضيف إلا الأطفال الذين لدى مدرستهم موافقة الأهل على التدرّب على القراءة مع «طلاقة».")}</label>
      <button class="btn dark" type="submit">${L("Create account", "أنشئ الحساب")}</button>
    </form><p class="meta">${L("Already have an account?", "لديك حساب؟")} <a href="#/signin">${L("Sign in", "سجّل الدخول")}</a> · <a href="#/privacy">${L("Privacy", "الخصوصية")}</a></p>`);
  if (page === "forgot") return shell(
    L("Reset your password", "إعادة تعيين كلمة المرور"),
    L("We'll email you a link to choose a new one.", "سنرسل إليك رابطًا لاختيار كلمة مرور جديدة."),
    `<form data-form="a.forgot" class="stack">
      <label>${L("Email", "البريد الإلكتروني")}<input name="email" type="email" autocomplete="email" required dir="ltr"></label>
      <button class="btn dark" type="submit">${L("Send link", "أرسل الرابط")}</button>
    </form><p class="meta"><a href="#/signin">${L("Back to sign in", "العودة لتسجيل الدخول")}</a></p>`);
  if (page === "newpass") return shell(
    L("Choose a new password", "اختر كلمة مرور جديدة"), "",
    `<form data-form="a.newpass" class="stack">
      <label>${L("New password", "كلمة المرور الجديدة")}<input name="password" type="password" autocomplete="new-password" minlength="8" required dir="ltr"></label>
      <button class="btn dark" type="submit">${L("Save password", "احفظ كلمة المرور")}</button>
    </form>`);
  return shell(
    L("Teacher sign in", "دخول المعلّم"),
    L("Children sign in on the student page with their class code.", "يدخل الأطفال من صفحة الطلاب برمز صفّهم."),
    `<form data-form="a.signin" class="stack">
      <label>${L("Email", "البريد الإلكتروني")}<input name="email" type="email" autocomplete="email" required dir="ltr"></label>
      <label>${L("Password", "كلمة المرور")}<input name="password" type="password" autocomplete="current-password" required dir="ltr"></label>
      <button class="btn dark" type="submit">${L("Sign in", "تسجيل الدخول")}</button>
    </form><p class="meta"><a href="#/forgot">${L("Forgot your password?", "نسيت كلمة المرور؟")}</a> · ${L("New to Talaqa?", "جديد في «طلاقة»؟")} <a href="#/signup">${L("Create an account", "أنشئ حسابًا")}</a></p>
    <p class="meta"><a href="#/join">${L("I'm a student", "أنا طالب")} →</a></p>`);
}

const authError = (m: string) => {
  if (/invalid login/i.test(m)) return L("That email and password don't match.", "البريد الإلكتروني وكلمة المرور غير متطابقين.");
  if (/email not confirmed/i.test(m)) return L("Confirm your email first: check your inbox for the link.", "أكّد بريدك الإلكتروني أولًا: ابحث عن الرابط في صندوق الوارد.");
  if (/already registered/i.test(m)) return L("There's already an account with that email. Sign in instead.", "يوجد حساب بهذا البريد. سجّل الدخول بدلًا من ذلك.");
  if (/rate limit/i.test(m)) return L("Too many tries. Wait a minute, then try again.", "محاولات كثيرة. انتظر دقيقة ثم حاول مجددًا.");
  return m;
};

export function authForms(rerender: () => void): Record<string, (f: HTMLFormElement, btn: HTMLElement | null) => void> {
  const fail = (m: string) => { notice = { kind: "err", text: authError(m) }; rerender(); };
  const val = (f: HTMLFormElement, k: string) => String(new FormData(f).get(k) ?? "").trim();
  return {
    "a.signin": (f, btn) => void busy(btn, L("Signing in…", "جارٍ الدخول…"), async () => {
      const { error } = await supabase!.auth.signInWithPassword({ email: val(f, "email"), password: val(f, "password") });
      if (error) fail(error.message);
      else location.hash = "#/t";
    }),
    "a.signup": (f, btn) => void busy(btn, L("Creating…", "جارٍ الإنشاء…"), async () => {
      const { data, error } = await supabase!.auth.signUp({
        email: val(f, "email"),
        password: val(f, "password"),
        options: { data: { display_name: val(f, "name") }, emailRedirectTo: appUrl() },
      });
      if (error) return fail(error.message);
      if (data.session) { location.hash = "#/t"; return; }
      notice = { kind: "ok", text: L("Check your email for a link to confirm your account, then sign in.", "ابحث في بريدك عن رابط تأكيد الحساب، ثم سجّل الدخول.") };
      location.hash = "#/signin";
      rerender();
    }),
    "a.forgot": (f, btn) => void busy(btn, L("Sending…", "جارٍ الإرسال…"), async () => {
      const { error } = await supabase!.auth.resetPasswordForEmail(val(f, "email"), { redirectTo: appUrl() });
      if (error) return fail(error.message);
      notice = { kind: "ok", text: L("If there's an account for that email, a reset link is on its way.", "إذا كان هناك حساب بهذا البريد، فرابط إعادة التعيين في الطريق.") };
      rerender();
    }),
    "a.newpass": (f, btn) => void busy(btn, L("Saving…", "جارٍ الحفظ…"), async () => {
      const { error } = await supabase!.auth.updateUser({ password: val(f, "password") });
      if (error) return fail(error.message);
      toast(L("Password saved", "تم حفظ كلمة المرور"));
      location.hash = "#/t";
    }),
  };
}
