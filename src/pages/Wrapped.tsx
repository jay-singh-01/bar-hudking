import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import Icon from "../components/Icon";
import EmptyState from "../components/EmptyState";
import Avatar from "../components/Avatar";
import PlacePhoto from "../components/PlacePhoto";
import { usePlaces } from "../lib/places";
import { useUserData } from "../lib/store";
import { useSocial } from "../lib/socialState";
import { computeWrapped } from "../lib/crew";
import { renderWrappedCard } from "../lib/wrappedCard";
import { toast } from "../lib/toast";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function Slide({ eyebrow, children, bg }: { eyebrow: string; children: ReactNode; bg?: ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col justify-end overflow-hidden">
      {bg}
      <div className="relative z-10 px-7 pb-28">
        <p className="eyebrow !text-[11px] text-brand">{eyebrow}</p>
        <div className="animate-page-forward mt-3">{children}</div>
      </div>
    </div>
  );
}

/** /wrapped/:year — your year of nights out, as tap-through story cards. */
export default function Wrapped() {
  const { year: yearParam } = useParams();
  const thisYear = new Date().getFullYear();
  const year = Number(yearParam);
  // Only real years: /wrapped/abc or /wrapped/1999 is a broken link, not a Wrapped.
  const validYear = /^\d{4}$/.test(yearParam ?? "") && year >= 2024 && year <= thisYear;
  const navigate = useNavigate();
  const { index } = usePlaces();
  const data = useUserData((d) => d);
  const parties = useSocial((s) => s.parties);
  const me = useSocial((s) => s.me);
  const friends = useSocial((s) => s.friends);
  const localName = useUserData((d) => d.profile.name);
  const [i, setI] = useState(0);
  const [sharing, setSharing] = useState(false);

  const w = useMemo(() => (index ? computeWrapped(data, index.byId, parties, me?.uid ?? null, year) : null), [index, data, parties, me?.uid, year]);
  const crew = useMemo(() => (w ? w.topCrew.map((c) => ({ ...c, profile: friends.find((f) => f.uid === c.uid) ?? null })).filter((c) => c.profile) : []), [w, friends]);
  const name = me?.name || localName || "You";

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (!validYear) {
    return (
      <div className="pb-nav">
        <EmptyState icon="compass" title="Page not found" message="That Wrapped doesn't exist." action={{ label: "Your Wrapped", onClick: () => navigate(`/wrapped/${thisYear}`, { replace: true }) }} />
      </div>
    );
  }
  if (!w) return null;
  const empty = w.outings === 0 && w.parties === 0;

  const slides: ReactNode[] = empty
    ? [
        <Slide key="empty" eyebrow={`Wrapped · ${year}`}>
          <h1 className="font-display text-[40px] leading-[1.05] font-semibold text-white">Your story starts with one night out.</h1>
          <p className="mt-4 text-white/70">Log visits (“I’ve been here” on any place) and plan with friends — your Wrapped fills itself in.</p>
        </Slide>,
      ]
    : [
        <Slide key="intro" eyebrow={`Wrapped · ${year}`}>
          <h1 className="font-display text-[46px] leading-[1.02] font-semibold text-white">
            {name.split(" ")[0]}, here’s your year in Bangalore nights.
          </h1>
          <p className="mt-4 text-white/60">Tap to see it.</p>
        </Slide>,
        <Slide key="count" eyebrow="You got out">
          <p className="font-display tabular text-[120px] leading-none font-semibold text-white">{w.outings}</p>
          <p className="mt-2 text-2xl text-white/80">
            {w.outings === 1 ? "night out" : "nights out"}, at {w.places} {w.places === 1 ? "place" : "different places"} across {w.areas} {w.areas === 1 ? "area" : "areas"}.
          </p>
        </Slide>,
        ...(w.topPlace
          ? [
              <Slide
                key="spot"
                eyebrow="Your spot"
                bg={
                  <>
                    <PlacePhoto place={w.topPlace.place} className="absolute inset-0 h-full w-full opacity-60" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/10" />
                  </>
                }
              >
                <h2 className="font-display text-[44px] leading-tight font-semibold text-white">{w.topPlace.place.name}</h2>
                <p className="mt-2 text-xl text-white/80">
                  {w.topPlace.visits} {w.topPlace.visits === 1 ? "visit" : "visits"}
                  {w.topPlace.place.area ? ` · ${w.topPlace.place.area}` : ""}
                </p>
              </Slide>,
            ]
          : []),
        ...(w.topArea || w.favouriteDay || w.topCuisine
          ? [
              <Slide key="habits" eyebrow="Your habits">
                <div className="space-y-6">
                  {w.topArea && (
                    <p className="text-2xl text-white/80">
                      <span className="font-display block text-[38px] leading-tight font-semibold text-white">{w.topArea.name}</span>
                      was your neighbourhood
                    </p>
                  )}
                  {w.favouriteDay && (
                    <p className="text-2xl text-white/80">
                      <span className="font-display block text-[38px] leading-tight font-semibold text-white">{w.favouriteDay}</span>
                      were your nights
                    </p>
                  )}
                  {w.topCuisine && (
                    <p className="text-2xl text-white/80">
                      <span className="font-display block text-[38px] leading-tight font-semibold text-white">{w.topCuisine}</span>
                      was your go-to
                    </p>
                  )}
                </div>
              </Slide>,
            ]
          : []),
        ...(w.parties || crew.length
          ? [
              <Slide key="crew" eyebrow="Your crew">
                <p className="font-display tabular text-[96px] leading-none font-semibold text-white">{w.parties}</p>
                <p className="mt-2 text-2xl text-white/80">{w.parties === 1 ? "plan" : "plans"} with friends</p>
                {crew.length > 0 && (
                  <ul className="mt-8 space-y-3">
                    {crew.map((c) => (
                      <li key={c.uid} className="flex items-center gap-3 text-white">
                        <Avatar profile={c.profile!} size={40} />
                        <span className="text-lg font-semibold">{c.profile!.name}</span>
                        <span className="ml-auto text-white/60">
                          {c.times} {c.times === 1 ? "night" : "nights"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Slide>,
            ]
          : []),
        ...(w.bestRated || w.spent
          ? [
              <Slide key="best" eyebrow="The highlights">
                {w.bestRated && (
                  <p className="text-2xl text-white/80">
                    Best night:
                    <span className="font-display block text-[38px] leading-tight font-semibold text-white">{w.bestRated.place.name}</span>
                    <span className="text-brand">{"★".repeat(w.bestRated.rating)}</span>
                  </p>
                )}
                {w.spent > 0 && (
                  <p className="mt-8 text-2xl text-white/80">
                    <span className="font-display tabular block text-[56px] leading-none font-semibold text-white">{inr(w.spent)}</span>
                    spent on good times
                  </p>
                )}
              </Slide>,
            ]
          : []),
        <Slide key="share" eyebrow={`That was ${year}`}>
          <h2 className="font-display text-[42px] leading-tight font-semibold text-white">Share your Wrapped and tag the crew.</h2>
          <button
            className="btn-primary mt-8 w-full"
            disabled={sharing}
            onClick={async (e) => {
              e.stopPropagation();
              setSharing(true);
              try {
                const blob = await renderWrappedCard(w, name, crew.map((c) => c.profile!.name.split(" ")[0]));
                if (!blob) throw new Error("Couldn't draw the card");
                const file = new File([blob], `barhudking-wrapped-${year}.jpg`, { type: "image/jpeg" });
                if (navigator.canShare?.({ files: [file] })) {
                  await navigator.share({ files: [file], title: `My ${year} on BarHudking` }).catch(() => {});
                } else {
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = file.name;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                  toast("Saved — share it on your story");
                }
              } catch (err) {
                toast((err as Error).message);
              } finally {
                setSharing(false);
              }
            }}
          >
            <Icon name="share" className="h-4 w-4" /> {sharing ? "Making your card…" : "Share my Wrapped"}
          </button>
        </Slide>,
      ];

  const last = slides.length - 1;
  const go = (n: number) => setI(Math.max(0, Math.min(last, n)));

  return createPortal(
    <div className="fixed inset-0 z-[45] mx-auto max-w-lg overflow-hidden bg-[#15120e] select-none" role="dialog" aria-label={`Your ${year} Wrapped`}>
      <div className="absolute inset-x-0 top-0 z-20 flex gap-1 px-4" style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top))" }}>
        {slides.map((_, k) => (
          <span key={k} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/20">
            <span className={`block h-full bg-white transition-[width] duration-300 ${k <= i ? "w-full" : "w-0"}`} />
          </span>
        ))}
      </div>
      <button
        className="absolute top-0 right-2 z-30 rounded-full p-3 text-white/80"
        style={{ marginTop: "calc(1.25rem + env(safe-area-inset-top))" }}
        aria-label="Close"
        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/me"))}
      >
        <Icon name="x" className="h-6 w-6" />
      </button>
      <div key={i} className="absolute inset-0">
        {slides[i]}
      </div>
      {/* Tap left = back, right = next (like stories). */}
      <button className="absolute inset-y-0 left-0 z-10 w-1/3" aria-label="Previous" onClick={() => go(i - 1)} />
      <button className="absolute inset-y-0 right-0 z-10 w-2/3" aria-label="Next" onClick={() => (i === last ? undefined : go(i + 1))} style={{ pointerEvents: i === last ? "none" : undefined }} />
    </div>,
    document.body,
  );
}
