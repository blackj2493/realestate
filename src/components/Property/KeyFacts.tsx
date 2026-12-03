/**
 * KeyFacts — the phone's two-column facts table, right under the photos and the spec
 * strip. Values come from the pure `buildKeyFacts` (public IDX fields, verbatim); a row
 * renders only when the feed carries the fact. Server component, no interactivity: the
 * whole table is in the HTML and needs no tap. Desktop keeps the data sheet (lg:hidden
 * is applied by the caller).
 */
import type { KeyFact } from "@/lib/property/keyFacts";

export default function KeyFacts({ facts, className }: { facts: KeyFact[]; className?: string }) {
  if (facts.length === 0) return null;
  return (
    <section id="facts" aria-labelledby="facts-title" className={`scroll-mt-28 ${className ?? ""}`}>
      <h2 id="facts-title" className="mb-2 text-sm font-semibold uppercase tracking-wider text-foreground">
        Key facts
      </h2>
      <dl className="overflow-hidden rounded-lg border border-border bg-card text-sm dark:bg-card/40">
        {facts.map((f, i) => (
          <div
            key={f.label}
            className={`grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-4 py-2.5 ${i > 0 ? "border-t border-border" : ""} ${f.label === "Parking" ? "bg-cyan-500/5" : ""}`}
          >
            <dt className="text-muted-foreground">{f.label}</dt>
            <dd className="font-semibold text-foreground">
              {f.value}
              {f.sub && <span className="block text-xs font-normal text-muted-foreground">{f.sub}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
