// The app owner. Must match isAdmin() in firestore.rules, which is what
// actually protects the data; this only decides whether to show the screen.
import { useSocial } from "./socialState";

export const ADMIN_EMAIL = "rjaysingh490@gmail.com";

export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase() === ADMIN_EMAIL;
}

export function useIsAdmin(): boolean {
  return useSocial((s) => s.status === "signed-in" && isAdminEmail(s.email));
}
