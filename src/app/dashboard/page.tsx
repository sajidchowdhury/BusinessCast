import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import SignOutButton from "@/components/sign-out-button";
import type { Business } from "@/lib/types";

// The dashboard verifies the user server-side on every request — never
// serve it from a static prerender.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  if (!isSupabaseConfigured) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-bold tracking-tight">
            Supabase is not configured
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            See <code className="rounded bg-slate-100 px-1">docs/SUPABASE_SETUP.md</code>{" "}
            and add your keys to{" "}
            <code className="rounded bg-slate-100 px-1">.env.local</code>.
          </p>
        </div>
      </main>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: business } = await supabase
    .from("businesses")
    .select("*")
    .eq("owner_id", user.id)
    .maybeSingle();

  if (!business) {
    // No business profile yet: finish onboarding first.
    redirect("/business-setup");
  }

  const b = business as Business;

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="flex items-center justify-between py-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {b.name}
          </h1>
          <p className="text-sm text-slate-600">
            Dashboard · signed in as {user.email}
          </p>
        </div>
        <SignOutButton />
      </header>

      <section className="mt-4 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Category
          </p>
          <p className="mt-1 text-lg font-semibold">{b.category}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Currency
          </p>
          <p className="mt-1 text-lg font-semibold">{b.currency}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Suppliers
          </p>
          <p className="mt-1 text-lg font-semibold">
            {(b.supplier_countries ?? []).join(", ") || "—"}
          </p>
        </div>
      </section>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold">What is next</h2>
        <ol className="mt-3 space-y-2 text-sm text-slate-600">
          <li>
            <span className="font-medium text-slate-900">Step 2.</span> Excel
            import: monthly sales + yearly order list, with a preview before
            saving and a screen to link order products to sales codes.
          </li>
          <li>
            <span className="font-medium text-slate-900">Step 3.</span> Products
            and dashboard: 24-month sales charts, ABC ranking, cost price.
          </li>
          <li>
            <span className="font-medium text-slate-900">Step 4.</span>{" "}
            Bangladesh and China holiday calendars + editable lead-time
            settings.
          </li>
          <li>
            <span className="font-medium text-slate-900">Step 5.</span>{" "}
            Festival forecast with error ranges and confidence labels.
          </li>
        </ol>
        <p className="mt-4 text-xs text-slate-500">
          Progress is tracked in <code>docs/PROGRESS.md</code>. Specs live in{" "}
          <code>docs/SPEC.md</code>.
        </p>
      </section>
    </main>
  );
}
