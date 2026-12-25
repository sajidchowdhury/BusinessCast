/**
 * Phase 8: integration tests for loadPlannerPage — the Planner screen's
 * whole data path (the §6 definition-of-done chain) exercised against the
 * stub Supabase client with DB-shaped rows: settings → calendar → products
 * + sales + orders → snapshots → purchase orders → engine → planner
 * payload → ABC ranking → backtest, plus every fallback and the
 * migration-hint error branches. The roadmap's Eid-ul-Fitr 2027 worked
 * example (sea Dec 14 unshifted, air pulled Dec 13 by the 29-day CNY
 * closure) is asserted end-to-end through DB rows for the first time.
 */
import { describe, expect, it } from "vitest";
import type { createClient } from "../supabase/server";
import { loadPlannerPage } from "./planner-page-data";
import { createStubClient, type StubClient, type StubClientOptions } from "../supabase/stub-client";

type Client = Awaited<ReturnType<typeof createClient>>;
const asClient = (stub: StubClient) => stub as unknown as Client;

const TODAY = "2026-12-25";

// ---------- row factories ----------

function monthList(start: string, count: number): string[] {
  const out: string[] = [];
  const [y, m] = start.split("-").map(Number);
  let year = y;
  let month = m;
  for (let i = 0; i < count; i++) {
    out.push(`${year}-${String(month).padStart(2, "0")}-01`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

function salesRows(
  productId: string,
  start: string,
  count: number,
  qty: number | string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown>[] {
  return monthList(start, count).map((month) => ({
    product_id: productId,
    month,
    qty,
    stockout: false,
    stock_on_hand: null,
    opening_stock: null,
    stock_received: null,
    closing_stock: null,
    data_quality: null,
    ...overrides,
  }));
}

function calendarRow(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: overrides.id ?? "c1",
    owner_id: null,
    region: "BD",
    kind: "eid_fitr",
    name: "Eid-ul-Fitr",
    start_date: "2027-03-10",
    end_date: "2027-03-12",
    demand_relevant: true,
    supply_relevant: false,
    shutdown: false,
    pre_days: 30,
    source: "planning",
    note: null,
    ...overrides,
  };
}

/** The minimal-but-real calendar: past Eids for windows, the 2027 plan, CNY. */
const CALENDAR_ROWS: Record<string, unknown>[] = [
  calendarRow({ id: "cf2025", kind: "eid_fitr", name: "Eid-ul-Fitr", start_date: "2025-03-31", end_date: "2025-04-02" }),
  calendarRow({ id: "cf2026", kind: "eid_fitr", name: "Eid-ul-Fitr", start_date: "2026-03-21", end_date: "2026-03-23" }),
  calendarRow({ id: "cf2027", kind: "eid_fitr", name: "Eid-ul-Fitr", start_date: "2027-03-10", end_date: "2027-03-12" }),
  calendarRow({ id: "ca2027", kind: "eid_azha", name: "Eid-ul-Azha", start_date: "2027-05-17", end_date: "2027-05-19", pre_days: 4 }),
  calendarRow({ id: "cd2027", kind: "durga_puja", name: "Durga Puja", start_date: "2027-10-08", end_date: "2027-10-12", pre_days: 7 }),
  calendarRow({ id: "cr2027", kind: "ramadan", name: "Ramadan", start_date: "2027-02-08", end_date: "2027-03-09", pre_days: 0 }),
  calendarRow({
    id: "cn2027",
    region: "CN",
    kind: "cny_shutdown",
    name: "Chinese New Year shutdown window",
    start_date: "2027-01-25",
    end_date: "2027-02-22",
    demand_relevant: false,
    supply_relevant: true,
    shutdown: true,
    pre_days: 0,
  }),
];

/** ABC: P1 2,400 units (exactly 80% → A), P2/P3 300 each (B / C). */
function baseTables(): Record<string, Record<string, unknown>[]> {
  return {
    business_settings: [{}], // empty row → every default (sea 35 / air 7 …)
    calendar_events: CALENDAR_ROWS,
    products: [
      { id: "p1", name: "Helmet Deluxe", code: "H-1", category: "safety", cp: 500 },
      { id: "p2", name: "Brake Pad Set", code: null, category: null, cp: null },
      { id: "p3", name: "Mirror Cap", code: "M-3", category: null, cp: "120" },
    ],
    sales_rows: [
      // P1: 24 months × 100; June 2025 flagged stockout with qty as a string.
      ...salesRows("p1", "2025-01", 24, "100").map((r) =>
        r.month === "2025-06-01" ? { ...r, stockout: true, qty: "0" } : r,
      ),
      // P2/P3: 12 months × 25 each in 2025.
      ...salesRows("p2", "2025-01", 12, "25"),
      ...salesRows("p3", "2025-01", 12, "25"),
    ],
    order_rows: [
      { product_id: "p2", kind: "actual", month: "2026-12-15", qty: 25 },
      { product_id: "p2", kind: "will_receive", month: "2027-02-01", qty: 15 },
    ],
    stock_snapshots: [{ product_id: "p1", qty: "60", as_of_date: "2026-12-24" }],
    purchase_orders: [
      {
        product_id: "p1",
        ref: "PO-1",
        qty: 30,
        mode: "sea",
        order_date: "2026-11-01",
        ship_date: "2026-12-01",
        eta_date: "2027-01-15",
        received_date: null,
        status: "shipped",
      },
      {
        product_id: "p1",
        ref: "PO-2",
        qty: 10,
        mode: "air",
        order_date: "2027-03-01",
        ship_date: null,
        eta_date: "2027-04-01",
        received_date: null,
        status: "ordered",
      },
    ],
  };
}

function readyData(outcome: Awaited<ReturnType<typeof loadPlannerPage>>) {
  expect(outcome.status).toBe("ready");
  if (outcome.status !== "ready") throw new Error("not ready");
  return outcome.data;
}

const base = (overrides: StubClientOptions = {}) =>
  createStubClient({ tables: baseTables(), ...overrides });

// ---------- the §6 happy path ----------

describe("loadPlannerPage — the definition-of-done chain", () => {
  it("builds the Eid-ul-Fitr 2027 buy sheet from DB rows, with the CNY-shifted air order-by", async () => {
    const data = readyData(await loadPlannerPage(asClient(base()), { today: TODAY }));

    expect(data.target.kind).toBe("eid_fitr");
    expect(data.target.name).toBe("Eid-ul-Fitr");
    expect(data.target.date).toBe("2027-03-10");

    // The roadmap §4 worked example, end-to-end through DB-shaped rows:
    // sea production clears CNY → Dec 14 unshifted; air collides → Jan 11
    // pulled back 29 days to Dec 13 with the named warning.
    expect(data.timeline.chains.sea.orderDate).toBe("2026-12-14");
    expect(data.timeline.chains.sea.shutdownShiftDays).toBe(0);
    expect(data.timeline.chains.air.orderDate).toBe("2026-12-13");
    expect(data.timeline.chains.air.shutdownShiftDays).toBe(29);
    expect(data.timeline.chains.air.warnings.length).toBeGreaterThanOrEqual(1);
    expect(data.timeline.chains.air.warnings[0].shutdownName).toBe(
      "Chinese New Year shutdown window",
    );
    expect(data.payload.notices.length).toBeGreaterThanOrEqual(1);

    // Selector chips read the same resolved calendar.
    expect(data.selectorKinds).toEqual([
      { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-10" },
      { kind: "eid_azha", name: "Eid-ul-Azha", date: "2027-05-17" },
      { kind: "durga_puja", name: "Durga Puja", date: "2027-10-08" },
    ]);
    expect(data.calendarMissing).toBe(false);
  });

  it("maps DB rows onto per-item numbers: snapshot stock, PO in-transit, ABC, censoring", async () => {
    const data = readyData(await loadPlannerPage(asClient(base()), { today: TODAY }));
    const byId = new Map(data.rows.map((r) => [r.productId, r]));

    // P1: snapshot stock (string → number), both POs to the festival → 30.
    const p1 = byId.get("p1");
    expect(p1).toBeDefined();
    expect(p1!.currentStock).toBe(60);
    expect(p1!.arrivingStock).toBe(30); // PO-2's Apr ETA is past the festival
    expect(p1!.abc).toBe("A"); // 2,400 of 3,000 units = exactly 80%
    expect(p1!.censoredMonths).toBe(1); // June 2025 stockout flag
    expect(p1!.monthsObserved).toBe(24);

    // P2: no snapshot → latest order_rows actual (25); no POs → will_receive.
    const p2 = byId.get("p2");
    expect(p2!.currentStock).toBe(25);
    expect(p2!.arrivingStock).toBe(15); // 2027-02 will_receive within the window
    expect(p2!.abc).toBe("B");

    // P3: nothing on the shelf, nothing arriving, ABC-C.
    const p3 = byId.get("p3");
    expect(p3!.currentStock).toBe(0);
    expect(p3!.arrivingStock).toBe(0);
    expect(p3!.abc).toBe("C");

    // Shop-floor order: ABC-A first, then B, then C.
    expect(data.rows.map((r) => r.productId)).toEqual(["p1", "p2", "p3"]);
    expect(data.stockAsOf).toBe("2026-12-24");
    expect(data.productCount).toBe(3);
    expect(data.allMonths).toBe(48);
    expect(data.allCensored).toBe(1);
    expect(data.overallCensoredShare).toBe(2);
    expect(data.payload.totals.p90).toBeGreaterThanOrEqual(data.payload.totals.p50);
    expect(typeof data.backtest.productsScored).toBe("number");
  });
});

// ---------- fallbacks ----------

describe("loadPlannerPage — fallbacks when migrations are missing", () => {
  it("falls back to order_rows actual when stock_snapshots (0006) is absent", async () => {
    const tables = baseTables();
    tables.order_rows.push({ product_id: "p1", kind: "actual", month: "2026-12-01", qty: 40 });
    const missing = 'relation "public.stock_snapshots" does not exist';
    const data = readyData(
      await loadPlannerPage(
        asClient(createStubClient({
          tables,
          errors: { stock_snapshots: missing },
          headErrors: { stock_snapshots: missing },
        })),
        { today: TODAY },
      ),
    );
    const p1 = data.rows.find((r) => r.productId === "p1");
    expect(p1!.currentStock).toBe(40); // latest actual, not the snapshot
    expect(data.stockAsOf).toBeNull();
  });

  it("falls back to will_receive when purchase_orders (0008) is absent", async () => {
    const missing = 'relation "public.purchase_orders" does not exist';
    const data = readyData(
      await loadPlannerPage(
        asClient(createStubClient({
          tables: baseTables(),
          errors: { purchase_orders: missing },
          headErrors: { purchase_orders: missing },
        })),
        { today: TODAY },
      ),
    );
    const p1 = data.rows.find((r) => r.productId === "p1");
    // P1 has no will_receive rows → zero arriving, no crash.
    expect(p1!.arrivingStock).toBe(0);
  });

  it("uses the built-in calendar (with the CNY window) when 0007 is absent", async () => {
    const missing = 'relation "public.calendar_events" does not exist';
    const data = readyData(
      await loadPlannerPage(
        asClient(createStubClient({
          tables: baseTables(),
          errors: { calendar_events: missing },
        })),
        { today: TODAY },
      ),
    );
    expect(data.calendarMissing).toBe(true);
    // Planning-year dates come from settings; the fallback calendar still
    // carries the CNY shutdown, so air is still pulled back 29 days.
    expect(data.target.date).toBe("2027-03-10");
    expect(data.timeline.chains.air.shutdownShiftDays).toBe(29);
    expect(data.timeline.chains.sea.orderDate).toBe("2026-12-14");
  });
});

// ---------- error branches ----------

describe("loadPlannerPage — migration-hint error branches", () => {
  it("returns settings-error with the 0005 hint when the settings table is missing", async () => {
    const missing = 'relation "public.business_settings" does not exist';
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        errors: { business_settings: missing },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("settings-error");
    if (outcome.status !== "settings-error") return;
    expect(outcome.missing).toBe(true);
    expect(outcome.message).toMatch(/0005_settings\.sql/);
  });

  it("passes a non-missing settings error through verbatim", async () => {
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        errors: { business_settings: "permission denied for table business_settings" },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("settings-error");
    if (outcome.status !== "settings-error") return;
    expect(outcome.missing).toBe(false);
    expect(outcome.message).toBe("permission denied for table business_settings");
  });

  it("hints 0006 when the stock-movement columns are missing", async () => {
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        tables: baseTables(),
        errors: { sales_rows: "column sales_rows.opening_stock does not exist" },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("data-error");
    if (outcome.status !== "data-error") return;
    expect(outcome.message).toMatch(/0006_stock_movements\.sql/);
  });

  it("hints 0004 when only the stockout columns are missing", async () => {
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        tables: baseTables(),
        errors: { sales_rows: "column sales_rows.stock_on_hand does not exist" },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("data-error");
    if (outcome.status !== "data-error") return;
    expect(outcome.message).toMatch(/0004_stockouts\.sql/);
  });

  it("hints migrations 0002-0004 when an import table is missing entirely", async () => {
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        tables: baseTables(),
        headErrors: { sales_rows: 'relation "public.sales_rows" does not exist' },
        errors: { sales_rows: 'relation "public.sales_rows" does not exist' },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("data-error");
    if (outcome.status !== "data-error") return;
    expect(outcome.message).toMatch(/0002-0004/);
  });

  it("returns an unknown data error verbatim", async () => {
    const outcome = await loadPlannerPage(
      asClient(createStubClient({
        tables: baseTables(),
        headErrors: { products: "connection refused" },
      })),
      { today: TODAY },
    );
    expect(outcome.status).toBe("data-error");
    if (outcome.status !== "data-error") return;
    expect(outcome.message).toBe("connection refused");
  });
});

// ---------- festival param and empty states ----------

describe("loadPlannerPage — festival param and empty states", () => {
  it("honours ?festival=eid_azha and shifts the sea chain across the CNY tail", async () => {
    const data = readyData(
      await loadPlannerPage(asClient(base()), { today: TODAY, festivalParam: "eid_azha" }),
    );
    expect(data.target.kind).toBe("eid_azha");
    expect(data.target.date).toBe("2027-05-17");
    // Sea production [Feb 20 → Mar 22] clips the CNY tail (Feb 20–22): 3 days.
    expect(data.timeline.chains.sea.naiveOrderDate).toBe("2027-02-20");
    expect(data.timeline.chains.sea.shutdownShiftDays).toBe(3);
    expect(data.timeline.chains.sea.orderDate).toBe("2027-02-17");
    expect(data.timeline.chains.air.shutdownShiftDays).toBe(0);
  });

  it("returns no-target when every festival in the calendar is past", async () => {
    const outcome = await loadPlannerPage(asClient(base()), { today: "2028-06-01" });
    expect(outcome.status).toBe("no-target");
  });

  it("renders an empty sheet without crashing when no products exist", async () => {
    const tables = baseTables();
    tables.products = [];
    tables.sales_rows = [];
    tables.order_rows = [];
    const data = readyData(
      await loadPlannerPage(asClient(createStubClient({ tables })), { today: TODAY }),
    );
    expect(data.rows).toEqual([]);
    expect(data.productCount).toBe(0);
    expect(data.activeCount).toBe(0);
    expect(data.payload.totals.p50).toBe(0);
    expect(data.overallCensoredShare).toBe(0);
  });
});
