// Which bottom tab a route belongs to, shared by the nav bar and page transitions.

export const TAB_ROOTS = ["/", "/map", "/parties", "/saved", "/me"];

export function tabIndex(pathname: string): number {
  if (pathname.startsWith("/map")) return 1;
  if (/^\/(parties|party|add\/|friend|chat\/|group\/|split|bill\/)/.test(pathname)) return 2;
  if (/^\/(saved|lists|plans)/.test(pathname)) return 3;
  if (pathname.startsWith("/me")) return 4;
  if (pathname === "/" || pathname.startsWith("/collection")) return 0;
  return -1;
}

/** Full-screen conversations: no bottom nav, the composer sits at the bottom. */
export function isChatRoute(pathname: string): boolean {
  return /^\/(chat|group)\/[^/]+$/.test(pathname);
}
