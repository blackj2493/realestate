/**
 * Which push_subscriptions row belongs to THIS browser. Httponly. Sign-out reads it to stop
 * alerts on this device, so the next person to use it never sees the last person's homes.
 */
export const PUSH_COOKIE = "pp_push";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isPushId = (v: string | undefined): v is string => !!v && UUID.test(v);

export const PUSH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: 400 * 24 * 60 * 60,
} as const;
