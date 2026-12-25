import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

// The entry point routes by the caller's session, so render per request.
export const dynamic = "force-dynamic";

/**
 * Entry point: send logged-in users to the dashboard,
 * everyone else to the login page.
 */
export default async function Home() {
  if (!isSupabaseConfigured) {
    // Supabase not set up yet: landing page with links instead of auth checks.
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-bold tracking-tight">BusinessCast</h1>
          <p className="mt-2 text-sm text-slate-600">
            Festival sales and import planner for Bangladesh businesses that
            buy from China.
          </p>
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Supabase is not configured yet. Copy{" "}
            <code className="rounded bg-amber-100 px-1">.env.example</code> to{" "}
            <code className="rounded bg-amber-100 px-1">.env.local</code>, add
            your project URL and anon key, then restart the dev server. See{" "}
            <code className="rounded bg-amber-100 px-1">
              docs/SUPABASE_SETUP.md
            </code>
            .
          </div>
          <a
            href="/login"
            className="mt-6 inline-block w-full rounded-lg bg-teal-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-teal-800"
          >
            Go to login
          </a>
        </div>
      </main>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/dashboard");
  } else {
    redirect("/login");
  }
}
