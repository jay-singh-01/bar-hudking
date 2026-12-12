import { useState } from "react";
import Icon from "./Icon";
import { social } from "../lib/socialState";

/** "Email me a sign-in link" → "Check your inbox". No password, free. */
export default function EmailSignIn({ compact }: { compact?: boolean }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  async function send(to: string) {
    setErr(null);
    setBusy(true);
    try {
      await (await social()).sendEmailLink(to);
      setSentTo(to.trim().toLowerCase());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <div className={`rounded-xl border border-line bg-surface ${compact ? "p-3" : "p-4"} text-left`}>
        <p className="flex items-center gap-2 font-semibold">
          <Icon name="checkCircle" className="h-5 w-5 text-brand" /> Check your inbox
        </p>
        <p className="mt-1 text-sm text-muted">
          We sent a sign-in link to <strong className="text-ink">{sentTo}</strong>. Open it on this phone to sign in. Not there? Check spam or promotions.
        </p>
        <div className="mt-3 flex gap-4 text-xs">
          <button className="font-medium text-brand underline" disabled={busy} onClick={() => send(sentTo)}>
            {busy ? "Sending…" : "Send again"}
          </button>
          <button className="text-muted underline" onClick={() => setSentTo(null)}>
            Use a different email
          </button>
        </div>
        {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
      </div>
    );
  }

  return (
    <form
      className="text-left"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void send(email);
      }}
    >
      <input
        type="email"
        inputMode="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="input"
        aria-label="Email address"
      />
      <button className="btn-ghost mt-2 w-full" disabled={busy || !valid}>
        <Icon name="note" className="h-4 w-4" /> {busy ? "Sending…" : "Email me a sign-in link"}
      </button>
      {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
    </form>
  );
}
