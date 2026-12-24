/**
 * Procurement timeline: work backwards from a festival to the order date.
 * China factory closures and Bangladesh holidays are not applied yet; the
 * Event & Holiday Engine will add them to these steps.
 */
import { addDays, daysBetween } from "./dates";

export interface TimelineStep {
  label: string;
  date: string;
  note: string;
}

export interface TimelinePlan {
  festivalDate: string;
  orderDate: string;
  stockReadyDate: string;
  daysToOrder: number;
  status: "On time" | "Urgent" | "Late";
  steps: TimelineStep[];
}

export interface TimelineSettings {
  stockReadyDays: number;
  productionDays: number;
  shippingDays: number;
  customsDays: number;
}

export function buildTimeline(
  festivalDate: string,
  today: string,
  settings: TimelineSettings,
): TimelinePlan {
  const stockReadyDate = addDays(festivalDate, -settings.stockReadyDays);
  const leadTime =
    settings.productionDays + settings.shippingDays + settings.customsDays;
  const orderDate = addDays(stockReadyDate, -leadTime);

  const productionDone = addDays(orderDate, settings.productionDays);
  const shippingDone = addDays(productionDone, settings.shippingDays);
  const customsDone = addDays(shippingDone, settings.customsDays);

  const steps: TimelineStep[] = [
    {
      label: "Order placed",
      date: orderDate,
      note: "Send the purchase order and pay the deposit.",
    },
    {
      label: "Production done",
      date: productionDone,
      note: `${settings.productionDays} production days.`,
    },
    {
      label: "Shipping done",
      date: shippingDone,
      note: `${settings.shippingDays} shipping days.`,
    },
    {
      label: "Customs cleared",
      date: customsDone,
      note: `${settings.customsDays} customs days.`,
    },
    {
      label: "Stock ready",
      date: stockReadyDate,
      note: `${settings.stockReadyDays} days before the festival.`,
    },
    {
      label: "Festival",
      date: festivalDate,
      note: "Sell.",
    },
  ];

  const daysToOrder = daysBetween(today, orderDate);
  const status: TimelinePlan["status"] =
    daysToOrder < 0 ? "Late" : daysToOrder <= 14 ? "Urgent" : "On time";

  return { festivalDate, orderDate, stockReadyDate, daysToOrder, status, steps };
}
