import type { ReactNode } from "react";
import { CcHeading } from "@/components/command-center/primitives";

/** Showroom section: comic heading, optional "View All", content below. */
export function ShowroomSection({
  title, sub, onViewAll, viewAllLabel = "View All", children, testId, className = "",
}: {
  title: ReactNode;
  sub?: ReactNode;
  onViewAll?: () => void;
  viewAllLabel?: string;
  children: ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <section className={`space-y-3 min-w-0 ${className}`} data-testid={testId}>
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0"><CcHeading sub={sub}>{title}</CcHeading></div>
        {onViewAll && (
          <button type="button" className="cc-link" onClick={onViewAll} data-testid={testId ? `${testId}-view-all` : undefined}>
            {viewAllLabel}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

export function ShowroomEmpty({ icon, title, sub, children, compact = false }: { icon: ReactNode; title: string; sub?: ReactNode; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`cc-empty${compact ? " cc-empty--compact" : ""}`}>
      <div className="cc-empty__icon">{icon}</div>
      <p className="cc-empty__title">{title}</p>
      {sub && <p className="cc-empty__sub">{sub}</p>}
      {children}
    </div>
  );
}

export function ShowroomSpinner() {
  return (
    <div className="flex justify-center py-14" role="status" aria-label="Loading">
      <div className="w-8 h-8 border-4 border-[var(--cc-red)] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
