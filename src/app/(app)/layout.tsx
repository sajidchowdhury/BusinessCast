import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import AppShell from "@/components/app-shell";
import {
  FESTIVALS,
  daysBetween,
  nextFestival,
  type Festival,
} from "@/lib/festivals";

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

  // Next festival for the sidebar card. Settings dates win; the fixed
  // calendar is the fallback when the settings table does not exist yet.
  const { data: settingsRow } = await supabase
    .from("business_settings")
    .select("eid_fitr_date,eid_azha_date,durga_puja_date")
    .maybeSingle();
  const today = new Date().toISOString().slice(0, 10);
  const dates: Festival[] = settingsRow
    ? [
        {
          kind: "eid_fitr",
          name: "Eid-ul-Fitr",
          date: String(settingsRow.eid_fitr_date).slice(0, 10),
        },
        {
          kind: "eid_azha",
          name: "Eid-ul-Azha",
          date: String(settingsRow.eid_azha_date).slice(0, 10),
        },
        {
          kind: "durga_puja",
          name: "Durga Puja",
          date: String(settingsRow.durga_puja_date).slice(0, 10),
        },
      ]
    : FESTIVALS;
  const next = nextFestival(today, dates);
  const nextFestivalInfo = next
    ? { name: next.name, date: next.date, days: daysBetween(today, next.date) }
    : null;

  return (
    <AppShell
      businessName={business.name}
      email={user.email ?? ""}
      nextFestival={nextFestivalInfo}
    >
      {children}
    </AppShell>
  );
}
