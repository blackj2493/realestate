/**
 * The public half of the push key pair (VAPID). Public by design: every browser that turns
 * alerts on receives it. The private half is the VAPID_PRIVATE_KEY secret in GitHub Actions,
 * read only by scripts/worker/pushSend.ts.
 *
 * EMPTY = the feature is off: the switch is hidden and /api/push refuses.
 * Make a pair with `node scripts/admin/makePushKeys.mjs`. A new pair disconnects every device.
 */
export const PUSH_PUBLIC_KEY: string = process.env.NEXT_PUBLIC_PUSH_KEY_OVERRIDE || "BIJMxknjM2x_lRXv8noR9KRjTKmpQrIIQGM1Clry0ZR-PEqKgkxcxitFeU8qWviipg9cTlJZGQBV3lP19FLlKKE";
