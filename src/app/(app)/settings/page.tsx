import { createClient } from "@/lib/supabase/server";
import { settingsFromRow } from "@/lib/settings";
import SettingsForm from "./settings-form";
import CurrentStockCard from "./current-stock";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("business_settings")
    .select("*")
    .maybeSingle();

  if (error) {
    const missing = /relation .* does not exist|42P01|42703/i.test(error.message);
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-lg font-bold text-amber-900">
          {missing ? "One more setup step" : "Could not load settings"}
        </h1>
        <p className="mt-2 text-sm text-amber-800">
          {missing
            ? "The settings table is not in your database yet. Run supabase/migrations/0005_settings.sql in the Supabase SQL Editor, then refresh this page."
            : error.message}
        </p>
        <a
          href="https://supabase.com/dashboard/project/_/sql"
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-block rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800"
        >
          Open the Supabase SQL Editor
        </a>
      </section>
    );
  }

  const settings = settingsFromRow(data);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Forecast assumptions, festival dates and the order timeline. Changes apply to
          every forecast immediately.
        </p>
      </header>

      <SettingsForm initial={settings} />

      <CurrentStockCard />
    </div>
  );
}
