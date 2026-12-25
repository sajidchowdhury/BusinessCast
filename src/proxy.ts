import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = ["/dashboard", "/business-setup"];

/**
 * Next.js 16 proxy — the convention formerly called middleware
 * (Next.js 16 renamed middleware.ts to proxy.ts; the body is unchanged).
 *
 * Follows the current @supabase/ssr docs:
 * - refreshes the auth session cookie on every non-static request,
 * - verifies the user with getClaims() (never trust getSession() alone),
 * - copies refreshed cookies (and cache headers) onto redirect responses,
 *   because a redirect that drops them signs users out mid-navigation.
 *
 * Auth rules:
 * - /dashboard and /business-setup require a logged-in user
 * - /login bounces logged-in users to /dashboard
 */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Not configured yet: let pages show their own setup notices.
  if (!url || !key) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // IMPORTANT: do not add logic between createServerClient and getClaims().
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  // Redirects must carry the refreshed cookies, or the refresh is lost.
  function redirectWithSession(destination: string) {
    const redirectResponse = NextResponse.redirect(
      new URL(destination, request.url),
    );
    for (const cookie of response.cookies.getAll()) {
      redirectResponse.cookies.set(cookie);
    }
    for (const header of ["cache-control", "expires", "pragma"] as const) {
      const value = response.headers.get(header);
      if (value) redirectResponse.headers.set(header, value);
    }
    return redirectResponse;
  }

  const path = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    path.startsWith(prefix),
  );

  if (!claims && isProtected) {
    return redirectWithSession("/login");
  }
  if (claims && path.startsWith("/login")) {
    return redirectWithSession("/dashboard");
  }
  return response;
}

export const config = {
  // Docs-style matcher: every page request except Next.js static assets.
  // Broad coverage is what keeps sessions refreshed on every screen (and
  // avoids refresh-token reuse errors on pages outside the old matcher).
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
