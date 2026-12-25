/**
 * Phase 8: settingsFromRow — the snake_case DB row → BusinessSettings
 * mapping every screen starts from. Covers the null-row defaults, the
 * field mapping, numeric-string tolerance, and the per-field fallbacks
 * for garbage numbers and malformed dates.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, settingsFromRow } from "./settings";

describe("settingsFromRow", () => {
  it("returns the defaults for a missing row (null / undefined)", () => {
    expect(settingsFromRow(null)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFromRow(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFromRow(null)).not.toBe(DEFAULT_SETTINGS); // a fresh copy
  });

  it("returns the defaults for an empty row object", () => {
    expect(settingsFromRow({})).toEqual(DEFAULT_SETTINGS);
  });

  it("maps the snake_case row onto every field", () => {
    const settings = settingsFromRow({
      safety_stock_days: 20,
      festival_window_days: 45,
      growth_percent: 5,
      stock_ready_days: 10,
      production_days: 25,
      customs_days: 5,
      sea_shipping_days: 40,
      air_shipping_days: 9,
      deposit_percent: 25,
      eid_fitr_date: "2027-03-11T00:00:00+00:00",
      eid_azha_date: "2027-05-18",
      durga_puja_date: "2027-10-09",
    });
    expect(settings.safetyStockDays).toBe(20);
    expect(settings.festivalWindowDays).toBe(45);
    expect(settings.growthPercent).toBe(5);
    expect(settings.stockReadyDays).toBe(10);
    expect(settings.productionDays).toBe(25);
    expect(settings.customsDays).toBe(5);
    expect(settings.seaShippingDays).toBe(40);
    expect(settings.airShippingDays).toBe(9);
    expect(settings.depositPercent).toBe(25);
    expect(settings.eidFitrDate).toBe("2027-03-11"); // timestamp sliced to ISO date
    expect(settings.eidAzhaDate).toBe("2027-05-18");
    expect(settings.durgaPujaDate).toBe("2027-10-09");
  });

  it("accepts numeric strings (numeric columns can arrive as text)", () => {
    const settings = settingsFromRow({ sea_shipping_days: "38", air_shipping_days: "6" });
    expect(settings.seaShippingDays).toBe(38);
    expect(settings.airShippingDays).toBe(6);
  });

  it("falls back per field on garbage numbers and malformed dates", () => {
    const settings = settingsFromRow({
      safety_stock_days: "abc",
      production_days: "30 days",
      eid_fitr_date: "March 11",
      eid_azha_date: "2027-3-18", // not zero-padded → malformed
      durga_puja_date: "",
    });
    expect(settings.safetyStockDays).toBe(DEFAULT_SETTINGS.safetyStockDays);
    expect(settings.productionDays).toBe(DEFAULT_SETTINGS.productionDays);
    expect(settings.eidFitrDate).toBe(DEFAULT_SETTINGS.eidFitrDate);
    expect(settings.eidAzhaDate).toBe(DEFAULT_SETTINGS.eidAzhaDate);
    expect(settings.durgaPujaDate).toBe(DEFAULT_SETTINGS.durgaPujaDate);
  });

  it("reads a null numeric column as 0 (Number(null) is finite) — shipped behaviour", () => {
    // Documented on purpose: a NULL festival_window_days in the DB yields 0,
    // not the default. Real rows always carry values (0005 columns have
    // defaults), so this edge only fires on hand-edited tables.
    expect(settingsFromRow({ festival_window_days: null }).festivalWindowDays).toBe(0);
  });
});
