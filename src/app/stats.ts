// Class and reader statistics, computed from stored reads.
import { band, ERROR_CATEGORIES, type ErrorCategory } from "../../supabase/functions/_shared/scoring.ts";
import type { ClassData, ReadRow, StudentRow } from "../lib/api.ts";
import { median } from "../lib/util.ts";

export type Status = "crit" | "warn" | "good" | "none";

export interface ReaderStats {
  s: StudentRow;
  reads: ReadRow[];
  first: ReadRow | null;
  last: ReadRow | null;
  /** Words correct per minute, oldest first, last eight reads. */
  hist: { v: number; at: string }[];
  /** Slips by category over the last ten reads (overruled marks excluded). */
  errs: Partial<Record<ErrorCategory, number>>;
  status: Status;
  move: { dir: -1 | 0 | 1; to: number } | null;
  /** True when the teacher has decided the level since the latest read. */
  decided: boolean;
  readToday: boolean;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function statusOf(last: ReadRow | null): Status {
  if (!last) return "none";
  const bench = last.benchmark_wcpm;
  if (last.wcpm < bench * 0.75 || last.accuracy < 0.9) return "crit";
  if (last.wcpm < bench || last.accuracy < 0.93) return "warn";
  return "good";
}

export function levelMove(s: StudentRow, last: ReadRow | null): ReaderStats["move"] {
  if (!last) return null;
  const b = band(last.accuracy * 100);
  if (b === "independent" && last.wcpm >= last.benchmark_wcpm) return { dir: 1, to: Math.min(23, s.level + 1) };
  if (b === "frustration") return { dir: -1, to: Math.max(1, s.level - 1) };
  return { dir: 0, to: s.level };
}

export function errorCounts(reads: ReadRow[]): Partial<Record<ErrorCategory, number>> {
  const out: Partial<Record<ErrorCategory, number>> = {};
  for (const r of reads) for (const e of r.errors) if (!e.overruled) out[e.cat] = (out[e.cat] ?? 0) + 1;
  return out;
}

export function topError(errs: Partial<Record<ErrorCategory, number>>): ErrorCategory | null {
  const e = Object.entries(errs).filter(([, v]) => v! > 0).sort((a, b) => b[1]! - a[1]!);
  return e.length ? (e[0][0] as ErrorCategory) : null;
}

export function readerStats(d: ClassData, now = new Date()): ReaderStats[] {
  return d.students.filter((s) => !s.archived).map((s) => {
    const reads = d.reads.filter((r) => r.student_id === s.id);
    const first = reads[0] ?? null, last = reads[reads.length - 1] ?? null;
    const lastDecision = [...d.decisions].reverse().find((x) => x.student_id === s.id);
    return {
      s, reads, first, last,
      hist: reads.slice(-8).map((r) => ({ v: Math.round(r.wcpm), at: r.created_at })),
      errs: errorCounts(reads.slice(-10)),
      status: statusOf(last),
      move: levelMove(s, last),
      decided: !!(last && lastDecision && lastDecision.created_at > last.created_at),
      readToday: !!last && sameDay(new Date(last.created_at), now),
    };
  });
}

export interface ClassSummary {
  readers: number;
  withReads: number;
  medianFirst: number;
  medianNow: number;
  atBenchFirst: number;
  atBenchNow: number;
  needYou: number;
  levelChanges: { up: number; down: number };
  errorMix: [ErrorCategory, number][];
  groups: [ErrorCategory, ReaderStats[]][];
  totalReads: number;
}

export function classSummary(stats: ReaderStats[], d: ClassData, now = new Date()): ClassSummary {
  const read = stats.filter((x) => x.last);
  const recent = d.reads.filter((r) => now.getTime() - new Date(r.created_at).getTime() < 60 * 86400_000);
  const mix = errorCounts(recent);
  const g: Partial<Record<ErrorCategory, ReaderStats[]>> = {};
  for (const x of stats) {
    if (x.status !== "crit" && x.status !== "warn") continue;
    const te = topError(x.errs);
    if (te) (g[te] = g[te] ?? []).push(x);
  }
  const pending = stats.filter((x) => x.move && x.move.dir !== 0 && !x.decided);
  return {
    readers: stats.length,
    withReads: read.length,
    medianFirst: Math.round(median(read.map((x) => x.first!.wcpm))),
    medianNow: Math.round(median(read.map((x) => x.last!.wcpm))),
    atBenchFirst: read.filter((x) => x.first!.wcpm >= x.first!.benchmark_wcpm).length,
    atBenchNow: read.filter((x) => x.last!.wcpm >= x.last!.benchmark_wcpm).length,
    needYou: stats.filter((x) => x.status === "crit").length,
    levelChanges: { up: pending.filter((x) => x.move!.dir > 0).length, down: pending.filter((x) => x.move!.dir < 0).length },
    errorMix: ERROR_CATEGORIES.map((k) => [k, mix[k] ?? 0] as [ErrorCategory, number]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]),
    groups: (Object.entries(g) as [ErrorCategory, ReaderStats[]][]).sort((a, b) => b[1].length - a[1].length).slice(0, 3),
    totalReads: d.reads.length,
  };
}
