/**
 * Phase 1 quality tests: stock reconciliation, month continuity and the
 * Current Stock sheet. The reconciliation rule (closing = opening +
 * received - sold + adjustments) and the continuity rule (a missing month is
 * unobserved demand, never zero demand) are the core of migration 0006.
 */
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import {
  checkReconciliation,
  fillMissingMonths,
  missingMonths,
  monthRange,
} from "./continuity";
import { parseCurrentStockSheet, parseTemplateWorkbook } from "./template-parser";
import { isCensored, type SalesPoint } from "../forecast/engine";

function workbook(sheets: Record<string, unknown[][]>): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return wb;
}

// Shared workbook fixtures: one balanced row, one discrepancy row, one
// legacy-style row with only closing stock.
const products = [
  ["Product Code", "Product Name"],
  ["P001", "Signal Light"],
  ["P002", "Brake Pad Set"],
];
const sales = [
  ["Product Code", "Product Name", "Month", "Units Sold", "Opening Stock", "Received (this month)", "Closing Stock", "Adjustments", "Out of Stock?"],
  ["P001", "Signal Light", "2026-03", 120, 100, 50, 30, 0, "No"],
  ["P001", "Signal Light", "2026-05", 80, 30, 0, 10, 0, "No"], // 30-80 = -50 ≠ 10 → discrepancy
  ["P002", "Brake Pad Set", "2026-03", 45, null, null, 15, null, "No"], // legacy-style row inside a template
];
const orders = [
  ["Product Code", "Product Name", "Month", "Projected", "Order", "Will Receive", "Actual Stock"],
  ["P001", "Signal Light", "2026-03", 150, 300, 100, 20],
];

describe("checkReconciliation", () => {
  it("returns ok when no stock column is provided (legacy row)", () => {
    expect(checkReconciliation({ qty: 100, opening: null, received: null, closing: null, adjustments: null })).toBe("ok");
  });

  it("accepts a row that balances", () => {
    expect(checkReconciliation({ qty: 120, opening: 100, received: 50, closing: 30, adjustments: 0 })).toBe("reconciles");
  });

  it("treats blank stock columns as zero once any stock data is provided", () => {
    expect(checkReconciliation({ qty: 50, opening: 60, received: null, closing: 10, adjustments: null })).toBe("reconciles");
  });

  it("lets the Adjustments column explain the difference", () => {
    expect(checkReconciliation({ qty: 50, opening: 60, received: 0, closing: 5, adjustments: -5 })).toBe("reconciles");
  });

  it("flags a row that does not balance", () => {
    expect(checkReconciliation({ qty: 50, opening: 60, received: 0, closing: 3, adjustments: 0 })).toBe("discrepancy");
  });

  it("flags unrecorded sales: closing lower than expected", () => {
    expect(checkReconciliation({ qty: 10, opening: 30, received: 0, closing: 0, adjustments: 0 })).toBe("discrepancy");
  });
});

describe("month continuity", () => {
  it("builds the month range across a year boundary", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("finds the missing months between the first and last", () => {
    expect(missingMonths(["2025-01", "2025-03", "2025-04"])).toEqual(["2025-02"]);
  });

  it("returns nothing when the months are continuous", () => {
    expect(missingMonths(["2025-01", "2025-02"])).toEqual([]);
  });

  it("fills gaps inside a product's own span as missing, never outside it", () => {
    const { products, rowsAdded, fileGaps } = fillMissingMonths([
      {
        sheetRow: 2,
        name: "A",
        picNo: null,
        code: "A",
        totalFromColumn: null,
        months: { "2025-01": 10, "2025-03": 20 }, // 2025-02 skipped mid-span
      },
      {
        sheetRow: 3,
        name: "B",
        picNo: null,
        code: "B",
        totalFromColumn: null,
        months: { "2025-03": 5 }, // starts in March; January must NOT be invented
      },
    ]);
    expect(rowsAdded).toBe(1);
    expect(products[0].months).toEqual({ "2025-01": 10, "2025-02": 0, "2025-03": 20 });
    expect(products[0].dataQuality).toEqual({ "2025-02": "missing" });
    expect(products[1].months).toEqual({ "2025-03": 5 });
    expect(products[1].dataQuality).toBeUndefined();
    // No product has a row for 2025-02, so it is also a file-level gap.
    expect(fileGaps).toEqual(["2025-02"]);
  });

  it("reports months no product has at all", () => {
    const { products, rowsAdded, fileGaps } = fillMissingMonths([
      { sheetRow: 2, name: "A", picNo: null, code: "A", totalFromColumn: null, months: { "2025-01": 1, "2025-04": 2 } },
      { sheetRow: 3, name: "B", picNo: null, code: "B", totalFromColumn: null, months: { "2025-01": 1, "2025-04": 2 } },
    ]);
    // The gap months sit inside both spans, so they are filled AND reported.
    expect(rowsAdded).toBe(4);
    expect(fileGaps).toEqual(["2025-02", "2025-03"]);
    expect(products[0].dataQuality).toEqual({
      "2025-02": "missing",
      "2025-03": "missing",
    });
  });

  it("treats a filled month as censored demand", () => {
    const point: SalesPoint = { month: "2025-02", qty: 0, stockout: false, stockOnHand: null, dataQuality: "missing" };
    expect(isCensored(point)).toBe(true);
  });

  it("keeps ordinary months uncensored", () => {
    expect(
      isCensored({ month: "2025-02", qty: 12, stockout: false, stockOnHand: 40, dataQuality: "ok" }),
    ).toBe(false);
  });
});

describe("template with stock movement columns", () => {
  it("computes per-row quality and the reconciliation summary", () => {
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }));
    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.dataQuality!["2026-03"]).toBe("reconciles");
    expect(p001.dataQuality!["2026-05"]).toBe("discrepancy");
    expect(p001.closingStock!["2026-03"]).toBe(30);
    expect(p001.stockOnHand!["2026-03"]).toBe(30);
    const p002 = parsed.sales!.products.find((p) => p.code === "P002")!;
    // Only closing provided (no Opening/Received): the month-end stock is
    // stored for censoring but reconciliation is skipped — without the
    // movement columns the arithmetic would always read as a false
    // discrepancy, so the row stays 'ok'.
    expect(p002.dataQuality!["2026-03"]).toBe("ok");
    expect(parsed.reconciliation).toEqual({ checked: 2, reconciles: 1, discrepancy: 1 });
    expect(parsed.warnings.some((w) => /do not balance/.test(w))).toBe(true);
  });

  it("stores the discrepancy rows as-is instead of blocking or correcting them", () => {
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }));
    expect(parsed.sales!.invalid).toHaveLength(0);
    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.months["2026-05"]).toBe(80);
    expect(p001.closingStock!["2026-05"]).toBe(10);
  });
});

describe("Current Stock sheet", () => {
  it("parses one row per product", () => {
    const rows = [
      ["Product Code", "Product Name", "Qty in Stock Now", "Notes"],
      ["P001", "Signal Light", 25, "Shop count"],
      ["P002", "Brake Pad Set", 8, null],
    ];
    const warnings: string[] = [];
    const parsed = parseCurrentStockSheet(rows as never[][], warnings);
    expect(parsed!.products).toEqual([
      { code: "P001", name: "Signal Light", qty: 25, note: "Shop count" },
      { code: "P002", name: "Brake Pad Set", qty: 8, note: null },
    ]);
    expect(parsed!.invalid).toHaveLength(0);
  });

  it("rejects a row without a quantity instead of guessing zero", () => {
    const rows = [
      ["Product Code", "Qty in Stock Now"],
      ["P001", null],
      ["P002", 5],
    ];
    const warnings: string[] = [];
    const parsed = parseCurrentStockSheet(rows as never[][], warnings);
    expect(parsed!.products).toHaveLength(1);
    expect(parsed!.invalid).toHaveLength(1);
    expect(parsed!.invalid[0].reason).toMatch(/required/);
  });

  it("keeps the first row of a duplicated product code", () => {
    const rows = [
      ["Product Code", "Qty in Stock Now"],
      ["P001", 10],
      ["P001", 99],
    ];
    const warnings: string[] = [];
    const parsed = parseCurrentStockSheet(rows as never[][], warnings);
    expect(parsed!.products).toHaveLength(1);
    expect(parsed!.products[0].qty).toBe(10);
    expect(warnings.some((w) => /duplicate/i.test(w))).toBe(true);
  });

  it("is picked up by parseTemplateWorkbook when the sheet exists", () => {
    const parsed = parseTemplateWorkbook(
      workbook({
        Products: products,
        Sales: sales,
        Orders: orders,
        "Current Stock": [
          ["Product Code", "Product Name", "Qty in Stock Now", "Notes"],
          ["P001", "Signal Light", 25, ""],
        ],
      }),
    );
    expect(parsed.currentStock!.products[0].code).toBe("P001");
    expect(parsed.currentStock!.products[0].qty).toBe(25);
  });
});
