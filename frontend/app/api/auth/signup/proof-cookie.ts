export const SIGNUP_PROOF_COOKIE = "signup-proof";
export const OAUTH_SIGNUP_PROOF_COOKIE = "oauth-signup-proof";

export const signupProofCookieOptions = {
  path: "/api/auth/signup",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
} as const;

export const oauthSignupProofCookieOptions = {
  path: "/api/auth/signup",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
} as const;
