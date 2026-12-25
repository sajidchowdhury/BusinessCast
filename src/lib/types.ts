/** Shared row types for tables we query. */

export interface Business {
  id: string;
  owner_id: string;
  name: string;
  category: string;
  currency: string;
  supplier_countries: string[];
  created_at: string;
  updated_at: string;
}

export const BUSINESS_CATEGORIES = [
  "Motorcycle Parts",
  "Electronics",
  "Clothing",
  "Home Goods",
  "Hardware",
  "Other",
] as const;

export const CURRENCIES = ["BDT", "USD", "EUR", "CNY", "GBP"] as const;
