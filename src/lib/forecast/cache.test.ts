import { describe, expect, it } from "vitest";
import type { Festival } from "@/lib/festivals";
import { cacheIsFresh, settingsKey } from "./cache";

const settings = { safetyStockDays: 15, festivalWindowDays: 60, growthPercent: 0 };

const festivals: Festival[] = [
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2026-03-21" },
  { kind: "eid_azha", name: "Eid-ul-Azha", date: "2026-05-27" },
  { kind: "eid_fitr", name: "Eid-ul-Fitr", date: "2027-03-10" },
];

describe("settingsKey", () => {
  it("is stable for the same settings and calendar", () => {
    expect(settingsKey(settings, festivals)).toBe(settingsKey(settings, festivals));
  });

  it("changes when a forecast setting changes", () => {
    const base = settingsKey(settings, festivals);
    expect(settingsKey({ ...settings, festivalWindowDays: 45 }, festivals)).not.toBe(base);
    expect(settingsKey({ ...settings, safetyStockDays: 20 }, festivals)).not.toBe(base);
    expect(settingsKey({ ...settings, growthPercent: 5 }, festivals)).not.toBe(base);
  });

  it("changes when a festival date is edited", () => {
    const base = settingsKey(settings, festivals);
    const moved: Festival[] = festivals.map((f) =>
      f.date === "2027-03-10" ? { ...f, date: "2027-03-11" } : f,
    );
    expect(settingsKey(settings, moved)).not.toBe(base);
  });

  it("ignores the order festivals arrive in", () => {
    const a = settingsKey(settings, festivals);
    const b = settingsKey(settings, [...festivals].reverse());
    expect(a).toBe(b);
  });
});

describe("cacheIsFresh", () => {
  it("is false when there is no cache at all", () => {
    expect(cacheIsFresh(null, "k", "import-1")).toBe(false);
  });

  it("is true only when both the settings key and the import id match", () => {
    const meta = { sourceImportId: "import-1", settingsKey: "k" };
    expect(cacheIsFresh(meta, "k", "import-1")).toBe(true);
    // A new import invalidates the cache even though the settings are unchanged.
    expect(cacheIsFresh(meta, "k", "import-2")).toBe(false);
    // A settings change invalidates it even though the data is unchanged.
    expect(cacheIsFresh(meta, "k2", "import-1")).toBe(false);
  });

  it("treats a missing import id as its own state", () => {
    const meta = { sourceImportId: null, settingsKey: "k" };
    expect(cacheIsFresh(meta, "k", null)).toBe(true);
    expect(cacheIsFresh(meta, "k", "import-1")).toBe(false);
  });
});
