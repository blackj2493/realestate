"use client";

/**
 * MyHomeCard — the dashboard's "My home": what homes like yours sold for nearby, the latest
 * sales like it, homes for sale around it, and the market it sits in.
 *
 *   no home, seller        the form, open, with the address they gave at signup filled in
 *   no home, others        one line: "Own a home? …" · Add my home · × (renters never see it)
 *   home saved             the facts below, Edit, and the selling-plan offer
 *
 * Value wording is deliberate: "homes like yours sold for", never "your home is worth". The
 * figures are real sales (see myHome.ts), not a valuation of this home, and the selling-plan
 * offer is where a person gives a written opinion.
 *
 * Every sold row names its listing brokerage in full (TRREB §6.3(c)). Sold facts are VOW:
 * a non-consumer sees the for-sale count and a sign-in line instead.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Home, X } from "lucide-react";
import { ModuleHead, StatusLight } from "@/components/daylight/primitives";
import { formatRegionParts } from "@/lib/regions/formatRegionLabel";
import SellerAddressField from "@/components/auth/SellerAddressField";
import SellingPlanCard from "@/components/address/SellingPlanCard";
import { track } from "@/lib/analytics/posthog";
import { formatPrice } from "@/lib/utils";
import { addressProfileHref } from "@/lib/search/searchTarget";
import { shortMoney, type SoldRange } from "@/lib/dashboard/cardFacts";
import { VERDICT_LABEL, temperatureSentence } from "@/lib/dashboard/marketTemperature";
import { HOME_TYPES, bedsBaths, homeLabel, type HomeType, type OwnerHome } from "@/lib/dashboard/myHome";
import { priceChangePath } from "@/lib/data/priceChange";
import type { HomeFacts } from "@/lib/dashboard/myHomeServer";
import type { SignupGoal } from "@/lib/auth/signupIntent";

interface Payload {
  home: OwnerHome | null;
  facts: HomeFacts | null;
  locked: boolean;
  goal: SignupGoal | null;
  suggestedAddress: string | null;
}

const BED_CHOICES = [null, 1, 2, 3, 4, 5] as const;

const CHIP =
  "min-h-[36px] border px-3 py-1.5 text-xs transition-colors";
const CHIP_ON = "border-cyan-600 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300";
const CHIP_OFF = "border-border bg-card text-muted-foreground hover:border-cyan-600/60 hover:text-foreground";

function soldMonth(ms: number): string {
  // Date-only values stored as UTC midnight: render in UTC so no timezone moves the day.
  return new Date(ms).toLocaleDateString("en-CA", { month: "short", year: "numeric", timeZone: "UTC" }).replace(".", "");
}

export default function MyHomeCard({ dismissed, onDismiss }: { dismissed: boolean; onDismiss: () => void }) {
  const [data, setData] = useState<Payload | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const tracked = useRef({ prompt: false, viewed: false });

  const load = () =>
    fetch("/api/dashboard/my-home", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Payload) => {
        setData(j);
        setState("ready");
      })
      .catch(() => setState("unavailable"));

  useEffect(() => {
    void load();
  }, []);

  const home = data?.home ?? null;
  const goal = data?.goal ?? null;
  const showPrompt = state === "ready" && !home && goal !== "renting" && !dismissed;

  useEffect(() => {
    if (showPrompt && !tracked.current.prompt) {
      tracked.current.prompt = true;
      track("dashboard_my_home_prompt_viewed", { goal, prefilled: !!data?.suggestedAddress });
    }
    if (home && data && !tracked.current.viewed) {
      tracked.current.viewed = true;
      track("dashboard_my_home_viewed", {
        range: !!data.facts?.range,
        sales: data.facts?.sales.length ?? 0,
        locked: data.locked,
      });
    }
  }, [showPrompt, home, data, goal]);

  if (state !== "ready" || !data) return null;
  if (!home && !showPrompt && !editing) return null;

  // A seller asked for this at signup: their form opens by itself, once.
  const open = editing || (!home && goal === "selling" && !collapsed);

  return (
    <section className="space-y-3" aria-label="My home">
      <ModuleHead title="My home" icon={<Home className="h-4 w-4" />} />
      {open ? (
        <HomeForm
          initial={home}
          suggestedAddress={data.suggestedAddress}
          onSaved={() => {
            setEditing(false);
            setState("loading");
            void load();
          }}
          onRemoved={() => {
            setEditing(false);
            setCollapsed(true);
            setData({ ...data, home: null, facts: null });
          }}
          onCancel={() => {
            setEditing(false);
            setCollapsed(true);
          }}
        />
      ) : home ? (
        <HomeView
          home={home}
          facts={data.facts}
          locked={data.locked}
          goal={goal}
          onEdit={() => {
            track("dashboard_my_home_opened", { from: "edit" });
            setEditing(true);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-border bg-card p-3">
          <p className="min-w-0 flex-1 text-sm text-foreground">
            Own a home? See what homes like yours sold for nearby, and what is for sale around you.
          </p>
          <button
            type="button"
            onClick={() => {
              track("dashboard_my_home_opened", { from: "prompt" });
              setEditing(true);
            }}
            className="min-h-[36px] bg-cyan-700 px-3 text-xs font-bold uppercase tracking-wider text-white hover:bg-cyan-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
          >
            Add my home
          </button>
          <button
            type="button"
            aria-label="Hide the my home prompt"
            onClick={() => {
              track("dashboard_my_home_dismissed", {});
              onDismiss();
            }}
            className="flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </section>
  );
}

function fullAddress(home: OwnerHome): string {
  return home.unit ? `${home.unit}-${home.address}` : home.address;
}

const TYPE_PLURAL: Record<HomeType, string> = {
  Detached: "detached homes",
  "Semi-Detached": "semi-detached homes",
  Townhouse: "townhouses",
  "Condo Apartment": "condo apartments",
};

const SECTION_LABEL = "terminal-font text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

/** "7711 - Barrhaven - Half Moon Bay" → "Barrhaven - Half Moon Bay". */
const areaName = (raw: string) => formatRegionParts(raw).name;

/**
 * The owner's view, built to be scanned (owner feedback 2026-12-11: "too much text"): the
 * sold range as one figure and a bar, four stat tiles, then two short rows of small photo
 * cards (sold near you, for sale like yours) that scroll sideways on a phone. Sentences are
 * kept for the one caveat that matters (real sales, not an estimate).
 */
function HomeView({
  home,
  facts,
  locked,
  goal,
  onEdit,
}: {
  home: OwnerHome;
  facts: HomeFacts | null;
  locked: boolean;
  goal: SignupGoal | null;
  onEdit: () => void;
}) {
  // The offer is one line unless they told us at signup that they are selling.
  const [planOpen, setPlanOpen] = useState(goal === "selling");
  const streetHref = addressProfileHref(`${fullAddress(home)}, ${home.city}`);
  const mapHref = `/properties?lat=${home.lat.toFixed(5)}&lng=${home.lng.toFixed(5)}&z=14`;
  const comp = facts?.competition ?? null;
  const sales = !locked && facts ? facts.sales : [];

  return (
    <div className="space-y-4">
      <div className="border border-border bg-card p-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold text-foreground">{fullAddress(home)}</p>
            <p className="text-xs text-muted-foreground">
              {homeLabel(home)} · {home.cityRegion ? areaName(home.cityRegion) : home.city}
            </p>
          </div>
          <button
            type="button"
            onClick={onEdit}
            className="min-h-[36px] shrink-0 border border-border px-3 text-xs font-bold uppercase tracking-wider text-foreground hover:border-cyan-600"
          >
            Edit
          </button>
        </div>

        <div className="mt-3 border-t border-border pt-3">
          {locked ? (
            <p className="text-sm text-muted-foreground">
              Accept the VOW terms to see what homes like yours sold for nearby.{" "}
              <Link href="/welcome?next=/dashboard" className="text-cyan-700 underline dark:text-cyan-400">
                Continue
              </Link>
            </p>
          ) : facts?.range ? (
            <RangeBlock range={facts.range} />
          ) : facts?.rangeFailed ? (
            <p className="text-sm text-muted-foreground">Sold prices could not load. Refresh to try again.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Too few homes like yours sold nearby in the last 12 months to show a range.</p>
          )}
        </div>

        <StatTiles home={home} facts={facts} mapHref={mapHref} />
      </div>

      {!locked && facts && (
        <CardRow
          title="Sold near you · 90 days"
          empty={facts.salesFailed ? "Recent sales could not load. Refresh to try again." : "No homes like yours sold within 2 km in the last 90 days."}
        >
          {sales.map((s) => (
            <MiniCard
              key={s.id}
              href={addressProfileHref(`${s.address}, ${home.city}`)}
              imageUrl={s.imageUrl ?? null}
              alt={s.address}
              tag="Sold"
              price={s.closePrice}
              address={s.address}
              detail={[bedsBaths(s.beds, s.baths), soldMonth(s.soldDateMs)].filter(Boolean).join(" · ")}
              brokerage={s.brokerage}
            />
          ))}
        </CardRow>
      )}

      {comp && comp.homes.length > 0 && (
        <CardRow
          title={`For sale like yours · ${comp.nearest100 ? "nearby" : "2 km"}`}
          more={{ href: mapHref, label: `All ${comp.count.toLocaleString("en-CA")} on the map →` }}
        >
          {comp.homes.map((h) => (
            <MiniCard
              key={h.id}
              href={`/properties/${h.id}`}
              imageUrl={h.imageUrl}
              alt={h.address}
              price={h.price}
              address={h.address}
              detail={[bedsBaths(h.beds, h.baths), h.dom != null ? `${h.dom} d listed` : null].filter(Boolean).join(" · ")}
              brokerage={h.brokerage}
            />
          ))}
        </CardRow>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        {streetHref && (
          <Link
            href={streetHref}
            onClick={() => track("dashboard_my_home_street_clicked", {})}
            className="font-bold text-cyan-700 hover:underline dark:text-cyan-400"
          >
            Every sale on your street →
          </Link>
        )}
        {!planOpen && (
          <button
            type="button"
            onClick={() => {
              track("dashboard_my_home_plan_opened", {});
              setPlanOpen(true);
            }}
            className="font-bold text-cyan-700 hover:underline dark:text-cyan-400"
          >
            Free selling plan →
          </button>
        )}
        <Link href="/sale-proceeds" className="font-bold text-cyan-700 hover:underline dark:text-cyan-400">
          What you keep if you sell →
        </Link>
      </div>

      {planOpen && <SellingPlanCard address={`${fullAddress(home)}, ${home.city}`} />}
    </div>
  );
}

/** Four figures in a 2×2 (phone) or 4-across grid. A tile with no figure is left out. */
function StatTiles({ home, facts, mapHref }: { home: OwnerHome; facts: HomeFacts | null; mapHref: string }) {
  const pc = facts?.priceChange ?? null;
  const comp = facts?.competition ?? null;
  const t = facts?.temperature ?? null;
  const tiles: { key: string; label: string; value: ReactNode; sub?: ReactNode }[] = [];
  if (pc) {
    tiles.push({
      key: "change",
      label: "Price change, 1 yr",
      value: pc.significant ? (
        <span className={pc.pct < 0 ? "text-rose-700 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}>
          {pc.pct < 0 ? "−" : "+"}
          {Math.abs(pc.pct).toFixed(1)}%
        </span>
      ) : (
        "No clear change"
      ),
      sub: (
        <Link href={priceChangePath(pc.slug)} className="hover:underline">
          Same {pc.what}, {pc.city}
        </Link>
      ),
    });
  }
  if (comp) {
    tiles.push({
      key: "forSale",
      label: "For sale like yours",
      value: (
        <Link href={mapHref} className="text-cyan-700 hover:underline dark:text-cyan-400">
          {comp.count.toLocaleString("en-CA")}
        </Link>
      ),
      sub: comp.nearest100 ? "Nearest 100 listings" : "Within 2 km",
    });
    if (comp.medianAsking) tiles.push({ key: "ask", label: "Their median ask", value: shortMoney(comp.medianAsking) });
    if (comp.medianDaysListed != null) tiles.push({ key: "days", label: "Median days listed", value: Math.round(comp.medianDaysListed).toString() });
  } else if (facts?.forSale) {
    tiles.push({
      key: "forSale",
      label: `${TYPE_PLURAL[home.subType]} for sale`,
      value: "0",
      sub: (
        <Link href={mapHref} className="hover:underline">
          {facts.forSale.total.toLocaleString("en-CA")} other homes within 2 km
        </Link>
      ),
    });
  }
  if (tiles.length === 0 && !t?.verdict) return null;
  return (
    <div className="mt-3 border-t border-border pt-3">
      {tiles.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
          {tiles.map((x) => (
            <div key={x.key} className="min-w-0">
              <dt className="terminal-font text-[9px] uppercase tracking-wider text-muted-foreground">{x.label}</dt>
              <dd className="terminal-font text-lg font-bold tabular-nums text-foreground">{x.value}</dd>
              {x.sub && <dd className="text-[11px] text-muted-foreground">{x.sub}</dd>}
            </div>
          ))}
        </dl>
      )}
      {t?.verdict && (
        <p className="mt-3 text-xs text-muted-foreground">
          <span className="font-bold text-foreground">{VERDICT_LABEL[t.verdict]}</span> in{" "}
          {facts?.temperatureArea ? areaName(facts.temperatureArea) : home.city}. {temperatureSentence(t)}
        </p>
      )}
    </div>
  );
}

/** A titled row of small cards: scrolls sideways on a phone, wraps into a grid on desktop. */
function CardRow({
  title,
  empty,
  more,
  children,
}: {
  title: string;
  empty?: string;
  more?: { href: string; label: string };
  children: ReactNode[];
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className={SECTION_LABEL}>{title}</p>
        {more && (
          <Link href={more.href} className="shrink-0 text-xs font-bold text-cyan-700 hover:underline dark:text-cyan-400">
            {more.label}
          </Link>
        )}
      </div>
      {children.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible lg:grid-cols-6">
          {children}
        </div>
      )}
    </div>
  );
}

/** One small home card. The brokerage line is mandatory on every listing shown (TRREB §6.3(c)). */
function MiniCard({
  href,
  imageUrl,
  alt,
  tag,
  price,
  address,
  detail,
  brokerage,
}: {
  href: string | null;
  imageUrl: string | null;
  alt: string;
  tag?: string;
  price: number;
  address: string;
  detail: string;
  brokerage: string | null;
}) {
  const body = (
    <>
      <div className="relative aspect-[4/3] overflow-hidden bg-muted">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- MLS photos are never optimized (cost + TRREB watermark)
          <img src={imageUrl} alt={alt} loading="lazy" className="h-full w-full object-cover" />
        ) : null}
        {tag && (
          <StatusLight tone="sold" className="absolute left-1 top-1">
            {tag}
          </StatusLight>
        )}
      </div>
      <div className="space-y-0.5 p-2">
        <p className="terminal-font text-sm font-bold tabular-nums text-foreground">{shortMoney(price)}</p>
        <p className="truncate text-[11px] text-foreground">{address}</p>
        {detail && <p className="text-[11px] text-muted-foreground">{detail}</p>}
        <p className="break-words text-[10px] leading-tight text-muted-foreground">{brokerage || "Brokerage unavailable"}</p>
      </div>
    </>
  );
  const cls = "block w-[148px] shrink-0 snap-start border border-border bg-card sm:w-auto";
  return href ? (
    <Link href={href} className={`${cls} hover:border-cyan-600`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function RangeBlock({ range }: { range: SoldRange }) {
  const span = range.p90 - range.p10;
  const at = (v: number) => (span > 0 ? Math.max(0, Math.min(100, ((v - range.p10) / span) * 100)) : 50);
  return (
    <div>
      <p className="text-xs text-muted-foreground">Homes like yours sold for</p>
      <p className="terminal-font text-2xl font-bold tabular-nums text-foreground">
        {shortMoney(range.p25)}–{shortMoney(range.p75)}
      </p>
      <div
        className="relative mt-2 h-1.5 bg-border/70"
        role="img"
        aria-label={`Middle half of sales from ${formatPrice(range.p25)} to ${formatPrice(range.p75)}; most from ${formatPrice(range.p10)} to ${formatPrice(range.p90)}; middle sale ${formatPrice(range.p50)}.`}
      >
        <div className="absolute inset-y-0 bg-cyan-500/40" style={{ left: `${at(range.p25)}%`, right: `${100 - at(range.p75)}%` }} />
        <div className="absolute -inset-y-0.5 w-0.5 bg-cyan-800 dark:bg-cyan-200" style={{ left: `${at(range.p50)}%` }} />
      </div>
      <p className="terminal-font mt-0.5 flex justify-between text-[9px] tabular-nums text-muted-foreground">
        <span>{shortMoney(range.p10)}</span>
        <span>{shortMoney(range.p90)}</span>
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Middle sale {shortMoney(range.p50)} · {range.n} sales {range.rung === "community" ? "in your community" : "in your postal area"} · 12 months.
        Real sales, not an estimate.
      </p>
    </div>
  );
}

function HomeForm({
  initial,
  suggestedAddress,
  onSaved,
  onRemoved,
  onCancel,
}: {
  initial: OwnerHome | null;
  suggestedAddress: string | null;
  onSaved: () => void;
  onRemoved: () => void;
  onCancel: () => void;
}) {
  const [address, setAddress] = useState(initial ? `${fullAddress(initial)}, ${initial.city}` : suggestedAddress ?? "");
  const [subType, setSubType] = useState<HomeType | null>(initial?.subType ?? null);
  const [beds, setBeds] = useState<number | null>(initial?.beds ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/\d/.test(address)) return setError("Enter your street address with the house number.");
    if (!subType) return setError("Pick the type of home.");
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/dashboard/my-home", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, subType, beds }),
      });
      const j = (await res.json().catch(() => ({}))) as { home?: OwnerHome; error?: string };
      if (!res.ok || !j.home) {
        if (res.status === 422) track("dashboard_my_home_not_found", {});
        setError(j.error ?? "Could not save your home. Try again.");
        setBusy(false);
        return;
      }
      track("dashboard_my_home_saved", {
        subType,
        hasBeds: beds != null,
        community: !!j.home.cityRegion,
        postal: !!j.home.postal,
      });
      onSaved();
    } catch {
      setError("Could not save your home. Check your connection and try again.");
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/dashboard/my-home", { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
      track("dashboard_my_home_removed", {});
      onRemoved();
    } catch {
      setError("Could not remove your home. Try again.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 border border-border bg-card p-3" noValidate>
      <div>
        <p className="text-xs font-medium text-foreground">Your address</p>
        <div className="mt-1">
          <SellerAddressField value={address} onChange={setAddress} />
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-foreground">Type of home</p>
        <div role="group" aria-label="Type of home" className="mt-1 flex flex-wrap gap-2">
          {HOME_TYPES.map((t) => (
            <button key={t} type="button" aria-pressed={subType === t} onClick={() => setSubType(t)} className={`${CHIP} ${subType === t ? CHIP_ON : CHIP_OFF}`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-foreground">
          Bedrooms <span className="font-normal text-muted-foreground">optional</span>
        </p>
        <div role="group" aria-label="Bedrooms" className="mt-1 flex flex-wrap gap-2">
          {BED_CHOICES.map((n) => (
            <button key={String(n)} type="button" aria-pressed={beds === n} onClick={() => setBeds(n)} className={`${CHIP} ${beds === n ? CHIP_ON : CHIP_OFF}`}>
              {n == null ? "Not sure" : n === 5 ? "5+" : n}
            </button>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground">
        We compare your home with real sales of homes like it nearby. Only you see it.
      </p>

      {error && <p className="text-xs text-rose-700 dark:text-rose-400">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="min-h-[40px] bg-cyan-700 px-4 text-xs font-bold uppercase tracking-wider text-white hover:bg-cyan-800 disabled:opacity-50 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
        >
          {busy ? "Saving" : "Save my home"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="min-h-[40px] px-3 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          {initial ? "Cancel" : "Not now"}
        </button>
        {initial && (
          <button type="button" onClick={remove} disabled={busy} className="ml-auto min-h-[40px] px-3 text-xs text-rose-700 hover:underline dark:text-rose-400">
            Remove my home
          </button>
        )}
      </div>
    </form>
  );
}
