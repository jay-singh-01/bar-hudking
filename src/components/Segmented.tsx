import type { ReactNode } from "react";

export interface SegmentOption<T extends string> {
  id: T;
  label: ReactNode;
}

/** Pill tabs whose ink highlight glides to the selected option. */
export default function Segmented<T extends string>({
  options,
  value,
  onChange,
  role = "tablist",
  label,
}: {
  options: SegmentOption<T>[];
  /** null = nothing chosen yet (no highlight). */
  value: T | null;
  onChange: (id: T) => void;
  role?: "tablist" | "radiogroup";
  label?: string;
}) {
  const found = options.findIndex((o) => o.id === value);
  const index = Math.max(0, found);
  const itemRole = role === "tablist" ? "tab" : "radio";
  return (
    <div className="relative grid rounded-full border border-line p-1 text-sm font-medium" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role={role} aria-label={label}>
      <span
        aria-hidden="true"
        className={`absolute top-1 bottom-1 left-1 rounded-full bg-ink transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.3,1.1,0.4,1)] ${found < 0 ? "opacity-0" : ""}`}
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role={itemRole}
            aria-selected={itemRole === "tab" ? on : undefined}
            aria-checked={itemRole === "radio" ? on : undefined}
            onClick={() => onChange(o.id)}
            className={`relative z-10 rounded-full py-2 transition-colors duration-300 ${on ? "text-bg" : "text-muted"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
