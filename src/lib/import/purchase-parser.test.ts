import { describe, expect, it } from "vitest";
import type { Cell } from "./core";
import {
  parseDateCell,
  parsePurchaseOrdersSheet,
} from "./purchase-parser";

const header = [
  "Ref", "Product Code", "Product Name", "Order Date", "Qty", "Mode",
  "Ship Date", "ETA (Expected Arrival)", "Received Date", "Status", "Notes",
];

function rows(data: Cell[][]): Cell[][] {
  return [header, ...data];
}

describe("parsePurchaseOrdersSheet", () => {
  it("reads a full row with every column", () => {
    const warnings: string[] = [];
    const parsed = parsePurchaseOrdersSheet(
      rows([["PO-101", "P001", "Signal Light", "2026-01-10", 500, "sea", "2026-01-25", "2026-03-01", "2026-03-05", "received", "Eid stock"]]),
      warnings,
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.orders).toHaveLength(1);
    const po = parsed!.orders[0];
    expect(po.code).toBe("P001");
    expect(po.name).toBe("Signal Light");
    expect(po.ref).toBe("PO-101");
    expect(po.orderDate).toBe("2026-01-10");
    expect(po.qty).toBe(500);
    expect(po.mode).toBe("sea");
    expect(po.shipDate).toBe("2026-01-25");
    expect(po.etaDate).toBe("2026-03-01");
    expect(po.receivedDate).toBe("2026-03-05");
    expect(po.status).toBe("received");
    expect(po.note).toBe("Eid stock");
    expect(parsed!.invalid).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  it("treats blank optional cells as null and status as ordered", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([["", "P001", "", "2026-12-01", 120, "", "", "", "", "", ""]]),
      [],
    );
    const po = parsed!.orders[0];
    expect(po.ref).toBeNull();
    expect(po.name).toBeNull();
    expect(po.mode).toBeNull();
    expect(po.shipDate).toBeNull();
    expect(po.etaDate).toBeNull();
    expect(po.receivedDate).toBeNull();
    expect(po.status).toBe("ordered");
  });

  it("requires Product Code, Order Date and Qty", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([
        ["PO-1", "", "no code", "2026-12-01", 10, "", "", "", "", "", ""],
        ["PO-2", "P001", "", "", 10, "", "", "", "", "", ""],
        ["PO-3", "P001", "", "2026-12-01", "", "", "", "", "", "", ""],
      ]),
      [],
    );
    expect(parsed!.orders).toHaveLength(0);
    expect(parsed!.invalid).toHaveLength(3);
    expect(parsed!.invalid[0].reason).toContain("Product Code is required");
    expect(parsed!.invalid[1].reason).toContain("Order Date is required");
    expect(parsed!.invalid[2].reason).toContain("Qty is required");
  });

  it("rejects a bad mode or status with a clear reason", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([
        ["PO-1", "P001", "", "2026-12-01", 10, "truck", "", "", "", "", ""],
        ["PO-2", "P001", "", "2026-12-01", 10, "sea", "", "", "", "lost", ""],
      ]),
      [],
    );
    expect(parsed!.orders).toHaveLength(0);
    expect(parsed!.invalid).toHaveLength(2);
    expect(parsed!.invalid[0].reason).toContain("Mode must be sea or air");
    expect(parsed!.invalid[1].reason).toContain("Status must be ordered, shipped, received or cancelled");
  });

  it("accepts case-insensitive modes and common status spellings", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([
        ["PO-1", "P001", "", "2026-12-01", 10, "AIR", "", "", "", "In transit", ""],
        ["PO-2", "P001", "", "2026-12-01", 10, "ocean", "", "", "", "delivered", ""],
        ["PO-3", "P001", "", "2026-12-01", 10, "", "", "", "", "canceled", ""],
      ]),
      [],
    );
    expect(parsed!.invalid).toHaveLength(0);
    expect(parsed!.orders.map((o) => o.mode)).toEqual(["air", "sea", null]);
    expect(parsed!.orders.map((o) => o.status)).toEqual(["shipped", "received", "cancelled"]);
  });

  it("parses Excel serial date cells", () => {
    // 46249 = 2026-08-15 and 46279 = 2026-09-14 (days since 1899-12-30).
    const parsed = parsePurchaseOrdersSheet(
      rows([["PO-1", "P001", "", 46249, 10, "", "", 46279, "", "", ""]]),
      [],
    );
    const po = parsed!.orders[0];
    expect(po.orderDate).toBe("2026-08-15");
    expect(po.etaDate).toBe("2026-09-14");
  });

  it("parses DD/MM/YYYY dates day-first (Bangladesh convention)", () => {
    expect(parseDateCell("05/11/2026", "Order Date")).toEqual({ ok: true, value: "2026-11-05" });
    expect(parseDateCell("2026-11-05", "Order Date")).toEqual({ ok: true, value: "2026-11-05" });
    expect(parseDateCell(46249, "Order Date")).toEqual({ ok: true, value: "2026-08-15" });
    expect(parseDateCell("31/02/2026", "Order Date")!.ok).toBe(false);
    expect(parseDateCell("next week", "Order Date")!.ok).toBe(false);
    expect(parseDateCell(null, "Order Date")).toBeNull();
  });

  it("keeps only the first row of a duplicated Ref and warns", () => {
    const warnings: string[] = [];
    const parsed = parsePurchaseOrdersSheet(
      rows([
        ["PO-101", "P001", "", "2026-12-01", 10, "", "", "", "", "", ""],
        ["PO-101", "P002", "", "2026-12-02", 20, "", "", "", "", "", ""],
      ]),
      warnings,
    );
    expect(parsed!.orders).toHaveLength(1);
    expect(parsed!.orders[0].code).toBe("P001");
    expect(warnings.some((w) => w.includes('Ref "PO-101"'))).toBe(true);
  });

  it("allows blank refs to repeat", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([
        ["", "P001", "", "2026-12-01", 10, "", "", "", "", "", ""],
        ["", "P002", "", "2026-12-02", 20, "", "", "", "", "", ""],
      ]),
      [],
    );
    expect(parsed!.orders).toHaveLength(2);
    expect(parsed!.warnings).toHaveLength(0);
  });

  it("returns null with a warning when the headers are missing", () => {
    const warnings: string[] = [];
    const parsed = parsePurchaseOrdersSheet(
      [["Something", "Else"], ["a", "b"]],
      warnings,
    );
    expect(parsed).toBeNull();
    expect(warnings[0]).toContain("Purchases sheet");
  });

  it("skips blank rows without counting them as problems", () => {
    const parsed = parsePurchaseOrdersSheet(
      rows([
        [null, null, null, null, null, null, null, null, null, null, null],
        ["PO-1", "P001", "", "2026-12-01", 10, "", "", "", "", "", ""],
      ]),
      [],
    );
    expect(parsed!.orders).toHaveLength(1);
    expect(parsed!.invalid).toHaveLength(0);
  });
});

describe("the shipped purchase-orders template", () => {
  it("parses cleanly with its three example rows", async () => {
    // Guards the contract between the template file and this parser: if a
    // header changes, this test fails instead of the owner's import.
    const XLSX = await import("xlsx");
    const { readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const file = path.join(process.cwd(), "public/templates/BusinessCast_Purchase_Orders_Template.xlsx");
    const wb = XLSX.read(await readFile(file), { type: "buffer" });
    const warnings: string[] = [];
    const parsed = parsePurchaseOrdersSheet(
      XLSX.utils.sheet_to_json(wb.Sheets["Purchases"], { header: 1, raw: true }),
      warnings,
    );
    expect(warnings).toEqual([]);
    expect(parsed).not.toBeNull();
    expect(parsed!.invalid).toEqual([]);
    expect(parsed!.orders).toHaveLength(3);
    expect(parsed!.orders.map((o) => o.status)).toEqual(["ordered", "received", "shipped"]);
    // Every example carries an ETA, which is what makes an open order count.
    expect(parsed!.orders.every((o) => o.etaDate !== null)).toBe(true);
  });
});
