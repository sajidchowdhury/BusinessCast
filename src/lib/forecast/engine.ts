/**
 * Demand Forecasting Engine — pure functions, no database, no AI.
 *
 * Model v2 (Phase 5: season × festival separation — every number is returned
 * so the UI can show the arithmetic):
 *   base    = median monthly demand of the last 12 months. Censored months
 *             (stockout flag, zero closing stock, zero stock on hand, or a
 *             continuity-filled missing month) contribute their IMPUTED
 *             demand — estimated from similar clean months by imputation.ts —
 *             never their observed sales, and never silence.
 *   season  = month-of-year index (season.ts), shrunk toward 1 by evidence;
 *             festival-window and censored months never inform it.
 *   uplift  = festival effect measured WITHIN season (audit D-3): per past
 *             window, demand / (base × Σ season index over the window's
 *             usable months), shrunk toward 1 by window count, clamped 0.5-3.
 *             Products with < 2 usable own windows borrow the pooled
 *             festival-kind ratio, flagged `pooled` (audit D-7).
 *   P50     = base × Σ season × uplift × (1 + growth) over the window
 *   P90     = P50 × (1 + spread), spread = max(25% floor, uplift variance)
 *   safety  = base x safety stock days / 30
 *   order   = max(0, P50 + safety - current stock - arriving stock)
 *   confidence = High / Medium / Low from history length and backtest MAPE
 *
 * Separation contract (audit D-3): when the evidence cannot support season ×
 * festival separation — fewer than 2 clean months per window month type, or
 * fewer than 2 own festival windows with no pooled evidence — the engine
 * falls back to the v1 COMBINED index (window demand / (base × window
 * months), manual growth setting, MAPE-based range) and says so via
 * `seasonModel: "combined"`.
 *
 * A stockout month is censored: its observed sales are NOT treated as demand.
 * Since Phase 4 the engine reads the imputed series for censored months
 * (observed vs estimated demand are two explicit series — audit B7), so a
 * festival window that contains a stockout can still be scored, and the base
 * is never dragged down by a month the product could not sell. Observed
 * sales rows are never modified; the imputation is computed at read time.
 * Backtest integrity: window-month imputations and season indexes use only
 * months strictly before the window starts (no-lookahead).
 */
import type { Festival, FestivalKind } from "@/lib/festivals";
import { addDays } from "../dates";
import {
  imputeDemandSeries,
  monthType,
  previousMonthKey,
  type DemandPoint,
  type PooledMonthRatios,
} from "./imputation";
import {
  MIN_SEASON_OBS,
  buildSeasonIndex,
  dampedTrend,
  festivalWindows,
  seasonValue,
  windowMonthKeys,
  type FestivalWindowRange,
} from "./season";

export interface SalesPoint {
  month: string; // YYYY-MM
  qty: number;
  stockout: boolean;
  stockOnHand: number | null;
  /** Stock movements and data quality (migration 0006); used by imputation. */
  openingStock?: number | null;
  stockReceived?: number | null;
  closingStock?: number | null;
  dataQuality?: "ok" | "reconciles" | "discrepancy" | "missing" | null;
}

export interface ForecastSettings {
  safetyStockDays: number;
  festivalWindowDays: number;
  growthPercent: number;
}

export interface FestivalWindowSample {
  festival: string;
  date: string;
  windowStart: string;
  /** total calendar months in the window (used to scale the monthly index) */
  windowMonths: number;
  /** months with a usable demand value (observed or imputed) */
  monthsUsed: number;
  censoredMonths: number;
  /** censored months whose demand could be estimated */
  imputedMonths: number;
  /** demand / (base x usable months); null when it cannot be computed */
  ratio: number | null;
  /**
   * total window demand (observed + imputed); null when a month in the
   * window was censored and could not be estimated
   */
  actual: number | null;
  /**
   * True when every month in the window was observed — none censored, none
   * imputed. Only these windows feed the headline MAPE: scoring a model
   * against its own imputation flatters it (audit D-3).
   */
  observed: boolean;
  /** what the model would have predicted for that window */
  predicted: number | null;
  /**
   * Phase 5: true when the ratio was measured within-season (a season index
   * in the denominator); false = the v1 combined index (season unavailable).
   */
  separated: boolean;
  /**
   * Phase 5 (audit D-7): true when the index used for `predicted` came from
   * the pooled festival-kind ratio instead of the product's own windows.
   */
  pooled: boolean;
}

export type Confidence = "High" | "Medium" | "Low";

export interface ForecastResult {
  productId: string;
  productName: string;
  productCode: string | null;
  baseDemand: number;
  festivalIndex: number;
  forecast: number;
  low: number;
  high: number;
  safetyStock: number;
  currentStock: number;
  arrivingStock: number;
  orderQty: number;
  investment: number | null;
  confidence: Confidence;
  /**
   * Out-of-sample MAPE over windows that were fully observed AND predicted
   * from this product's own earlier windows. Null when no such window exists —
   * an honest "not measured" instead of a flattering number (audit D-3/D-4).
   */
  mape: number | null;
  /**
   * The wider figure: includes pooled predictions and windows whose target was
   * partly imputed. The UI labels it as an upper bound on skill, not accuracy.
   */
  mapePooled: number | null;
  /** Windows behind `mape`. */
  scoredWindows: number;
  /** Windows behind `mapePooled`. */
  pooledScoredWindows: number;
  backtestMonths: number;
  historyMonths: number;
  censoredMonths: number;
  /** censored months in the last 12 whose demand was estimated */
  imputedMonths: number;
  indexSamples: FestivalWindowSample[];
  /**
   * Phase 5: shrunk month-of-year season index ("01".."12"; types without
   * clean observations are 1). The target window's months drive the forecast.
   */
  seasonIndex: Record<string, number>;
  /**
   * Phase 5: whether season × festival were separated, or the v1 combined
   * index was used (audit D-3 insufficient-evidence fallback).
   */
  seasonModel: SeasonModel;
  /** Phase 5: where the festival uplift came from. */
  upliftEvidence: UpliftEvidence;
  /**
   * Phase 5: whether the applied growth was learned (damped Theil–Sen on
   * annual clean medians) or the manual growth_percent setting.
   */
  growthSource: "learned" | "manual";
  /** The growth percent actually applied (learned or manual). */
  growthPercentApplied: number;
  /**
   * Phase 5: the observed uplift variance on the separated path; null on the
   * combined path. Kept for the explanation, not the band itself.
   */
  spread: number | null;
  /**
   * The multiplier actually used for the P90 band: the widest of the 25%
   * floor, the backtest error, the uplift variance and the realised
   * out-of-sample error (audit D-5).
   */
  band: number;
  explanation: string[];
}

export type UpliftEvidence = "own" | "pooled" | "insufficient";

export type SeasonModel = "separated" | "combined";

/**
 * Pooled within-season festival uplift per festival kind (audit D-7), built
 * by `buildPooledFestivalRatios` from all products' past windows. Trusted
 * only when at least 2 products contribute.
 */
export type PooledFestivalRatios = Record<string, number>;

export interface ForecastInput {
  productId: string;
  productName: string;
  productCode?: string | null;
  history: SalesPoint[];
  festivals: Festival[];
  target: Festival;
  settings: ForecastSettings;
  currentStock: number;
  arrivingStock: number;
  costPrice: number | null;
  /**
   * Pooled month-type ratios across products (imputation.ts), used to
   * estimate censored months when the product's own evidence is thin.
   */
  pooledMonthRatios?: PooledMonthRatios;
  /**
   * Phase 5 (audit D-7): pooled within-season festival uplift per kind,
   * borrowed by products with fewer than 2 usable own windows.
   */
  pooledFestivalRatios?: PooledFestivalRatios;
}

export function monthKey(value: string): string {
  return String(value).slice(0, 7);
}

export function isCensored(point: SalesPoint): boolean {
  // A month the continuity validator filled in (data_quality = 'missing') is
  // censored exactly like a stockout: demand was not observed, so it must
  // never be read as low demand.
  return point.stockout || point.stockOnHand === 0 || point.dataQuality === "missing";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((t, v) => t + v, 0) / values.length;
}

/** Sample variance (n − 1 denominator); 0 with fewer than 2 values. */
function sampleVariance(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  return (
    values.reduce((t, v) => t + (v - avg) * (v - avg), 0) / (values.length - 1)
  );
}

/** Linear-interpolated quantile of a list; 0 for an empty list. */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** MAPE over a set of scored windows; null when nothing is scoreable. */
function mapeOf(samples: FestivalWindowSample[]): number | null {
  const usable = samples.filter(
    (s) => s.actual !== null && s.actual > 0 && s.predicted !== null,
  );
  if (usable.length === 0) return null;
  return (
    (usable.reduce((t, s) => t + Math.abs(s.actual! - s.predicted!) / s.actual!, 0) /
      usable.length) *
    100
  );
}

/** Number of calendar months a date range touches, inclusive. */
export function monthsInWindow(start: string, end: string): number {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  return (
    (e.getUTCFullYear() - s.getUTCFullYear()) * 12 +
    (e.getUTCMonth() - s.getUTCMonth()) +
    1
  );
}

/**
 * Median monthly demand of the last 12 points. Censored months contribute
 * their imputed demand (estimated from clean months at or before their own
 * month — no lookahead); only censored months with no evidence at all are
 * skipped.
 */
export function baseDemand(history: SalesPoint[], options?: { pooledMonthRatios?: PooledMonthRatios }): number {
  const points = imputeDemandSeries(history, options);
  const usable = points
    .slice(-12)
    .filter((p): p is DemandPoint & { demand: number } => p.demand !== null)
    .map((p) => p.demand);
  return median(usable);
}

/**
 * Build one sample per past festival of the target kind, in date order.
 * Each sample records the window's total demand (observed + imputed, when
 * every window month has a demand value), the ratio used for the festival
 * uplift, and what the model would have predicted. Window-month imputations
 * and the per-sample season index use only months before the window starts,
 * matching the no-lookahead base.
 *
 * Phase 5: the ratio is measured WITHIN season when every usable window
 * month's type has at least 2 clean season observations (audit D-3);
 * otherwise the sample falls back to the v1 combined index (window demand /
 * (base × usable months)) and is flagged `separated: false`. The index used
 * for `predicted` is the mean of the product's own previous ratios, or the
 * pooled festival-kind ratio for the first window (audit D-7, `pooled: true`).
 */
function buildSamples(
  history: SalesPoint[],
  festivals: Festival[],
  kind: FestivalKind,
  windowDays: number,
  beforeDate: string,
  pooledMonthRatios?: PooledMonthRatios,
  pooledFestivalRatios?: PooledFestivalRatios,
  windows?: FestivalWindowRange[],
): FestivalWindowSample[] {
  const festivalWindowRanges = windows ?? festivalWindows(festivals, windowDays);
  const past = festivals
    .filter((f) => f.kind === kind && f.date < beforeDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  const samples: FestivalWindowSample[] = [];
  for (const festival of past) {
    const windowStart = addDays(festival.date, -windowDays);
    const startMonth = monthKey(windowStart);
    const endMonth = monthKey(festival.date);
    const windowMonthsCount = monthsInWindow(windowStart, festival.date);

    // A festival that predates the data has nothing to score and nothing to
    // teach; listing it only adds a "no data" row to the Why panel.
    if (!history.some((p) => p.month >= startMonth && p.month <= endMonth)) continue;

    const prior = history.filter((p) => p.month < startMonth);
    const base = baseDemand(prior, { pooledMonthRatios });
    const cutoff = previousMonthKey(startMonth);

    // Season index from evidence strictly before the window, with festival
    // months and censored months excluded (no-lookahead).
    const season = buildSeasonIndex(history, {
      windows: festivalWindowRanges,
      cutoff,
    });

    // Impute window months from evidence strictly before the window: the
    // cutoff is the month before the window starts, so the window's own
    // clean months never leak into the estimates of its censored months.
    const windowPoints = imputeDemandSeries(history, {
      cutoff,
      pooledMonthRatios,
    }).filter((p) => p.month >= startMonth && p.month <= endMonth);

    const usable = windowPoints.filter((p) => p.demand !== null);
    const censored = windowPoints.filter((p) => p.monthClass === "censored").length;
    const imputed = windowPoints.filter(
      (p) => p.monthClass === "censored" && p.imputedQty !== null,
    ).length;

    const usableTypes = [...new Set(usable.map((p) => monthType(p.month)))];
    const separated =
      base > 0 &&
      usable.length > 0 &&
      usableTypes.every((t) => (season.counts[t] ?? 0) >= MIN_SEASON_OBS);
    const expected = separated
      ? base * usable.reduce((t, p) => t + seasonValue(season, p.month), 0)
      : base * usable.length;

    const windowDemand = usable.reduce((t, p) => t + (p.demand ?? 0), 0);
    const ratio = expected > 0 && usable.length > 0 ? windowDemand / expected : null;

    // The uplift available before this festival (no lookahead): the mean of
    // the product's own previous ratios, or the pooled festival-kind ratio
    // when no own window has produced one yet (audit D-7).
    const previousRatios = samples
      .map((s) => s.ratio)
      .filter((r): r is number => r !== null);
    let indexBefore: number | null = null;
    let pooledUsed = false;
    if (previousRatios.length > 0) {
      indexBefore = clamp(mean(previousRatios), 0.5, 3);
    } else if (
      pooledFestivalRatios &&
      pooledFestivalRatios[kind] !== undefined
    ) {
      indexBefore = clamp(pooledFestivalRatios[kind], 0.5, 3);
      pooledUsed = true;
    }

    const predictedValue =
      expected > 0 && indexBefore !== null ? expected * indexBefore : null;

    samples.push({
      festival: festival.name,
      date: festival.date,
      windowStart,
      windowMonths: windowMonthsCount,
      monthsUsed: usable.length,
      censoredMonths: censored,
      imputedMonths: imputed,
      ratio,
      actual:
        usable.length === windowPoints.length && windowPoints.length > 0
          ? windowDemand
          : null,
      observed: censored === 0 && windowPoints.length > 0,
      predicted: predictedValue,
      separated,
      pooled: pooledUsed && predictedValue !== null,
    });
  }
  return samples;
}

export function computeForecast(input: ForecastInput): ForecastResult {
  const { productId, productName, history, festivals, target, settings } = input;
  const sorted = [...history].sort((a, b) => a.month.localeCompare(b.month));
  const pooled = input.pooledMonthRatios;
  const base = baseDemand(sorted, { pooledMonthRatios: pooled });

  const points = imputeDemandSeries(sorted, { pooledMonthRatios: pooled });
  const last12 = points.slice(-12);
  const usableLast12 = last12.filter((p) => p.demand !== null);
  const historyMonths = usableLast12.length;
  const censoredMonths = last12.filter((p) => p.monthClass === "censored").length;
  const imputedMonths = last12.filter(
    (p) => p.monthClass === "censored" && p.imputedQty !== null,
  ).length;
  const censoredAll = points.filter((p) => p.monthClass === "censored").length;
  const likelyPartialAll = points.filter((p) => p.monthClass === "likely-partial").length;

  const windows = festivalWindows(festivals, settings.festivalWindowDays);
  const samples = buildSamples(
    sorted,
    festivals,
    target.kind,
    settings.festivalWindowDays,
    target.date,
    pooled,
    input.pooledFestivalRatios,
    windows,
  );
  const ownRatios = samples
    .map((s) => s.ratio)
    .filter((r): r is number => r !== null);

  const targetWindowStart = addDays(target.date, -settings.festivalWindowDays);
  const targetWindowMonths = monthsInWindow(targetWindowStart, target.date);

  // Phase 5 (audit D-3/D-7): separate season from festival when the evidence
  // supports it — at least 2 clean months per window month type AND at least
  // 2 own usable windows or a pooled festival-kind ratio. Otherwise fall
  // back to the v1 combined index and say so.
  const targetSeason = buildSeasonIndex(sorted, { windows });
  const targetKeys = windowMonthKeys(targetWindowStart, target.date);
  const seasonOk = targetKeys.every(
    (k) => (targetSeason.counts[monthType(k)] ?? 0) >= MIN_SEASON_OBS,
  );
  const pooledUplift = input.pooledFestivalRatios?.[target.kind];
  const separated =
    base > 0 && seasonOk && (ownRatios.length >= 2 || pooledUplift !== undefined);

  let festivalIndex: number;
  let upliftEvidence: UpliftEvidence;
  let expected: number;
  let spread: number | null;
  if (separated) {
    // Season-expected demand: base × Σ season index over the window's
    // calendar months (each month type weighted by its shrunk index).
    expected = base * targetKeys.reduce((t, k) => t + seasonValue(targetSeason, k), 0);
    if (ownRatios.length >= 2) {
      const n = ownRatios.length;
      const avg = mean(ownRatios);
      festivalIndex = clamp(1 + (avg - 1) * (n / (n + 1)), 0.5, 3);
      upliftEvidence = "own";
      // P90 spread: observed variance of the raw window uplifts, floored at
      // 25% so thin evidence never promises a razor-thin range (§4 step 4).
      spread = Math.max(0.25, sampleVariance(ownRatios));
    } else {
      festivalIndex = clamp(pooledUplift ?? 1, 0.5, 3);
      upliftEvidence = "pooled";
      spread = 0.25;
    }
  } else {
    // v1 combined path: the uplift already carries season + festival, so the
    // window total is base × index × calendar months.
    expected = base * targetWindowMonths;
    festivalIndex = ownRatios.length ? clamp(mean(ownRatios), 0.5, 3) : 1;
    upliftEvidence = ownRatios.length > 0 ? "own" : "insufficient";
    spread = null;
  }

  // Trend (§4 step 3): on the separated path the learned damped Theil–Sen
  // slope wins when it has 2+ clean years; the manual growth_percent setting
  // applies only for thinner evidence. The combined path keeps v1 behavior
  // (manual setting always).
  const trend = separated ? dampedTrend(sorted, { windows }) : null;
  const growthSource: "learned" | "manual" =
    trend !== null && trend.slopePerYear !== null ? "learned" : "manual";
  const growthPercentApplied =
    growthSource === "learned" ? trend!.percentPerYear : settings.growthPercent;
  const growth = 1 + growthPercentApplied / 100;

  const forecast = Math.round(expected * festivalIndex * growth);
  const safetyStock = (base * settings.safetyStockDays) / 30;
  const orderQty = Math.max(
    0,
    Math.ceil(forecast + safetyStock - input.currentStock - input.arrivingStock),
  );
  const investment =
    input.costPrice !== null ? Math.round(orderQty * input.costPrice) : null;

  // Backtest. `scoreable` is everything that can be compared at all; `scored`
  // is the honest subset — fully observed windows predicted from the product's
  // own earlier windows, with no pooled ratio and no imputed target. Scoring a
  // model against its own imputation, or with a pooled ratio that already saw
  // the window it is scoring, flatters it: measured at 10.3% reported against
  // 32.0% realised on the same window before this split (audit D-3/D-4).
  const scoreable = samples.filter(
    (s) => s.actual !== null && s.actual > 0 && s.predicted !== null,
  );
  const scored = scoreable.filter((s) => s.observed && !s.pooled);
  const mape = mapeOf(scored);
  const mapePooled = mapeOf(scoreable);

  // High confidence needs at least two scored festival windows: one window is
  // not enough evidence that the index generalizes.
  const evidence = mape ?? mapePooled;
  let confidence: Confidence = "Low";
  if (historyMonths >= 9 && scored.length >= 2 && mape !== null && mape <= 20) {
    confidence = "High";
  } else if (
    historyMonths >= 6 &&
    (evidence === null ? historyMonths >= 12 : evidence <= 35)
  ) {
    // Pooled-only evidence can justify Medium but never High: the pooled ratio
    // saw the window it is being scored on, so it is not independent evidence.
    confidence = "Medium";
  }

  // The band is a range, not an accuracy claim, so it may use the pooled
  // estimate when the measured one is unavailable — otherwise nulling the
  // headline MAPE would silently shrink the range.
  const bandError = mape ?? mapePooled;
  const uncertainty = bandError === null ? 0.25 : Math.max(0.1, Math.min(1, bandError / 100));
  // P90 (§4 step 4): the zero-stockout quantity. The band is now the widest of
  // four signals on BOTH paths — the 25% floor, the backtest error, the
  // observed uplift variance and the 90th percentile of realised
  // out-of-sample error. Before this, the separated path took the variance of
  // one or two ratios (0 with a single window) and the combined path took the
  // MAPE, so the band covered the truth only 63-79% of the time against a 90%
  // nominal target (audit D-5). With one window the quantile collapses to that
  // one error, so coverage improves but cannot reach a true 90% — that needs
  // more festival windows.
  const errorSpread = quantile(
    scoreable.map((s) => Math.abs(s.predicted! - s.actual!) / Math.max(s.actual!, 1)),
    0.9,
  );
  const band = Math.max(spread ?? 0, uncertainty, errorSpread, 0.25);
  const low = Math.max(0, Math.round(forecast * (1 - Math.min(band, 0.9))));
  const high = Math.round(forecast * (1 + band));

  const explanation: string[] = [];
  if (base <= 0) {
    explanation.push("No usable sales history, so the forecast is zero.");
  } else {
    explanation.push(
      `Base demand ${base.toFixed(1)} units/month — median of ${historyMonths} usable month(s) in the last 12.`,
    );
  }
  // The censoring report is a data-quality statement: it appears even when
  // the base is zero, because that is exactly when the owner needs it.
  if (censoredMonths > 0) {
    const estimates = last12
      .filter((p) => p.monthClass === "censored" && p.imputedQty !== null)
      .map((p) => `${p.month}: ${Math.round(p.imputedQty!)}`);
    const estimatedText =
      estimates.length > 0
        ? `demand estimated at ${estimates.slice(0, 3).join(", ")}${estimates.length > 3 ? "…" : ""}`
        : "no similar-month evidence, so they were excluded from the base";
    explanation.push(
      `${censoredMonths} of the last 12 months were censored (stockout or zero stock) — ${estimatedText}. Observed sales are never overwritten.`,
    );
  }
  if (censoredAll > 0) {
    const share = Math.round((censoredAll / points.length) * 100);
    explanation.push(
      `Censoring report: ${censoredAll} of ${points.length} months censored (${share}%)${
        likelyPartialAll > 0 ? `, ${likelyPartialAll} more likely partial` : ""
      }.`,
    );
  }
  if (base > 0) {
    if (separated) {
      const seasonParts = targetKeys.map((k) => {
        const t = monthType(k);
        return `${t}: ${targetSeason.index[t].toFixed(2)}× (n=${targetSeason.counts[t]})`;
      });
      explanation.push(
        `Season profile (shrunk month-of-year index): ${seasonParts.join(", ")} — season-expected demand for this window is ${Math.round(expected)} units.`,
      );
      explanation.push(
        upliftEvidence === "own"
          ? `${target.name} uplift ${festivalIndex.toFixed(2)}× — shrunk mean of ${ownRatios.length} own past window(s) measured within-season (raw ratios ${ownRatios.map((r) => r.toFixed(2)).join(", ")}).`
          : `${target.name} uplift ${festivalIndex.toFixed(2)}× — pooled from other products' past ${target.name} windows (own usable windows: ${ownRatios.length}).`,
      );
      explanation.push(
        growthSource === "learned"
          ? `Trend ${growthPercentApplied >= 0 ? "+" : ""}${growthPercentApplied.toFixed(1)}%/yr learned from ${trend!.years} years of clean history (Theil–Sen, damped ×0.8, clamped −30% to +50%).`
          : `Trend: manual setting ${growthPercentApplied}% applied (learned trend needs 2+ years of clean history; found ${trend?.years ?? 0}).`,
      );
      explanation.push(
        `P50 forecast ${forecast} = season-expected ${Math.round(expected)} × uplift ${festivalIndex.toFixed(2)} × growth ${growth.toFixed(2)}, for the ${settings.festivalWindowDays}-day window before ${target.date}.`,
      );
      explanation.push(
        `P90 ${high} = P50 × (1 + ${band.toFixed(2)}) — the zero-stockout quantity. Band = widest of the 25% floor, backtest error ${(uncertainty * 100).toFixed(0)}%, uplift variance ${sampleVariance(ownRatios).toFixed(2)} and realised error ${(errorSpread * 100).toFixed(0)}%.`,
      );
    } else {
      explanation.push(
        `Season and festival effects could not be separated from this history (needs ≥ ${MIN_SEASON_OBS} clean months per window month type and ≥ 2 own festival windows, or pooled evidence) — using the combined festival index (v1 model).`,
      );
      explanation.push(
        ownRatios.length > 0
          ? `${target.name} combined index ${festivalIndex.toFixed(2)}× — average of ${ownRatios.length} past festival window(s).`
          : `No past ${target.name} window with usable data; using a neutral 1.00× index.`,
      );
      explanation.push(
        `P50 forecast ${forecast} units for the ${settings.festivalWindowDays}-day window before ${target.date} (${targetWindowMonths} calendar months).`,
      );
      explanation.push(
        `Growth: manual setting ${growthPercentApplied}% applied.`,
      );
      explanation.push(
        `Range ${low}–${high} = P50 × (1 ± ${(band * 100).toFixed(0)}%) — the widest of the backtest error and the realised out-of-sample error.`,
      );
    }
    explanation.push(
      `Safety stock ${Math.round(safetyStock)} = ${settings.safetyStockDays} days of base demand.`,
    );
    explanation.push(
      `Order ${orderQty} = forecast + safety stock − current stock (${input.currentStock}) − arriving (${input.arrivingStock}).`,
    );
    explanation.push(
      mape !== null
        ? `Backtest MAPE ${mape.toFixed(1)}% over ${scored.length} fully observed festival window(s), predicted without pooled evidence — an out-of-sample number.`
        : mapePooled !== null
          ? `Backtest MAPE ≈ ${mapePooled.toFixed(1)}% over ${scoreable.length} window(s), but each one borrowed pooled evidence or an imputed target, so treat it as an upper bound on skill rather than a measured accuracy.`
          : "No complete festival window to backtest; confidence is based on history length.",
    );
    if (confidence === "Medium" && mape === null) {
      explanation.push(
        "High confidence needs two festival windows predicted from this product's own earlier windows; this history has fewer, so the ceiling is Medium by design.",
      );
    }
    if (input.currentStock + input.arrivingStock === 0) {
      explanation.push(
        "No stock or arriving data — the order quantity assumes zero on hand.",
      );
    }
  }

  return {
    productId,
    productName,
    productCode: input.productCode ?? null,
    baseDemand: base,
    festivalIndex,
    forecast,
    low,
    high,
    safetyStock,
    currentStock: input.currentStock,
    arrivingStock: input.arrivingStock,
    orderQty,
    investment,
    confidence,
    mape,
    mapePooled,
    scoredWindows: scored.length,
    pooledScoredWindows: scoreable.length,
    backtestMonths: scored.length,
    historyMonths,
    censoredMonths,
    imputedMonths,
    indexSamples: samples,
    seasonIndex: targetSeason.index,
    seasonModel: separated ? "separated" : "combined",
    upliftEvidence,
    growthSource,
    growthPercentApplied,
    spread,
    band,
    explanation,
  };
}

/**
 * Pooled within-season festival uplift per kind (audit D-7): every usable
 * past window ratio from every product goes into one median per festival
 * kind. Trusted only when at least 2 products contribute (mirroring the
 * pooled month-type ratios), so one odd product cannot set the multiplier.
 *
 * Computed at read time from all histories; today is after every history
 * month, so there is no lookahead for the live forecast.
 */
export function buildPooledFestivalRatios(
  histories: SalesPoint[][],
  festivals: Festival[],
  windowDays: number,
): PooledFestivalRatios {
  const windows = festivalWindows(festivals, windowDays);
  const kinds = [...new Set(festivals.map((f) => f.kind))];
  const pooled: PooledFestivalRatios = {};
  for (const kind of kinds) {
    const ratios: number[] = [];
    let contributors = 0;
    for (const history of histories) {
      const samples = buildSamples(
        history,
        festivals,
        kind,
        windowDays,
        "9999-12-31",
        undefined,
        undefined,
        windows,
      );
      const own = samples
        .map((s) => s.ratio)
        .filter((r): r is number => r !== null);
      if (own.length > 0) {
        contributors += 1;
        ratios.push(...own);
      }
    }
    if (contributors >= 2) {
      pooled[kind] = median(ratios);
    }
  }
  return pooled;
}
