# Supabase setup — exact steps

Do these once. Ten minutes.

## 1. Create the project

1. Go to https://supabase.com and sign up / log in (free tier is fine).
2. Click **New project**.
3. Name: `businesscast` (or anything you like). Set a database password and
   keep it safe. Region: pick the one closest to you (e.g. Singapore).
4. Wait for the project to finish creating.

## 2. Get the two keys

1. In the project dashboard open **Project Settings -> API** (left sidebar,
   gear icon).
2. Copy **Project URL** — this is `NEXT_PUBLIC_SUPABASE_URL`.
3. Copy **anon public** key (not the service_role key!) — this is
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Put both into `.env.local` in the project folder:

```
NEXT_PUBLIC_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...long-key...
```

Never commit `.env.local` (it is already gitignored). Never use the
`service_role` key in this app.

## 3. Create the tables + row-level security

1. In the Supabase dashboard open **SQL Editor** (left sidebar).
2. Click **New query**, open
   `supabase/migrations/0001_businesses.sql` from this repo, copy all of it,
   paste it in, press **Run**.
3. You should see "Success. No rows returned". The `businesses` table now
   exists with owner-only row-level security policies.

### 3b. Run the Step 2 migration (imports)

Step 2 adds four tables for the Excel import. Run the second migration the
same way: **SQL Editor -> New query**, open
`supabase/migrations/0002_imports.sql`, copy all of it, press **Run**.

This creates:

- `products` — one row per product, reused by both files (matched by product
  code, picture number, or name).
- `sales_rows` — one row per product per month.
- `order_rows` — projected / order / will receive / actual per product per month.
- `imports` — import history with a SHA-256 file hash and an undo marker.

All four have `owner_id` and owner-only RLS policies, exactly like
`businesses`. Without this migration the dashboard shows "One more setup
step" instead of silently displaying empty totals.

### 3c. Grant the browser role access (0003)

The app saves from the browser as Supabase's `authenticated` role. Some
projects are created with custom default privileges, which leaves that role
unable to touch the tables even though RLS is configured — the save then
fails with `permission denied for table businesses` (42501). Run
`supabase/migrations/0003_grants.sql` the same way. RLS is unchanged; the
grants only let the role execute the query.

You can check whether this is the problem without logging in:

```bash
curl "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/businesses?select=id&limit=1" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY"
```

A `42501 permission denied` response means the grants are missing.

### 3d. Add stockout flags (0004)

Run `supabase/migrations/0004_stockouts.sql` after 0003. It adds two optional
columns to `sales_rows`: `stock_on_hand` and `stockout`. The clean import
template fills them; the forecast uses them to separate observed sales from
true demand. Existing rows keep `stockout = false`.

### 3e. Add stock movements and current stock (0006)

Run `supabase/migrations/0006_stock_movements.sql` after 0004. It adds the
monthly stock columns to `sales_rows` (`opening_stock`, `stock_received`,
`closing_stock`, `other_adjustments`, `data_quality`), a `unit` column to
`products`, and the `stock_snapshots` table for "opening stock now" (Settings
→ Current stock). The new import template fills the stock columns; rows that
do not balance (closing = opening + received − sold + adjustments) are stored
as-is with a `discrepancy` flag — nothing is ever corrected silently. The
forecast page needs this migration before it will load.

### 3f. Add purchase orders and sea/air lead times (0008)

Run `supabase/migrations/0008_purchase_orders.sql` after 0006. It creates the
`purchase_orders` table (China orders: ref, order date, qty, sea/air mode,
ship date, ETA, received date, status) with owner-only RLS, and adds
`sea_shipping_days` / `air_shipping_days` to `business_settings`. A China
order is never demand: open orders (ordered/shipped) with an ETA count as
arriving stock in the forecast, and completed orders power the Settings
lead-time report ("your last 5 sea orders averaged 38 days, setting: 35"),
which only reports — it never changes your settings. The Settings → Purchase
orders card needs this migration before it can save.

## 4. Turn on email login

1. Go to **Authentication -> Sign In / Providers**.
2. **Email** provider must be ON (it is by default).

For testing it is easiest to turn **OFF** "Confirm email" while developing:
**Authentication -> Providers -> Email -> Confirm email = off**. With it off,
new sign-ups get a session immediately and go straight to business setup.
Turn it back on before launch — with it on, users receive a 6-digit/confirm
link that redirects to `/auth/callback` and then to business setup.

## 5. Allow your local app (redirect URLs)

1. **Authentication -> URL Configuration**.
2. Add `http://localhost:3000/auth/callback` to **Redirect URLs**.
   (Later, after deploying to Vercel, also add
   `https://your-app.vercel.app/auth/callback`.)

## 6. Run the app

```bash
npm install
npm run dev
```

Open http://localhost:3000, create an account, fill the business form, and
you should land on the dashboard.

## 7. Verify user isolation (the "done when" of Step 1)

1. Normal window: create account A, fill the business form.
2. Private/incognito window: create account B, fill a different business name.
3. Sign in as A again: A sees only A's business name on the dashboard, never
   B's. (This is enforced in the database by RLS, not just hidden in the UI.)

You can double-check in Supabase **Table Editor**: open `businesses`; with
RLS you (as anon) can view rows only through authenticated user contexts.
