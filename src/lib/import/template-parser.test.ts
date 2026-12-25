import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { isTemplateWorkbook, parseTemplateWorkbook } from "./template-parser";

function workbook(sheets: Record<string, unknown[][]>): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return wb;
}

const products = [
  ["Product Code", "Product Name", "Picture No", "Category", "Cost Price", "Supplier", "Unit"],
  ["P001", "Signal Light", "Pic-13", "Electrical", 250, "Senlo", "pcs"],
  ["P002", "Brake Pad Set", "Pic-724", "Brake", 900, "Lock Dongguan", "set"],
];

const sales = [
  ["Product Code", "Product Name", "Month", "Units Sold", "Stock on Hand (end of month)", "Out of Stock?"],
  ["P001", "Signal Light", "2026-03", 120, 30, "No"],
  ["P001", "Signal Light", "2026-04", 0, 0, "Yes"],
  ["P002", "Brake Pad Set", "2026-03", 45, 15, "No"],
];

const orders = [
  ["Product Code", "Product Name", "Month", "Category", "Projected", "Order", "Will Receive", "Actual Stock"],
  ["P001", "Signal Light", "2026-03", "Electrical", 150, 300, 100, 20],
  ["P002", "Brake Pad Set", "2026-03", "Brake", 60, 120, 40, 10],
];

describe("isTemplateWorkbook", () => {
  it("accepts the clean template", () => {
    expect(isTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }))).toBe(true);
  });

  it("rejects the original month-wise file", () => {
    const old = [
      ["", "", "01/2025", "02/2025", "Total"],
      ["", "Signal-Pic 13", 100, 50, 150],
      ["20200800001", "Total", 100, 50, 150],
    ];
    expect(isTemplateWorkbook(workbook({ Sheet1: old }))).toBe(false);
  });
});

describe("parseTemplateWorkbook — sales", () => {
  it("reads one row per product-month and keeps stockout flags", () => {
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }));
    expect(parsed.sales).not.toBeNull();
    expect(parsed.sales!.products).toHaveLength(2);
    expect(parsed.sales!.months.map((m) => m.key)).toEqual(["2026-03", "2026-04"]);
    expect(parsed.sales!.grandTotal).toBe(165);
    expect(parsed.sales!.invalid).toHaveLength(0);

    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.name).toBe("Signal Light");
    expect(p001.picNo).toBe("Pic-13");
    expect(p001.months).toEqual({ "2026-03": 120, "2026-04": 0 });
    expect(p001.stockOnHand).toEqual({ "2026-03": 30, "2026-04": 0 });
    expect(p001.stockouts).toEqual({ "2026-04": true });
    expect(parsed.stockoutMonths).toBe(1);
  });

  it("accepts an Excel date cell in the Month column", () => {
    const dated = [
      ["Product Code", "Product Name", "Month", "Units Sold"],
      ["P001", "Signal Light", 46082, 10], // Excel serial for 2026-03-01
    ];
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: dated, Orders: orders }));
    expect(parsed.sales!.products[0].months["2026-03"]).toBe(10);
  });

  it("reports a bad month instead of silently skipping it", () => {
    const bad = [
      ...sales,
      ["P001", "Signal Light", "2026-13", 10, 5, "No"],
    ];
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: bad, Orders: orders }));
    expect(parsed.sales!.invalid).toHaveLength(1);
    expect(parsed.sales!.invalid[0].reason).toMatch(/YYYY-MM/);
  });

  it("reports a non-numeric quantity", () => {
    const bad = [
      ...sales,
      ["P001", "Signal Light", "2026-05", "abc", 5, "No"],
    ];
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: bad, Orders: orders }));
    expect(parsed.sales!.invalid).toHaveLength(1);
    expect(parsed.sales!.invalid[0].reason).toMatch(/not a number/);
  });

  it("flags a duplicate product-month and keeps the first value", () => {
    const dup = [
      ...sales,
      ["P001", "Signal Light", "2026-03", 999, 1, "No"],
    ];
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: dup, Orders: orders }));
    expect(parsed.sales!.invalid).toHaveLength(1);
    expect(parsed.sales!.invalid[0].reason).toMatch(/Duplicate/);
    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.months["2026-03"]).toBe(120);
  });
});

describe("parseTemplateWorkbook — orders", () => {
  it("groups the four quantity columns and sums every kind", () => {
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }));
    expect(parsed.orders).not.toBeNull();
    expect(parsed.orders!.products).toHaveLength(2);
    expect(parsed.orders!.totals).toEqual({
      projected: 210,
      order: 420,
      will_receive: 140,
      actual: 30,
    });
    const p001 = parsed.orders!.products.find((p) => p.code === "P001")!;
    expect(p001.kinds.projected?.["2026-03"]).toBe(150);
    expect(p001.kinds.order?.["2026-03"]).toBe(300);
    expect(p001.category).toBe("Electrical");
    expect(p001.cp).toBe(250);
    expect(p001.supplier).toBe("Senlo");
  });

  it("skips a row where all four quantities are blank, with a warning", () => {
    const blank = [
      ...orders,
      ["P002", "Brake Pad Set", "2026-04", "Brake", null, null, null, null],
    ];
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: blank }));
    expect(parsed.orders!.products).toHaveLength(2);
    expect(parsed.warnings.some((w) => /all four quantity columns are blank/.test(w))).toBe(true);
  });
});

describe("parseTemplateWorkbook — stockouts and warnings", () => {
  it("adds stockout flags from the Stockouts sheet", () => {
    const stockouts = [
      ["Product Code", "Month", "Reason / Notes"],
      ["P002", "2026-03", "Ran out during Eid rush"],
    ];
    const parsed = parseTemplateWorkbook(
      workbook({ Products: products, Sales: sales, Orders: orders, Stockouts: stockouts }),
    );
    expect(parsed.stockoutMonths).toBe(2);
    const p002 = parsed.sales!.products.find((p) => p.code === "P002")!;
    expect(p002.stockouts?.["2026-03"]).toBe(true);
  });

  it("uses the row name when the Products sheet is missing", () => {
    const parsed = parseTemplateWorkbook(workbook({ Sales: sales, Orders: orders }));
    expect(parsed.sales!.products[0].name).toBe("Signal Light");
    expect(parsed.warnings.some((w) => /not in the Products sheet/.test(w))).toBe(true);
  });

  it("ignores a Stockouts row for a product that is not in Sales", () => {
    const stockouts = [
      ["Product Code", "Month", "Reason / Notes"],
      ["P999", "2026-03", "Unknown"],
    ];
    const parsed = parseTemplateWorkbook(
      workbook({ Products: products, Sales: sales, Orders: orders, Stockouts: stockouts }),
    );
    expect(parsed.stockoutMonths).toBe(1);
    expect(parsed.warnings.some((w) => /not in the Sales sheet/.test(w))).toBe(true);
  });
});


const templatePath = path.join(
  process.cwd(),
  "public/templates/BusinessCast_Import_Template.xlsx",
);

describe.skipIf(!fs.existsSync(templatePath))("generated template file", () => {
  it("parses rows added to the real template (v3 lite Sales layout)", () => {
    const wb = XLSX.read(fs.readFileSync(templatePath), { type: "buffer" });
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Products"],
      [["P001", "Signal Light", "Pic-13", "Electrical", 250, "Senlo", "pcs"]],
      { origin: "A2" },
    );
    // v3 Sales layout: Code, Month, Units Sold, Closing Stock, Out of Stock?,
    // Opening Stock, Received, Adjustments (no Product Name column).
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Sales"],
      [
        ["P001", "2026-03", 120, 30, "No", 100, 50, 0],
        ["P001", "2026-04", 30, 0, "Yes", 30, 0, 0],
      ],
      { origin: "A2" },
    );
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Orders"],
      [["P001", "Signal Light", "2026-03", "Electrical", 150, 300, 100, 20, 250, "Senlo"]],
      { origin: "A2" },
    );
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Current Stock"],
      [["P001", 25, "Shop count"]],
      { origin: "A2" },
    );

    const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const reparsed = XLSX.read(out, { type: "buffer" });
    const parsed = parseTemplateWorkbook(reparsed);

    expect(parsed.sales!.grandTotal).toBe(150);
    // Name resolved from the Products sheet — the Sales sheet has no name column.
    expect(parsed.sales!.products[0].name).toBe("Signal Light");
    expect(parsed.sales!.products[0].stockouts?.["2026-04"]).toBe(true);
    expect(parsed.sales!.products[0].openingStock?.["2026-03"]).toBe(100);
    expect(parsed.sales!.products[0].closingStock?.["2026-03"]).toBe(30);
    expect(parsed.sales!.products[0].dataQuality?.["2026-03"]).toBe("reconciles");
    expect(parsed.reconciliation).toEqual({ checked: 2, reconciles: 2, discrepancy: 0 });
    // Current Stock: name resolved from the Products catalogue.
    expect(parsed.currentStock!.products[0]).toEqual({
      code: "P001",
      name: "Signal Light",
      qty: 25,
      note: "Shop count",
    });
    expect(parsed.orders!.totals.projected).toBe(150);
    expect(parsed.orders!.totals.order).toBe(300);
    expect(parsed.stockoutMonths).toBe(1);
  });

  it("parses the Purchases sheet of the real template", () => {
    const wb = XLSX.read(fs.readFileSync(templatePath), { type: "buffer" });
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Products"],
      [["P001", "Signal Light", "Pic-13", "Electrical", 250, "Senlo", "pcs"]],
      { origin: "A2" },
    );
    XLSX.utils.sheet_add_aoa(
      wb.Sheets["Purchases"],
      [
        ["PO-101", "P001", "Signal Light", "2026-01-10", 500, "sea", "2026-01-25", "2026-03-01", "2026-03-05", "received", ""],
        ["PO-102", "P001", "", "2026-11-20", 800, "air", "", "2027-01-10", "", "shipped", ""],
      ],
      { origin: "A2" },
    );

    const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const reparsed = XLSX.read(out, { type: "buffer" });
    const parsed = parseTemplateWorkbook(reparsed);

    expect(parsed.purchaseOrders).not.toBeNull();
    expect(parsed.purchaseOrders!.orders).toHaveLength(2);
    const first = parsed.purchaseOrders!.orders[0];
    expect(first.ref).toBe("PO-101");
    expect(first.orderDate).toBe("2026-01-10");
    expect(first.qty).toBe(500);
    expect(first.mode).toBe("sea");
    expect(first.etaDate).toBe("2026-03-01");
    expect(first.status).toBe("received");
    expect(parsed.purchaseOrders!.orders[1].mode).toBe("air");
    expect(parsed.purchaseOrders!.orders[1].status).toBe("shipped");
  });
});

describe("template without a Purchases sheet", () => {
  it("returns purchaseOrders null instead of failing", () => {
    const parsed = parseTemplateWorkbook(workbook({ Products: products, Sales: sales, Orders: orders }));
    expect(parsed.purchaseOrders).toBeNull();
    expect(parsed.currentStock).toBeNull();
  });
});

describe("lite Sales sheet (v3 — no Product Name, closing stock only)", () => {
  const liteSales = [
    ["Product Code", "Month", "Units Sold", "Closing Stock", "Out of Stock?"],
    ["P001", "2026-03", 120, 30, "No"],
    ["P001", "2026-04", 0, 0, "Yes"],
    ["P002", "2026-03", 45, null, "No"], // closing unknown — blank stays blank
  ];

  it("parses the lite layout and resolves names from the Products sheet", () => {
    const parsed = parseTemplateWorkbook(
      workbook({ Products: products, Sales: liteSales, Orders: orders }),
    );
    expect(parsed.sales).not.toBeNull();
    expect(parsed.sales!.products).toHaveLength(2);
    expect(parsed.sales!.grandTotal).toBe(165);
    expect(parsed.sales!.invalid).toHaveLength(0);
    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.name).toBe("Signal Light"); // from the Products catalogue
    expect(p001.months).toEqual({ "2026-03": 120, "2026-04": 0 });
    expect(p001.closingStock).toEqual({ "2026-03": 30, "2026-04": 0 });
    expect(p001.stockouts).toEqual({ "2026-04": true });
    // Closing stock unknown stays null — never a fake zero.
    const p002 = parsed.sales!.products.find((p) => p.code === "P002")!;
    expect(p002.closingStock?.["2026-03"]).toBeUndefined();
  });

  it("never flags a closing-only row as a reconciliation discrepancy", () => {
    const parsed = parseTemplateWorkbook(
      workbook({ Products: products, Sales: liteSales, Orders: orders }),
    );
    const p001 = parsed.sales!.products.find((p) => p.code === "P001")!;
    expect(p001.dataQuality?.["2026-03"]).toBe("ok");
    expect(parsed.reconciliation).toEqual({ checked: 0, reconciles: 0, discrepancy: 0 });
    expect(parsed.warnings.some((w) => /do not balance/.test(w))).toBe(false);
  });

  it("still reconciles when Opening or Received is filled alongside Closing", () => {
    // Full v3 header (9 columns): one lite row (opening/received blank),
    // one row with movement columns that does not balance.
    const full = [
      ["Product Code", "Month", "Units Sold", "Closing Stock", "Out of Stock?", "Opening Stock", "Received (this month)", "Adjustments", "Notes"],
      ["P002", "2026-03", 45, 15, "No", null, null, null, null],
      ["P002", "2026-04", 10, 55, "No", 60, null, null, null], // 60 - 10 = 50 ≠ 55
    ];
    const parsed = parseTemplateWorkbook(
      workbook({ Products: products, Sales: full, Orders: orders }),
    );
    const p002 = parsed.sales!.products.find((p) => p.code === "P002")!;
    expect(p002.dataQuality?.["2026-03"]).toBe("ok"); // closing-only row
    expect(p002.dataQuality?.["2026-04"]).toBe("discrepancy");
    expect(parsed.reconciliation).toEqual({ checked: 1, reconciles: 0, discrepancy: 1 });
    expect(parsed.warnings.some((w) => /do not balance/.test(w))).toBe(true);
  });

  it("keeps detection as a template workbook (Sales + Orders headers)", () => {
    expect(isTemplateWorkbook(workbook({ Products: products, Sales: liteSales, Orders: orders }))).toBe(true);
  });
});
