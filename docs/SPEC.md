# SPEC — Festival Sales Planner (draft v0.1)

Status: draft. Step 0 asks up to 10 clarifying questions before this becomes
final; section order below follows the build guide.

## Architecture — five connected engines

The planner is five engines over one shared data model, not one large
calculator. Each engine owns its formulas and exposes a small, testable
contract; screens read from the engines and never reach into each other's
internals.

| Engine | Owns | Reads | Writes |
|--------|------|-------|--------|
| Event & Holiday | festival dates, Bangladesh holidays, China factory closures | settings | calendar events |
| Demand Forecasting | baseline demand, festival index, lost-sales adjustment, confidence | sales rows, stockout flags, calendar | forecast rows |
| Inventory | on-hand, arriving, safety stock, purchase quantity | forecast, stock, orders | purchase suggestions |
| Logistics | air / sea / delivery lead times, production + shipping + customs | settings, calendar | delivery dates |
| Procurement & Capital | order deadlines, deposit / balance, investment, alerts | inventory, logistics, cost prices | order plan, alerts |

Shared keys are `product_id`, `month` (YYYY-MM), and `festival_id`. Every
engine returns the numbers it used, so the screens can show the arithmetic
instead of a black-box result.

## 1. Login and business
Supabase email login. Business setup form: name, category, currency, supplier
countries. Row-level security on every table: a user only sees their own
business data. Screens: /login, /business-setup.

## 2. Excel import
Import data/totalsalemonthwise.xls (old .xls, months as columns, skip "Total"
rows and the grand total; product code is the key) and
data/Updated_Yearly_Order_List_-_with_CP.xlsx (6 sheets, 4 rows per product:
Projected, Order, Will Receive, Actual). Preview with errors before saving;
invalid rows show a reason and are never silently skipped. Re-importing must
not duplicate data. Sanity target: total = 1,359,613 units over 24 months.
Products from both files are matched by code, then picture number, then name;
suspected duplicate names/pictures are flagged for the user to keep or skip.
Tables: products, sales_rows, order_rows, imports (history + undo).

Recommended input: `public/templates/BusinessCast_Import_Template.xlsx` — one
row per product per month with fixed headers. The original files remain
supported; the template parser reads Products, Sales, Orders and Stockouts.

## 3. Products and dashboard
Product list + product page: 24-month sales chart, year comparison, orders,
arriving stock, cost price, supplier. ABC ranking by units. Manual product
creation. Screens: /products, /products/[id].

## 4. Calendars and settings
Editable calendars: Bangladesh festivals/holidays and China factory closures
for 2025-2027. Settings: production days, shipping days, customs days,
stock-ready days before festival, deposit percent; overrides per supplier.
Screens: /calendar, /settings.

## 5. Demand Forecasting Engine
Pure functions with tests.
- base = median monthly demand of the last 12 months, excluding censored months
- festival index = pre-festival-window demand / base, averaged over past years,
  matched by festival date (not calendar month), clamped to 0.5-3
- forecast = base x index x optional growth %
- order qty = forecast + safety stock - current stock - arriving stock, min 0
- range from backtesting (forecast 2026 from 2025); confidence High/Medium/Low
  by months of history; new items use manual estimates.
Show every number used so the user can verify by hand.

### Lost sales are not demand (rule from day one)
A month with zero or low sales is not automatically low demand. If the
product was out of stock, observed sales are censored: true demand was at
least what was sold, and probably more. The engine keeps two series per
product-month:

- observed sales — what the file says;
- demand estimate — what the model believes was demanded.

A month is marked censored when inventory was zero, or when the user marks it
"out of stock". For those months the demand estimate is imputed from the
non-censored baseline x the festival/seasonality index, and
`lost_sales = max(0, demand_estimate - observed_sales)`. The forecast uses
the demand estimate, never raw observed sales. The product page shows both
numbers and the adjustment, with lower confidence when many months are
censored.

The current order file's "Present Stock / Actual Sales" column is blank, so
v1 starts with manual stockout flags and never guesses a stockout. When
stock snapshots are imported, the Inventory Engine derives censored months
from `on_hand <= 0` and the two sources are reconciled in the UI.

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
