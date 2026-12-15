// A child signs in: class code, then tap their name, then their 4-digit PIN.
import { ApiError, studentApi, studentToken, type RosterKid } from "../lib/api.ts";
import { FACE_COLORS, I } from "../lib/content.ts";
import { L } from "../lib/i18n.ts";
import { esc, store } from "../lib/util.ts";
import { stripDiacritics } from "../../supabase/functions/_shared/scoring.ts";

interface JoinState { step: "code" | "name" | "pin"; code: string; className: string; kids: RosterKid[]; kid: RosterKid | null; pin: string; error: string | null; busy: boolean }
const J: JoinState = { step: "code", code: store.get("talaqa_join_code") ?? "", className: "", kids: [], kid: null, pin: "", error: null, busy: false };

let rerender: () => void = () => {};
let onSignedIn: () => void = () => {};

export function joinHtml(): string {
  const err = J.error ? `<div class="notice err">${esc(J.error)}</div>` : "";
  if (J.step === "name") {
    return `<div class="joinwrap"><div class="panel join"><button class="iconbtn back" data-act="j.back" aria-label="${L("Back", "رجوع")}">${I.back}</button>
      <h1 class="h1">${L("Find your name", "ابحث عن اسمك")}</h1><p class="sub">${esc(J.className)}</p>${err}
      <div class="kids">${J.kids.map((k, i) => `<button class="kidbtn" data-act="j.kid" data-id="${k.id}"><span class="face" style="background:${FACE_COLORS[i % FACE_COLORS.length]}" lang="ar">${esc([...stripDiacritics(k.name_ar || k.name)][0] ?? "?")}</span><b>${esc(L(k.name, k.name_ar || k.name))}</b></button>`).join("")}</div></div></div>`;
  }
  if (J.step === "pin" && J.kid) {
    const dots = [0, 1, 2, 3].map((i) => `<i class="${i < J.pin.length ? "on" : ""}"></i>`).join("");
    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
    return `<div class="joinwrap"><div class="panel join"><button class="iconbtn back" data-act="j.back" aria-label="${L("Back", "رجوع")}">${I.back}</button>
      <h1 class="h1">${L(`Hi, ${esc(J.kid.name)}!`, `مرحبًا يا ${esc(J.kid.name_ar || J.kid.name)}!`)}</h1><p class="sub">${L("Type your secret number", "اكتب رقمك السري")}</p>${err}
      <div class="pindots" aria-live="polite" aria-label="${J.pin.length} / 4">${dots}</div>
      <div class="pinpad" dir="ltr">${keys.map((k) => k ? `<button data-act="j.key" data-k="${k}" ${J.busy ? "disabled" : ""} aria-label="${k === "⌫" ? L("Delete", "حذف") : k}">${k}</button>` : "<span></span>").join("")}</div></div></div>`;
  }
  return `<div class="joinwrap"><div class="panel join"><div class="brand big"><div class="mk">ط</div></div>
    <h1 class="h1">${L("Let's read!", "هيّا نقرأ!")}</h1><p class="sub">${L("Type the class code your teacher gave you.", "اكتب رمز الصف الذي أعطتك إياه معلّمتك.")}</p>${err}
    <form data-form="j.code" class="stack"><input name="code" class="codein" value="${esc(J.code)}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" required dir="ltr" aria-label="${L("Class code", "رمز الصف")}">
    <button class="go" type="submit" ${J.busy ? "disabled" : ""}>${J.busy ? '<span class="spin"></span>' : L("Next", "التالي")} ${J.busy ? "" : "→"}</button></form>
    <p class="meta"><a href="#/signin">${L("I'm a teacher", "أنا معلّم")}</a></p></div></div>`;
}

const msg = (e: unknown) => {
  if (e instanceof ApiError) {
    if (e.code === "no_class") return L("We couldn't find that class code. Check it with your teacher.", "لم نجد رمز الصف هذا. تحقّق منه مع معلّمتك.");
    if (e.code === "wrong_pin") return L("That's not your number. Try again.", "هذا ليس رقمك. حاول مجددًا.");
    if (e.code === "too_many_tries") return L("Too many tries. Ask your teacher for help.", "محاولات كثيرة. اطلب المساعدة من معلّمتك.");
    if (e.code === "offline") return L("No internet connection. Try again.", "لا يوجد اتصال بالإنترنت. حاول مجددًا.");
  }
  return L("Something went wrong. Try again.", "حدث خطأ. حاول مجددًا.");
};

async function tryPin(): Promise<void> {
  if (!J.kid) return;
  J.busy = true;
  rerender();
  try {
    const { token } = await studentApi.login(J.code, J.kid.id, J.pin);
    studentToken.set(token);
    Object.assign(J, { step: "code", kid: null, pin: "", error: null, busy: false });
    onSignedIn();
  } catch (e) {
    Object.assign(J, { pin: "", error: msg(e), busy: false });
    rerender();
  }
}

export function setupJoin(r: () => void, signedIn: () => void): void {
  rerender = r;
  onSignedIn = signedIn;
}

export const joinForms: Record<string, (f: HTMLFormElement) => void> = {
  "j.code": async (f) => {
    J.code = String(new FormData(f).get("code") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!J.code) return;
    J.busy = true; J.error = null; rerender();
    try {
      const r = await studentApi.roster(J.code);
      store.set("talaqa_join_code", J.code);
      Object.assign(J, { step: "name", className: r.class.name, kids: r.students, busy: false });
    } catch (e) {
      Object.assign(J, { error: msg(e), busy: false });
    }
    rerender();
  },
};

export const joinActions: Record<string, (a: HTMLElement) => void> = {
  "j.back": () => { J.error = null; J.pin = ""; J.step = J.step === "pin" ? "name" : "code"; rerender(); },
  "j.kid": (a) => { J.kid = J.kids.find((k) => k.id === a.dataset.id) ?? null; J.step = "pin"; J.pin = ""; J.error = null; rerender(); },
  "j.key": (a) => {
    const k = a.dataset.k!;
    J.error = null;
    if (k === "⌫") J.pin = J.pin.slice(0, -1);
    else if (J.pin.length < 4) J.pin += k;
    rerender();
    if (J.pin.length === 4) void tryPin();
  },
};
