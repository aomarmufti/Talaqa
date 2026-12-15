export const $ = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

export const store = {
  get(k: string): string | null {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string): void {
    try { localStorage.setItem(k, v); } catch { /* private mode */ }
  },
  del(k: string): void {
    try { localStorage.removeItem(k); } catch { /* private mode */ }
  },
};

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Wraps Arabic runs in <bdi lang="ar"> so they order correctly inside English text. Input must be escaped. */
export const bidi = (s: string): string =>
  s.replace(/[؀-ۿ][؀-ۿً-ْ /]*[؀-ۿً-ْ]|[؀-ۿ]/g, (m) => `<bdi lang="ar">${m}</bdi>`);

export const median = (arr: number[]): number => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

let toastT: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string): void {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("on"), 2800);
}

/** Hover tooltips for any element with data-tip. */
export function installTooltips(): void {
  const tip = $("tip");
  if (!tip) return;
  document.addEventListener("mousemove", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (!el) { tip.style.display = "none"; return; }
    tip.textContent = el.dataset.tip ?? "";
    tip.style.display = "block";
    tip.style.left = Math.min(innerWidth - 290, e.clientX + 12) + "px";
    tip.style.top = e.clientY + 14 + "px";
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
