"use client";

import { useState } from "react";
import { NAME_MAX } from "@/lib/searchTogether/model";
import { track } from "@/lib/analytics/posthog";

export default function JoinForm({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/search-group/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || "Something went wrong. Try again.");
      track("search_together_joined");
      window.location.assign("/dashboard#saved-homes");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <label className="block text-sm font-medium">
        Your first name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          autoComplete="given-name"
          required
          className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-teal-600/40"
        />
      </label>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      <button
        type="submit"
        disabled={busy || !name.trim()}
        className="min-h-[44px] w-full rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
      >
        {busy ? "Joining…" : "Join and share saved homes"}
      </button>
    </form>
  );
}
