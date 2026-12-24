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

## 3. Create the table + row-level security

1. In the Supabase dashboard open **SQL Editor** (left sidebar).
2. Click **New query**, open
   `supabase/migrations/0001_businesses.sql` from this repo, copy all of it,
   paste it in, press **Run**.
3. You should see "Success. No rows returned". The `businesses` table now
   exists with owner-only row-level security policies.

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
