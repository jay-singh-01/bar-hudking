import { useEffect, useState } from "react";

/**
 * The part of the screen you can actually see. When the on-screen keyboard
 * opens, phones shrink the *visual* viewport but not the page, so anything
 * sized to the page slides under the keyboard. Chats size themselves to this.
 */
export function useVisualViewport() {
  const read = () => {
    const v = typeof window !== "undefined" ? window.visualViewport : null;
    return { height: v?.height ?? (typeof window !== "undefined" ? window.innerHeight : 0), offsetTop: v?.offsetTop ?? 0 };
  };
  const [vv, setVv] = useState(read);
  useEffect(() => {
    const v = window.visualViewport;
    const update = () => setVv(read());
    update();
    v?.addEventListener("resize", update);
    v?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      v?.removeEventListener("resize", update);
      v?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return vv;
}
