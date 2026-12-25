import { describe, expect, it } from "vitest";
import {
  arrivingBefore,
  isOpenOrder,
  leadTimeReport,
  LEAD_TIME_SAMPLES,
  openWithoutEta,
  type PurchaseOrderLite,
} from "./in-transit";

function po(overrides: Partial<PurchaseOrderLite>): PurchaseOrderLite {
  return {
    productId: "prod-a",
    ref: null,
    qty: 100,
    mode: "sea",
    orderDate: "2026-11-01",
    shipDate: null,
    etaDate: null,
    receivedDate: null,
    status: "ordered",
    ...overrides,
  };
}

describe("isOpenOrder", () => {
  it("counts ordered and shipped as open, received and cancelled as closed", () => {
    expect(isOpenOrder(po({ status: "ordered" }))).toBe(true);
    expect(isOpenOrder(po({ status: "shipped" }))).toBe(true);
    expect(isOpenOrder(po({ status: "received" }))).toBe(false);
    expect(isOpenOrder(po({ status: "cancelled" }))).toBe(false);
  });
});

describe("arrivingBefore", () => {
  const before = "2027-01-15";

  it("sums open POs whose ETA is on or before the date, per product", () => {
    const pos = [
      po({ productId: "prod-a", qty: 500, etaDate: "2027-01-01" }),
      po({ productId: "prod-a", qty: 300, etaDate: "2027-01-15", status: "shipped" }),
      po({ productId: "prod-b", qty: 120, etaDate: "2027-01-10", mode: "air" }),
    ];
    const arriving = arrivingBefore(pos, before);
    expect(arriving.get("prod-a")).toBe(800);
    expect(arriving.get("prod-b")).toBe(120);
  });

  it("excludes POs that arrive after the date", () => {
    const arriving = arrivingBefore(
      [po({ qty: 500, etaDate: "2027-01-16" })],
      before,
    );
    expect(arriving.size).toBe(0);
  });

  it("excludes POs with no ETA", () => {
    const arriving = arrivingBefore([po({ qty: 500, etaDate: null })], before);
    expect(arriving.size).toBe(0);
  });

  it("never counts received POs — those units are already on the shelf", () => {
    const arriving = arrivingBefore(
      [po({ qty: 500, etaDate: "2026-12-01", status: "received" })],
      before,
    );
    expect(arriving.size).toBe(0);
  });

  it("never counts cancelled POs", () => {
    const arriving = arrivingBefore(
      [po({ qty: 500, etaDate: "2026-12-01", status: "cancelled" })],
      before,
    );
    expect(arriving.size).toBe(0);
  });

  it("counts a late open PO (ETA in the past, still open) as arriving", () => {
    const arriving = arrivingBefore(
      [po({ qty: 500, etaDate: "2026-12-01", status: "shipped" })],
      before,
    );
    expect(arriving.get("prod-a")).toBe(500);
  });
});

describe("openWithoutEta", () => {
  it("sums open POs with no ETA, per product, and skips dated ones", () => {
    const pos = [
      po({ productId: "prod-a", qty: 200, etaDate: null }),
      po({ productId: "prod-a", qty: 100, etaDate: "2027-01-01" }),
      po({ productId: "prod-b", qty: 50, etaDate: null, status: "shipped" }),
      po({ productId: "prod-c", qty: 999, etaDate: null, status: "received" }),
    ];
    const undated = openWithoutEta(pos);
    expect(undated.get("prod-a")).toBe(200);
    expect(undated.get("prod-b")).toBe(50);
    expect(undated.has("prod-c")).toBe(false);
  });
});

describe("leadTimeReport", () => {
  const settings = { seaShippingDays: 35, airShippingDays: 7 };

  it("averages the last five completed sea orders, newest first", () => {
    const pos = [
      // 7 completed orders; the report uses the 5 newest by received date.
      po({ ref: "old-1", orderDate: "2026-01-01", receivedDate: "2026-02-10", status: "received" }), // 40d
      po({ ref: "old-2", orderDate: "2026-02-01", receivedDate: "2026-03-03", status: "received" }), // 30d
      po({ ref: "mid", orderDate: "2026-03-01", receivedDate: "2026-04-10", status: "received" }), // 40d
      po({ ref: "new-3", orderDate: "2026-04-01", receivedDate: "2026-05-11", status: "received" }), // 40d
      po({ ref: "new-2", orderDate: "2026-05-01", receivedDate: "2026-06-05", status: "received" }), // 35d
      po({ ref: "new-1", orderDate: "2026-06-01", receivedDate: "2026-07-11", status: "received" }), // 40d
      po({ ref: "newest", orderDate: "2026-07-01", receivedDate: "2026-08-01", status: "received" }), // 31d
    ];
    const report = leadTimeReport(pos, settings);
    expect(report.sea.samples).toHaveLength(LEAD_TIME_SAMPLES);
    expect(report.sea.samples.map((s) => s.ref)).toEqual([
      "newest", "new-1", "new-2", "new-3", "mid",
    ]);
    // (31 + 40 + 35 + 40 + 40) / 5 = 37.2
    expect(report.sea.avgDays).toBeCloseTo(37.2, 5);
  });

  it("separates sea and air — modes are never mixed", () => {
    const pos = [
      po({ mode: "sea", orderDate: "2026-01-01", receivedDate: "2026-02-05", status: "received" }), // 35d
      po({ mode: "air", orderDate: "2026-01-01", receivedDate: "2026-01-08", status: "received" }), // 7d
    ];
    const report = leadTimeReport(pos, settings);
    expect(report.sea.avgDays).toBe(35);
    expect(report.air.avgDays).toBe(7);
  });

  it("ignores open orders — only received ones complete a lead time", () => {
    const pos = [
      po({ orderDate: "2026-01-01", receivedDate: null, status: "ordered" }),
      po({ orderDate: "2026-01-01", receivedDate: null, status: "shipped" }),
    ];
    const report = leadTimeReport(pos, settings);
    expect(report.sea.avgDays).toBeNull();
    expect(report.sea.samples).toHaveLength(0);
  });

  it("skips received-before-ordered rows as data errors, without failing", () => {
    const pos = [
      po({ orderDate: "2026-02-01", receivedDate: "2026-01-15", status: "received" }),
      po({ orderDate: "2026-01-01", receivedDate: "2026-02-05", status: "received" }),
    ];
    const report = leadTimeReport(pos, settings);
    expect(report.sea.skippedInvalid).toBe(1);
    expect(report.sea.avgDays).toBe(35);
  });

  it("reports null averages when nothing completed, keeping the settings", () => {
    const report = leadTimeReport([], settings);
    expect(report.sea.avgDays).toBeNull();
    expect(report.sea.settingDays).toBe(35);
    expect(report.air.avgDays).toBeNull();
    expect(report.air.settingDays).toBe(7);
  });
});
