import { isSupabaseConfigured } from "@/lib/supabase/env";
import LoginForm from "./login-form";

// Login depends on per-request data (?error= from the auth callback), so it
// must never be served from a static prerender, whatever the build env is.
export const dynamic = "force-dynamic";

/**
 * Server wrapper: reads the ?error= param that /auth/callback sets when a
 * confirmation link is bad or expired, then renders the client form.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  if (!isSupabaseConfigured) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-bold tracking-tight">
            Supabase is not configured
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Add{" "}
            <code className="rounded bg-slate-100 px-1">
              NEXT_PUBLIC_SUPABASE_URL
            </code>{" "}
            and{" "}
            <code className="rounded bg-slate-100 px-1">
              NEXT_PUBLIC_SUPABASE_ANON_KEY
            </code>{" "}
            to <code className="rounded bg-slate-100 px-1">.env.local</code>,
            then restart the dev server. Step-by-step instructions are in{" "}
            <code className="rounded bg-slate-100 px-1">
              docs/SUPABASE_SETUP.md
            </code>
            .
          </p>
        </div>
      </main>
    );
  }

  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : null;
  return <LoginForm callbackError={error} />;
}
