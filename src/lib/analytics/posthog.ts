/**
 * PostHog analytics — typed event helper.
 *
 * The frontend's behavioural-analytics surface. `posthog-js` is initialised once in
 * `src/components/analytics/PostHogProvider.tsx`; this module wraps the global client
 * with a small, typed API for the "money-moment" events that power our funnels
 * (onboarding, filter usage, the listing calculator, watchlist adds).
 *
 * COMPLIANCE (CLAUDE.md §4): do NOT pass raw IDX/VOW Listing Information — addresses,
 * sold prices, broker remarks — into event properties. Capture *interactions* and
 * coarse, non-identifying parameters (e.g. a price BUCKET, a city slug, a listing id
 * for join-back), never the listing payload itself. Analytics is not an LLM, but the
 * board agreements still restrict where licensed data may flow.
 */

import posthog from 'posthog-js';

/** Public key + host. Empty key ⇒ analytics is a no-op (local dev without a key). */
export const POSTHOG_KEY = (process.env.NEXT_PUBLIC_POSTHOG_KEY || '').trim();
/** Proxied ingest path (see next.config.mjs rewrites). Falls back to US cloud. */
export const POSTHOG_HOST = (process.env.NEXT_PUBLIC_POSTHOG_HOST || '/ingest').trim();

/** Whether analytics is configured at all. Used to short-circuit every call. */
export const analyticsEnabled = POSTHOG_KEY.length > 0;

/**
 * Initialise posthog-js once. Idempotent; browser-only. Returns whether it is ready.
 *
 * WHY EVERY HELPER CALLS THIS. posthog-js silently IGNORES a capture made before init
 * (it logs `uninitializedWarning` and returns). Init used to live only in
 * PostHogProvider's useEffect — and React runs a child's effects BEFORE its parent's, so
 * on a fresh document every event fired from a mount effect lost the race and vanished.
 * auth_terms_viewed fires on mount of /welcome, which is always a fresh document (both
 * sign-in paths do a full navigation there). A signup funnel over 2026-09-16..28 had 2
 * people reach it, while auth_signup_completed — a click, long after init — counted 55,
 * matching the database. Initialising on first use makes the order irrelevant.
 */
export function initPostHog(): boolean {
  if (!analyticsEnabled || typeof window === 'undefined') return false;
  if (posthog.__loaded) return true;
  try {
    posthog.init(POSTHOG_KEY, {
      api_host: POSTHOG_HOST,
      ui_host: 'https://us.posthog.com',
      // Only create person profiles for identified users — keeps anonymous-first
      // traffic cheap and privacy-friendly (CLAUDE.md §3A onboarding is optional).
      person_profiles: 'identified_only',
      // We fire pageviews manually for App Router (see PostHogPageView).
      capture_pageview: false,
      capture_pageleave: true,
      // Replay defaults stay conservative; actual recording is toggled in the
      // PostHog project. Mask all inputs + anything tagged [data-ph-mask].
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: '[data-ph-mask]',
      },
    });
  } catch {
    return false;
  }
  return !!posthog.__loaded;
}

/**
 * Typed event catalogue. Keep this the single source of truth for event names and
 * their property shapes so funnels/dashboards stay stable. Add new events here rather
 * than calling `posthog.capture` with ad-hoc strings.
 */
export type AnalyticsEvents = {
  // Onboarding — the 3-step "Velvet Rope" (CLAUDE.md §3A).
  'onboarding_started': { source?: string };
  'onboarding_step_completed': { step: 1 | 2 | 3; strategy?: string };
  'onboarding_completed': { strategy?: string };

  // Terminal — filter / slider usage on the command center (CLAUDE.md §3B).
  'filter_applied': { filter: string; value?: string | number | boolean };
  'map_metric_changed': { metric: 'yield' | 'dom' | 'price_compression' | string };
  'search_performed': { resultCount?: number };

  // Listing page — the 70/30 financial calculator (CLAUDE.md §3C).
  'listing_viewed': { listingId: string };
  'calculator_adjusted': {
    listingId: string;
    field: 'down_payment' | 'mortgage_rate' | 'amortization' | string;
  };

  // The Read — synthesized-verdict interactions (persona lens + "show me the evidence").
  'read_persona_switched': { listingId: string; persona: string };
  'read_evidence_clicked': { listingId: string; target: string };

  // Comparable-listings carousels on the listing page. `placement` says where the row
  // sat (the for-sale row moved up on mobile 2026-10-27, `mobile_top`; back down after
  // the area 2026-11-03, `mobile_mid`), so before/after is comparable.
  'similar_listing_clicked': {
    listingId: string;
    kind: 'for_sale' | 'sold';
    position: number;
    placement: 'mobile_top' | 'mobile_mid' | 'desktop_top' | 'market' | 'bottom';
  };

  // Listing page — how far readers get. One event per section per page view, when the
  // section first enters the viewport (SectionReachTracker). `layoutVersion` changes
  // with the section order, so one order compares with the next.
  'listing_section_reached': {
    listingId: string;
    section: string;
    layout: 'mobile' | 'desktop';
    layoutVersion: string;
  };

  // The area (Census 2021) card — which lens a reader picks.

  // Things to Know — the "worth asking" question sheet copied to the clipboard.
  'diligence_questions_copied': { listingId: string; count: number };

  // Watchlist / accounts.
  'watchlist_added': { listingId: string };
  'watchlist_removed': { listingId: string };

  // ── Signup funnel ────────────────────────────────────────────────────────────
  // Every step of the Velvet Rope, so a drop-off between two adjacent steps is a
  // number instead of a guess. Wired 2026-09-15: the two `auth_*` events below had
  // been DEFINED since this catalogue was written and were never once fired, which is
  // why "150 visitors, 0 signups" could not be narrowed past "something is wrong".
  //
  // The funnel, in order:
  //   auth_gate_viewed → auth_signin_started → auth_otp_sent → auth_signed_in
  //   → auth_terms_viewed → auth_signup_completed
  //
  // Google skips auth_otp_sent by design — comparing the two paths is half the point.
  /** Someone hit a locked VOW surface. Top of the funnel: every signup starts here. */
  'auth_gate_viewed': { surface: string; state: 'anonymous' | 'terms_pending' };
  /**
   * /login rendered. `gate` is the locked surface named by `next` (see loginGate.ts) —
   * `none` for a bare /login. Most /login visitors never fire auth_gate_viewed (that
   * event lives only on the overlay), so THIS is the step to start a login funnel on.
   */
  'auth_login_viewed': { gate: string };
  'auth_signin_started': { method?: string };
  /** A one-time code was emailed. Never fires for OAuth. */
  'auth_otp_sent': { resend: boolean };
  /** `send` = could not email a code; `verify` = the code was wrong or expired. */
  'auth_otp_failed': { stage: 'send' | 'verify' };
  'auth_signed_in': { method?: string };
  /** The Terms screen rendered. Four required fields sit between here and completion. */
  'auth_terms_viewed': { firstRun: boolean };
  /** Submitted Terms with something missing — says WHICH gate turned them back. */
  'auth_terms_blocked': { reason: 'missing_confirmation' | 'missing_goal' | 'missing_market' };
  /**
   * Terms accepted and a market chosen. The account is now real and reachable.
   *
   * `narrowed` says whether the optional "what kind of home?" question did anything. A
   * signup that skips it subscribes to every new listing in the city — 82.4% of existing
   * saved areas are in that state, and the readers sitting there unsubscribe at 27.8%.
   * Crossed against `market`, it also names which markets are handing someone a firehose.
   */
  'auth_signup_completed': {
    market: string;
    narrowed: boolean;
    homeTypes: number;
    minBeds: number;
    /** "What brings you here?" (2026-11): buying / selling / investing / renting / researching. */
    goal: string;
    /** A seller named their home, so they land on its /address page. */
    sellerAddress: boolean;
  };
  /** An address-page offer card was opened (the form shown): selling plan or home report. */
  'address_offer_opened': { intent: 'selling_plan' | 'home_report' | 'new_vs_resale' | 'home_value' };
  /** An address-page offer request was accepted by the server — a lead. */
  'address_offer_requested': { intent: 'selling_plan' | 'home_report' | 'new_vs_resale' | 'home_value'; hasPhone: boolean };
  /** /new-homes-hst: the HST relief calculator got a price (fires once per page view). */
  'hst_calc_used': { band: 'under_1m' | '1m_1_5m' | '1_5m_1_85m' | 'over_1_85m' };
  /** /new-homes-hst: a city link was followed. */
  'hst_city_link': { city: string; target: 'new_homes' | 'price_cuts' };
  /** /new-homes-hst: "Email me new listings in {city}" was clicked (signed out = goes to sign-in). */
  'hst_alert_click': { city: string; signedIn: boolean };
  /** /new-homes-hst: the city (or a part of Toronto) was followed for email alerts. */
  'hst_alert_followed': { city: string };

  // First saved home (src/components/watchlist). A reader who saved a home on signup day
  // came back on a later day at 81% vs 33-34% without one (2026-10-04, 422 signups).
  // signup_save_offer_* = the one-tap offer on the listing a reader signed up from;
  // save_hint_* = the one-time terminal card pointing at the heart.
  'signup_save_offer_shown': { listingKey: string };
  'signup_save_offer_accepted': { listingKey: string };
  'signup_save_offer_dismissed': { listingKey: string };
  /** One-tap save offered because the reader showed interest (2026-11): a repeat visit to the
   *  same listing, or arrival from one of our emails. Measured apart from the signup offer. */
  /** Third visit to the same sale listing → free price second-opinion offered (2026-11). */
  'opinion_offer_shown': { listingKey: string };
  'opinion_offer_clicked': { listingKey: string };
  'opinion_offer_dismissed': { listingKey: string };
  // Listing-page lead buttons (2026-11): which button and where, so the price-first
  // layout can be read against the old "Book a viewing first" baseline.
  'listing_cta_clicked': { listingKey: string; intent: 'viewing' | 'question' | 'price_opinion'; placement: 'price_card' | 'mobile_bar' | 'rail' | 'email_link' };
  'save_offer_shown': { listingKey: string; reason: 'repeat_view' | 'from_email' };
  'save_offer_accepted': { listingKey: string; reason: 'repeat_view' | 'from_email' };
  'save_offer_dismissed': { listingKey: string; reason: 'repeat_view' | 'from_email' };
  'save_hint_shown': Record<string, never>;
  // "How much house can I afford?" (/data/how-much-house-can-i-afford). `calculated` fires once
  // per page view, on the first change to an input; `next_step` on the hand-off link.
  'affordability_calculated': { city: string; limit: 'income' | 'cash' | 'none' };
  'affordability_next_step': { city: string; target: 'search'; maxPrice: number };
  'property_tax_calculated': { city: string };
  'property_tax_next_step': { city: string; target: 'affordability' };
  'alert_created': { city: string; kind: 'price' | 'open_houses'; maxPrice?: number; source: 'affordability' | 'open_houses' };

  // Search together (migration 187): an invite link made, an invite accepted.
  'search_together_invited': Record<string, never>;
  'search_together_joined': Record<string, never>;
  // Saved-home push alerts (migration 188), per device. Opens arrive as utm_source=push.
  'push_alerts_on': { standalone: boolean };
  'push_alerts_off': Record<string, never>;

  'save_hint_converted': Record<string, never>;
  'save_hint_dismissed': Record<string, never>;

  // Installable app (src/lib/pwa). `platform` is where the install would land;
  // `source` is which surface asked. Every event also carries the `pp_display_mode`
  // super property (standalone vs browser) set by ServiceWorkerRegister.
  'pwa_install_prompted': { platform: string; source: 'nudge' | 'menu' | 'push' };
  'pwa_install_outcome': {
    platform: string;
    source: 'nudge' | 'menu' | 'push';
    outcome: 'accepted' | 'dismissed' | 'snoozed';
  };
  'pwa_installed': { platform: string };
  'pwa_update_applied': { version?: string };

  // ── Dashboard Today brief ─────────────────────────────────────────────────
  // `dashboard_today_viewed` fires once per dashboard load, after the brief settles, so
  // returning-visit retention can be read straight off it (mode = returning).
  'dashboard_today_viewed': {
    mode: 'returning' | 'firstVisit' | 'signedOut';
    updates: number;
    newListings: number;
    state: 'items' | 'empty' | 'error' | 'no_markets';
  };
  'dashboard_today_item_clicked': { kind: string; position: number };
  'dashboard_today_expanded': { hidden: number };
  'dashboard_today_retry': Record<string, never>;

  // ── Dashboard budget profile ──────────────────────────────────────────────
  // Never carries a dollar figure: income and savings stay in buyer_budget (migration 184).
  'dashboard_budget_prompt_viewed': { firstVisit: boolean };
  'dashboard_budget_opened': { from: 'prompt' | 'edit' };
  'dashboard_budget_saved': {
    hasIncome: boolean;
    hasDebts: boolean;
    firstTime: boolean;
    result: 'income' | 'cash' | 'savings_only' | 'ceiling' | 'no_cash' | 'no_income';
  };
  'dashboard_budget_cleared': Record<string, never>;
  'dashboard_budget_dismissed': Record<string, never>;
  /** A market line on the budget card opened the map at that market and price cap. */
  'dashboard_budget_market_opened': { markets: number; fits: number; total: number };

  // ── Dashboard My home ─────────────────────────────────────────────────────
  // Never carries the address: only the shape of the answer.
  'dashboard_my_home_prompt_viewed': { goal: string | null; prefilled: boolean };
  'dashboard_my_home_opened': { from: 'prompt' | 'edit' };
  'dashboard_my_home_saved': { subType: string; hasBeds: boolean; community: boolean; postal: boolean };
  'dashboard_my_home_not_found': Record<string, never>;
  'dashboard_my_home_removed': Record<string, never>;
  'dashboard_my_home_dismissed': Record<string, never>;
  'dashboard_my_home_viewed': { range: boolean; sales: number; locked: boolean };
  'dashboard_my_home_street_clicked': Record<string, never>;
  'dashboard_my_home_plan_opened': Record<string, never>;
};

/** Capture a typed product event. No-ops when analytics is unconfigured. */
export function track<E extends keyof AnalyticsEvents>(
  event: E,
  properties?: AnalyticsEvents[E],
): void {
  if (!initPostHog()) return;
  try {
    posthog.capture(event, properties);
  } catch {
    // Never let analytics throw into product code.
  }
}

/** Attach properties to every later event from this browser (PostHog "super properties"). */
export function registerProperties(properties: Record<string, string | number | boolean>): void {
  if (!initPostHog()) return;
  try {
    posthog.register(properties);
  } catch {
    /* swallow */
  }
}

/** Associate the current anonymous session with a known user (call on sign-in). */
export function identifyUser(userId: string, properties?: Record<string, unknown>): void {
  if (!userId || !initPostHog()) return;
  try {
    posthog.identify(userId, properties);
  } catch {
    /* swallow */
  }
}

/** Detach the user on sign-out so the next session starts anonymous. */
export function resetUser(): void {
  if (!initPostHog()) return;
  try {
    posthog.reset();
  } catch {
    /* swallow */
  }
}
