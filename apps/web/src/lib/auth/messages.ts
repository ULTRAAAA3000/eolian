/** Fixed texts for the error codes in the query string (never reflect free text from the URL). */
export const AUTH_MESSAGES: Record<string, string> = {
  not_configured: 'Sign-in with email is not switched on yet. Use Google for now.',
  failed: 'That did not work. Please try again.',
  human: 'We could not confirm that you are human. Please try again.',
  limit: 'Too many attempts. Please wait a few minutes and try again.',
  wrong: 'Wrong email or password.',
  wrong_current: 'The current password is not correct.',
  bad_email: 'Enter a valid email address.',
  pw_short: 'Use at least 10 characters for the password.',
  pw_long: 'Use at most 128 characters for the password.',
  pw_common: 'That password is too easy to guess. Pick something longer or less common.',
  pw_email: 'The password must not be your email address.',
  link: 'This link has expired or was already used. Request a new one.',
  mail: 'We could not send the email. Please try again in a moment.',
  exists: 'An account with this email already exists. Try signing in.',
  no_password: 'This account has no password yet. Use "Forgot password" to set one.',
  claim_invalid: 'That claim link has expired or was already used. Ask your agent for a new one.',
};
