import { describe, expect, it } from "vitest";
import {
  monthKey,
  replacedRowIds,
  sumOrderKinds,
  sumOrdersTotal,
  sumSalesProducts,
} from "./plan";
import type { ParsedOrderProduct, ParsedSalesProduct } from "./core";

const salesProduct = (
  name: string,
  months: Partial<Record<string, number>>,
): ParsedSalesProduct => ({
  sheetRow: 1,
  name,
  picNo: null,
  code: null,
  months,
  totalFromColumn: null,
});

const orderProduct = (
  name: string,
  kinds: ParsedOrderProduct["kinds"],
): ParsedOrderProduct => ({
  sheet: "Sheet",
  sheetRow: 1,
  name,
  picNo: null,
  category: "Sheet",
  priceRange: null,
  cp: null,
  supplier: null,
  kinds,
});

describe("sales totals", () => {
  it("sums only the products it is given", () => {
    const products = [
      salesProduct("A", { "2025-01": 100, "2025-02": 50 }),
      salesProduct("B", { "2025-01": 25 }),
    ];
    expect(sumSalesProducts(products)).toBe(175);
    expect(sumSalesProducts(products.slice(0, 1))).toBe(150);
    expect(sumSalesProducts([])).toBe(0);
  });
});

describe("order totals", () => {
  it("adds all four columns and excludes products it is not given", () => {
    const products = [
      orderProduct("A", {
        projected: { "2027-01": 10, "2027-02": 5 },
        order: { "2027-01": 20 },
        will_receive: { "2027-03": 7 },
        actual: { "2027-01": 3 },
      }),
      orderProduct("B", { projected: { "2027-01": 100 } }),
    ];
    expect(sumOrderKinds(products)).toEqual({
      projected: 115,
      order: 20,
      will_receive: 7,
      actual: 3,
    });
    expect(sumOrdersTotal(products)).toBe(145);
    expect(sumOrdersTotal(products.slice(1))).toBe(100);
  });
});

describe("replacedRowIds — replace by (product, month)", () => {
  const existing = [
    { id: "keep-1", product_id: "p1", month: "2025-01-01" },
    { id: "replace-1", product_id: "p1", month: "2025-02-01" },
    { id: "keep-2", product_id: "p2", month: "2025-02-01" },
    { id: "replace-2", product_id: "p3", month: "2025-02-01" },
    // A duplicate left by an older import must also be removed.
    { id: "replace-3", product_id: "p1", month: "2025-02-01" },
  ];

  it("deletes only the rows whose product AND month are re-imported", () => {
    const next = [
      { product_id: "p1", month: "2025-02-01" },
      { product_id: "p3", month: "2025-02-01" },
    ];
    expect(replacedRowIds(existing, next).sort()).toEqual([
      "replace-1",
      "replace-2",
      "replace-3",
    ]);
  });

  it("never touches other months or other products", () => {
    const next = [{ product_id: "p1", month: "2025-03-01" }];
    expect(replacedRowIds(existing, next)).toEqual([]);
  });

  it("is safe when there is nothing stored yet", () => {
    expect(replacedRowIds([], [{ product_id: "p1", month: "2025-01-01" }])).toEqual([]);
  });

  it("normalizes both date and YYYY-MM shapes", () => {
    expect(monthKey("2025-02-01")).toBe("2025-02");
    expect(monthKey("2025-02")).toBe("2025-02");
  });
});
