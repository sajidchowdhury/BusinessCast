import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Email confirmation callback (PKCE code flow — the route the current
 * Supabase docs recommend).
 *
 * Behavior:
 * - Exchanges the one-time code for a session cookie.
 * - Reports bad/expired/used links back to /login via ?error= so the user
 *   sees a clear message instead of a blank page.
 * - Routes new users (no business profile yet) to /business-setup and
 *   returning users to /dashboard.
 * - Only follows a ?next= hint when it is a same-origin path, so the
 *   confirmation link cannot be abused as an open redirect.
 */
function safeNextPath(raw: string | null): string {
  if (!raw) return "";
  if (!raw.startsWith("/")) return "";
  if (raw.startsWith("//") || raw.startsWith("/\\")) return "";
  return raw;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);

  // Supabase reports expired/used/invalid links via error params.
  const linkError =
    searchParams.get("error") ?? searchParams.get("error_code");
  if (linkError) {
    console.error("auth callback: provider reported error", linkError);
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  const code = searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("auth callback: code exchange failed:", error.message);
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  // An explicit, validated ?next= wins; otherwise route by account state.
  const next = safeNextPath(searchParams.get("next"));
  if (next) {
    return NextResponse.redirect(`${origin}${next}`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  // RLS scopes this to the caller's own rows, so "no row" reliably means
  // onboarding was never finished.
  const { data: business } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();

  const destination = business ? "/dashboard" : "/business-setup";
  return NextResponse.redirect(`${origin}${destination}`);
}
