import { useState } from "react";
import Icon from "./Icon";
import { disablePush, enablePush, usePushStatus } from "../lib/push";
import { toast } from "../lib/toast";

const DISMISS_KEY = "barhudking:pushNudgeDismissed";

function dismissed() {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Notifications for this device. `nudge` renders a small dismissible banner
 * only while notifications are off; otherwise a full settings row.
 */
export default function PushCard({ nudge }: { nudge?: boolean }) {
  const status = usePushStatus();
  const [hidden, setHidden] = useState(dismissed);

  if (status === "unsupported") return null;
  if (nudge && (hidden || (status !== "off" && status !== "needs-install"))) return null;

  const turnOn = () =>
    enablePush().then(
      (s) => toast(s === "on" ? "Notifications are on for this device" : s === "denied" ? "Notifications are blocked in your settings" : "Notifications not turned on"),
      (e) => toast((e as Error).message),
    );

  const text =
    status === "needs-install"
      ? "On iPhone, tap Share → Add to Home Screen, then open BarHudking from your home screen to turn on notifications."
      : status === "denied"
        ? "Blocked. Allow notifications for this site in your browser or app settings (Site settings → Notifications), then come back."
        : status === "on"
          ? "On for this device — invites, plan changes, chats and friend requests, even when the app is closed."
          : "Get invites, plan changes, chats and friend requests — even when the app is closed.";

  return (
    <div className={`card flex items-start gap-3 p-4 ${nudge ? "mt-4" : ""}`}>
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand/40 text-brand">
        <Icon name="sparkles" className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Notifications</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{text}</p>
        <div className="mt-3 flex items-center gap-3">
          {(status === "off" || status === "working") && (
            <button className="btn-primary px-4 py-2 text-[13px]" disabled={status === "working"} onClick={turnOn}>
              {status === "working" ? "Turning on…" : "Turn on"}
            </button>
          )}
          {status === "on" && (
            <button className="text-xs text-muted underline" onClick={() => disablePush().then(() => toast("Notifications off for this device"))}>
              Turn off on this device
            </button>
          )}
          {nudge && (
            <button
              className="text-xs text-muted"
              onClick={() => {
                setHidden(true);
                try {
                  localStorage.setItem(DISMISS_KEY, "1");
                } catch {
                  // ignore
                }
              }}
            >
              Not now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
