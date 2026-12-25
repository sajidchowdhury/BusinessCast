/**
 * Season × festival separation — pure functions, no database (Phase 5).
 *
 * The v1 engine measured one combined index: festival-window demand divided
 * by plain base demand. When a festival moves between seasons (Eid slides
 * through the calendar year by year), that index conflates the seasonal
 * baseline with the festival effect (audit D-3). This module separates the
 * two so a moving festival transfers only the festival effect:
 *
 *   1. Season index per calendar month type ("01".."12"), §4 step 1:
 *        raw[m]  = median(sales of clean months of type m) / B
 *        s[m]    = 1 + (raw[m] − 1) × n / (n + 2)      (shrunk toward 1)
 *      B is the overall clean monthly median. Clean = not censored
 *      (imputation.ts) AND not inside any festival window — festival months
 *      would otherwise teach the season index the very spike we want the
 *      uplift to carry. Types with no clean observations default to 1.
 *
 *   2. Damped trend on annual clean medians, §4 step 3: Theil–Sen slope of
 *      the yearly medians, made relative to B, damped ×0.8 (standard damped
 *      trend practice) and clamped to [−30%, +50%]. Needs ≥ 2 distinct years;
 *      the engine applies the manual growth setting when the learned
 *      evidence is thinner than that.
 *
 * Every function is pure and never modifies its inputs. Months inside a
 * festival window and censored months are excluded everywhere, so the same
 * clean-month set drives the season index and the trend.
 */
import { addDays } from "../dates";
import type { Festival } from "../festivals";
import { classifyMonths, monthType } from "./imputation";
import type { SalesPoint } from "./engine";

/** Shrinkage strength for the season index (§4 step 1: weight = n / (n + 2)). */
export const SEASON_SHRINK_K = 2;
/** Clean months required per window month type before season separation. */
export const MIN_SEASON_OBS = 2;
/** Damped-trend coefficient (Gardner–McKenzie style damping). */
export const TREND_DAMPING = 0.8;
/** Learned trend clamp, in percent per year (§4 step 3). */
export const TREND_MIN_PERCENT = -30;
export const TREND_MAX_PERCENT = 50;

export interface FestivalWindowRange {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export interface SeasonOptions {
  /** Festival windows whose calendar months are excluded from the estimate. */
  windows?: FestivalWindowRange[];
  /**
   * YYYY-MM (inclusive): only months up to this key may inform the estimate.
   * The engine passes the month before a backtest window starts so the
   * season index never uses data from inside or after that window.
   */
  cutoff?: string;
}

export interface SeasonIndex {
  /** Shrunk index per month type; types without clean observations are 1. */
  index: Record<string, number>;
  /** Clean months informing each type (before shrinkage). */
  counts: Record<string, number>;
  /** Overall clean monthly median the ratios are normalized by (0 when none). */
  base: number;
}

export interface TrendEstimate {
  /** Damped, clamped growth in percent per year (0 without enough evidence). */
  percentPerYear: number;
  /** Distinct years with clean months behind the estimate. */
  years: number;
  /** Raw Theil–Sen slope in units/year (null with < 2 years). */
  slopePerYear: number | null;
}

function monthKeyOf(date: string): string {
  return date.slice(0, 7);
}

function addMonths(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Calendar months a date range touches, as inclusive YYYY-MM keys. */
export function windowMonthKeys(start: string, end: string): string[] {
  const keys: string[] = [];
  const last = monthKeyOf(end);
  for (let k = monthKeyOf(start); k <= last; k = addMonths(k, 1)) {
    keys.push(k);
    if (keys.length > 1200) break; // safety valve, never hit in practice
  }
  return keys;
}

/** The pre-festival window [date − windowDays, date] for every festival. */
export function festivalWindows(
  festivals: Festival[],
  windowDays: number,
): FestivalWindowRange[] {
  return festivals.map((f) => ({ start: addDays(f.date, -windowDays), end: f.date }));
}

/**
 * Clean months for season work: classified clean by imputation.ts, inside
 * the cutoff, and not inside any festival window. The same set drives the
 * season index and the annual trend medians.
 */
function cleanRows(history: SalesPoint[], options: SeasonOptions = {}) {
  const excluded = new Set<string>();
  for (const w of options.windows ?? []) {
    for (const key of windowMonthKeys(w.start, w.end)) excluded.add(key);
  }
  return classifyMonths(history)
    .filter((r) => r.monthClass === "clean")
    .filter((r) => (options.cutoff === undefined ? true : r.month <= options.cutoff))
    .filter((r) => !excluded.has(r.month));
}

/**
 * Month-of-year season index with shrinkage (§4 step 1). Festival-window
 * months and censored months never inform it; month types without clean
 * observations stay at the neutral 1.
 */
export function buildSeasonIndex(
  history: SalesPoint[],
  options: SeasonOptions = {},
): SeasonIndex {
  const rows = cleanRows(history, options);
  const base = median(rows.map((r) => r.qty));

  const values: Record<string, number[]> = {};
  for (let m = 1; m <= 12; m += 1) values[String(m).padStart(2, "0")] = [];
  for (const row of rows) values[monthType(row.month)].push(row.qty);

  const index: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (let m = 1; m <= 12; m += 1) {
    const type = String(m).padStart(2, "0");
    const n = values[type].length;
    counts[type] = n;
    if (n === 0 || base <= 0) {
      index[type] = 1;
      continue;
    }
    const raw = median(values[type]) / base;
    index[type] = 1 + (raw - 1) * (n / (n + SEASON_SHRINK_K));
  }
  return { index, counts, base };
}

/** Season index for one month key ("YYYY-MM"); neutral 1 without evidence. */
export function seasonValue(si: SeasonIndex | null | undefined, month: string): number {
  return si?.index[monthType(month)] ?? 1;
}

/**
 * Damped Theil–Sen trend on annual clean medians (§4 step 3). Returns the
 * relative, damped, clamped growth in percent per year, plus the evidence
 * count (distinct clean years) so the engine can gate the manual setting.
 */
export function dampedTrend(
  history: SalesPoint[],
  options: SeasonOptions = {},
): TrendEstimate {
  const rows = cleanRows(history, options);
  const base = median(rows.map((r) => r.qty));

  const byYear = new Map<number, number[]>();
  for (const row of rows) {
    const year = Number(row.month.slice(0, 4));
    const list = byYear.get(year) ?? [];
    list.push(row.qty);
    byYear.set(year, list);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  if (years.length < 2) {
    return { percentPerYear: 0, years: years.length, slopePerYear: null };
  }

  const medians = years.map((y) => median(byYear.get(y)!));
  const slopes: number[] = [];
  for (let i = 0; i < years.length; i += 1) {
    for (let j = i + 1; j < years.length; j += 1) {
      slopes.push((medians[j] - medians[i]) / (years[j] - years[i]));
    }
  }
  const slope = median(slopes);
  const relative = base > 0 ? slope / base : 0;
  const percent = clamp(
    relative * 100 * TREND_DAMPING,
    TREND_MIN_PERCENT,
    TREND_MAX_PERCENT,
  );
  return { percentPerYear: percent, years: years.length, slopePerYear: slope };
}
