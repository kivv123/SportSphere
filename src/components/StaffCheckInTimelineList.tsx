import React, { useState } from 'react';
import { Package } from 'lucide-react';
import {
  formatMMK,
  formatSessionRange12,
  formatTime24To12,
} from '../domain/bookingRules';
import {
  getSportAbbrev,
  groupBookingsTimeline,
} from '../domain/staffDeskRules';
import { sliceForPreview } from '../domain/listPreview';
import { ViewAllFooter } from './ViewAllFooter';
import type { Booking, EquipmentRental } from '../types';

interface RescheduleConflictState {
  bookingId: number;
  startTime: string;
  endTime: string;
  message: string;
  conflicts: Array<{
    rental_item_id: number;
    equipment_id: number;
    equipment_name: string;
    requested_qty: number;
    available_qty: number;
  }>;
}

interface StaffCheckInTimelineListProps {
  bookings: Booking[];
  rentals: EquipmentRental[];
  todayStr: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: string;
  onStatusFilterChange: (s: string) => void;
  dateScope: 'today' | 'upcoming' | 'all';
  onDateScopeChange: (scope: 'today' | 'upcoming' | 'all') => void;
  onBookingStatus: (
    bookingId: number,
    status: 'confirmed' | 'completed' | 'cancelled' | 'no_show',
    payment_status?: 'paid' | 'unpaid'
  ) => void;
  onIssueLoanForBooking: (b: Booking) => void;
  rescheduleId: number | null;
  onToggleReschedule: (bookingId: number | null) => void;
  rescheduleDate: string;
  onRescheduleDateChange: (d: string) => void;
  rescheduleHour: string;
  onRescheduleHourChange: (h: string) => void;
  rescheduleConflict: RescheduleConflictState | null;
  onSaveReschedule: (bookingId: number, action?: 'reduce' | 'remove') => void;
}

const SPORT_BADGE_CLASSES: Record<string, string> = {
  futsal: 'bg-[#DCFCE7] text-[#166534]',
  basketball: 'bg-[#FFEDD5] text-[#9A3412]',
  badminton: 'bg-[#DBEAFE] text-[#1E40AF]',
  tennis: 'bg-[#ECFCCB] text-[#3F6212]',
  padel: 'bg-[#F3E8FF] text-[#6B21A8]',
};

export function StaffCheckInTimelineList({
  bookings,
  rentals,
  todayStr,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  dateScope,
  onDateScopeChange,
  onBookingStatus,
  onIssueLoanForBooking,
  rescheduleId,
  onToggleReschedule,
  rescheduleDate,
  onRescheduleDateChange,
  rescheduleHour,
  onRescheduleHourChange,
  rescheduleConflict,
  onSaveReschedule,
}: StaffCheckInTimelineListProps) {
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [expandedMoreId, setExpandedMoreId] = useState<number | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const nowMs = Date.now();
  const groups = groupBookingsTimeline(bookings, {
    statusFilter,
    dateScope,
    query: searchQuery,
    todayStr,
    nowMs,
  });

  const activeRentalByBooking = new Map<number, EquipmentRental>();
  for (const r of rentals) {
    if (
      r.booking_id &&
      ['Issued', 'Partially Returned', 'Overdue', 'Requested'].includes(r.status)
    ) {
      activeRentalByBooking.set(r.booking_id, r);
    }
  }

  return (
    <div data-testid="staff-mode-bookings-panel" className="space-y-4">
      {/* Search & Status Filter Strip */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            aria-label="Search bookings by customer, court, or ID"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search customer or court"
            className="min-h-[38px] px-3.5 rounded-lg border border-[#DDE4EE] bg-white text-xs text-[#0B1F3A] placeholder:text-slate-400 w-full sm:w-64"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'confirmed', label: 'Confirmed' },
                { id: 'pending', label: 'Pending' },
                { id: 'completed', label: 'Completed' },
              ] as const
            ).map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onStatusFilterChange(opt.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                      : 'bg-white border-[#DDE4EE] text-slate-600 hover:border-[#0B1F3A] hover:text-[#0B1F3A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((v) => !v)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                showMoreFilters ||
                statusFilter === 'cancelled' ||
                statusFilter === 'no_show' ||
                dateScope !== 'today'
                  ? 'bg-slate-200 border-slate-300 text-[#0B1F3A]'
                  : 'bg-white border-[#DDE4EE] text-slate-600 hover:border-[#0B1F3A]'
              }`}
            >
              More
            </button>
          </div>
        </div>

        {showMoreFilters && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white border border-[#DDE4EE] text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
                Dates:
              </span>
              {(
                [
                  { id: 'today', label: 'Today Only' },
                  { id: 'upcoming', label: 'Today & Upcoming' },
                  { id: 'all', label: 'All History' },
                ] as const
              ).map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  onClick={() => onDateScopeChange(ds.id)}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    dateScope === ds.id
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'bg-slate-100 text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  {ds.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
                Extra Status:
              </span>
              {(
                [
                  { id: 'cancelled', label: 'Cancelled' },
                  { id: 'no_show', label: 'No-Show' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    onStatusFilterChange(statusFilter === st.id ? 'all' : st.id)
                  }
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    statusFilter === st.id
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'bg-slate-100 text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Timeline Groups */}
      {groups.length === 0 ? (
        <div className="bg-white border border-[#DDE4EE] rounded-xl p-8 text-center space-y-3">
          <p className="text-sm text-slate-600">
            No bookings match the selected date window or filter.
          </p>
          {dateScope === 'today' && !searchQuery.trim() && (
            <button
              type="button"
              onClick={() => onDateScopeChange('all')}
              className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold cursor-pointer"
            >
              Show Upcoming &amp; All Bookings
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => {
            const isGroupExpanded = Boolean(expandedGroups[group.key]);
            const groupPreview = sliceForPreview(group.bookings, isGroupExpanded, 5);
            return (
            <section key={group.key} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {group.key}
                </h2>
                <span className="text-[11px] font-mono-num text-slate-400 tabular-nums">
                  {group.bookings.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {groupPreview.visible.map((b) => {
                  const startMs = Date.parse(b.start_time.replace(' ', 'T'));
                  const endMs = Date.parse(b.end_time.replace(' ', 'T'));
                  const isPlayingNow =
                    (b.status === 'confirmed' || b.status === 'pending') &&
                    !Number.isNaN(startMs) &&
                    !Number.isNaN(endMs) &&
                    startMs <= nowMs &&
                    endMs > nowMs;
                  const isTodayBooking = b.start_time.startsWith(todayStr);

                  const leftStripeClass = isPlayingNow
                    ? 'bg-[#16A34A]'
                    : b.status === 'pending' || (b.status === 'confirmed' && b.payment_status === 'unpaid')
                      ? 'bg-[#EA580C]'
                      : b.status === 'confirmed'
                        ? 'bg-[#2563EB]'
                        : b.status === 'cancelled' || b.status === 'no_show'
                          ? 'bg-[#EF4444]'
                          : 'bg-slate-300';

                  const statusLabel = isPlayingNow
                    ? 'IN PROGRESS'
                    : b.status.replace('_', '-').toUpperCase();

                  const statusPillClass = isPlayingNow
                    ? 'bg-[#DCFCE7] text-[#15803D]'
                    : b.status === 'confirmed'
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : b.status === 'pending'
                        ? 'bg-[#FFF7ED] text-[#C2410C]'
                        : b.status === 'cancelled' || b.status === 'no_show'
                          ? 'bg-[#FEF2F2] text-[#B91C1C]'
                          : 'bg-slate-100 text-slate-600';

                  const linkedRental = activeRentalByBooking.get(b.id);
                  const equipItems =
                    linkedRental?.items?.map((it) => ({
                      id: it.id,
                      label: `${it.qty} × ${it.equipment_name}`,
                    })) ??
                    b.equipment_items_summary?.map((eq) => ({
                      id: eq.equipment_id,
                      label: `${eq.qty} × ${eq.name}`,
                    })) ??
                    [];

                  const hasGearLine = equipItems.length > 0;
                  const canAct =
                    b.status === 'confirmed' || b.status === 'pending';
                  const primaryCtaLabel = isPlayingNow
                    ? 'Complete'
                    : b.status === 'pending' || b.payment_status === 'unpaid'
                      ? 'Check in'
                      : 'Complete';

                  const handlePrimaryCta = () => {
                    if (isPlayingNow || (b.status === 'confirmed' && b.payment_status === 'paid')) {
                      onBookingStatus(b.id, 'completed', 'paid');
                    } else {
                      onBookingStatus(b.id, 'confirmed', 'paid');
                    }
                  };

                  const isMoreOpen =
                    expandedMoreId === b.id || rescheduleId === b.id;

                  return (
                    <div
                      key={b.id}
                      data-testid={`timeline-booking-card-${b.id}`}
                      className="bg-white border border-[#DDE4EE] rounded-xl overflow-hidden flex"
                    >
                      <div className={`w-1 shrink-0 ${leftStripeClass}`} />

                      <div className="flex-1 min-w-0">
                        <div className="px-4 py-3.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-4">
                          {/* Time Column */}
                          <div className="w-24 shrink-0">
                            <div className="font-mono-num text-base font-bold text-[#0B1F3A] leading-tight">
                              {formatTime24To12(b.start_time.slice(11, 16))}
                            </div>
                            <div className="font-mono-num text-xs text-slate-500 mt-0.5">
                              to {formatTime24To12(b.end_time.slice(11, 16))}
                            </div>
                            {!isTodayBooking && (
                              <div className="font-mono-num text-[10px] font-semibold text-slate-400 mt-0.5">
                                {b.start_time.slice(0, 10)}
                              </div>
                            )}
                          </div>

                          {/* Center Info */}
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  SPORT_BADGE_CLASSES[b.sport_type ?? ''] ??
                                  'bg-slate-100 text-[#0B1F3A]'
                                }`}
                              >
                                {getSportAbbrev(b.sport_type)}
                              </span>
                              <span className="font-semibold text-sm text-[#0B1F3A]">
                                {b.court_name}
                              </span>
                              <span className="font-mono-num text-xs text-slate-400">
                                #{b.id}
                              </span>
                            </div>

                            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-1.5">
                              <span className="font-medium text-[#0B1F3A]">
                                {b.customer_name}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{b.booking_source}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">
                                {formatMMK(b.total_price)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-bold uppercase ${
                                  b.payment_status === 'paid'
                                    ? 'text-[#15803D]'
                                    : 'text-[#C2410C]'
                                }`}
                              >
                                {b.payment_status}
                              </span>
                            </div>

                            {hasGearLine && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <Package className="w-3.5 h-3.5 text-[#C2410C] shrink-0" />
                                {equipItems.map((it) => (
                                  <span
                                    key={it.id}
                                    className="px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#9A3412] text-[11px] font-semibold"
                                  >
                                    {it.label}
                                  </span>
                                ))}
                                {linkedRental && (
                                  <span className="text-[11px] font-medium text-[#C2410C]">
                                    {linkedRental.status} · due{' '}
                                    {formatTime24To12(linkedRental.end_time.slice(11, 16))}
                                  </span>
                                )}
                              </div>
                            )}

                            {b.notes?.trim() && (
                              <div className="text-[11px] text-slate-500 pt-0.5 truncate">
                                Note: &ldquo;{b.notes}&rdquo;
                              </div>
                            )}
                          </div>

                          {/* Right Actions & Status */}
                          <div className="shrink-0 flex flex-col items-end justify-between gap-2.5 ml-auto">
                            <span
                              data-status={b.status}
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase ${statusPillClass}`}
                            >
                              {statusLabel}
                            </span>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (expandedMoreId === b.id) {
                                    setExpandedMoreId(null);
                                    if (rescheduleId === b.id) onToggleReschedule(null);
                                  } else {
                                    setExpandedMoreId(b.id);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg border border-[#DDE4EE] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0B1F3A] cursor-pointer whitespace-nowrap"
                              >
                                {isMoreOpen ? 'Hide' : 'More'}
                              </button>
                              {canAct && (
                                <button
                                  type="button"
                                  onClick={handlePrimaryCta}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold cursor-pointer whitespace-nowrap"
                                >
                                  {primaryCtaLabel}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Expanded More Operations Drawer */}
                        {isMoreOpen && (
                          <div className="bg-[#FAFBFD] border-t border-[#DDE4EE] px-4 py-3 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-slate-500">
                                Booking #{b.id} · Phone:{' '}
                                <span className="font-mono-num text-[#0B1F3A]">
                                  {b.customer_phone || 'Walk-in'}
                                </span>
                              </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                {canAct ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onIssueLoanForBooking(b)}
                                      className="px-2.5 py-1 rounded-md border border-[#0B1F3A] text-[#0B1F3A] bg-white hover:bg-slate-100 font-semibold cursor-pointer"
                                    >
                                      Issue Loan
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onBookingStatus(b.id, 'completed', 'paid')
                                      }
                                      className="px-2.5 py-1 rounded-md bg-[#0B1F3A] text-[#C6FF00] font-semibold cursor-pointer"
                                    >
                                      Complete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleReschedule(
                                          rescheduleId === b.id ? null : b.id
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[#0B1F3A] font-semibold cursor-pointer"
                                    >
                                      Reschedule
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onBookingStatus(b.id, 'no_show')}
                                      className="px-2.5 py-1 rounded-md border border-amber-400 bg-white text-amber-800 font-semibold cursor-pointer"
                                    >
                                      No-Show
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onBookingStatus(b.id, 'cancelled')}
                                      className="px-2.5 py-1 rounded-md border border-[#EF4444] bg-white text-[#EF4444] font-semibold cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <span className="text-slate-500 capitalize">
                                    Session {b.status.replace('_', '-')} · {b.payment_status}
                                  </span>
                                )}
                              </div>
                            </div>

                            {rescheduleId === b.id && (
                              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                                  <span className="font-semibold text-[#0B1F3A]">
                                    Reschedule #{b.id}:
                                  </span>
                                  <input
                                    type="date"
                                    min={todayStr}
                                    value={rescheduleDate}
                                    onChange={(e) => onRescheduleDateChange(e.target.value)}
                                    className="px-2.5 py-1 rounded border border-slate-300 font-mono-num bg-white"
                                  />
                                  <select
                                    value={rescheduleHour}
                                    onChange={(e) => onRescheduleHourChange(e.target.value)}
                                    className="px-2.5 py-1 rounded border border-slate-300 font-mono-num bg-white"
                                  >
                                    {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                                      <option key={h} value={String(h)}>
                                        {formatSessionRange12(h, h + 1)}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => onSaveReschedule(b.id)}
                                    className="px-3 py-1.5 rounded bg-[#C6FF00] text-[#0B1F3A] font-bold cursor-pointer"
                                  >
                                    Save New Session
                                  </button>
                                </div>

                                {rescheduleConflict &&
                                  rescheduleConflict.bookingId === b.id && (
                                    <div
                                      role="alert"
                                      className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs space-y-2"
                                    >
                                      <div className="font-bold text-[#9A3412]">
                                        Equipment Stock Conflict for New Slot:
                                      </div>
                                      <ul className="list-disc pl-5 space-y-0.5 text-[#0B1F3A]">
                                        {rescheduleConflict.conflicts.map((c) => (
                                          <li key={c.rental_item_id}>
                                            <strong>{c.equipment_name}</strong>: requested{' '}
                                            {c.requested_qty}, only{' '}
                                            <strong>{c.available_qty}</strong> free
                                          </li>
                                        ))}
                                      </ul>
                                      <div className="flex flex-wrap gap-2 pt-1">
                                        <button
                                          type="button"
                                          onClick={() => onSaveReschedule(b.id, 'reduce')}
                                          className="px-3 py-1.5 rounded bg-[#0B1F3A] text-[#C6FF00] font-bold cursor-pointer"
                                        >
                                          Reduce Equipment &amp; Reschedule
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => onSaveReschedule(b.id, 'remove')}
                                          className="px-3 py-1.5 rounded border border-[#EF4444] text-[#EF4444] bg-white font-bold cursor-pointer"
                                        >
                                          Remove Equipment &amp; Reschedule
                                        </button>
                                      </div>
                                    </div>
                                  )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <ViewAllFooter
                total={groupPreview.total}
                visibleCount={groupPreview.visible.length}
                limit={5}
                expanded={isGroupExpanded}
                onToggle={() =>
                  setExpandedGroups((prev) => ({
                    ...prev,
                    [group.key]: !prev[group.key],
                  }))
                }
                itemLabel="bookings"
              />
            </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
