import { describe, expect, it } from "vitest";
import { buildTimeline } from "./timeline";

const settings = {
  stockReadyDays: 14,
  productionDays: 30,
  shippingDays: 20,
  customsDays: 7,
};

describe("buildTimeline", () => {
  it("works backwards from the festival", () => {
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings);
    // 14 days before the festival, then 57 days of lead time.
    expect(plan.stockReadyDate).toBe("2027-02-24");
    expect(plan.orderDate).toBe("2026-12-29");
    expect(plan.steps).toHaveLength(6);
    expect(plan.steps[0].date).toBe("2026-12-29");
    expect(plan.steps[5].date).toBe("2027-03-10");
    expect(plan.steps[1].date).toBe("2027-01-28");
  });

  it("flags the order as urgent inside 14 days", () => {
    const plan = buildTimeline("2027-03-10", "2026-12-25", settings);
    expect(plan.daysToOrder).toBe(4);
    expect(plan.status).toBe("Urgent");
  });

  it("flags a past order date as late", () => {
    const plan = buildTimeline("2027-01-15", "2027-01-20", settings);
    expect(plan.status).toBe("Late");
    expect(plan.daysToOrder).toBeLessThan(0);
  });

  it("is on time when the order date is comfortably ahead", () => {
    const plan = buildTimeline("2027-10-08", "2027-01-01", settings);
    expect(plan.status).toBe("On time");
  });
});
