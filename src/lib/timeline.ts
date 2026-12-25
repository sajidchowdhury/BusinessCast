/**
 * Procurement timeline: work backwards from a festival to the order-by
 * date, once per transport mode.
 *
 * Phase 6: the plan is DUAL-MODE — a sea chain and an air chain per
 * festival — and it applies the China shutdown calendar (calendar_events,
 * migration 0007). Any Chinese closure (Chinese New Year, Golden Weeks)
 * whose window overlaps a chain's PRODUCTION window shifts that chain's
 * order-by date earlier and raises a warning: the tool refuses to pretend
 * Chinese factories work through Chinese New Year.
 *
 * Math (roadmap §4 step 6):
 *     need_by         = festival_date - stock_ready_days
 *     order_by(mode)  = need_by - customs_days - shipping_days(mode)
 *                       - production_days
 *     then shifted EARLIER by the shutdown days that overlap the window.
 *
 * The shift magnitude counts every closure day inside [order_by, need_by]
 * of the closures that collide with production, so the production window
 * ends before the factories close. A chain whose production finishes
 * before a closure starts (the Eid-ul-Fitr 2027 sea chain) is left alone —
 * the goods are on the water while the factories are shut.
 */
import { addDays, daysBetween } from "./dates";

export interface TimelineStep {
  label: string;
  date: string;
  note: string;
}

/** A factory-closure window, e.g. Chinese New Year Jan 25 - Feb 22. */
export interface ShutdownWindow {
  name: string;
  startDate: string;
  endDate: string;
}

export interface TimelineWarning {
  shutdownName: string;
  /** Closure window as stored in the calendar. */
  windowStart: string;
  windowEnd: string;
  /** Closure days inside the production window (the disruption). */
  overlapDays: number;
  /** Full plain-English sentence for the UI. */
  message: string;
}

export type TransportMode = "sea" | "air";

export interface ModeChain {
  mode: TransportMode;
  /** Place the order on or before this date (shutdown shift applied). */
  orderDate: string;
  /** What the order date would be if no Chinese closure interfered. */
  naiveOrderDate: string;
  /** Calendar days pulled earlier by the closures (0 when clear). */
  shutdownShiftDays: number;
  /** Days from today to the order date (negative = overdue). */
  daysToOrder: number;
  status: "On time" | "Urgent" | "Late";
  steps: TimelineStep[];
  /** One entry per closure that collides with the production window. */
  warnings: TimelineWarning[];
}

export interface TimelinePlan {
  festivalDate: string;
  /** need_by: goods must be on the shelf this day. */
  stockReadyDate: string;
  chains: Record<TransportMode, ModeChain>;
  /** The more urgent of the two chains (Late > Urgent > On time). */
  status: "On time" | "Urgent" | "Late";
  /** The chain that binds first — earliest order date; sea wins ties. */
  primary: TransportMode;
}

export interface TimelineSettings {
  stockReadyDays: number;
  productionDays: number;
  seaShippingDays: number;
  airShippingDays: number;
  customsDays: number;
}

const STATUS_RANK: Record<ModeChain["status"], number> = {
  "On time": 0,
  Urgent: 1,
  Late: 2,
};

/** True when the closure window shares at least one day with [from, to]. */
function overlapsWindow(w: ShutdownWindow, from: string, to: string): boolean {
  return w.startDate <= to && w.endDate >= from;
}

/**
 * Distinct calendar days of any listed closure inside [from, to]
 * (inclusive). Distinct, so two overlapping closures never double-count.
 */
function shutdownDaysBetween(
  windows: ShutdownWindow[],
  from: string,
  to: string,
): number {
  const days = new Set<string>();
  for (const w of windows) {
    if (!overlapsWindow(w, from, to)) continue;
    const start = w.startDate > from ? w.startDate : from;
    const end = w.endDate < to ? w.endDate : to;
    for (let d = start; d <= end; d = addDays(d, 1)) days.add(d);
  }
  return days.size;
}

function buildChain(
  mode: TransportMode,
  festivalDate: string,
  stockReadyDate: string,
  today: string,
  settings: TimelineSettings,
  shutdowns: ShutdownWindow[],
): ModeChain {
  const shippingDays =
    mode === "sea" ? settings.seaShippingDays : settings.airShippingDays;

  const arriveDate = addDays(stockReadyDate, -settings.customsDays);
  const shipBy = addDays(arriveDate, -shippingDays);
  const naiveOrderDate = addDays(shipBy, -settings.productionDays);

  // Collision gate: only closures that overlap the PRODUCTION window force
  // a shift. A closure that falls entirely inside shipping/customs does not
  // delay an order whose goods are already produced and on the water — the
  // Eid-ul-Fitr 2027 sea chain (production done Jan 13, closure starts
  // Jan 25) is left alone, exactly as the roadmap worked example says.
  const collides = shutdowns.filter((w) =>
    overlapsWindow(w, naiveOrderDate, shipBy),
  );

  // Shift magnitude (§4 step 6): every closure day of the colliding
  // closures inside [order_by, need_by]. One shift, computed once —
  // for Eid-ul-Fitr 2027 air this is the full CNY closure (29 days),
  // pulling the order from Jan 11 back to Dec 13, before the factories
  // close, with the goods waiting at the factory until the fly-by date.
  const blocked =
    collides.length > 0
      ? shutdownDaysBetween(collides, naiveOrderDate, stockReadyDate)
      : 0;
  const orderDate =
    blocked > 0 ? addDays(naiveOrderDate, -blocked) : naiveOrderDate;
  const shiftDays = blocked;

  const warnings: TimelineWarning[] = collides.map((w) => {
    const overlapDays = shutdownDaysBetween([w], naiveOrderDate, shipBy);
    return {
      shutdownName: w.name,
      windowStart: w.startDate,
      windowEnd: w.endDate,
      overlapDays,
      message: `Production window (${naiveOrderDate} to ${shipBy}) overlaps the ${w.name} closure (${w.startDate} to ${w.endDate}) — order by ${orderDate} instead of ${naiveOrderDate}.`,
    };
  });

  const modeLabel = mode === "sea" ? "vessel" : "plane";
  const steps: TimelineStep[] = [
    {
      label: "Order placed",
      date: orderDate,
      note:
        shiftDays > 0
          ? `Pulled ${shiftDays} days earlier to clear the Chinese factory closures. Send the purchase order and pay the deposit.`
          : "Send the purchase order and pay the deposit.",
    },
    {
      label: "Production done",
      date: shipBy,
      note: `${settings.productionDays} production days; goods leave the factory.`,
    },
    {
      label: mode === "sea" ? "Ship by" : "Fly by",
      date: shipBy,
      note: `Goods must be handed to the ${modeLabel}.`,
    },
    {
      label: "Arrive in Bangladesh",
      date: arriveDate,
      note: `${shippingDays} ${mode} days from China.`,
    },
    {
      label: "Stock ready",
      date: stockReadyDate,
      note: `${settings.customsDays} customs days, then on the shelf ${settings.stockReadyDays} days before the festival.`,
    },
    {
      label: "Festival",
      date: festivalDate,
      note: "Sell.",
    },
  ];

  const daysToOrder = daysBetween(today, orderDate);
  const status: ModeChain["status"] =
    daysToOrder < 0 ? "Late" : daysToOrder <= 14 ? "Urgent" : "On time";

  return {
    mode,
    orderDate,
    naiveOrderDate,
    shutdownShiftDays: shiftDays,
    daysToOrder,
    status,
    steps,
    warnings,
  };
}

export function buildTimeline(
  festivalDate: string,
  today: string,
  settings: TimelineSettings,
  shutdowns: ShutdownWindow[] = [],
): TimelinePlan {
  const stockReadyDate = addDays(festivalDate, -settings.stockReadyDays);
  const chains: Record<TransportMode, ModeChain> = {
    sea: buildChain("sea", festivalDate, stockReadyDate, today, settings, shutdowns),
    air: buildChain("air", festivalDate, stockReadyDate, today, settings, shutdowns),
  };

  const status: TimelinePlan["status"] =
    STATUS_RANK[chains.sea.status] >= STATUS_RANK[chains.air.status]
      ? chains.sea.status
      : chains.air.status;
  const primary: TransportMode =
    chains.air.orderDate < chains.sea.orderDate ? "air" : "sea";

  return { festivalDate, stockReadyDate, chains, status, primary };
}
