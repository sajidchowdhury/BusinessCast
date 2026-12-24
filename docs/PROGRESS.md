# PROGRESS

- Auth hardening (step 1): confirm-password on signup, friendly error
  messages with no email enumeration, resend-confirmation button,
  emailRedirectTo to /auth/callback, hardened callback (safe ?next=,
  error params, new vs returning routing), middleware renamed to
  proxy.ts per Next 16 docs, sign-out button on every signed-in page.
- Step 1 (login + business setup + RLS): done. Supabase email auth,
  /business-setup form, businesses table with owner-only RLS policies.
- Step 0 (SPEC Q&A): draft spec written, 10 questions pending.
- Next: answer the Step 0 questions, then Step 2 (Excel import).
