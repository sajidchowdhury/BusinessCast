# SPEC — Festival Sales Planner (draft v0.1)

Status: draft. Step 0 asks up to 10 clarifying questions before this becomes
final; section order below follows the build guide.

## 1. Login and business
Supabase email login. Business setup form: name, category, currency, supplier
countries. Row-level security on every table: a user only sees their own
business data. Screens: /login, /business-setup.

## 2. Excel import
Import data/totalsalemonthwise.xls (old .xls, months as columns, skip "Total"
rows and the grand total; product code is the key) and
data/Updated_Yearly_Order_List_-_with_CP.xlsx (6 sheets, 4 rows per product:
Projected, Order, Will Receive, Actual). Preview with errors before saving.
Screen to link order-file products to sales-file picture codes (picture numbers
repeat, so they cannot identify a product alone). Re-importing must not
duplicate data. Sanity target: total = 1,359,613 units over 24 months.
Tables: sales, orders, product_links, imports.

## 3. Products and dashboard
Product list + product page: 24-month sales chart, year comparison, orders,
arriving stock, cost price, supplier. ABC ranking by units. Manual product
creation. Screens: /products, /products/[id].

## 4. Calendars and settings
Editable calendars: Bangladesh festivals/holidays and China factory closures
for 2025-2027. Settings: production days, shipping days, customs days,
stock-ready days before festival, deposit percent; overrides per supplier.
Screens: /calendar, /settings.

## 5. Forecast
Pure functions with tests.
- base = median monthly sales of last 12 months, excluding out-of-stock months
- festival index = pre-festival-window sales / base, averaged over past years,
  matched by festival date (not calendar month), clamped to 0.5-3
- forecast = base x index x optional growth %
- order qty = forecast + safety stock - current stock - arriving stock, min 0
- range from backtesting (forecast 2026 from 2025); confidence High/Medium/Low
  by months of history; new items use manual estimates.
Show every number used so the user can verify by hand.

## 6. Order and money timeline
Work backwards from each festival: ready date = festival - stock-ready days;
order date = ready date - production - shipping - customs; add China closure
days overlapping production and Bangladesh closure days overlapping customs.
Investment = qty x cost price, split deposit/balance with due dates. Status:
On time / Urgent / Late. Export order list to Excel by supplier.
Screen: /timeline.

## 7. Marketing panel
Per product: target customer, offer ideas with margin check (never sell below
cost without warning), Bangla + English captions for Facebook/Instagram, ad
text, image brief, 30-second video script. Anthropic API from the server only;
playbook notes in docs/playbooks; results cached so nothing is generated twice.
Screen: /products/[id]/marketing.

## 8. AI assistant
Chat answering questions like "what should I order for Puja?" by calling
read-only functions (sales summary, forecast, timeline). Send summaries, never
whole tables. Monthly usage limit per business. Its numbers must match the
screens exactly. Screen: /assistant.

## 9. Launch
Security rule review, secrets hidden, backups, error messages, mobile support,
Vercel deployment guide. Done when used for one real order plan.
