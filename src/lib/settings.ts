/** Per-business forecast and lead-time settings, with safe defaults. */
export interface BusinessSettings {
  safetyStockDays: number;
  festivalWindowDays: number;
  growthPercent: number;
  stockReadyDays: number;
  productionDays: number;
  customsDays: number;
  /**
   * China-to-Bangladesh sea days: the timeline's sea order-by date and the
   * PO lead-time report baseline (Phase 6, migrations 0008 + 0009).
   */
  seaShippingDays: number;
  /** China-to-Bangladesh air days: the timeline's air order-by date. */
  airShippingDays: number;
  depositPercent: number;
  eidFitrDate: string;
  eidAzhaDate: string;
  durgaPujaDate: string;
}

export const DEFAULT_SETTINGS: BusinessSettings = {
  safetyStockDays: 15,
  festivalWindowDays: 60,
  growthPercent: 0,
  stockReadyDays: 14,
  productionDays: 30,
  customsDays: 7,
  seaShippingDays: 35,
  airShippingDays: 7,
  depositPercent: 30,
  eidFitrDate: "2027-03-10",
  eidAzhaDate: "2027-05-17",
  durgaPujaDate: "2027-10-08",
};

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function date(value: unknown, fallback: string): string {
  const s = String(value ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : fallback;
}

export function settingsFromRow(row: Record<string, unknown> | null | undefined): BusinessSettings {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    safetyStockDays: num(row.safety_stock_days, DEFAULT_SETTINGS.safetyStockDays),
    festivalWindowDays: num(row.festival_window_days, DEFAULT_SETTINGS.festivalWindowDays),
    growthPercent: num(row.growth_percent, DEFAULT_SETTINGS.growthPercent),
    stockReadyDays: num(row.stock_ready_days, DEFAULT_SETTINGS.stockReadyDays),
    productionDays: num(row.production_days, DEFAULT_SETTINGS.productionDays),
    customsDays: num(row.customs_days, DEFAULT_SETTINGS.customsDays),
    seaShippingDays: num(row.sea_shipping_days, DEFAULT_SETTINGS.seaShippingDays),
    airShippingDays: num(row.air_shipping_days, DEFAULT_SETTINGS.airShippingDays),
    depositPercent: num(row.deposit_percent, DEFAULT_SETTINGS.depositPercent),
    eidFitrDate: date(row.eid_fitr_date, DEFAULT_SETTINGS.eidFitrDate),
    eidAzhaDate: date(row.eid_azha_date, DEFAULT_SETTINGS.eidAzhaDate),
    durgaPujaDate: date(row.durga_puja_date, DEFAULT_SETTINGS.durgaPujaDate),
  };
}
