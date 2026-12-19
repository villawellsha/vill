type AuthLikeError = { code?: string; status?: number; message?: string };

/**
 * Plain words for a Supabase Auth error. The provider's own text is never
 * shown: it is written for developers and can change.
 */
export function authErrorMessage(error: AuthLikeError): string {
  if (error.status === 429 || error.code?.startsWith("over_")) {
    return "Too many tries. Wait a minute, then try again.";
  }
  switch (error.code) {
    case "invalid_credentials":
      return "The email or password is not right.";
    case "email_not_confirmed":
      return "Confirm your email first: open the link in the message we sent you.";
    case "weak_password":
      return "Choose a stronger password: longer, and not a common word.";
    case "same_password":
      return "The new password must be different from the old one.";
    case "user_already_exists":
    case "email_exists":
      return "An account with this email already exists. Sign in, or reset your password.";
    case "signup_disabled":
      return "Sign-up is switched off for now.";
    case "user_banned":
      return "This account is blocked. Contact the office.";
    case "session_not_found":
    case "session_expired":
      return "Your session has ended. Sign in again.";
    case "otp_expired":
    case "flow_state_expired":
    case "flow_state_not_found":
      return "That link has expired or was already used. Ask for a new one.";
    default:
      return "That did not work. Check your connection and try again.";
  }
}
