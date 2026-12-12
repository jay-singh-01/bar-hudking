import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useVisualViewport } from "../lib/useVisualViewport";

/**
 * A full-screen conversation that behaves like WhatsApp: it always fills
 * exactly the visible area, so when the keyboard opens the header stays put,
 * the typing box sits right on the keyboard and the latest messages stay in
 * view. The page behind never scrolls.
 */
export default function ChatScreen({ children }: { children: ReactNode }) {
  const { height, offsetTop } = useVisualViewport();
  const keyboardOpen = typeof window !== "undefined" && height > 0 && window.innerHeight - height > 120;

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prev = [html.style.overflow, body.style.overflow, body.style.overscrollBehavior];
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    return () => {
      [html.style.overflow, body.style.overflow, body.style.overscrollBehavior] = prev;
    };
  }, []);

  return createPortal(
    <div
      className="animate-page-forward fixed inset-x-0 top-0 z-40 mx-auto flex max-w-lg flex-col bg-bg"
      data-keyboard={keyboardOpen ? "open" : undefined}
      style={{ height: height || "100dvh", transform: offsetTop ? `translateY(${offsetTop}px)` : undefined }}
    >
      {children}
    </div>,
    document.body,
  );
}
