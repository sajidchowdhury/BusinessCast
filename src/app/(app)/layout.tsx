import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import AppShell from "@/components/app-shell";

export const dynamic = "force-dynamic";

/**
 * Shared shell for every signed-in screen. Auth and the business profile are
 * checked here once, so individual pages can focus on their data.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-bold tracking-tight">Supabase is not configured</h1>
          <p className="mt-2 text-sm text-slate-600">
            See <code className="rounded bg-slate-100 px-1">docs/SUPABASE_SETUP.md</code> and
            add your keys to <code className="rounded bg-slate-100 px-1">.env.local</code>.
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
    .select("name")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!business) redirect("/business-setup");

  return (
    <AppShell businessName={business.name} email={user.email ?? ""}>
      {children}
    </AppShell>
  );
}
