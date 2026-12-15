import type { Op, ReadError, Token } from "../../supabase/functions/_shared/scoring.ts";
import { stripDiacritics } from "../../supabase/functions/_shared/scoring.ts";
import { L } from "../lib/i18n.ts";
import { esc } from "../lib/util.ts";

export interface WordState { cls: string; tip?: string }

/**
 * States while a child is reading: each word turns green when heard right and red when misread,
 * up to where the reader is, never jumping ahead. `tentHi` is the index of the recogniser's last,
 * still-changing word: a match there turns green at once, but a mismatch waits until it settles,
 * since it is often a half-heard word.
 */
export function liveStates(tokens: Token[], ops: Op[], tentHi = Infinity): WordState[] {
  const st: WordState[] = tokens.map(() => ({ cls: "" }));
  let lastRef = -1, gap = 0;
  for (const o of ops) {
    if (o.type === "ins" || o.type === "nr") continue;
    if (o.type === "ok" || o.type === "sub") { if (gap >= 4) break; gap = 0; lastRef = o.k; } else gap++;
  }
  for (const o of ops) {
    if (o.type === "ins" || o.type === "nr" || o.k > lastRef) continue;
    st[o.k] = o.type === "ok" ? { cls: "done ok" }
      : o.type === "sub" ? (o.hi >= tentHi ? { cls: "" } : { cls: "done bad", tip: L(`Heard: ${o.hyp}`, `سُمعت: ${o.hyp}`) })
      : { cls: "done omit", tip: L("Skipped", "متروكة") };
  }
  if (lastRef >= 0) st[lastRef].cls = (st[lastRef].cls + " cur").trim();
  return st;
}

/** States for a finished read, from its stored errors. Overruled marks show as correct. */
export function finalStates(tokens: Token[], reached: number, errors: ReadError[]): WordState[] {
  const st: WordState[] = tokens.map((_, k) => (k >= reached ? { cls: "nr", tip: L("Not reached", "لم يصل إليها") } : { cls: "" }));
  for (const e of errors) {
    if (e.overruled || !st[e.k]) continue;
    st[e.k] = e.said !== undefined
      ? { cls: "mis", tip: L(`Read as: ${e.said}`, `قُرئت: ${e.said}`) }
      : { cls: "omit", tip: L("Skipped", "متروكة") };
  }
  return st;
}

export const wordText = (t: Token, harakat: boolean) => (harakat ? t.disp : stripDiacritics(t.disp));

export function wordsHtml(tokens: Token[], states: WordState[] | null, harakat: boolean, clickable = false): string {
  return tokens.map((t, k) => {
    const st = states?.[k] ?? { cls: "" };
    return `<span class="w ${st.cls}"${clickable ? ` data-act="word" data-k="${k}"` : ""}${st.tip ? ` data-tip="${esc(st.tip)}"` : ""}>${esc(wordText(t, harakat))}</span>`;
  }).join(" ");
}

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
