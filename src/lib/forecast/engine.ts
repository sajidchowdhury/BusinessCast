/**
 * Demand Forecasting Engine — pure functions, no database, no AI.
 *
 * Model (every number is returned so the UI can show the arithmetic):
 *   base   = median monthly demand of the last 12 months, excluding censored
 *            months (stockout or zero stock on hand)
 *   index  = average, over past festivals of the same kind, of
 *              (demand in the pre-festival window) / (base x window months),
 *            using only non-censored months and clamped to 0.5-3
 *   forecast = base x index x (1 + growth %)
 *   safety  = base x safety stock days / 30
 *   order   = max(0, forecast + safety - current stock - arriving stock)
 *   range   = forecast x (1 +/- backtest MAPE), with a 10% floor
 *   confidence = High / Medium / Low from history length and backtest MAPE
 *
 * A stockout month is censored: its observed sales are NOT treated as demand.
 * It is excluded from the base and from the index numerator; the explanation
 * says how many months were excluded.
 */
import type { Festival, FestivalKind } from "@/lib/festivals";
import { addDays } from "../dates";

export interface SalesPoint {
  month: string; // YYYY-MM
  qty: number;
  stockout: boolean;
  stockOnHand: number | null;
  /** Stock movements and data quality (migration 0006); Phase 4 will use them. */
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
  monthsUsed: number;
  censoredMonths: number;
  /** demand / (base x non-censored months); null when it cannot be computed */
  ratio: number | null;
  /** actual window demand; null when a month in the window was censored */
  actual: number | null;
  /** what the model would have predicted for that window */
  predicted: number | null;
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
  mape: number | null;
  backtestMonths: number;
  historyMonths: number;
  censoredMonths: number;
  indexSamples: FestivalWindowSample[];
  explanation: string[];
}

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

/** Median monthly demand of the last 12 points, excluding censored months. */
export function baseDemand(history: SalesPoint[]): number {
  const usable = history
    .slice(-12)
    .filter((p) => !isCensored(p))
    .map((p) => p.qty);
  return median(usable);
}

/**
 * Build one sample per past festival of the target kind, in date order.
 * Each sample records the window's actual demand (when complete), the ratio
 * used for the festival index, and what the model would have predicted.
 */
function buildSamples(
  history: SalesPoint[],
  festivals: Festival[],
  kind: FestivalKind,
  windowDays: number,
  beforeDate: string,
): FestivalWindowSample[] {
  const past = festivals
    .filter((f) => f.kind === kind && f.date < beforeDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  const samples: FestivalWindowSample[] = [];
  for (const festival of past) {
    const windowStart = addDays(festival.date, -windowDays);
    const startMonth = monthKey(windowStart);
    const endMonth = monthKey(festival.date);
    const windowMonthsCount = monthsInWindow(windowStart, festival.date);
    const windowMonths = history.filter(
      (p) => p.month >= startMonth && p.month <= endMonth,
    );
    const usable = windowMonths.filter((p) => !isCensored(p));
    const censored = windowMonths.length - usable.length;
    const prior = history.filter((p) => p.month < startMonth);
    const base = baseDemand(prior);

    const ratio =
      base > 0 && usable.length > 0
        ? usable.reduce((t, p) => t + p.qty, 0) / (base * usable.length)
        : null;

    // The index available before this festival (no lookahead). The first
    // festival has nothing to learn from, so it is not scored in the backtest.
    const previousRatios = samples
      .map((s) => s.ratio)
      .filter((r): r is number => r !== null);
    const index = previousRatios.length
      ? clamp(previousRatios.reduce((t, r) => t + r, 0) / previousRatios.length, 0.5, 3)
      : 1;

    samples.push({
      festival: festival.name,
      date: festival.date,
      windowStart,
      windowMonths: windowMonthsCount,
      monthsUsed: usable.length,
      censoredMonths: censored,
      ratio,
      actual: censored === 0 ? windowMonths.reduce((t, p) => t + p.qty, 0) : null,
      predicted:
        base > 0 && previousRatios.length > 0
          ? base * index * windowMonthsCount
          : null,
    });
  }
  return samples;
}

export function computeForecast(input: ForecastInput): ForecastResult {
  const { productId, productName, history, festivals, target, settings } = input;
  const sorted = [...history].sort((a, b) => a.month.localeCompare(b.month));
  const base = baseDemand(sorted);
  const last12 = sorted.slice(-12);
  const historyMonths = last12.filter((p) => !isCensored(p)).length;
  const censoredMonths = last12.length - historyMonths;

  const samples = buildSamples(
    sorted,
    festivals,
    target.kind,
    settings.festivalWindowDays,
    target.date,
  );
  const ratios = samples
    .map((s) => s.ratio)
    .filter((r): r is number => r !== null);
  const festivalIndex = ratios.length
    ? clamp(ratios.reduce((t, r) => t + r, 0) / ratios.length, 0.5, 3)
    : 1;

  const targetWindowStart = addDays(target.date, -settings.festivalWindowDays);
  const targetWindowMonths = monthsInWindow(targetWindowStart, target.date);
  const growth = 1 + settings.growthPercent / 100;
  // The index is an average monthly uplift, so the window total is
  // base x index x calendar months in the window.
  const forecast = Math.round(
    base * festivalIndex * targetWindowMonths * growth,
  );
  const safetyStock = (base * settings.safetyStockDays) / 30;
  const orderQty = Math.max(
    0,
    Math.ceil(forecast + safetyStock - input.currentStock - input.arrivingStock),
  );
  const investment =
    input.costPrice !== null ? Math.round(orderQty * input.costPrice) : null;

  // Backtest: compare predicted vs actual only for windows with complete data.
  const scored = samples.filter(
    (s) => s.actual !== null && s.actual > 0 && s.predicted !== null,
  );
  const mape =
    scored.length > 0
      ? (scored.reduce((t, s) => t + Math.abs(s.actual! - s.predicted!) / s.actual!, 0) /
          scored.length) *
        100
      : null;

  // High confidence needs at least two scored festival windows: one window is
  // not enough evidence that the index generalizes.
  let confidence: Confidence = "Low";
  if (historyMonths >= 9 && scored.length >= 2 && mape !== null && mape <= 20) {
    confidence = "High";
  } else if (
    historyMonths >= 6 &&
    (mape === null ? historyMonths >= 12 : mape <= 35)
  ) {
    confidence = "Medium";
  }

  const uncertainty = mape === null ? 0.25 : Math.max(0.1, Math.min(1, mape / 100));
  const low = Math.max(0, Math.round(forecast * (1 - uncertainty)));
  const high = Math.round(forecast * (1 + uncertainty));

  const explanation: string[] = [];
  if (base <= 0) {
    explanation.push("No usable sales history, so the forecast is zero.");
  } else {
    explanation.push(
      `Base demand ${base.toFixed(1)} units/month — median of ${historyMonths} non-censored month(s) in the last 12.`,
    );
    if (censoredMonths > 0) {
      explanation.push(
        `${censoredMonths} of the last 12 months were censored (stockout or zero stock) and excluded from the base.`,
      );
    }
    explanation.push(
      ratios.length > 0
        ? `${target.name} index ${festivalIndex.toFixed(2)}× — average of ${ratios.length} past festival window(s).`
        : `No past ${target.name} window with usable data; using a neutral 1.00× index.`,
    );
    explanation.push(
      `Forecast ${forecast} units for the ${settings.festivalWindowDays}-day window before ${target.date} (${targetWindowMonths} calendar months).`,
    );
    explanation.push(
      `Safety stock ${Math.round(safetyStock)} = ${settings.safetyStockDays} days of base demand.`,
    );
    explanation.push(
      `Order ${orderQty} = forecast + safety stock − current stock (${input.currentStock}) − arriving (${input.arrivingStock}).`,
    );
    explanation.push(
      mape === null
        ? "No complete festival window to backtest; confidence is based on history length."
        : `Backtest MAPE ${mape.toFixed(1)}% over ${scored.length} festival window(s).`,
    );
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
    backtestMonths: scored.length,
    historyMonths,
    censoredMonths,
    indexSamples: samples,
    explanation,
  };
}
