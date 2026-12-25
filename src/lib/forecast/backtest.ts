/**
 * Backtest report (Phase 7, roadmap audit D-6 adapted to festivals).
 * Pure functions, no database, no AI.
 *
 * Leave-one-festival-out: for every PAST window of the selected festival
 * kind, each model predicts that window's total demand using only the
 * months strictly before the window starts. Three models are scored:
 *
 *   1. engine       — the live engine (computeForecast) run against the
 *                     truncated history, with pooled festival ratios
 *                     rebuilt from the truncated histories of ALL products
 *                     so a window is never informed by a later window.
 *   2. seasonal     — "last year's copy": the actual demand of the previous
 *      naive          occurrence's window of the same festival kind.
 *   3. moving avg   — the mean of the last 3 usable months before the
 *                     window × the number of calendar months it spans.
 *
 * Metrics (roadmap): MAE, WAPE and MAPE, every percentage using the
 * max(actual, 1) floor so a zero window cannot divide by zero. The skill
 * question is answered per product by MAE, and the report LISTS every
 * product where the naive baseline beats the engine — the UI says so in
 * plain words (guardrail 7: limitations are stated, not hidden).
 *
 * Censored months contribute their IMPUTED demand (Phase 4 rules), never
 * silence and never their observed near-zero sales. A window is scored
 * only when every calendar month it touches has a demand value.
 */
import type { Festival, FestivalKind } from "../festivals";
import {
  buildPooledFestivalRatios,
  computeForecast,
  monthKey,
  type ForecastSettings,
  type SalesPoint,
} from "./engine";
import {
  imputeDemandSeries,
  previousMonthKey,
  type PooledMonthRatios,
} from "./imputation";
import { addDays } from "../dates";

export type BacktestModel = "engine" | "seasonal_naive" | "moving_average";

export const MODEL_LABELS: Record<BacktestModel, string> = {
  engine: "Engine (v2 season × festival)",
  seasonal_naive: "Seasonal naive — last year's window",
  moving_average: "3-month moving average",
};

/** One absolute error observation: predicted − actual for one window. */
interface ErrorPoint {
  err: number;
  actual: number;
}

export interface ModelScore {
  /** Scored windows behind these numbers. */
  windows: number;
  /** Mean absolute error, in units. */
  mae: number;
  /** Σ|err| / Σactual × 100; null when every actual is 0. */
  wape: number | null;
  /** Mean |err| / max(actual, 1) × 100 — the max(actual, 1) floor. */
  mape: number;
}

/**
 * MAE / WAPE / MAPE over a list of error observations. Returns null when
 * nothing was scored — an honest "no evidence" instead of zeros.
 */
export function scoreErrors(errors: ErrorPoint[]): ModelScore | null {
  if (errors.length === 0) return null;
  const n = errors.length;
  const absSum = errors.reduce((t, e) => t + Math.abs(e.err), 0);
  const actualSum = errors.reduce((t, e) => t + e.actual, 0);
  return {
    windows: n,
    mae: absSum / n,
    wape: actualSum > 0 ? (absSum / actualSum) * 100 : null,
    mape:
      (errors.reduce((t, e) => t + Math.abs(e.err) / Math.max(e.actual, 1), 0) /
        n) *
      100,
  };
}

export interface ProductSkill {
  productId: string;
  productName: string;
  /** Per-model score; null when that model could not predict any window. */
  scores: Record<BacktestModel, ModelScore | null>;
  /** Lowest-MAE model (ties prefer the engine, then naive, then average). */
  winner: BacktestModel | null;
  /** True when the naive baseline scored AND strictly beat the engine on MAE. */
  naiveWins: boolean;
}

export interface BacktestReport {
  kind: FestivalKind;
  overall: Record<BacktestModel, ModelScore | null>;
  perProduct: ProductSkill[];
  /** Products where last year's copy beat the engine — the UI names them. */
  naiveWinners: { productId: string; productName: string }[];
  /** Distinct windows where the engine produced at least one prediction. */
  windowsScored: number;
  /** Engine predictions that borrowed the pooled festival-kind uplift. */
  pooledWindows: number;
  /** Deepest own-window evidence any product has (typically ≤ 2). */
  maxWindowsPerProduct: number;
  productsScored: number;
}

export interface BacktestProductInput {
  productId: string;
  productName: string;
  productCode?: string | null;
  history: SalesPoint[];
}

export interface BacktestInput {
  products: BacktestProductInput[];
  festivals: Festival[];
  targetKind: FestivalKind;
  windowDays: number;
  /** The engine settings that affect the P50 (safety days are order-only). */
  settings: Pick<ForecastSettings, "festivalWindowDays" | "growthPercent">;
  /** Today — only windows ending before this date are scored. */
  cutoffDate: string;
  /** Pooled month-type ratios from the full histories (same as the live screen). */
  pooledMonthRatios?: PooledMonthRatios;
}

const MODEL_ORDER: BacktestModel[] = ["engine", "seasonal_naive", "moving_average"];

/** Complete, imputed demand of one festival window; null when incomplete. */
function windowDemand(
  history: SalesPoint[],
  festivalDate: string,
  windowDays: number,
  pooledMonthRatios: PooledMonthRatios | undefined,
): { actual: number | null; months: number } {
  const windowStart = addDays(festivalDate, -windowDays);
  const startMonth = monthKey(windowStart);
  const endMonth = monthKey(festivalDate);
  const cutoff = previousMonthKey(startMonth);
  const points = imputeDemandSeries(history, { cutoff, pooledMonthRatios }).filter(
    (p) => p.month >= startMonth && p.month <= endMonth,
  );
  if (points.length === 0) return { actual: null, months: 0 };
  const usable = points.filter((p) => p.demand !== null);
  // Complete only when every touched calendar month has a demand value
  // (observed or imputed) — the engine's own scoring convention.
  if (usable.length !== points.length) return { actual: null, months: points.length };
  return {
    actual: usable.reduce((t, p) => t + (p.demand ?? 0), 0),
    months: points.length,
  };
}

/** Mean of the last `count` usable months strictly before a window. */
function movingAverage(
  history: SalesPoint[],
  startMonth: string,
  count: number,
  pooledMonthRatios: PooledMonthRatios | undefined,
): number | null {
  const cutoff = previousMonthKey(startMonth);
  const usable = imputeDemandSeries(history, { cutoff, pooledMonthRatios })
    .filter((p) => p.month < startMonth && p.demand !== null)
    .map((p) => p.demand as number);
  if (usable.length < count) return null;
  const last = usable.slice(-count);
  return last.reduce((t, v) => t + v, 0) / count;
}

/** History truncated to the months strictly before a window starts. */
function historyBefore(history: SalesPoint[], startMonth: string): SalesPoint[] {
  return history.filter((p) => p.month < startMonth);
}

export function runBacktest(input: BacktestInput): BacktestReport {
  const { targetKind, windowDays, festivals, products } = input;
  const pooledMonth = input.pooledMonthRatios;

  const past = festivals
    .filter((f) => f.kind === targetKind && f.date < input.cutoffDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  const errors: Record<BacktestModel, Map<string, ErrorPoint[]>> = {
    engine: new Map(),
    seasonal_naive: new Map(),
    moving_average: new Map(),
  };
  for (const model of MODEL_ORDER) {
    for (const p of products) errors[model].set(p.productId, []);
  }

  let windowsScored = 0;
  let pooledWindows = 0;
  const ownWindows = new Map<string, number>();
  for (const p of products) ownWindows.set(p.productId, 0);

  // Pooled festival ratios per cutoff (all products, truncated histories):
  // rebuilt once per window so a prediction never sees a later window.
  const pooledByCutoff = new Map<string, ReturnType<typeof buildPooledFestivalRatios>>();

  for (let i = 0; i < past.length; i += 1) {
    const festival = past[i];
    const startMonth = monthKey(addDays(festival.date, -windowDays));

    // The engine path needs at least the window to be reachable; per-product
    // completeness is checked below (a window missing months for one product
    // is still scoreable for another).
    const pooled =
      pooledByCutoff.get(startMonth) ??
      buildPooledFestivalRatios(
        products.map((p) => historyBefore(p.history, startMonth)),
        festivals,
        windowDays,
      );
    pooledByCutoff.set(startMonth, pooled);

    let enginePredictedInWindow = false;

    for (const product of products) {
      const window = windowDemand(product.history, festival.date, windowDays, pooledMonth);
      if (window.actual === null) continue;
      ownWindows.set(product.productId, (ownWindows.get(product.productId) ?? 0) + 1);

      // --- engine (leave-this-festival-out) ---
      const truncated = historyBefore(product.history, startMonth);
      const result = computeForecast({
        productId: product.productId,
        productName: product.productName,
        productCode: product.productCode ?? null,
        history: truncated,
        festivals,
        target: festival,
        settings: {
          safetyStockDays: 0,
          festivalWindowDays: windowDays,
          growthPercent: input.settings.growthPercent,
        },
        currentStock: 0,
        arrivingStock: 0,
        costPrice: null,
        pooledMonthRatios: pooledMonth,
        pooledFestivalRatios: pooled,
      });
      errors.engine.get(product.productId)!.push({
        err: result.forecast - window.actual,
        actual: window.actual,
      });
      enginePredictedInWindow = true;
      if (result.upliftEvidence === "pooled") pooledWindows += 1;

      // --- seasonal naive: previous occurrence's window actual ---
      if (i > 0) {
        const prev = past[i - 1];
        const prevWindow = windowDemand(product.history, prev.date, windowDays, pooledMonth);
        if (prevWindow.actual !== null) {
          errors.seasonal_naive.get(product.productId)!.push({
            err: prevWindow.actual - window.actual,
            actual: window.actual,
          });
        }
      }

      // --- 3-month moving average × window months ---
      const ma = movingAverage(product.history, startMonth, 3, pooledMonth);
      if (ma !== null) {
        errors.moving_average.get(product.productId)!.push({
          err: ma * window.months - window.actual,
          actual: window.actual,
        });
      }
    }

    if (enginePredictedInWindow) windowsScored += 1;
  }

  const maxWindowsPerProduct = Math.max(0, ...ownWindows.values());

  const perProduct: ProductSkill[] = products.map((product) => {
    const scores: Record<BacktestModel, ModelScore | null> = {
      engine: scoreErrors(errors.engine.get(product.productId)!),
      seasonal_naive: scoreErrors(errors.seasonal_naive.get(product.productId)!),
      moving_average: scoreErrors(errors.moving_average.get(product.productId)!),
    };
    let winner: BacktestModel | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const model of MODEL_ORDER) {
      const s = scores[model];
      if (s && s.mae < best) {
        best = s.mae;
        winner = model;
      }
    }
    const naiveWins =
      scores.engine !== null &&
      scores.seasonal_naive !== null &&
      scores.seasonal_naive.mae < scores.engine.mae;
    return {
      productId: product.productId,
      productName: product.productName,
      scores,
      winner,
      naiveWins,
    };
  });

  const overall: Record<BacktestModel, ModelScore | null> = {
    engine: scoreErrors([...errors.engine.values()].flat()),
    seasonal_naive: scoreErrors([...errors.seasonal_naive.values()].flat()),
    moving_average: scoreErrors([...errors.moving_average.values()].flat()),
  };

  return {
    kind: targetKind,
    overall,
    perProduct,
    naiveWinners: perProduct
      .filter((p) => p.naiveWins)
      .map((p) => ({ productId: p.productId, productName: p.productName })),
    windowsScored,
    pooledWindows,
    maxWindowsPerProduct,
    productsScored: perProduct.filter((p) => p.scores.engine !== null).length,
  };
}
