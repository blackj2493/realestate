"use client";

/**
 * One email field and one button that names the result in the reader's words ("Email me new
 * homes under $712,000 in Mississauga"). Shared by the email-only alerts: the price alert on the
 * affordability calculator and the open house alert. Posts `{ email, ...body }` to `endpoint`.
 */
import { useState } from "react";
import { Check, Loader2, Mail } from "lucide-react";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EmailAlertForm({
  endpoint,
  body,
  heading,
  label,
  done,
  note,
  resetKey,
  onCreated,
  className = "",
}: {
  endpoint: string;
  body: Record<string, unknown>;
  heading: string;
  /** The button: what the reader gets, e.g. "Email me Mississauga open houses every Thursday". */
  label: string;
  /** The first line after the sign-up; the email address is added. */
  done: (email: string) => string;
  note: string;
  /** A new key (another city or price) offers a new alert after one was saved. */
  resetKey: string;
  onCreated?: () => void;
  className?: string;
}) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = email.trim();
    if (!EMAIL_RE.test(value)) {
      setState("error");
      setError("Enter a valid email");
      return;
    }
    setState("loading");
    setError(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: value, ...body }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (res.ok && json?.success) {
        setSaved(resetKey);
        setState("idle");
        onCreated?.();
      } else {
        setState("error");
        setError(json?.error || "Something went wrong. Try again.");
      }
    } catch {
      setState("error");
      setError("Network error. Try again.");
    }
  }

  if (saved === resetKey) {
    return (
      <div className={`rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 ${className}`} role="status">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20">
            <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold">{done(email.trim())}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">We sent a confirmation. Unsubscribe from any email.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className={`rounded-xl border border-border bg-background/60 p-4 ${className}`}>
      <label className="block text-sm">
        <span className="flex items-center gap-2 font-semibold">
          <Mail className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden="true" />
          {heading}
        </span>
        <input
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (state === "error") setState("idle");
          }}
          placeholder="you@email.com"
          aria-invalid={state === "error"}
          className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-teal-600/40"
        />
      </label>
      <button
        type="submit"
        disabled={state === "loading"}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-teal-700 px-4 py-3 text-center text-sm font-semibold text-teal-800 transition-colors hover:bg-teal-700/10 disabled:opacity-60 dark:border-teal-400 dark:text-teal-200"
      >
        {state === "loading" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : label}
      </button>
      {error && (
        <p className="mt-1.5 text-xs text-rose-700 dark:text-rose-400" role="alert">
          {error}
        </p>
      )}
      <p className="mt-2 text-xs leading-snug text-muted-foreground">{note}</p>
    </form>
  );
}
