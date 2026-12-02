// Web Push on this device: ask permission, subscribe through the service
// worker and hand the subscription to Firebase so /api/notify can reach it.
// Works for installed apps on Android/desktop and for iOS 16.4+ once the app
// is added to the home screen.
import { useSyncExternalStore } from "react";
import { setPushActive, social } from "./socialState";

const VAPID = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) || "";

export type PushStatus = "unsupported" | "needs-install" | "off" | "denied" | "on" | "working";

function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function baseStatus(): PushStatus {
  if (typeof window === "undefined" || !VAPID || !("serviceWorker" in navigator)) return "unsupported";
  // iOS only exposes push to web apps added to the home screen.
  if (isIOS() && !isStandalone()) return "needs-install";
  if (!("PushManager" in window) || typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "off";
}

let status: PushStatus = baseStatus();
const listeners = new Set<() => void>();
function set(s: PushStatus) {
  status = s;
  setPushActive(s === "on");
  listeners.forEach((l) => l());
}

export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error("The app's service worker isn't running yet — reload and try again.")), 8000)),
  ]);
}

/** On sign-in: if this device already allowed push, make sure the server has its subscription. */
export async function refreshPush() {
  if (baseStatus() !== "off" || Notification.permission !== "granted") return;
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    if (!sub) return set("off");
    await (await social()).savePushSub(sub.toJSON());
    set("on");
  } catch {
    // leave as is
  }
}

export async function enablePush(): Promise<PushStatus> {
  const base = baseStatus();
  if (base !== "off") {
    set(base);
    return base;
  }
  set("working");
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      set(perm === "denied" ? "denied" : "off");
      return status;
    }
    const reg = await registration();
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID) }));
    await (await social()).savePushSub(sub.toJSON());
    set("on");
  } catch (e) {
    set("off");
    throw e;
  }
  return status;
}

export async function disablePush() {
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    if (sub) {
      await (await social()).removePushSub(sub.endpoint);
      await sub.unsubscribe();
    }
  } finally {
    set(baseStatus());
  }
}
