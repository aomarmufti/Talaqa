import { $ } from "../lib/util.ts";

let modalFn: (() => string) | null = null;

/** Opens the modal sheet with the HTML `fn` returns; `refreshModal` re-runs it (after a language change). */
export function openModal(fn: () => string): void {
  modalFn = fn;
  $("sheet")!.innerHTML = fn();
  $("modal")!.classList.add("on");
  $("sheet")!.querySelector<HTMLElement>("input,select,textarea,button:not(.iconbtn)")?.focus({ preventScroll: true });
}
export function refreshModal(): void {
  if (modalFn) $("sheet")!.innerHTML = modalFn();
}
export function closeModal(): void {
  modalFn = null;
  $("modal")!.classList.remove("on");
}
export const modalOpen = () => modalFn !== null;

export function openDrawer(html: string): void {
  const d = $("drawer")!;
  const top = d.classList.contains("on") ? d.scrollTop : 0;
  d.innerHTML = html;
  d.classList.add("on");
  $("drawerBg")!.classList.add("on");
  d.scrollTop = top;
}
export function closeDrawer(): void {
  $("drawer")!.classList.remove("on");
  $("drawerBg")!.classList.remove("on");
}
export const drawerOpen = () => $("drawer")!.classList.contains("on");

/** Sets a button's busy state while an async action runs. */
export async function busy<T>(btn: HTMLElement | null, label: string, f: () => Promise<T>): Promise<T> {
  const b = btn as HTMLButtonElement | null;
  const prev = b?.innerHTML;
  if (b) { b.disabled = true; b.innerHTML = `<span class="spin"></span> ${label}`; }
  try {
    return await f();
  } finally {
    if (b && document.body.contains(b)) { b.disabled = false; b.innerHTML = prev ?? ""; }
  }
}
