// Party page extras: arrivals on the day, rate the night, photo wall, repeat.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import Icon from "./Icon";
import Avatar from "./Avatar";
import Segmented from "./Segmented";
import { social } from "../lib/socialState";
import { dayKey, type Party, type Profile } from "../lib/partyUtils";
import { saveVisit } from "../lib/store";
import type { Arrival, PartyPhoto, Review } from "../lib/social";
import { toast } from "../lib/toast";


export function ArrivalBar({ party, uid, guests }: { party: Party; uid: string; guests: Map<string, Profile> }) {
  const arrivals = party.arrivals ?? {};
  const mine = arrivals[uid] ?? null;
  const nameOf = (u: string) => (u === uid ? "You" : (guests.get(u)?.name.split(" ")[0] ?? (u === party.hostUid ? party.hostName.split(" ")[0] : "Someone")));
  const here = Object.entries(arrivals).filter(([, a]) => a === "here").map(([u]) => u);
  const onWay = Object.entries(arrivals).filter(([, a]) => a === "on-way").map(([u]) => u);
  return (
    <section className="card mt-5 p-4">
      <h2 className="eyebrow mb-2">Tonight</h2>
      <Segmented
        role="radiogroup"
        label="Where are you?"
        value={mine ?? "none"}
        onChange={(v) =>
          social()
            .then((m) => m.setArrival(party.id, v === "none" ? null : (v as Arrival)).catch((e) => toast(m.friendlyError(e))))
            .catch(() => {})
        }
        options={[
          { id: "none", label: "Not yet" },
          { id: "on-way", label: "On my way" },
          { id: "here", label: "I’m here" },
        ]}
      />
      {(here.length > 0 || onWay.length > 0) && (
        <div className="mt-3 space-y-1.5 text-sm">
          {here.length > 0 && (
            <p className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-ok" /> <strong className="font-semibold">There:</strong> {here.map(nameOf).join(", ")}
            </p>
          )}
          {onWay.length > 0 && (
            <p className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-brand" /> <strong className="font-semibold">On the way:</strong> {onWay.map(nameOf).join(", ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

function Stars({ value, onChange, size = "h-7 w-7" }: { value: number; onChange?: (n: number) => void; size?: string }) {
  return (
    <span className="flex gap-1" role={onChange ? "radiogroup" : undefined} aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={!onChange} onClick={() => onChange?.(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`} className={onChange ? "press" : "cursor-default"}>
          <Icon name="star" className={`${size} ${n <= value ? "text-brand" : "text-line"}`} filled={n <= value} />
        </button>
      ))}
    </span>
  );
}

/** After the night: everyone rates the place and leaves a line. Also logs a visit for you. */
export function RateNight({ party, uid }: { party: Party; uid: string }) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (alive) unsub = m.listenReviews(party.id, setReviews);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [party.id]);

  const mine = reviews?.find((r) => r.uid === uid);
  const avg = reviews?.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;

  async function save() {
    setBusy(true);
    const m = await social();
    try {
      await m.saveReview(party.id, rating, text);
      // Counts as a visit in your journal (one per party), which also feeds friends' "been" signals.
      saveVisit({ id: `party-${party.id}`, placeId: party.placeId, date: dayKey(party.startsAt), rating, costForTwo: null, note: text.trim() });
      toast("Thanks — your crew can see it");
      setEditing(false);
    } catch (e) {
      toast(m.friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="eyebrow">How was the night?</h2>
        {reviews && reviews.length > 0 && (
          <span className="tabular text-sm">
            <span className="font-semibold text-brand">★ {avg.toFixed(1)}</span> <span className="text-muted">· {reviews.length}</span>
          </span>
        )}
      </div>
      {(!mine || editing) && (
        <div className="card p-4">
          <Stars value={rating || mine?.rating || 0} onChange={setRating} />
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={280}
            rows={2}
            placeholder="One line about the night — the food, the music, the vibe…"
            className="input mt-3 resize-none"
          />
          <button className="btn-primary mt-3 w-full" disabled={busy || !(rating || mine?.rating)} onClick={() => save()}>
            {busy ? "Saving…" : mine ? "Update" : "Rate the night"}
          </button>
        </div>
      )}
      {reviews && reviews.length > 0 && (
        <ul className="mt-2 space-y-2">
          {reviews.map((r) => (
            <li key={r.uid} className="card flex gap-3 p-3">
              <Avatar profile={r} size={32} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{r.uid === uid ? "You" : r.name}</span>
                  <Stars value={r.rating} size="h-3.5 w-3.5" />
                </div>
                {r.text && <p className="mt-1 text-[15px] leading-snug">{r.text}</p>}
                {r.uid === uid && !editing && (
                  <button
                    className="mt-1 text-xs text-muted underline"
                    onClick={() => {
                      setRating(r.rating);
                      setText(r.text);
                      setEditing(true);
                    }}
                  >
                    Edit
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

/** Shrink a photo to a JPEG data URL no bigger than `maxBytes`. */
async function compress(file: File, maxSide: number, maxBytes: number): Promise<{ url: string; w: number; h: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let q = 0.8;
  let url = canvas.toDataURL("image/jpeg", q);
  while (url.length > maxBytes && q > 0.35) {
    q -= 0.1;
    url = canvas.toDataURL("image/jpeg", q);
  }
  if (url.length > maxBytes) throw new Error("That photo is too big — try another");
  return { url, w: canvas.width, h: canvas.height };
}

/** Everyone's photos from the night, in one place. */
export function PhotoWall({ party, uid }: { party: Party; uid: string }) {
  const [photos, setPhotos] = useState<PartyPhoto[] | null>(null);
  const [uploading, setUploading] = useState(0);
  const [open, setOpen] = useState<{ photo: PartyPhoto; full: string | null } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let unsub = () => {};
    let alive = true;
    social().then((m) => {
      if (alive) unsub = m.listenPhotos(party.id, setPhotos);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [party.id]);

  async function upload(files: FileList) {
    const list = [...files].slice(0, 10);
    setUploading(list.length);
    const m = await social();
    for (const f of list) {
      try {
        const [thumb, full] = await Promise.all([compress(f, 420, 60000), compress(f, 1600, 800000)]);
        await m.addPhoto(party.id, thumb.url, full.url, full.w, full.h);
      } catch (e) {
        toast((e as Error).message || m.friendlyError(e));
      }
      setUploading((n) => n - 1);
    }
  }

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="eyebrow">Photos{photos?.length ? ` · ${photos.length}` : ""}</h2>
        <button className="text-xs font-medium text-brand" onClick={() => input.current?.click()} disabled={uploading > 0}>
          {uploading ? `Adding ${uploading}…` : "+ Add photos"}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void upload(e.target.files);
          e.target.value = "";
        }}
      />
      {photos === null ? (
        <div className="skeleton h-24 rounded-xl" />
      ) : photos.length === 0 ? (
        <button className="card flex w-full flex-col items-center gap-2 p-6 text-sm text-muted" onClick={() => input.current?.click()}>
          <Icon name="image" className="h-6 w-6 text-brand" />
          Add the first photo from the night
        </button>
      ) : (
        <div className="grid grid-cols-3 gap-1.5">
          {photos.map((p) => (
            <button
              key={p.id}
              className="press relative aspect-square overflow-hidden rounded-lg bg-surface-2"
              onClick={() => {
                setOpen({ photo: p, full: null });
                social()
                  .then((m) => m.getPhotoFull(party.id, p.id))
                  .then((full) => setOpen((o) => (o?.photo.id === p.id ? { ...o, full } : o)))
                  .catch(() => {});
              }}
            >
              <img src={p.thumb} alt={`Photo by ${p.name}`} className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {open &&
        createPortal(
          <div className="animate-fade-in fixed inset-0 z-[70] flex flex-col bg-black/95" role="dialog" aria-label="Photo">
            <div className="flex items-center justify-between p-3 text-white" style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top))" }}>
              <span className="text-sm">{open.photo.uid === uid ? "Your photo" : `By ${open.photo.name}`}</span>
              <span className="flex items-center gap-1">
                {open.full && (
                  <a href={open.full} download={`barhudking-${party.id}-${open.photo.id}.jpg`} className="rounded-full p-2.5" aria-label="Download">
                    <Icon name="download" className="h-5 w-5" />
                  </a>
                )}
                {(open.photo.uid === uid || party.hostUid === uid) && (
                  <button
                    className="rounded-full p-2.5"
                    aria-label="Delete photo"
                    onClick={() =>
                      window.confirm("Delete this photo?") &&
                      social()
                        .then((m) => m.deletePhoto(party.id, open.photo.id))
                        .then(() => setOpen(null), (e) => toast((e as Error).message))
                    }
                  >
                    <Icon name="trash" className="h-5 w-5" />
                  </button>
                )}
                <button className="rounded-full p-2.5" aria-label="Close" onClick={() => setOpen(null)}>
                  <Icon name="x" className="h-6 w-6" />
                </button>
              </span>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center p-2" onClick={() => setOpen(null)}>
              <img src={open.full ?? open.photo.thumb} alt="" className={`max-h-full max-w-full object-contain ${open.full ? "" : "blur-sm"}`} />
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}

// ---------------------------------------------------------------------------

/** Host: the same plan again for the same people. */
export function RepeatParty({ party }: { party: Party }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const options = [
    { days: 7, label: "Next week" },
    { days: 14, label: "In 2 weeks" },
    { days: 28, label: "In 4 weeks" },
  ];
  // Keep the repeat in the future even for an old plan.
  const base = Math.max(party.startsAt, Date.now() - 7 * 86400000);
  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-2">Do it again</h2>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const at = base + o.days * 86400000;
          return (
            <button
              key={o.days}
              className="chip text-xs"
              disabled={busy || at < Date.now()}
              onClick={async () => {
                if (!window.confirm(`Create the same plan for ${new Date(at).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}? Everyone gets invited again.`)) return;
                setBusy(true);
                const m = await social();
                try {
                  const id = await m.repeatParty({ ...party, startsAt: base }, o.days);
                  toast("New plan created — invites sent");
                  navigate(`/party/${id}`);
                } catch (e) {
                  toast(m.friendlyError(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Icon name="refresh" className="h-3.5 w-3.5" /> {o.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
