// First-open flow: sign in → name + @handle → install the app → allow notifications.
// Every step can be skipped; a skipped step stays quiet for a few days.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import Logo from "./Logo";
import Icon from "./Icon";
import { GoogleButton } from "./Avatar";
import EmailSignIn from "./EmailSignIn";
import { firebaseEnabled } from "../lib/firebase";
import { setSocial, social, useSocial } from "../lib/socialState";
import { enablePush, usePushStatus } from "../lib/push";
import { HANDLE_RE, normaliseHandle, suggestHandle } from "../lib/partyUtils";
import { isStandalone, promptInstall, useCanInstall, wasInstalledNow } from "../lib/install";
import { useUserData } from "../lib/store";

const DAY = 86400000;
const SNOOZE = { signin: 3 * DAY, install: 3 * DAY, notify: 7 * DAY } as const;
type Snoozable = keyof typeof SNOOZE;

function snoozed(step: Snoozable): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(`barhudking:onboard:${step}`) ?? 0) < SNOOZE[step];
  } catch {
    return false;
  }
}

function snooze(step: Snoozable) {
  try {
    localStorage.setItem(`barhudking:onboard:${step}`, String(Date.now()));
  } catch {
    // ignore
  }
}

// Invite and party links explain sign-in in context, so the overlay stays out of the way there.
const QUIET_ROUTES = /^\/(add|party|admin)\b/;

// Someone who arrives through a shared link (a place, a bill…) sees that page
// first, with a small sign-in / install sheet; the full welcome is for the home page.
const ENTRY_PATH = typeof window !== "undefined" ? window.location.pathname : "/";
const ARRIVED_BY_LINK = ENTRY_PATH !== "/" && !QUIET_ROUTES.test(ENTRY_PATH);
let linkSheetClosed = false;

/** Esc to dismiss, and focus moved into the dialog so keyboard users land in it. */
function useDialogKeys(onEscape?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") esc.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return ref;
}

function Screen({ step, label, onEscape, children, footer }: { step: number; label: string; onEscape?: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useDialogKeys(onEscape);
  return createPortal(
    <div ref={ref} tabIndex={-1} className="animate-fade-in fixed inset-0 z-[60] overflow-y-auto bg-bg outline-none" role="dialog" aria-modal="true" aria-label={label}>
      <div className="mx-auto flex min-h-full max-w-sm flex-col px-6" style={{ paddingTop: "calc(2.5rem + env(safe-area-inset-top))", paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}>
        <div className="flex justify-center gap-1.5" aria-hidden="true">
          {[1, 2, 3, 4].map((n) => (
            <span key={n} className={`h-1 rounded-full transition-all duration-500 ${n === step ? "w-6 bg-brand" : n < step ? "w-3 bg-brand/50" : "w-3 bg-line"}`} />
          ))}
        </div>
        <div className="animate-page-forward flex flex-1 flex-col justify-center py-8 text-center">{children}</div>
        {footer && <div className="text-center">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export default function Onboarding() {
  const { pathname } = useLocation();
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const linkPending = useSocial((s) => s.emailLinkPending);
  const linkError = useSocial((s) => s.emailLinkError);
  const push = usePushStatus();
  const canInstall = useCanInstall();
  const [, rerender] = useState(0);
  const [doneNotify, setDoneNotify] = useState(false);

  if (!firebaseEnabled) return null;
  const skip = (step: Snoozable) => {
    snooze(step);
    rerender((n) => n + 1);
  };
  const installable = !isStandalone() && !wasInstalledNow() && !snoozed("install") && (canInstall || isIOS() || isAndroid());

  // Opened a sign-in link on a device that doesn't know the email yet.
  if (linkPending || linkError) return <ConfirmEmail error={linkError} />;
  if (QUIET_ROUTES.test(pathname) || status === "loading") return null;

  // Came in through a shared link: a half-height sheet over the page, with a ✕.
  if (ARRIVED_BY_LINK) {
    if (status === "signed-in" && me && !me.handle) return <ProfileStep name={me.name} />;
    if (linkSheetClosed) return null;
    const wantSignIn = status === "signed-out" && !snoozed("signin");
    if (!wantSignIn && !installable) return null;
    return (
      <LinkSheet
        signIn={wantSignIn}
        install={installable}
        canPrompt={canInstall}
        onClose={() => {
          linkSheetClosed = true;
          if (wantSignIn) snooze("signin");
          if (installable) snooze("install");
          rerender((n) => n + 1);
        }}
      />
    );
  }

  if (status === "signed-out" && !snoozed("signin")) {
    return (
      <Screen step={1} label="Welcome to BarHudking — sign in" onEscape={() => skip("signin")} footer={<button className="py-2 text-sm text-muted underline-offset-4 hover:underline" onClick={() => skip("signin")}>Not now — just browse</button>}>
        <Logo className="mx-auto h-16 w-16" />
        <p className="eyebrow mt-6 text-brand">Welcome to BarHudking</p>
        <h1 className="font-display mt-2 text-[30px] leading-tight font-semibold">Bangalore’s best nights, with your crew.</h1>
        <p className="mt-3 text-sm text-muted">Sign in to plan nights out, chat in groups, split bills and keep your favourites on every device.</p>
        <div className="mt-8 space-y-3">
          <SignInWithGoogle />
          <div className="flex items-center gap-3 text-[11px] tracking-wide text-faint uppercase">
            <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
          </div>
          <EmailSignIn />
        </div>
      </Screen>
    );
  }

  if (status === "signed-in" && me && !me.handle) return <ProfileStep name={me.name} />;

  // Install: offered to everyone not already in the app (signed in or just browsing).
  const profileDone = status !== "signed-in" || !!me?.handle;
  if (profileDone && installable) {
    return <InstallStep canPrompt={canInstall} onDone={() => skip("install")} />;
  }

  // On iPhone, notifications only work once installed, so that step waits.
  if (status === "signed-in" && me?.handle && !doneNotify && !snoozed("notify") && (push === "off" || push === "working")) {
    return <NotifyStep status={push} onDone={() => setDoneNotify(true)} onSkip={() => skip("notify")} />;
  }
  return null;
}

function SignInWithGoogle() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <GoogleButton
        busy={busy}
        onClick={() => {
          setErr(null);
          setBusy(true);
          social()
            .then((m) => m.signIn())
            .catch((e) => setErr((e as Error).message))
            .finally(() => setBusy(false));
        }}
      />
      {err && <p className="text-xs text-rose-400">{err}</p>}
    </>
  );
}

function ProfileStep({ name: initialName }: { name: string }) {
  const localName = useUserData((d) => d.profile.name);
  const [name, setName] = useState(initialName === "Friend" && localName ? localName : initialName);
  const [handle, setHandle] = useState(() => suggestHandle(initialName === "Friend" ? localName || "friend" : initialName));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const clean = normaliseHandle(handle);
  const valid = HANDLE_RE.test(clean) && name.trim().length > 0;

  async function save() {
    setErr(null);
    setBusy(true);
    const m = await social();
    try {
      if (name.trim() !== initialName) await m.setMyName(name);
      await m.claimHandle(clean);
    } catch (e) {
      setErr(m.friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <Screen step={2} label="Set up your profile">
      <p className="eyebrow text-brand">One quick thing</p>
      <h1 className="font-display mt-2 text-[28px] leading-tight font-semibold">How should friends find you?</h1>
      <p className="mt-2 text-sm text-muted">Your name and @handle are what friends see and search for.</p>
      <form
        className="mt-8 space-y-3 text-left"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        <label className="block">
          <span className="eyebrow mb-1.5 block">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="input" autoComplete="name" />
        </label>
        <label className="block">
          <span className="eyebrow mb-1.5 block">Handle</span>
          <span className="relative block">
            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-muted">@</span>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_@]/g, ""))}
              maxLength={21}
              className="input pl-8"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </span>
          <span className={`mt-1.5 block text-xs ${HANDLE_RE.test(clean) ? "text-faint" : "text-rose-400"}`}>3–20 lowercase letters, numbers or _</span>
        </label>
        {err && <p className="text-xs text-rose-400">{err}</p>}
        <button className="btn-primary w-full" disabled={busy || !valid}>
          {busy ? "Saving…" : "Continue"}
        </button>
      </form>
    </Screen>
  );
}

function NotifyStep({ status, onDone, onSkip }: { status: ReturnType<typeof usePushStatus>; onDone: () => void; onSkip: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const iphone = status === "needs-install";
  return (
    <Screen
      step={4}
      label="Turn on notifications"
      onEscape={onSkip}
      footer={
        <button className="py-2 text-sm text-muted underline-offset-4 hover:underline" onClick={onSkip}>
          {iphone ? "Later" : "Not now"}
        </button>
      }
    >
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-brand/40 text-brand">
        <Icon name="sparkles" className="h-7 w-7" />
      </span>
      <p className="eyebrow mt-6 text-brand">Stay in the loop</p>
      <h1 className="font-display mt-2 text-[28px] leading-tight font-semibold">Don’t miss the plan.</h1>
      <p className="mt-3 text-sm text-muted">Get a heads-up for invites, plan changes, group chats, polls and friend requests — even when the app is closed. No spam.</p>
      {iphone ? (
        <div className="card mt-8 p-4 text-left text-sm">
          <p className="font-semibold">On iPhone, add BarHudking to your home screen first</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li>Tap the Share button in Safari</li>
            <li>Choose “Add to Home Screen”</li>
            <li>Open BarHudking from your home screen and allow notifications</li>
          </ol>
          <button className="btn-primary mt-4 w-full" onClick={onSkip}>
            Got it
          </button>
        </div>
      ) : (
        <div className="mt-8">
          <button
            className="btn-primary w-full"
            disabled={status === "working"}
            onClick={() => {
              setErr(null);
              enablePush().then(
                (s) => {
                  if (s === "on" || s === "denied") onDone();
                },
                (e) => setErr((e as Error).message),
              );
            }}
          >
            {status === "working" ? "Turning on…" : "Allow notifications"}
          </button>
          <p className="mt-2 text-[11px] text-faint">Your phone will ask you to confirm.</p>
          {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
        </div>
      )}
    </Screen>
  );
}

function ConfirmEmail({ error }: { error: string | null }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(error);
  useEffect(() => setErr(error), [error]);
  return (
    <Screen
      step={1}
      label="Finish signing in"
      onEscape={() => setSocial({ emailLinkPending: false, emailLinkError: null })}
      footer={
        <button className="py-2 text-sm text-muted underline-offset-4 hover:underline" onClick={() => setSocial({ emailLinkPending: false, emailLinkError: null })}>
          Cancel
        </button>
      }
    >
      <Logo className="mx-auto h-14 w-14" />
      <h1 className="font-display mt-6 text-[26px] leading-tight font-semibold">{error ? "That link didn’t work" : "Confirm your email"}</h1>
      <p className="mt-2 text-sm text-muted">{error ? "Ask for a fresh link below." : "You opened the sign-in link on a different device. Enter the same email to finish signing in."}</p>
      {error ? (
        <div className="mt-8">
          <EmailSignIn />
        </div>
      ) : (
        <form
          className="mt-8 text-left"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            social()
              .then((m) => m.completeEmailLink(email))
              .catch((e2) => setErr((e2 as Error).message))
              .finally(() => setBusy(false));
          }}
        >
          <input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="input" />
          <button className="btn-primary mt-2 w-full" disabled={busy || !email.includes("@")}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
        </form>
      )}
    </Screen>
  );
}

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);

function InstallStep({ canPrompt, onDone }: { canPrompt: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const ios = isIOS();
  const steps = ios
    ? ["Tap the Share button at the bottom of Safari", "Scroll and choose “Add to Home Screen”", "Tap Add — BarHudking appears on your home screen"]
    : ["Tap the ⋮ menu at the top right of your browser", "Choose “Install app” or “Add to Home screen”", "Open BarHudking from your home screen"];
  return (
    <Screen
      step={3}
      label="Install BarHudking"
      onEscape={onDone}
      footer={
        <button className="py-2 text-sm text-muted underline-offset-4 hover:underline" onClick={onDone}>
          Not now
        </button>
      }
    >
      <Logo className="mx-auto h-16 w-16" />
      <p className="eyebrow mt-6 text-brand">Get the app</p>
      <h1 className="font-display mt-2 text-[28px] leading-tight font-semibold">Keep BarHudking on your home screen.</h1>
      <p className="mt-3 text-sm text-muted">Opens in a tap, full screen, works offline{ios ? ", and it’s how iPhones get notifications" : ""}. No app store, nothing heavy to download.</p>
      {canPrompt ? (
        <div className="mt-8">
          <button
            className="btn-primary w-full"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              promptInstall()
                .then((r) => {
                  if (r !== "unavailable") onDone();
                })
                .finally(() => setBusy(false));
            }}
          >
            <Icon name="download" className="h-4 w-4" /> {busy ? "Opening…" : "Install app"}
          </button>
          <p className="mt-2 text-[11px] text-faint">Your browser will ask you to confirm.</p>
        </div>
      ) : (
        <div className="card mt-8 p-4 text-left text-sm">
          <ol className="list-decimal space-y-1.5 pl-5 text-muted">
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <button className="btn-primary mt-4 w-full" onClick={onDone}>
            Got it
          </button>
        </div>
      )}
    </Screen>
  );
}

/**
 * For people who open a shared link: the page stays visible and this sheet
 * slides up over the bottom half, with a ✕ (or Esc) to dismiss it.
 */
function LinkSheet({ signIn, install, canPrompt, onClose }: { signIn: boolean; install: boolean; canPrompt: boolean; onClose: () => void }) {
  const [shown, setShown] = useState(false);
  const [closing, setClosing] = useState(false);
  const [email, setEmail] = useState(false);
  const [installing, setInstalling] = useState(false);
  const close = () => {
    setClosing(true);
    setTimeout(onClose, 220);
  };
  const ref = useDialogKeys(close);

  // Let the shared page show first.
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 1200);
    return () => clearTimeout(t);
  }, []);
  if (!shown) return null;

  const ios = isIOS();
  return createPortal(
    <div
      ref={ref}
      tabIndex={-1}
      className={`fixed inset-x-0 bottom-0 z-[60] mx-auto max-w-lg outline-none ${closing ? "animate-sheet-down" : "animate-sheet-up"}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="link-sheet-title"
    >
      <div
        className="max-h-[60vh] overflow-y-auto rounded-t-3xl border border-b-0 border-line bg-surface px-5 pt-4 shadow-[0_-12px_40px_rgba(0,0,0,0.28)]"
        style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" aria-hidden="true" />
        <div className="flex items-start gap-3">
          <Logo className="h-10 w-10 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 id="link-sheet-title" className="font-display text-xl leading-tight font-semibold">
              {signIn ? "Plan this with your crew" : "Get the BarHudking app"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {signIn ? "Sign in to save places, plan nights out, chat and split bills — free." : "One tap to open, full screen, works offline."}
            </p>
          </div>
          <button className="-mt-1 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted active:bg-surface-2" aria-label="Close" onClick={close}>
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>

        {signIn && (
          <div className="mt-4 space-y-2">
            <SignInWithGoogle />
            {email ? (
              <EmailSignIn compact />
            ) : (
              <button className="w-full py-2 text-center text-sm text-muted underline-offset-4 hover:underline" onClick={() => setEmail(true)}>
                Use email instead
              </button>
            )}
          </div>
        )}

        {install && (
          <div className={signIn ? "mt-3 border-t border-line pt-3" : "mt-4"}>
            {canPrompt ? (
              <button
                className={signIn ? "btn-ghost w-full" : "btn-primary w-full"}
                disabled={installing}
                onClick={() => {
                  setInstalling(true);
                  promptInstall()
                    .then((r) => {
                      if (r === "accepted") close();
                    })
                    .finally(() => setInstalling(false));
                }}
              >
                <Icon name="download" className="h-4 w-4" /> {installing ? "Opening…" : "Install the app"}
              </button>
            ) : (
              <p className="text-xs leading-relaxed text-muted">
                <strong className="font-semibold text-ink">Install:</strong>{" "}
                {ios ? "tap Share in Safari, then “Add to Home Screen”." : "open your browser menu (⋮), then “Install app” or “Add to Home screen”."}
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
