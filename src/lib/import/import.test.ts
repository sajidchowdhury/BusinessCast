import { describe, expect, it } from "vitest";
import { parseMonthHeader, parseQty, sumMonths } from "./core";
import { parseSalesSheet } from "./sales-parser";
import { parseOrdersSheet } from "./order-parser";
import {
  findDuplicateGroups,
  matchExistingProduct,
  normalizePic,
} from "./duplicates";

describe("parseMonthHeader", () => {
  it("parses numeric headers", () => {
    expect(parseMonthHeader("01/2025")).toBe("2025-01");
    expect(parseMonthHeader("12/2026")).toBe("2026-12");
  });
  it("parses name headers with 2-digit years", () => {
    expect(parseMonthHeader("Jan'27")).toBe("2027-01");
    expect(parseMonthHeader("April'27")).toBe("2027-04");
    expect(parseMonthHeader("Sep’27")).toBe("2027-09");
    expect(parseMonthHeader("Dec 27")).toBe("2027-12");
  });
  it("parses the clean template's YYYY-MM headers", () => {
    expect(parseMonthHeader("2026-03")).toBe("2026-03");
    expect(parseMonthHeader("2026-03-01")).toBe("2026-03");
    expect(parseMonthHeader("2026-13")).toBeNull();
  });
  it("rejects non-months", () => {
    expect(parseMonthHeader("Total")).toBeNull();
    expect(parseMonthHeader("Pic No.")).toBeNull();
    expect(parseMonthHeader("PDT Name")).toBeNull();
  });
});

describe("parseQty", () => {
  it("blank is null, numbers stay, junk errors", () => {
    expect(parseQty(null, "x")).toBeNull();
    expect(parseQty(150, "x")).toBe(150);
    expect(parseQty("2,500", "x")).toBe(2500);
    expect(parseQty("abc", "x")).toMatch(/not a number/);
    expect(parseQty(1.5, "x")).toMatch(/whole number/);
    expect(parseQty(-3, "x")).toMatch(/negative/);
  });
});

describe("parseSalesSheet", () => {
  const header = [
    "", "", "01/2025", "02/2025", "03/2025", "04/2025", "05/2025", "06/2025", "Total",
  ];
  const products = [
    ["", "Signal-Pic 13", 100, 50, 0, 0, 0, 0, 150],
    ["20200800001", "Total", 100, 50, 0, 0, 0, 0, 150],
    ["", "Light-Pic 20", 0, 25, 0, 0, 0, 0, 25],
    ["20200800002", "Total", 0, 25, 0, 0, 0, 0, 25],
  ];
  it("reads pairs, extracts code and pic, skips grand total", () => {
    const rows = [
      ["", "", "", "", "MONTH WISE"],
      header,
      ...products,
      ["Total", "", 100, 75, 0, 0, 0, 0, 175], // grand-total row
    ];
    const parsed = parseSalesSheet(rows);
    expect(parsed.products).toHaveLength(2);
    expect(parsed.products[0].name).toBe("Signal");
    expect(parsed.products[0].picNo).toBe("Pic-13");
    expect(parsed.products[0].code).toBe("20200800001");
    expect(parsed.grandTotal).toBe(175);
    expect(parsed.grandTotalFromFile).toBe(175);
    expect(parsed.structuralSkipped).toBeGreaterThanOrEqual(1); // grand-total row
    expect(parsed.invalid).toHaveLength(0);
  });
  it("reports invalid month values instead of skipping silently", () => {
    const rows = [header, ["", "Broken-Pic 1", "abc", 10, 0, 0, 0, 0, 10]];
    const parsed = parseSalesSheet(rows);
    expect(parsed.products).toHaveLength(0);
    expect(parsed.invalid).toHaveLength(1);
    expect(parsed.invalid[0].reason).toMatch(/not a number/);
  });
});

describe("parseOrdersSheet", () => {
  const header = [
    "", "", "SL No.", "Pic No.", "PDT Name", "CP", "Supplier", "Particulars",
    "Jan'27", "Feb'27", "Total",
  ];
  it("reads a 4-row block and tracks the range", () => {
    const rows = [
      [], ["", "", "Sheet Title"], ["", "", "High Range"], header,
      ["", "", "1", "Pic- 724", "BX2 GT", 2836.64, "Senlo", "Projected", 150, 80, 230],
      ["", "", "", "", "", "", "", "Order", 300, "", 300],
      ["", "", "", "", "", "", "", "Will Receive", "", 100, 100],
      ["", "", "", "", "", "", "", "Present Stock / Actual Sales", "", "", ""],
    ];
    const parsed = parseOrdersSheet(rows, "Light Item");
    expect(parsed.products).toHaveLength(1);
    const p = parsed.products[0];
    expect(p.name).toBe("BX2 GT");
    expect(p.picNo).toBe("Pic- 724");
    expect(p.priceRange).toBe("High Range");
    expect(p.cp).toBe(2836.64);
    expect(p.supplier).toBe("Senlo");
    expect(p.kinds.projected?.["2027-01"]).toBe(150);
    expect(p.kinds.order?.["2027-01"]).toBe(300);
    expect(p.kinds.will_receive?.["2027-02"]).toBe(100);
    expect(p.kinds.actual).toBeUndefined();
    expect(parsed.totals.projected).toBe(230);
    expect(parsed.totals.order).toBe(300);
    expect(parsed.invalid).toHaveLength(0);
  });
  it("handles an opener that carries Projected values itself", () => {
    const rows = [
      header,
      ["", "", "", "", "BikeX-1", "", "Lock Dongguan", "Projected", 0, 250, 250],
      ["", "", "", "", "", "", "", "Order", "", "", ""],
    ];
    const parsed = parseOrdersSheet(rows, "Lock Item");
    expect(parsed.products).toHaveLength(1);
    expect(parsed.products[0].kinds.projected?.["2027-02"]).toBe(250);
  });
  it("treats bare values on an opener with no Projected row as projected", () => {
    const rows = [
      header,
      ["", "", "1", "Pic- 180", "Moto LED", "", "", "", 0, 0, 0],
      ["", "", "2", "Pic-183", "M8 C Grade", 230.88, "Samphy", "Projected", 1500, 1000, 2500],
    ];
    const parsed = parseOrdersSheet(rows, "Light Item");
    expect(parsed.products).toHaveLength(2);
    expect(parsed.products[0].kinds.projected?.["2027-01"]).toBe(0);
    expect(parsed.products[1].kinds.projected?.["2027-01"]).toBe(1500);
  });
  it("skips section titles without silently losing data rows", () => {
    const rows = [
      header,
      ["", "", "", "Others- Gripper"],
      ["", "", "High Range"],
      ["", "", "1", "Pic- 509", "Heated Grip", 1139.26, "", "Projected", 10, 0, 10],
    ];
    const parsed = parseOrdersSheet(rows, "Others");
    expect(parsed.products).toHaveLength(1);
    expect(parsed.products[0].name).toBe("Heated Grip");
    expect(parsed.structuralSkipped).toBeGreaterThanOrEqual(2);
  });
});

describe("duplicates", () => {
  it("groups by normalized pic and name", () => {
    const products = [
      { name: "M4 Ultra", picNo: "Pic-716" },
      { name: "M4 Pro Mini", picNo: "Pic-716" },
      { name: "Signal Light", picNo: "Pic-9" },
      { name: "signal  light", picNo: "Pic-99" },
    ];
    const groups = findDuplicateGroups(products);
    const keys = groups.map((g) => g.key);
    expect(keys).toContain("pic:pic716");
    expect(keys).toContain("name:signal light");
  });
  it("matches existing product by code, pic, then name", () => {
    const existing = [
      { id: "1", name: "Signal", pic_no: "Pic-13", code: "20200800001", source: "sales" },
      { id: "2", name: "BX2 GT", pic_no: "Pic-724", code: null, source: "sales" },
    ];
    expect(matchExistingProduct({ name: "X", picNo: "x", code: "20200800001" }, existing)?.id).toBe("1");
    expect(matchExistingProduct({ name: "Other", picNo: "pic- 724" }, existing)?.id).toBe("2");
    expect(matchExistingProduct({ name: "signal", picNo: null }, existing)?.id).toBe("1");
    expect(matchExistingProduct({ name: "zzz", picNo: "pic-999" }, existing)).toBeNull();
  });
  it("normalizes pics the way users type them", () => {
    expect(normalizePic("Pic- 714")).toBe("pic714");
    expect(normalizePic("pic714")).toBe("pic714");
  });
});

describe("sumMonths", () => {
  it("sums", () => {
    expect(sumMonths({ "2025-01": 100, "2025-02": 50 })).toBe(150);
    expect(sumMonths({})).toBe(0);
  });
});
