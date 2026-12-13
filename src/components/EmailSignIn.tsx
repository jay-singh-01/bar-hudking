import { useState } from "react";
import Icon from "./Icon";
import { social } from "../lib/socialState";

type Mode = "signin" | "signup" | "reset";

/** Email + password: sign in, create an account, or reset a forgotten password. Free on every plan. */
export default function EmailSignIn({ compact }: { compact?: boolean }) {
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState<string | null>(null);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const ready = emailOk && (mode === "reset" || password.length >= 6) && (mode !== "signup" || name.trim().length > 0);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      const m = await social();
      if (mode === "signin") await m.signInWithEmail(email, password);
      else if (mode === "signup") await m.signUpWithEmail(name, email, password);
      else {
        await m.resetPassword(email);
        setResetSent(email.trim().toLowerCase());
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const switchTo = (m: Mode) => {
    setMode(m);
    setErr(null);
    setResetSent(null);
  };

  if (resetSent) {
    return (
      <div className={`rounded-xl border border-line bg-surface text-left ${compact ? "p-3" : "p-4"}`}>
        <p className="flex items-center gap-2 font-semibold">
          <Icon name="checkCircle" className="h-5 w-5 text-brand" /> Check your inbox
        </p>
        <p className="mt-1 text-sm text-muted">
          We sent a link to reset your password to <strong className="text-ink">{resetSent}</strong>. Not there? Check spam.
        </p>
        <button className="mt-3 text-xs font-medium text-brand underline" onClick={() => switchTo("signin")}>
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <form
      className="text-left"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void submit();
      }}
    >
      {mode !== "reset" && (
        <div className="mb-2 grid grid-cols-2 rounded-full border border-line p-1 text-xs font-medium" role="tablist" aria-label="Email sign-in">
          {(["signin", "signup"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchTo(m)}
              className={`rounded-full py-1.5 transition-colors ${mode === m ? "bg-ink text-bg" : "text-muted"}`}
            >
              {m === "signin" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-2">
        {mode === "signup" && <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" maxLength={40} className="input" aria-label="Your name" />}
        <input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="input" aria-label="Email address" />
        {mode !== "reset" && (
          <span className="relative block">
            <input
              type={show ? "text" : "password"}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "Choose a password (6+ characters)" : "Password"}
              className="input pr-16"
              aria-label="Password"
            />
            <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg px-2 py-1.5 text-xs text-muted" onClick={() => setShow(!show)} aria-pressed={show}>
              {show ? "Hide" : "Show"}
            </button>
          </span>
        )}
      </div>
      {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
      <button className="btn-ghost mt-2 w-full" disabled={busy || !ready}>
        <Icon name="note" className="h-4 w-4" /> {busy ? "Please wait…" : mode === "signin" ? "Sign in with email" : mode === "signup" ? "Create account" : "Email me a reset link"}
      </button>
      <div className="mt-2 text-center text-xs">
        {mode === "signin" && (
          <button type="button" className="py-1 text-muted underline-offset-4 hover:underline" onClick={() => switchTo("reset")}>
            Forgot password?
          </button>
        )}
        {mode === "reset" && (
          <button type="button" className="py-1 text-muted underline-offset-4 hover:underline" onClick={() => switchTo("signin")}>
            Back to sign in
          </button>
        )}
      </div>
    </form>
  );
}
