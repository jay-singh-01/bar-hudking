import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Avatar, { GoogleButton } from "../components/Avatar";
import { firebaseEnabled } from "../lib/firebase";
import { social, useSocial } from "../lib/socialState";
import { normaliseHandle, type Profile } from "../lib/partyUtils";
import { toast } from "../lib/toast";

/** Landing page for invite links: /add/:handle */
export default function AddFriend() {
  const { handle = "" } = useParams();
  const h = normaliseHandle(handle);
  const navigate = useNavigate();
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const friends = useSocial((s) => s.friends);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status !== "signed-in") return;
    social()
      .then((m) => m.profileByHandle(h))
      .then(setProfile, () => setProfile(null));
  }, [status, h]);

  if (!firebaseEnabled) return <EmptyState icon="users" title="Friends aren't set up" message="Accounts aren't switched on for this copy of BarHudking yet." />;

  const isFriend = !!profile && friends.some((f) => f.uid === profile.uid);
  const isMe = !!profile && profile.uid === me?.uid;

  return (
    <div className="pb-nav">
      <PageHeader title="Add friend" back />
      <div className="px-4 pt-6">
        <div className="card p-6 text-center">
          {status === "signed-out" ? (
            <>
              <h2 className="font-display text-2xl font-semibold">@{h} wants to plan nights out with you</h2>
              <p className="mt-2 mb-5 text-sm text-muted">Sign in to add them as a friend on BarHudking.</p>
              <GoogleButton onClick={() => social().then((m) => m.signIn()).catch((e) => toast((e as Error).message))} />
            </>
          ) : profile === undefined ? (
            <div className="skeleton mx-auto h-32 rounded-2xl" />
          ) : profile === null ? (
            <>
              <h2 className="font-display text-2xl font-semibold">No one is @{h}</h2>
              <p className="mt-2 text-sm text-muted">The link may be old — they might have changed their handle.</p>
            </>
          ) : (
            <>
              <div className="flex justify-center">
                <Avatar profile={profile} size={72} />
              </div>
              <h2 className="font-display mt-4 text-2xl font-semibold">{profile.name}</h2>
              <p className="text-sm text-muted">@{profile.handle}</p>
              {isMe ? (
                <p className="mt-5 text-sm text-muted">This is your own invite link — share it with friends.</p>
              ) : isFriend ? (
                <button className="btn-ghost mt-5 w-full" onClick={() => navigate("/parties")}>
                  You're friends — see parties
                </button>
              ) : (
                <button
                  className="btn-primary mt-5 w-full"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    social()
                      .then((m) => m.addFriend(profile.uid))
                      .then((r) => {
                        toast(r === "accepted" || r === "already-friends" ? `You and ${profile.name} are friends` : `Request sent to ${profile.name}`);
                        navigate(me?.handle ? "/parties?tab=friends" : "/parties", { replace: true });
                      })
                      .catch((e) => toast((e as Error).message))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? "Adding…" : "Add friend"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
