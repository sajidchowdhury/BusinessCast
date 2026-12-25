# Festival Sales Planner

Stack: Next.js (TypeScript), Supabase, Tailwind.
Docs: docs/SPEC.md (features), docs/PROGRESS.md (status).
Read only the SPEC section for the current step.

Rules:
- All totals, forecasts and dates are plain code with tests. No AI for math.
- Every table has business_id/owner scoping and row-level security.
- Holidays, lead times and percentages are editable settings, never hard-coded.
- Never print whole data files. Show at most 10 rows.
- After each step: run tests, update PROGRESS.md (max 10 lines), commit.
