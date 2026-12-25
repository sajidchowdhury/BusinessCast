import { describe, expect, it } from "vitest";
import { buildTimeline, type ShutdownWindow } from "./timeline";

// Defaults from migration 0005/0008 (the roadmap worked example).
const settings = {
  stockReadyDays: 14,
  productionDays: 30,
  seaShippingDays: 35,
  airShippingDays: 7,
  customsDays: 7,
};

// Chinese New Year 2027 falls on Feb 6; factories close Jan 25 - Feb 22
// (seed row in migration 0007 / calendar-defaults.ts).
const CNY_2027: ShutdownWindow[] = [
  { name: "Chinese New Year", startDate: "2027-01-25", endDate: "2027-02-22" },
];

describe("buildTimeline — dual chain math (no closures)", () => {
  it("works backwards from the festival separately for sea and air", () => {
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings);
    // need_by = Mar 10 - 14 = Feb 24; arrive = Feb 24 - 7 customs = Feb 17.
    expect(plan.stockReadyDate).toBe("2027-02-24");
    // Sea: ship by Feb 17 - 35 = Jan 13; order by Jan 13 - 30 = Dec 14.
    expect(plan.chains.sea.naiveOrderDate).toBe("2026-12-14");
    expect(plan.chains.sea.orderDate).toBe("2026-12-14");
    // Air: ship by Feb 17 - 7 = Feb 10; order by Feb 10 - 30 = Jan 11.
    expect(plan.chains.air.naiveOrderDate).toBe("2027-01-11");
    expect(plan.chains.air.orderDate).toBe("2027-01-11");
    // Both chains share the fixed anchors.
    expect(plan.chains.sea.steps.at(-2)?.date).toBe("2027-02-24");
    expect(plan.chains.air.steps.at(-2)?.date).toBe("2027-02-24");
    expect(plan.chains.sea.steps).toHaveLength(6);
    expect(plan.chains.air.steps).toHaveLength(6);
  });

  it("shifts nothing when no closure is given", () => {
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings, []);
    expect(plan.chains.sea.shutdownShiftDays).toBe(0);
    expect(plan.chains.air.shutdownShiftDays).toBe(0);
    expect(plan.chains.sea.warnings).toHaveLength(0);
    expect(plan.chains.air.warnings).toHaveLength(0);
  });

  it("flags each chain On time / Urgent / Late from today", () => {
    // Today Dec 25: sea order Dec 14 is 11 days overdue; air Jan 11 is 17 days away.
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings);
    expect(plan.chains.sea.status).toBe("Late");
    expect(plan.chains.sea.daysToOrder).toBe(-11);
    expect(plan.chains.air.status).toBe("On time");
    expect(plan.chains.air.daysToOrder).toBe(17);
    expect(plan.status).toBe("Late"); // the more urgent chain
    expect(plan.primary).toBe("sea"); // earliest order date binds
  });

  it("flags urgent inside 14 days for either chain", () => {
    const plan = buildTimeline("2027-03-10", "2027-01-03", settings);
    expect(plan.chains.air.daysToOrder).toBe(8);
    expect(plan.chains.air.status).toBe("Urgent");
    expect(plan.chains.sea.status).toBe("Late");
  });

  it("is on time on both chains when the festival is far away", () => {
    const plan = buildTimeline("2027-10-08", "2027-01-01", settings);
    expect(plan.chains.sea.status).toBe("On time");
    expect(plan.chains.air.status).toBe("On time");
    expect(plan.status).toBe("On time");
    expect(plan.primary).toBe("sea");
  });
});

describe("buildTimeline — China shutdown shift (roadmap §4 example)", () => {
  it("leaves the sea chain alone when production clears the closure", () => {
    // Sea production window Dec 14 -> Jan 13 ends before CNY starts Jan 25:
    // "the sea chain above already clears it".
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings, CNY_2027);
    expect(plan.chains.sea.orderDate).toBe("2026-12-14");
    expect(plan.chains.sea.shutdownShiftDays).toBe(0);
    expect(plan.chains.sea.warnings).toHaveLength(0);
  });

  it("pulls the air order back across the CNY closure and warns", () => {
    // Air production window Jan 11 -> Feb 10 collides with Jan 25 - Feb 22.
    // Shift = closure days inside [order_by, need_by] = 29 -> order Dec 13,
    // before the factories close. The roadmap's illustrative "Dec 14" uses
    // rounded numbers; the app computes with the exact seed window.
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings, CNY_2027);
    expect(plan.chains.air.shutdownShiftDays).toBe(29);
    expect(plan.chains.air.orderDate).toBe("2026-12-13");
    expect(plan.chains.air.naiveOrderDate).toBe("2027-01-11");

    expect(plan.chains.air.warnings).toHaveLength(1);
    const warning = plan.chains.air.warnings[0];
    expect(warning.shutdownName).toBe("Chinese New Year");
    expect(warning.windowStart).toBe("2027-01-25");
    expect(warning.windowEnd).toBe("2027-02-22");
    expect(warning.overlapDays).toBe(17); // Jan 25 - Feb 10 of production
    expect(warning.message).toContain("order by 2026-12-13 instead of 2027-01-11");
    expect(warning.message).toContain("Chinese New Year closure");

    // The shifted order date's step note explains the pull.
    expect(plan.chains.air.steps[0].note).toContain("29 days earlier");
  });

  it("makes the air chain the primary (earliest) order date after the shift", () => {
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings, CNY_2027);
    expect(plan.chains.air.orderDate < plan.chains.sea.orderDate).toBe(true);
    expect(plan.primary).toBe("air");
  });

  it("shifts a sea chain too when its production window collides", () => {
    // Eid-ul-Azha 2027 (May 17): sea order Feb 20, production Feb 20 -> Mar 22
    // clips the tail of CNY (Feb 20-22 = 3 days) -> order Feb 17.
    // Air production Mar 20 -> Apr 19 is clear -> order stays Mar 20.
    const plan = buildTimeline("2027-05-17", "2027-01-01", settings, CNY_2027);
    expect(plan.chains.sea.naiveOrderDate).toBe("2027-02-20");
    expect(plan.chains.sea.shutdownShiftDays).toBe(3);
    expect(plan.chains.sea.orderDate).toBe("2027-02-17");
    expect(plan.chains.sea.warnings).toHaveLength(1);
    expect(plan.chains.air.orderDate).toBe("2027-03-20");
    expect(plan.chains.air.shutdownShiftDays).toBe(0);
    expect(plan.primary).toBe("sea");
  });

  it("counts distinct closure days when two windows overlap", () => {
    const windows: ShutdownWindow[] = [
      { name: "Chinese New Year", startDate: "2027-01-25", endDate: "2027-02-22" },
      { name: "Extended closure", startDate: "2027-02-10", endDate: "2027-03-05" },
    ];
    // Air: order Jan 11; closures clipped to [order_by, need_by] give
    // Jan 25 - Feb 24 = 31 distinct days -> order Dec 11.
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings, windows);
    expect(plan.chains.air.shutdownShiftDays).toBe(31);
    expect(plan.chains.air.orderDate).toBe("2026-12-11");
    // Both overlapping closures are named in the warnings.
    expect(plan.chains.air.warnings).toHaveLength(2);
  });

  it("ignores a closure that falls entirely inside shipping/customs", () => {
    // A closure after production is done must not shift the order.
    const late: ShutdownWindow[] = [
      { name: "Golden Week", startDate: "2027-10-01", endDate: "2027-10-07" },
    ];
    // Durga Puja Oct 8 with stock-ready 0 would be absurd; use a festival
    // whose production finishes in August so Golden Week only hits transit.
    const plan = buildTimeline("2027-11-20", "2027-01-01", settings, late);
    // Sea production: need_by Nov 6, arrive Oct 30, ship Sep 25, order Aug 26.
    expect(plan.chains.sea.naiveOrderDate).toBe("2027-08-26");
    expect(plan.chains.sea.shutdownShiftDays).toBe(0);
    expect(plan.chains.sea.warnings).toHaveLength(0);
  });
});
