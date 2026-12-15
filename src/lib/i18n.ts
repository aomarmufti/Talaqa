import { store } from "./util.ts";

export type Lang = "en" | "ar";
let lang: Lang = store.get("talaqa_lang") === "ar" ? "ar" : "en";
const listeners = new Set<() => void>();

export const getLang = (): Lang => lang;
/** Picks the English or Arabic string for the current language. */
export const L = (en: string, ar: string): string => (lang === "ar" ? ar : en);
/** The "forward" arrow for the current reading direction. */
export const ARW = (): string => L("→", "←");

export function setLang(next: Lang): void {
  lang = next;
  store.set("talaqa_lang", next);
  applyDocumentLang();
  listeners.forEach((f) => f());
}
export const toggleLang = (): void => setLang(lang === "ar" ? "en" : "ar");
export function onLangChange(f: () => void): void {
  listeners.add(f);
}
export function applyDocumentLang(): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
}
export const locale = (): string => L("en-GB", "ar-u-nu-latn");
