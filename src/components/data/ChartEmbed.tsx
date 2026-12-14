"use client";

/**
 * "Embed this chart" on a /data city page. A disclosure that shows the copy-paste HTML
 * (built on the server by chartSnippet) in a read-only textarea, a Copy button and one
 * line of terms. The snippet is an <img> of /embed/chart/... with a normal <a href> back
 * to the page in its caption: the link sits in the blog's own HTML (src/lib/embed/snippet.ts).
 */
import { useId, useState } from "react";
import Link from "next/link";
import { Check, Code2, Copy } from "lucide-react";

export default function ChartEmbed({
  snippet,
  label = "Embed this chart",
  defaultOpen = false,
  terms = true,
}: {
  snippet: string;
  label?: string;
  defaultOpen?: boolean;
  /** The one-line terms; the landing page states them once instead. */
  terms?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const panelId = useId();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the textarea selects on focus, so the reader can copy by hand */
    }
  };

  return (
    <div className="mt-3 text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card/40 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-cyan-500/40 hover:text-foreground"
      >
        <Code2 className="h-3.5 w-3.5" aria-hidden="true" /> {label}
      </button>
      {open && (
        <div id={panelId} className="mt-2 max-w-2xl rounded-md border border-border bg-card/40 p-3">
          <label htmlFor={`${panelId}-code`} className="mb-2 block text-xs text-muted-foreground">
            Paste this HTML into your page. The chart updates by itself when the data refreshes.
          </label>
          <textarea
            id={`${panelId}-code`}
            readOnly
            value={snippet}
            onFocus={(e) => e.currentTarget.select()}
            className="h-32 w-full resize-none rounded border border-border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground"
          />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={copy}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-700 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
            >
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              {copied ? "Copied" : "Copy embed code"}
            </button>
            <span role="status" className="sr-only">
              {copied ? "Embed code copied" : ""}
            </span>
          </div>
          {terms && (
          <p className="mt-2 text-xs text-muted-foreground">
            Free to use on any site, with the source link kept. Data: MLS® sales.{" "}
            <Link href="/data/methodology" className="underline hover:text-foreground">
              Methodology
            </Link>{" "}
            ·{" "}
            <Link href="/data/embed" className="underline hover:text-foreground">
              All embeddable charts
            </Link>
          </p>
          )}
        </div>
      )}
    </div>
  );
}
