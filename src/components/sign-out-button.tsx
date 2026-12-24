"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** Sign-out button shown on every signed-in page. */
export default function SignOutButton({
  variant = "light",
  className = "",
}: {
  variant?: "light" | "dark";
  className?: string;
} = {}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.replace("/login");
      router.refresh();
    } catch (err) {
      // Keep the session; tell the user instead of failing silently.
      console.error("Sign out failed:", err);
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 ${
        variant === "dark"
          ? "border-white/20 text-slate-200 hover:bg-white/10 hover:text-white"
          : "border-slate-300 text-slate-700 hover:bg-slate-50"
      } ${className}`}
    >
      {busy ? "Signing out..." : "Sign out"}
    </button>
  );
}
