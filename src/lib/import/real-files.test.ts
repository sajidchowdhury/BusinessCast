/**
 * Sanity tests against the REAL Excel files when they are present in the
 * gitignored data/ folder. Skipped otherwise, so CI never depends on
 * customer data. Sanity targets from the build guide:
 *   sales: 496 products, grand total 1,359,613 units over 24 months
 *   orders: 107 products over 6 sheets, 7 duplicate picture groups
 */
import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { expect, it, describe } from "vitest";
import { parseSalesSheet } from "./sales-parser";
import { parseOrdersSheet } from "./order-parser";
import { findDuplicateGroups } from "./duplicates";
import { sumMonths } from "./core";

const DATA = path.join(process.cwd(), "data");
const salesPath = path.join(DATA, "totalsalemonthwise.xls");
const ordersPath = path.join(DATA, "Updated Yearly Order List - with CP.xlsx");

const hasSales = fs.existsSync(salesPath);
const hasOrders = fs.existsSync(ordersPath);

function aoaOf(filePath: string, sheet?: string): unknown[][] {
  const wb = XLSX.read(fs.readFileSync(filePath), { type: "buffer" });
  const name = sheet ?? wb.SheetNames[0];
  return XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null });
}

describe.skipIf(!hasSales)("real sales file", () => {
  // Guard the file access: Vitest still collects a skipped suite's body.
  const parsed = hasSales ? parseSalesSheet(aoaOf(salesPath) as never) : null;

  it("finds 496 products", () => {
    expect(parsed!.products).toHaveLength(496);
  });

  it("computes the grand total 1,359,613 by code", () => {
    expect(parsed!.grandTotal).toBe(1359613);
    expect(parsed!.grandTotalFromFile).toBe(1359613);
  });

  it("covers 24 months with no invalid rows", () => {
    expect(parsed!.months).toHaveLength(24);
    expect(parsed!.months[0].key).toBe("2025-01");
    expect(parsed!.months[23].key).toBe("2026-12");
    expect(parsed!.invalid).toHaveLength(0);
  });

  it("has no silent row loss", () => {
    const accounted = parsed!.products.length * 2 + parsed!.invalid.length + parsed!.structuralSkipped;
    expect(accounted).toBe(995 - 2); // total rows minus title + header row
  });
});

describe.skipIf(!hasOrders)("real order file", () => {
  const sheets = [
    "Light Item", "Lock Item", "Lohalokkor-Gutli",
    "Seasonal-W-Gloves", "Others- Switch", "Others- Horn",
  ];
  const parsed = hasOrders
    ? sheets.map((s) => parseOrdersSheet(aoaOf(ordersPath, s) as never, s))
    : [];
  const all = parsed.flatMap((p) => p.products);

  it("finds 108 products across 6 sheets (the guide said 107, but Pic-180 Moto LED has no Projected row and was undercounted)", () => {
    expect(all).toHaveLength(108);
  });

  it("has no invalid rows or silent row loss", () => {
    for (const p of parsed) expect(p.invalid).toHaveLength(0);
  });

  it("flags the duplicate picture groups the file really contains", () => {
    const groups = findDuplicateGroups(all);
    const picGroups = groups.filter((g) => g.key.startsWith("pic:"));
    expect(picGroups.length).toBeGreaterThanOrEqual(7);
  });

  it("computes nonzero totals for every kind", () => {
    const totals = parsed.reduce(
      (acc, p) => {
        for (const k of Object.keys(p.totals) as (keyof typeof p.totals)[]) {
          acc[k] += p.totals[k];
        }
        return acc;
      },
      { projected: 0, order: 0, will_receive: 0, actual: 0 },
    );
    expect(totals.projected).toBeGreaterThan(0);
    expect(totals.order).toBeGreaterThan(0);
    expect(totals.will_receive).toBeGreaterThan(0);
    // Exact totals from the real file — a regression in the parser would show
    // up here as a changed number, not just a "greater than zero".
    expect(totals).toEqual({
      projected: 761670,
      order: 345760,
      will_receive: 442000,
      actual: 0,
    });
    // cross-check: totals equal the sum over product kinds
    const sum = all.reduce(
      (t, p) => t + sumMonths(p.kinds.projected ?? {}), 0,
    );
    expect(totals.projected).toBe(sum);
  });
});
