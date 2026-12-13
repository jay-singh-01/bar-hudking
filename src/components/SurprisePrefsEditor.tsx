import { DEFAULT_SURPRISE, SURPRISE_CATEGORIES, setSurprisePrefs, useSurprisePrefs, type SurpriseCategory } from "../lib/surprise";
import { formatINR } from "../lib/discover";

const RATINGS = [4.0, 4.2, 4.4, 4.6];
const BUDGETS = [null, 1000, 2000, 3500];
const DISTANCES = [null, 3, 6, 10];

/** What Surprise me is allowed to pick. Changes save immediately. */
export default function SurprisePrefsEditor({ poolSize }: { poolSize: number }) {
  const prefs = useSurprisePrefs();
  const set = (patch: Partial<typeof prefs>) => setSurprisePrefs({ ...prefs, ...patch });
  const toggle = (c: SurpriseCategory) =>
    set({ categories: prefs.categories.includes(c) ? prefs.categories.filter((x) => x !== c) : [...prefs.categories, c] });

  return (
    <div className="animate-fade-up">
      <p className="eyebrow mb-2">Pick from</p>
      <div className="grid grid-cols-2 gap-2">
        {SURPRISE_CATEGORIES.map((c) => {
          const on = prefs.categories.includes(c.id);
          return (
            <button
              key={c.id}
              onClick={() => toggle(c.id)}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${on ? "border-ink bg-ink text-bg" : "border-line"}`}
            >
              <span className="block text-sm font-semibold">{c.label}</span>
              <span className={`block text-[11px] ${on ? "text-bg/70" : "text-muted"}`}>{c.hint}</span>
            </button>
          );
        })}
      </div>

      <p className="eyebrow mt-5 mb-2">Google rating at least</p>
      <div className="flex gap-2">
        {RATINGS.map((r) => (
          <button key={r} aria-pressed={!!(prefs.minRating === r)} className={`chip flex-1 justify-center ${prefs.minRating === r ? "chip-on" : ""}`} onClick={() => set({ minRating: r })}>
            {r.toFixed(1)}
          </button>
        ))}
      </div>

      <p className="eyebrow mt-5 mb-2">Budget for two</p>
      <div className="flex gap-2">
        {BUDGETS.map((b) => (
          <button key={String(b)} aria-pressed={!!(prefs.maxBudget === b)} className={`chip flex-1 justify-center ${prefs.maxBudget === b ? "chip-on" : ""}`} onClick={() => set({ maxBudget: b })}>
            {b === null ? "Any" : `≤ ${formatINR(b)}`}
          </button>
        ))}
      </div>

      <p className="eyebrow mt-5 mb-2">Distance</p>
      <div className="flex gap-2">
        {DISTANCES.map((d) => (
          <button key={String(d)} aria-pressed={!!(prefs.maxKm === d)} className={`chip flex-1 justify-center ${prefs.maxKm === d ? "chip-on" : ""}`} onClick={() => set({ maxKm: d })}>
            {d === null ? "Anywhere" : `${d} km`}
          </button>
        ))}
      </div>

      <label className="mt-5 flex items-center justify-between">
        <span className="text-[15px]">Only places open now</span>
        <input type="checkbox" checked={prefs.openNow} onChange={(e) => set({ openNow: e.target.checked })} className="h-5 w-5 accent-[var(--brand)]" />
      </label>

      <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs text-muted">
        <span className="tabular">{poolSize.toLocaleString("en-IN")} places in the mix</span>
        <button className="underline underline-offset-4" onClick={() => setSurprisePrefs(DEFAULT_SURPRISE)}>
          Reset
        </button>
      </div>
    </div>
  );
}
