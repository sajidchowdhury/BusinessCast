import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";

/**
 * Maps Supabase auth failures to short, user-facing messages.
 *
 * Rules:
 * - Wrong password and "email not registered" must look identical
 *   ("Incorrect email or password.") so nobody can probe which emails exist.
 * - Signup must never reveal that an email is already registered; that case
 *   is handled in the login form with a neutral notice, not here.
 * - The only raw server text we pass through is the weak-password detail,
 *   because it tells the user the exact requirements to fix.
 */
export function friendlyAuthError(err: unknown): string {
  if (err instanceof AuthRetryableFetchError) {
    return "Network problem — check your internet connection and try again.";
  }
  // Browsers throw a TypeError ("Failed to fetch" / "Load failed") when the
  // request never reaches the server.
  if (err instanceof TypeError) {
    return "Network problem — check your internet connection and try again.";
  }

  if (err instanceof AuthApiError) {
    switch (err.code) {
      case "invalid_credentials":
        return "Incorrect email or password.";
      case "email_not_confirmed":
        return "Please confirm your email first — check your inbox for the confirmation link, or resend it below.";
      case "over_email_send_rate_limit":
        return "Too many emails were sent to this address. Please wait a minute and try again.";
      case "user_banned":
        return "This account has been disabled.";
      case "signup_disabled":
        return "New registrations are temporarily unavailable. Please try again later.";
      case "email_address_invalid":
        return "Please enter a valid email address.";
      case "weak_password":
        return err.message
          ? `Weak password — ${err.message.charAt(0).toLowerCase()}${err.message.slice(1)}`
          : "Weak password — use a longer password.";
      default:
        break;
    }
  }

  // Unknown errors: log the details for debugging, show something generic.
  console.error("Auth error:", err);
  return "Something went wrong. Please try again.";
}
