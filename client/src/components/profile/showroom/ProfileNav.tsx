import type { LucideIcon } from "lucide-react";

export interface ProfileNavItem {
  value: string;
  label: string;
  icon: LucideIcon;
  count?: number;
}

/**
 * Profile destinations as an ARIA tablist: every destination is visible at
 * once (4 columns on phones/tablets → 2 rows for 8 tabs; one row from 768px).
 * No horizontal scrolling and no "More" menu. Arrow/Home/End keys move focus.
 */
export function ProfileNav({ items, value, onChange }: { items: ProfileNavItem[]; value: string; onChange: (v: string) => void }) {
  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = items.length - 1;
    const next = e.key === "ArrowRight" ? (i === last ? 0 : i + 1)
      : e.key === "ArrowLeft" ? (i === 0 ? last : i - 1)
      : e.key === "Home" ? 0 : e.key === "End" ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next].value);
    const el = document.getElementById(`profile-tab-${items[next].value}`);
    el?.focus();
  };
  return (
    <nav aria-label="Profile sections">
      <div role="tablist" aria-orientation="horizontal" className="cc-nav" style={{ ["--n" as any]: items.length }} data-testid="profile-nav">
        {items.map((it, i) => {
          const Icon = it.icon;
          const selected = it.value === value;
          return (
            <button
              key={it.value}
              id={`profile-tab-${it.value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`profile-panel-${it.value}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(it.value)}
              onKeyDown={(e) => onKey(e, i)}
              className="cc-nav__item"
              data-testid={`tab-${it.value}`}
            >
              <Icon aria-hidden="true" strokeWidth={2.25} />
              <span className="cc-nav__label">{it.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
