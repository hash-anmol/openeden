function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export function describeAuthError(
  code: string | null | undefined,
  description?: string | null,
): string | null {
  if (!code && !description) return null;
  const normalized = clean(code).toUpperCase().replace(/[\s-]+/g, "_");
  switch (normalized) {
    case "INVALID_TOKEN":
    case "TOKEN_EXPIRED":
      return "This link is invalid or has expired. Request a new one.";
    case "SIGN_UP_DISABLED":
    case "SIGNUP_DISABLED":
    case "NEW_USER_SIGNUP_DISABLED":
    case "ACCOUNT_NOT_ALLOWED":
      return "That email isn't allowed to sign in. Ask the workspace admin for an invite.";
    case "ACCOUNT_NOT_LINKED":
    case "UNABLE_TO_LINK_ACCOUNT":
      return "This email already has an OpenEden account, but Google isn't connected. Sign in with email first.";
    case "EMAIL_NOT_CONFIGURED":
      return "Email delivery isn't configured on this server yet. Set RESEND_API_KEY + AUTH_EMAIL_FROM or SMTP_HOST + AUTH_EMAIL_FROM.";
    case "EMAIL_SEND_FAILED":
      return "Could not send the sign-in email. Please try again or contact the workspace admin.";
    case "INVALID_OTP":
      return "That code is incorrect or has expired. Check the 6 digits and try again.";
    case "OTP_EXPIRED":
      return "That code has expired. Request a new sign-in link or code.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many attempts. Wait a minute, then request a new code.";
    case "SESSION_NOT_FRESH":
      return "Please sign in again before adding a passkey.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    case "INVALID_PASSWORD":
      return "Invalid email or password.";
    default:
      return clean(description) || "Sign-in failed. Please try again.";
  }
}
