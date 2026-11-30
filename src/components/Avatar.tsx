import { initials, type Profile } from "../lib/partyUtils";

/** Round avatar: Google photo when there is one, else initials on paper. */
export default function Avatar({ profile, size = 36, ring = false }: { profile: Pick<Profile, "name" | "photo"> | null; size?: number; ring?: boolean }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  const cls = `inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border ${ring ? "border-bg" : "border-line"} bg-surface-2`;
  if (profile?.photo) {
    return <img src={profile.photo} alt="" referrerPolicy="no-referrer" loading="lazy" className={`${cls} object-cover`} style={style} />;
  }
  return (
    <span className={`${cls} font-display font-semibold text-brand`} style={style} aria-hidden="true">
      {initials(profile?.name ?? "")}
    </span>
  );
}

/** A stack of overlapping avatars, "+N" for the rest. */
export function AvatarStack({ people, max = 4, size = 26 }: { people: Pick<Profile, "uid" | "name" | "photo">[]; max?: number; size?: number }) {
  const shown = people.slice(0, max);
  return (
    <span className="flex items-center">
      {shown.map((p, i) => (
        <span key={p.uid} style={{ marginLeft: i ? -size / 3 : 0 }}>
          <Avatar profile={p} size={size} ring />
        </span>
      ))}
      {people.length > max && <span className="tabular ml-1.5 text-xs text-muted">+{people.length - max}</span>}
    </span>
  );
}

export function GoogleButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" className="btn-primary w-full" onClick={onClick} disabled={busy}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
        <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9z" />
        <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
        <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z" />
        <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
      </svg>
      {busy ? "Signing in…" : "Continue with Google"}
    </button>
  );
}
