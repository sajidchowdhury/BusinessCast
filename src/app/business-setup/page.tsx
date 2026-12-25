"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  BUSINESS_CATEGORIES,
  CURRENCIES,
  type Business,
} from "@/lib/types";
import SignOutButton from "@/components/sign-out-button";

export default function BusinessSetupPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [existing, setExisting] = useState<Business | null>(null);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [currency, setCurrency] = useState<string>("BDT");
  const [countries, setCountries] = useState("China");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login");
        return;
      }
      setUserId(user.id);
      const { data, error } = await supabase
        .from("businesses")
        .select("*")
        .eq("owner_id", user.id)
        .maybeSingle();
      if (error) {
        setError(error.message);
        setChecking(false);
        return;
      }
      if (data) {
        const b = data as Business;
        setExisting(b);
        setName(b.name);
        setCategory(b.category);
        setCurrency(b.currency);
        setCountries((b.supplier_countries ?? []).join(", "));
      }
      setChecking(false);
    }
    load();
  }, [router]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!userId) return;
    setBusy(true);

    const supplierCountries = countries
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);

    try {
      const supabase = createClient();
      const payload = {
        owner_id: userId,
        name: name.trim(),
        category,
        currency,
        supplier_countries: supplierCountries,
      };
      let dbError: { message: string } | null = null;
      if (existing) {
        const { error } = await supabase
          .from("businesses")
          .update(payload)
          .eq("id", existing.id);
        dbError = error;
      } else {
        const { error } = await supabase.from("businesses").insert(payload);
        dbError = error;
      }
      // Supabase errors are plain objects, not Error instances; wrap them so
      // the catch below can show the real database message.
      if (dbError) throw new Error(dbError.message);
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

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

  if (checking) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-slate-500">Loading...</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md">
        <div className="mb-2 flex items-center justify-end">
          <SignOutButton />
        </div>
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight">
            {existing ? "Edit your business" : "Set up your business"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Each account sees only its own data (row-level security).
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="name"
                className="block text-sm font-medium text-slate-700"
              >
                Business name
              </label>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Dhaka Motorcycle Parts House"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
              />
            </div>

            <div>
              <label
                htmlFor="category"
                className="block text-sm font-medium text-slate-700"
              >
                Category
              </label>
              <select
                id="category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
              >
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="currency"
                className="block text-sm font-medium text-slate-700"
              >
                Currency
              </label>
              <select
                id="currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="countries"
                className="block text-sm font-medium text-slate-700"
              >
                Supplier countries
              </label>
              <input
                id="countries"
                type="text"
                value={countries}
                onChange={(e) => setCountries(e.target.value)}
                placeholder="Comma separated, e.g. China, India"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
              />
              <p className="mt-1 text-xs text-slate-500">
                Comma separated. The first version of this planner is tuned for
                China suppliers.
              </p>
            </div>

            {error && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Saving..." : existing ? "Save changes" : "Save and continue"}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
