import React from 'react';
import { ArrowRight, ArrowUp } from 'lucide-react';

interface ViewAllFooterProps {
  total: number;
  visibleCount: number;
  limit: number;
  expanded: boolean;
  onToggle: () => void;
  itemLabel?: string;
}

export function ViewAllFooter({
  total,
  visibleCount,
  limit,
  expanded,
  onToggle,
  itemLabel = 'items',
}: ViewAllFooterProps) {
  if (total <= limit) return null;

  return (
    <div className="border-t border-[#EEF2F7] pt-3 mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="text-slate-500 tabular-nums">
        Showing {visibleCount} of {total} {itemLabel}
      </span>
      <button
        type="button"
        data-testid="view-all-toggle"
        aria-expanded={expanded}
        onClick={onToggle}
        className="inline-flex items-center gap-1.5 font-semibold text-[#15803D] hover:text-[#0B1F3A] cursor-pointer transition-colors whitespace-nowrap"
      >
        {expanded ? (
          <>
            <span>Show fewer</span>
            <ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </>
        ) : (
          <>
            <span>View all ({total})</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </>
        )}
      </button>
    </div>
  );
}
