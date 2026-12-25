/**
 * In-transit stock and lead-time learning from China purchase orders.
 * Pure functions, no database, no AI.
 *
 * The strict rule (roadmap input 5, audit D-7): a purchase order is NEVER
 * demand. The demand forecast only ever reads sales_rows. POs feed exactly
 * two things:
 *
 *   1. In-transit stock — arrivingBefore(pos, date): open orders (status
 *      ordered/shipped) whose ETA is on or before `date`, summed per product.
 *      This — never order_rows.projected — feeds the recommendation
 *      arithmetic (engine: order = forecast + safety − current − arriving).
 *      Received POs are NOT counted here: those units are already on the
 *      shelf and inside the current-stock count. Cancelled never arrive.
 *
 *   2. Lead-time learning — leadTimeReport(pos, settings): for completed POs
 *      (order date + received date), actual days per mode vs the Settings
 *      days. Learning only REPORTS ("your last 5 sea orders averaged 38
 *      days, setting: 35"); it never overwrites user settings.
 */
import { daysBetween } from "../dates";
import type { PurchaseMode, PurchaseStatus } from "@/lib/import/purchase-parser";

export interface PurchaseOrderLite {
  productId: string;
  ref: string | null;
  qty: number;
  mode: PurchaseMode | null;
  orderDate: string | null;
  shipDate: string | null;
  etaDate: string | null;
  receivedDate: string | null;
  status: PurchaseStatus;
}

/** An open order: placed or on the water, not yet received or cancelled. */
export function isOpenOrder(po: PurchaseOrderLite): boolean {
  return po.status === "ordered" || po.status === "shipped";
}

/**
 * Units per product expected to have arrived by `beforeDate` (inclusive):
 * open POs whose ETA is on or before that date. A late PO (ETA in the past,
 * still open) still counts — it is overdue, not cancelled.
 */
export function arrivingBefore(
  pos: PurchaseOrderLite[],
  beforeDate: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const po of pos) {
    if (!isOpenOrder(po)) continue;
    if (!po.etaDate || po.etaDate > beforeDate) continue;
    out.set(po.productId, (out.get(po.productId) ?? 0) + po.qty);
  }
  return out;
}

/**
 * Units per product on open POs with NO ETA yet. Ordered, so real, but
 * undated — arrivingBefore cannot place them, so the UI reports them
 * separately instead of silently ignoring them.
 */
export function openWithoutEta(pos: PurchaseOrderLite[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const po of pos) {
    if (!isOpenOrder(po)) continue;
    if (po.etaDate) continue;
    out.set(po.productId, (out.get(po.productId) ?? 0) + po.qty);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lead-time learning (report-only)
// ---------------------------------------------------------------------------

/** How many of the most recent completed orders the report averages. */
export const LEAD_TIME_SAMPLES = 5;

export interface LeadTimeOrder {
  ref: string | null;
  orderDate: string;
  receivedDate: string;
  /** received − order, whole days. */
  days: number;
}

export interface LeadTimeModeReport {
  mode: PurchaseMode;
  /** The user's assumed days (Settings); the report never changes it. */
  settingDays: number;
  /** Completed orders used for the average (the newest ones). */
  samples: LeadTimeOrder[];
  /** Mean of the samples' days; null when nothing completed yet. */
  avgDays: number | null;
  /** Completed orders ignored because received < ordered (data error). */
  skippedInvalid: number;
}

export interface LeadTimeReport {
  sea: LeadTimeModeReport;
  air: LeadTimeModeReport;
}

export function leadTimeReport(
  pos: PurchaseOrderLite[],
  settings: { seaShippingDays: number; airShippingDays: number },
): LeadTimeReport {
  return {
    sea: modeReport(pos, "sea", settings.seaShippingDays),
    air: modeReport(pos, "air", settings.airShippingDays),
  };
}

function modeReport(
  pos: PurchaseOrderLite[],
  mode: PurchaseMode,
  settingDays: number,
): LeadTimeModeReport {
  const completed: LeadTimeOrder[] = [];
  let skippedInvalid = 0;

  for (const po of pos) {
    if (po.mode !== mode) continue;
    // A received date is what completes the lead time; status must agree.
    if (po.status !== "received" || !po.receivedDate || !po.orderDate) continue;
    const days = daysBetween(po.orderDate, po.receivedDate);
    if (days < 0) {
      // Received before it was ordered — a data entry error, never averaged.
      skippedInvalid += 1;
      continue;
    }
    completed.push({
      ref: po.ref,
      orderDate: po.orderDate,
      receivedDate: po.receivedDate,
      days,
    });
  }

  // Newest first, then the report keeps only the most recent few.
  completed.sort(
    (a, b) =>
      b.receivedDate.localeCompare(a.receivedDate) ||
      b.orderDate.localeCompare(a.orderDate),
  );
  const samples = completed.slice(0, LEAD_TIME_SAMPLES);
  const avgDays =
    samples.length > 0
      ? samples.reduce((t, s) => t + s.days, 0) / samples.length
      : null;

  return { mode, settingDays, samples, avgDays, skippedInvalid };
}
