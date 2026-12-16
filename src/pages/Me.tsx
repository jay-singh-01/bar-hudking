import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation as useRouterLocation } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import Icon from "../components/Icon";
import CountUp from "../components/CountUp";
import BottomSheet from "../components/BottomSheet";
import { usePlaces } from "../lib/places";
import {
  clearUserData,
  coerceUserData,
  deleteSpot,
  getUserData,
  importUserData,
  live,
  saveSpot,
  setProfileName,
  setSuperSuggestAnchors,
  unhidePlace,
  useUserData,
  type SuperSuggestAnchor,
} from "../lib/store";
import { DEFAULT_ANCHORS, inSuperSuggest, useAnchors } from "../lib/superSuggest";
import { isComplete } from "../lib/discover";
import { badges, computeStats } from "../lib/stats";
import { formatINR, TYPE_META } from "../lib/discover";
import { AREAS } from "../lib/areas";
import { requestLocation, useLocation } from "../lib/location";
import { signIn, signOut, syncNow, useSyncState } from "../lib/sync";
import { social, useSocial } from "../lib/socialState";
import { useIsAdmin } from "../lib/admin";
import PushCard from "../components/PushCard";
import EmailSignIn from "../components/EmailSignIn";
import { useLocalBills } from "../lib/bills";
import { UPI_RE } from "../lib/crew";
import Avatar, { GoogleButton } from "../components/Avatar";
import { promptInstall, useCanInstall, isStandalone } from "../lib/install";
import { toast } from "../lib/toast";
import { PLACE_TYPES } from "../lib/types";
import { setThemePref, useThemePref, type ThemePref } from "../lib/theme";
import Logo from "../components/Logo";
import type { IconName } from "../components/Icon";

function Section({ id, title, children, sub }: { id?: string; title: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20">
      <div className="mb-3 px-1">
        <h2 className="font-display text-[21px] font-semibold">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="card p-3.5">
      <p className="font-display tabular text-[28px] leading-none font-semibold">{value}</p>
      <p className="mt-1.5 text-xs text-muted">{label}</p>
    </div>
  );
}

function timeAgo(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString("en-IN");
}

export default function Me() {
  const { hash } = useRouterLocation();
  const { index } = usePlaces();
  const data = useUserData((d) => d);
  const stats = useMemo(() => (index ? computeStats(data, index.byId) : null), [data, index]);
  const earned = stats ? badges(stats) : [];

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth" });
  }, [hash]);

  return (
    <div className="pb-nav">
      <PageHeader title="Me" />
      <div className="flex flex-col gap-8 px-4 pt-2">
        <ProfileCard />

        {stats && (
          <Section title="Your Bangalore" sub={stats.outings ? "Everything you've logged so far" : "Log visits to start filling this in"}>
            <div className="grid grid-cols-2 gap-3">
              <Stat value={<CountUp value={stats.uniquePlaces} />} label="places tried" />
              <Stat value={<CountUp value={stats.outings} />} label={`outings · ${stats.thisMonth} this month`} />
              <Stat value={`${stats.areasVisited}/${stats.totalAreas}`} label="neighbourhoods explored" />
              <Stat value={stats.avgSpend ? formatINR(stats.avgSpend) : "—"} label="avg spend for two" />
            </div>

            {stats.uniquePlaces > 0 && (
              <div className="card mt-3 p-4">
                <p className="mb-2 text-sm font-semibold">What you go for</p>
                <div className="flex flex-wrap gap-2">
                  {PLACE_TYPES.filter((t) => stats.byType[t]).map((t) => (
                    <span key={t} className="chip">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: TYPE_META[t].color }} /> {stats.byType[t]} {stats.byType[t] === 1 ? TYPE_META[t].label.toLowerCase() : TYPE_META[t].plural.toLowerCase()}
                    </span>
                  ))}
                </div>
                {stats.topAreas.length > 0 && (
                  <>
                    <p className="mt-4 mb-2 text-sm font-semibold">Your go-to areas</p>
                    <ol className="flex flex-col gap-1.5 text-sm">
                      {stats.topAreas.map((a, i) => (
                        <li key={a.name} className="flex justify-between">
                          <span>
                            <span className="mr-2 text-muted">{i + 1}.</span>
                            {a.name}
                          </span>
                          <span className="text-muted">
                            {a.count} place{a.count > 1 ? "s" : ""}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
            )}
          </Section>
        )}

        {stats && (
          <Section title="Badges" sub={`${earned.filter((b) => b.progress >= b.goal).length} of ${earned.length} unlocked`}>
            <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4">
              {earned.map((b) => {
                const done = b.progress >= b.goal;
                return (
                  <div
                    key={b.id}
                    className={`w-32 shrink-0 rounded-xl border p-3 text-center ${done ? "border-brand/60 bg-brand/[0.06]" : "border-line bg-surface"}`}
                  >
                    <div className={`text-3xl ${done ? "" : "opacity-30 grayscale"}`}>{b.emoji}</div>
                    <p className="mt-1.5 text-sm leading-tight font-semibold">{b.title}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">{b.description}</p>
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-3">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${(b.progress / b.goal) * 100}%` }} />
                    </div>
                    <p className="mt-1 text-[10px] text-faint">
                      {b.progress}/{b.goal}
                    </p>
                  </div>
                );
              })}
            </div>
          </Section>
        )}

        <WrappedCard />
        <Bills />
        <SuperSuggestSettings />
        <Spots />
        <Appearance />
        <HiddenPlaces />
        <Account />
        <Backup />
        <Privacy />
        <About />
      </div>
    </div>
  );
}

function ProfileCard() {
  const name = useUserData((d) => d.profile.name);
  const [draft, setDraft] = useState(name);
  const canInstall = useCanInstall();
  useEffect(() => setDraft(name), [name]);

  return (
    <div className="flex flex-col gap-3">
      <div className="card flex items-center gap-4 p-4">
        <div className="font-display flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-brand/60 text-2xl font-semibold text-brand">
          {name ? name[0].toUpperCase() : <Logo className="h-9 w-9" />}
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor="profile-name" className="text-xs text-muted">
            What should we call you?
          </label>
          <input
            id="profile-name"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => draft.trim() !== name && setProfileName(draft.trim())}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            placeholder="Your name"
            maxLength={40}
            className="font-display w-full bg-transparent text-xl font-semibold outline-none placeholder:text-faint"
          />
        </div>
      </div>
      {canInstall && !isStandalone() && (
        <button className="btn-ghost w-full" onClick={promptInstall}>
          <Icon name="download" className="h-4 w-4" /> Install BarHudking on this device
        </button>
      )}
    </div>
  );
}

const THEMES: { id: ThemePref; label: string; icon: IconName }[] = [
  { id: "system", label: "System", icon: "monitor" },
  { id: "light", label: "Light", icon: "sun" },
  { id: "dark", label: "Dark", icon: "moon" },
];

function Appearance() {
  const pref = useThemePref();
  return (
    <Section id="appearance" title="Appearance">
      <div className="grid grid-cols-3 gap-2">
        {THEMES.map((t) => (
          <button
            key={t.id}
            onClick={() => setThemePref(t.id)}
            className={`flex flex-col items-center gap-1.5 rounded-xl border py-3 text-sm font-medium transition ${
              pref === t.id ? "border-ink bg-ink text-bg" : "border-line"
            }`}
          >
            <Icon name={t.icon} className="h-5 w-5" />
            {t.label}
          </button>
        ))}
      </div>
    </Section>
  );
}

const HIDE_LABELS: Record<string, string> = {
  closed: "Closed down",
  "wrong-location": "Wrong location",
  "wrong-info": "Wrong info",
  "not-for-me": "Not for me",
};

function HiddenPlaces() {
  const hiddenRec = useUserData((d) => d.hidden);
  const { index } = usePlaces();
  const hidden = useMemo(() => live(hiddenRec).sort((a, b) => b.updatedAt - a.updatedAt), [hiddenRec]);
  if (!hidden.length) return null;
  return (
    <Section id="hidden" title="Hidden places" sub="Places you've hidden or reported. They don't show up in Discover, the map or suggestions.">
      <ul className="card divide-y divide-line">
        {hidden.map((h) => {
          const p = index?.byId.get(h.placeId);
          return (
            <li key={h.placeId} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link to={`/place/${encodeURIComponent(h.placeId)}`} className="block truncate text-[15px] font-medium">
                  {p?.name ?? "Unknown place"}
                </Link>
                <p className="truncate text-xs text-muted">
                  {HIDE_LABELS[h.reason]}
                  {h.note ? ` · ${h.note}` : ""}
                </p>
              </div>
              <button className="text-[13px] font-medium underline underline-offset-4" onClick={() => unhidePlace(h.placeId)}>
                Unhide
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

const RADII = [3, 5, 8, 12];
const SS_RADII = [5, 8, 10, 12, 15];

function SuperSuggestSettings() {
  const anchors = useAnchors();
  const { index } = usePlaces();
  const geo = useLocation();
  const [locating, setLocating] = useState<string | null>(null);
  const isDefault = anchors === DEFAULT_ANCHORS;
  const count = useMemo(
    () => (index ? index.places.filter((p) => isComplete(p) && inSuperSuggest(p, anchors)).length : 0),
    [index, anchors],
  );

  const update = (id: string, patch: Partial<SuperSuggestAnchor>) =>
    setSuperSuggestAnchors(anchors.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  // Finish "use my location" once a fix arrives.
  useEffect(() => {
    if (locating && geo.coords) {
      update(locating, { lat: +geo.coords.lat.toFixed(5), lng: +geo.coords.lng.toFixed(5) });
      toast("Point moved to your location");
      setLocating(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.coords, locating]);

  return (
    <Section
      id="super-suggest"
      title="Super Suggest"
      sub="Shows only places within range of all three points at once — the sweet spot between office, home and HSR."
    >
      <div className="flex flex-col gap-2">
        {anchors.map((a) => (
          <div key={a.id} className="rounded-xl border border-line/70 bg-surface p-3.5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
                <Icon name="pin" />
              </span>
              <input
                value={a.label}
                onChange={(e) => update(a.id, { label: e.target.value })}
                className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
                maxLength={40}
                aria-label="Point name"
              />
            </div>
            <div className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
              {SS_RADII.map((r) => (
                <button key={r} aria-pressed={!!(a.radiusKm === r)} className={`chip px-3 py-1.5 ${a.radiusKm === r ? "chip-on" : ""}`} onClick={() => update(a.id, { radiusKm: r })}>
                  {r} km
                </button>
              ))}
            </div>
            <button
              className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold text-brand"
              onClick={() => {
                setLocating(a.id);
                requestLocation();
              }}
            >
              <Icon name="locate" className="h-3.5 w-3.5" />
              {locating === a.id ? "Finding you…" : "Set to where I am right now"}
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between px-1">
        <p className="text-sm text-muted">
          <strong className="text-ink">{count.toLocaleString("en-IN")}</strong> great places in your zone
        </p>
        {!isDefault && (
          <button className="text-xs text-muted underline" onClick={() => setSuperSuggestAnchors(null)}>
            Reset to defaults
          </button>
        )}
      </div>
    </Section>
  );
}

function Spots() {
  const spotsRec = useUserData((d) => d.spots);
  const spots = useMemo(() => live(spotsRec), [spotsRec]);
  const geo = useLocation();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("Home");
  const [radius, setRadius] = useState(5);
  const [source, setSource] = useState<"here" | string>("here");
  const waiting = useRef(false);

  function save() {
    if (source === "here") {
      if (!geo.coords) {
        waiting.current = true;
        requestLocation();
        return;
      }
      saveSpot({ label: label.trim() || "My spot", lat: geo.coords.lat, lng: geo.coords.lng, radiusKm: radius });
    } else {
      const area = AREAS.find((a) => a.name === source);
      if (!area) return;
      saveSpot({ label: label.trim() || area.name, lat: area.lat, lng: area.lng, radiusKm: radius });
    }
    toast("Spot saved");
    setAdding(false);
  }

  // Finish saving once location arrives.
  useEffect(() => {
    if (waiting.current && geo.coords && adding) {
      waiting.current = false;
      saveSpot({ label: label.trim() || "My spot", lat: geo.coords.lat, lng: geo.coords.lng, radiusKm: radius });
      toast("Spot saved");
      setAdding(false);
    }
  }, [geo.coords, adding, label, radius]);

  return (
    <Section id="spots" title="My spots" sub="Home, office, a friend's place — use the “Near my spots” filter to only see places close to them.">
      <div className="flex flex-col gap-2">
        {spots.map((s) => (
          <div key={s.id} className="flex items-center gap-3 rounded-xl border border-line/70 bg-surface p-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/15 text-brand">
              <Icon name={/home/i.test(s.label) ? "home" : "pin"} />
            </span>
            <div className="flex-1">
              <p className="font-semibold">{s.label}</p>
              <p className="text-xs text-muted">Places within {s.radiusKm} km</p>
            </div>
            <button onClick={() => deleteSpot(s.id)} className="rounded-full p-2 text-faint active:bg-surface-2" aria-label={`Remove ${s.label}`}>
              <Icon name="trash" className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button onClick={() => setAdding(true)} className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-line p-3 text-sm font-semibold text-brand">
          <Icon name="plus" className="h-4 w-4" /> Add a spot
        </button>
      </div>

      {adding && (
        <BottomSheet
          title="Add a spot"
          onClose={() => setAdding(false)}
          footer={
            <button className="btn-primary w-full" onClick={save}>
              {source === "here" && !geo.coords ? (geo.status === "loading" ? "Finding you…" : "Use my location & save") : "Save spot"}
            </button>
          }
        >
          <div className="flex flex-col gap-5">
            <div>
              <p className="mb-2 text-sm font-semibold">Name</p>
              <div className="mb-2 flex gap-2">
                {["Home", "Work", "Gym", "Friend's"].map((l) => (
                  <button key={l} aria-pressed={!!(label === l)} className={`chip ${label === l ? "chip-on" : ""}`} onClick={() => setLabel(l)}>
                    {l}
                  </button>
                ))}
              </div>
              <input value={label} onChange={(e) => setLabel(e.target.value)} className="input" maxLength={30} />
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold">Where</p>
              <select value={source} onChange={(e) => setSource(e.target.value)} className="input appearance-none">
                <option value="here">📍 Where I am right now</option>
                {AREAS.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name}
                  </option>
                ))}
              </select>
              {source === "here" && geo.status === "denied" && (
                <p className="mt-1 text-xs text-rose-400">Location is blocked — pick an area instead.</p>
              )}
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold">How far are you happy to go?</p>
              <div className="flex gap-2">
                {RADII.map((r) => (
                  <button key={r} aria-pressed={!!(radius === r)} className={`chip flex-1 justify-center ${radius === r ? "chip-on" : ""}`} onClick={() => setRadius(r)}>
                    {r} km
                  </button>
                ))}
              </div>
            </div>
          </div>
        </BottomSheet>
      )}
    </Section>
  );
}

function Account() {
  const sync = useSyncState();
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const isAdmin = useIsAdmin();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (status === "disabled") {
    return (
      <Section id="account" title="Your data" sub="Everything is saved privately on this device and works offline.">
        <div className="rounded-xl border border-line/70 bg-surface p-4 text-sm text-muted">
          <p>
            Accounts, friends & parties aren't switched on for this copy of BarHudking yet. Use <strong className="text-ink">Backup</strong> below to move
            your data to another device.
          </p>
        </div>
      </Section>
    );
  }

  if (status === "signed-in") {
    const label =
      sync.phase === "syncing"
        ? "Syncing…"
        : sync.phase === "offline"
          ? "Offline — will sync when you're back online"
          : sync.phase === "error"
            ? `Sync problem: ${sync.error}`
            : sync.lastSyncedAt
              ? `Synced ${timeAgo(sync.lastSyncedAt)}`
              : "Signed in";
    return (
      <Section id="account" title="Account" sub="Your favorites, visits, notes and lists sync across every device you sign in on.">
        <div className="rounded-xl border border-line/70 bg-surface p-4">
          <div className="flex items-center gap-3">
            <Avatar profile={me} size={40} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">
                {me?.name ?? sync.email}
                {me?.handle && <span className="ml-1.5 font-normal text-muted">@{me.handle}</span>}
              </p>
              <p className={`truncate text-xs ${sync.phase === "error" ? "text-rose-400" : "text-muted"}`}>{label}</p>
            </div>
            <button onClick={() => syncNow()} className="rounded-full p-2 text-muted active:bg-surface-2" aria-label="Sync now">
              <Icon name="refresh" className={`h-5 w-5 ${sync.phase === "syncing" ? "animate-spin" : ""}`} />
            </button>
          </div>
          <Link to="/parties?tab=friends" className="btn-ghost mt-4 w-full py-2.5 text-xs">
            <Icon name="users" className="h-4 w-4" /> Friends & handle
          </Link>
          {isAdmin && (
            <Link to="/admin" className="btn-primary mt-2 w-full py-2.5 text-xs">
              <Icon name="sliders" className="h-4 w-4" /> Admin — people & plans
            </Link>
          )}
          <div className="mt-3">
            <PushCard />
          </div>
          <UpiSetting />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button className="btn-ghost py-2.5 text-xs" onClick={() => signOut(false).then(() => toast("Signed out"))}>
              <Icon name="logout" className="h-4 w-4" /> Sign out
            </button>
            <button
              className="btn-ghost py-2.5 text-xs text-rose-400"
              onClick={() => {
                if (window.confirm("Sign out and remove your data from this device? It stays safe in your account.")) {
                  signOut(true).then(() => toast("Signed out and cleared this device"));
                }
              }}
            >
              Sign out & clear device
            </button>
          </div>
        </div>
      </Section>
    );
  }

  return (
    <Section id="account" title="Sign in" sub="Find your friends, plan nights out together and keep your data on all your devices.">
      <div className="rounded-xl border border-line/70 bg-surface p-4">
        <GoogleButton
          busy={busy || status === "loading"}
          onClick={async () => {
            setErr(null);
            setBusy(true);
            try {
              await signIn();
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
        {err && <p className="mt-2 text-xs text-rose-400">{err}</p>}
        <div className="my-3 flex items-center gap-3 text-[11px] tracking-wide text-faint uppercase">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>
        <EmailSignIn compact />
        <p className="mt-3 text-[11px] leading-relaxed text-faint">
          Anything you've already saved on this device is merged into your account when you sign in — nothing is lost.
        </p>
      </div>
    </Section>
  );
}

function Backup() {
  const fileInput = useRef<HTMLInputElement>(null);

  function exportData() {
    const blob = new Blob([JSON.stringify(getUserData(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `barhudking-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Backup downloaded");
  }

  async function importFile(file: File) {
    try {
      const parsed = coerceUserData(JSON.parse(await file.text()));
      if (!parsed) throw new Error("That doesn't look like a BarHudking backup.");
      importUserData(parsed);
      toast("Backup restored and merged");
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <Section id="backup" title="Backup" sub="Download everything you've saved as a file, or restore one. Restoring merges — it never deletes.">
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={exportData}>
          <Icon name="download" className="h-4 w-4" /> Export
        </button>
        <button className="btn-ghost" onClick={() => fileInput.current?.click()}>
          <Icon name="upload" className="h-4 w-4" /> Import
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importFile(f);
            e.target.value = "";
          }}
        />
      </div>
      <button
        className="mt-3 w-full py-2 text-center text-xs text-rose-400/80"
        onClick={() => {
          if (window.confirm("Erase all favorites, visits, notes, lists and spots on this device? This can't be undone unless you have a backup or you're signed in.")) {
            clearUserData();
            toast("All data on this device erased");
          }
        }}
      >
        Erase all data on this device
      </button>
    </Section>
  );
}

/** DPDP rights: see, download or delete everything held about you. */
function Privacy() {
  const status = useSocial((s) => s.status);
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const signedIn = status === "signed-in";

  async function exportAll() {
    setBusy("export");
    try {
      const account = await social().then((m) => m.exportMyData());
      const data = { exportedAt: new Date().toISOString(), onThisDevice: getUserData(), account };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `barhudking-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Your data is downloaded");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function deleteAll() {
    if (!window.confirm("Delete your BarHudking account? Your profile, friends, plans you host, posts, bills and synced data are removed for good. Messages you sent stay in those chats.")) return;
    if (window.prompt('Type DELETE to confirm') !== "DELETE") return;
    setBusy("delete");
    try {
      await social().then((m) => m.deleteMyAccount());
      toast("Your account and data are deleted");
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section id="privacy" title="Your data & privacy" sub="What we keep, why, and your right to a copy or to have it deleted.">
      <div className="rounded-xl border border-line/70 bg-surface p-4">
        <Link to="/privacy" className="flex items-center gap-2 text-sm font-semibold">
          Privacy & data policy <Icon name="chevronRight" className="ml-auto h-4 w-4 text-faint" />
        </Link>
        {signedIn ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button className="btn-ghost py-2.5 text-xs" disabled={!!busy} onClick={exportAll}>
              <Icon name="download" className="h-4 w-4" /> {busy === "export" ? "Collecting…" : "Download my data"}
            </button>
            <button className="btn-ghost py-2.5 text-xs text-rose-400" disabled={!!busy} onClick={deleteAll}>
              <Icon name="trash" className="h-4 w-4" /> {busy === "delete" ? "Deleting…" : "Delete account"}
            </button>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted">Signed out, everything stays on this device — use Backup above for a copy, or erase it there.</p>
        )}
      </div>
    </Section>
  );
}

function About() {
  const { index } = usePlaces();
  return (
    <Section id="about" title="About the data">
      <div className="rounded-xl border border-line/70 bg-surface p-4 text-sm text-muted">
        {index && (
          <p className="mb-2">
            <strong className="text-ink">{index.places.length.toLocaleString("en-IN")}</strong> places across{" "}
            <strong className="text-ink">{index.areas.length}</strong> neighbourhoods, updated{" "}
            {new Date(index.generatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.
          </p>
        )}
        <ul className="list-disc space-y-1 pl-4 text-xs">
          {index?.attribution.map((a) => <li key={a}>{a}</li>)}
          <li>Map tiles © OpenStreetMap contributors</li>
          <li>Cost for two is approximate — from Google price ranges, review mentions or price level.</li>
        </ul>
        <p className="mt-3 text-[11px] text-faint">BarHudking v2 · Made for Bangalore 🍻</p>
      </div>
    </Section>
  );
}

function Bills() {
  const local = useLocalBills();
  const signedIn = useSocial((s) => s.status === "signed-in");
  const [account, setAccount] = useState<{ id: string; title: string; total: number; at: number; groupId: string | null }[]>([]);
  useEffect(() => {
    if (!signedIn) return;
    social()
      .then((m) => m.listMyBills())
      .then(setAccount, () => {});
  }, [signedIn]);
  // This device's bills plus the ones saved to the account (other devices, groups).
  const bills = useMemo(() => {
    const byId = new Map(local.map((b) => [b.id, { id: b.id, title: b.title, total: b.total, at: b.updatedAt, people: b.people as number | null, groupId: null as string | null }]));
    for (const a of account) if (!byId.has(a.id)) byId.set(a.id, { id: a.id, title: a.title, total: a.total, at: a.at, people: null, groupId: a.groupId });
    return [...byId.values()].sort((x, y) => y.at - x.at);
  }, [local, account]);
  return (
    <Section id="bills" title="Bill splitter" sub="Split by who had veg, non-veg, drinks or soft drinks.">
      <Link to="/split" className="btn-primary w-full">
        <Icon name="wallet" className="h-4 w-4" /> Split a bill
      </Link>
      {bills.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line/70 bg-surface px-4">
          {bills.slice(0, 5).map((b) => (
            <li key={b.id}>
              <Link to={`/split/${b.groupId ?? "me"}/${b.id}`} className="flex items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-[15px]">{b.title}</span>
                  <span className="block text-xs text-muted">
                    {[b.people !== null ? `${b.people} ${b.people === 1 ? "person" : "people"}` : b.groupId ? "Group bill" : null, b.at ? new Date(b.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="tabular font-semibold">₹{Math.round(b.total).toLocaleString("en-IN")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function UpiSetting() {
  const saved = useSocial((s) => s.me?.upi ?? "");
  const [value, setValue] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(saved), [saved]);
  const clean = value.trim().toLowerCase();
  const valid = !clean || UPI_RE.test(clean);
  return (
    <form
      className="mt-3 rounded-xl border border-line/70 bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || clean === saved) return;
        setBusy(true);
        social()
          .then((m) => m.setMyUpi(clean || null))
          .then(() => toast(clean ? "UPI ID saved — friends can pay you in one tap" : "UPI ID removed"), (e2) => toast((e2 as Error).message))
          .finally(() => setBusy(false));
      }}
    >
      <p className="font-semibold">Your UPI ID</p>
      <p className="mt-0.5 text-xs text-muted">When a bill says a friend owes you, they get a “Pay via UPI” button with the amount filled in. Visible to signed-in people.</p>
      <div className="mt-3 flex gap-2">
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="yourname@okaxis" className="input flex-1" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="email" aria-label="UPI ID" />
        <button className="btn-ghost px-4" disabled={busy || !valid || clean === saved}>
          Save
        </button>
      </div>
      {!valid && <p className="mt-1.5 text-xs text-rose-400">That doesn't look like a UPI ID (name@bank).</p>}
    </form>
  );
}

function WrappedCard() {
  const year = new Date().getMonth() >= 10 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  return (
    <Link to={`/wrapped/${year}`} className="card mt-6 flex items-center gap-4 overflow-hidden p-4">
      <span className="font-display flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-ink text-lg font-semibold text-bg">{String(year).slice(2)}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Your {year} Wrapped</span>
        <span className="block text-xs text-muted">Your nights out, favourite spots and crew — made to share</span>
      </span>
      <Icon name="chevronRight" className="h-4 w-4 text-faint" />
    </Link>
  );
}
