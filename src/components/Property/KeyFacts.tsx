/**
 * KeyFacts — the phone's facts grid, right under the photos and the spec strip. Values
 * come from the pure `buildKeyFacts` (public IDX fields, verbatim); a cell renders only
 * when the feed carries the fact. Desktop keeps the data sheet (lg:hidden by the caller).
 *
 * 2026-12-03 (owner call: the one-row-per-fact table "takes the full page"): two facts
 * per row, label above value, and only the decision facts shown; the rest sit behind
 * one "More facts" row. A peer checkbox, no JS — every fact stays in the HTML.
 */
import type { KeyFact } from "@/lib/property/keyFacts";

/** Shown up front; everything else goes under "More facts". */
const PRIMARY = new Set(["Type", "Size", "Lot", "Age", "Parking", "Basement", "Taxes", "Maintenance fee", "Days on market"]);

function Cell({ f, wide }: { f: KeyFact; wide: boolean }) {
  return (
    <div className={`min-w-0 bg-card px-3 py-2.5 dark:bg-card/40 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-xs text-muted-foreground">{f.label}</dt>
      <dd className="text-sm font-semibold text-foreground">
        {f.value}
        {f.sub && <span className="block text-xs font-normal text-muted-foreground">{f.sub}</span>}
      </dd>
    </div>
  );
}

const GRID = "grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border";

export default function KeyFacts({ facts, className }: { facts: KeyFact[]; className?: string }) {
  if (facts.length === 0) return null;
  const primary = facts.filter((f) => PRIMARY.has(f.label));
  const more = facts.filter((f) => !PRIMARY.has(f.label));
  // An odd count leaves a hole in the 2-column grid; the last cell spans it instead.
  const span = (list: KeyFact[], i: number) => list.length % 2 === 1 && i === list.length - 1;
  return (
    <section id="facts" aria-labelledby="facts-title" className={`scroll-mt-28 ${className ?? ""}`}>
      <h2 id="facts-title" className="mb-2 text-sm font-semibold uppercase tracking-wider text-foreground">
        Key facts
      </h2>
      <dl className={`grid ${GRID}`}>
        {primary.map((f, i) => (
          <Cell key={f.label} f={f} wide={span(primary, i)} />
        ))}
      </dl>
      {more.length > 0 && (
        <div className="mt-2">
          <input type="checkbox" id="facts-more-toggle" className="peer sr-only" />
          <label
            htmlFor="facts-more-toggle"
            className="flex min-h-[44px] cursor-pointer select-none items-center justify-center rounded-lg text-sm font-semibold text-cyan-700 peer-checked:hidden peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-500 dark:text-cyan-400"
          >
            More facts ({more.length})
          </label>
          <dl className={`hidden peer-checked:grid ${GRID}`}>
            {more.map((f, i) => (
              <Cell key={f.label} f={f} wide={span(more, i)} />
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
