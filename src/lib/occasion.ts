// What kind of outing a time of day suggests, so planning copy fits the
// moment: brunch in the morning, lunch, an evening out, or a night out.

export type Occasion = "brunch" | "lunch" | "evening" | "night";

interface OccasionCopy {
  /** Button / sheet title: "Plan a night out". */
  plan: string;
  /** Short verb for tight spaces: "Plan a night". */
  short: string;
  /** Default plan title for a place: "Night out at Toit". */
  titleAt: (place: string) => string;
  /** Default start time for this kind of plan (HH:MM). */
  defaultTime: string;
}

export const OCCASIONS: Record<Occasion, OccasionCopy> = {
  brunch: { plan: "Plan a brunch", short: "Plan brunch", titleAt: (p) => `Brunch at ${p}`, defaultTime: "11:00" },
  lunch: { plan: "Plan a lunch", short: "Plan lunch", titleAt: (p) => `Lunch at ${p}`, defaultTime: "13:00" },
  evening: { plan: "Plan an evening out", short: "Plan an evening", titleAt: (p) => `Evening at ${p}`, defaultTime: "18:00" },
  night: { plan: "Plan a night out", short: "Plan a night", titleAt: (p) => `Night out at ${p}`, defaultTime: "20:00" },
};

/** 5–11 brunch, 11–16 lunch, 16–19 evening, otherwise night. */
export function occasionAt(hour: number): Occasion {
  if (hour >= 5 && hour < 11) return "brunch";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening";
  return "night";
}

/** Copy for what someone planning right now is most likely planning. */
export function occasionNow(now = new Date()): OccasionCopy & { key: Occasion } {
  const key = occasionAt(now.getHours());
  return { key, ...OCCASIONS[key] };
}

/** Copy for a plan starting at "HH:MM". */
export function occasionForTime(hhmm: string): OccasionCopy & { key: Occasion } {
  const key = occasionAt(Number(hhmm.slice(0, 2)) || 20);
  return { key, ...OCCASIONS[key] };
}

/** "13:00" → "1 pm", "11:30" → "11:30 am". */
export function timeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${suffix}`;
}
