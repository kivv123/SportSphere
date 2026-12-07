import React from 'react';
import {
  formatHour12,
  formatMMK,
  formatSessionRange12,
  isCustomSessionAvailable,
} from '../domain/bookingRules';
import { sportLabel } from './Icons';
import type { CourtAvailabilityRow } from '../types';

interface CustomSessionBuilderProps {
  grid: CourtAvailabilityRow[];
  selectedCourtId: number | null;
  startHour: number;
  endHour: number;
  onSelectCourt: (courtId: number) => void;
  onChangeRange: (startHour: number, endHour: number) => void;
  onApplySession: (courtId: number, startHour: number, endHour: number) => void;
}

const CUSTOM_START_HOURS = Array.from({ length: 15 }, (_, i) => i + 6); // 6 AM .. 8 PM (start of last 6-9 PM block)
const CUSTOM_TIMELINE_HOURS = Array.from({ length: 15 }, (_, i) => i + 6); // 6 AM .. 8 PM (blocks 6-7 .. 8-9 PM)

export function CustomSessionBuilder({
  grid,
  selectedCourtId,
  startHour,
  endHour,
  onSelectCourt,
  onChangeRange,
  onApplySession,
}: CustomSessionBuilderProps) {
  const activeRows = grid.filter((r) => r.court.status === 'active');
  const currentRow =
    activeRows.find((r) => r.court.id === selectedCourtId) ?? activeRows[0] ?? null;

  if (!currentRow) {
    return (
      <div className="bg-white border border-[#DDE4EE] rounded-xl p-6 text-sm text-slate-600">
        No active courts are available for custom session booking under this filter.
      </div>
    );
  }

  const courtId = currentRow.court.id;
  const clampedStart = Math.max(6, Math.min(20, startHour));
  const clampedEnd = Math.max(clampedStart + 1, Math.min(21, endHour));
  const availability = isCustomSessionAvailable(currentRow.slots, clampedStart, clampedEnd, 6, 21);

  const endHourOptions = Array.from(
    { length: 21 - clampedStart },
    (_, i) => clampedStart + 1 + i
  );

  const handleStartChange = (nextStart: number) => {
    const nextEnd = clampedEnd <= nextStart ? Math.min(21, nextStart + 1) : clampedEnd;
    onChangeRange(nextStart, nextEnd);
    const check = isCustomSessionAvailable(currentRow.slots, nextStart, nextEnd, 6, 21);
    if (check.available) {
      onApplySession(courtId, nextStart, nextEnd);
    }
  };

  const handleEndChange = (nextEnd: number) => {
    onChangeRange(clampedStart, nextEnd);
    const check = isCustomSessionAvailable(currentRow.slots, clampedStart, nextEnd, 6, 21);
    if (check.available) {
      onApplySession(courtId, clampedStart, nextEnd);
    }
  };

  const handleCourtChange = (nextCourtId: number) => {
    onSelectCourt(nextCourtId);
    const nextRow = grid.find((r) => r.court.id === nextCourtId);
    if (nextRow) {
      const check = isCustomSessionAvailable(nextRow.slots, clampedStart, clampedEnd, 6, 21);
      if (check.available) {
        onApplySession(nextCourtId, clampedStart, clampedEnd);
      }
    }
  };

  return (
    <div className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
            Custom Session Builder (6:00 AM – 9:00 PM)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Book a single session or a continuous multi-hour block as long as all hourly sessions
            in your window are free.
          </p>
        </div>
        <div className="text-right">
          <div className="font-mono-num text-sm font-bold text-[#0B1F3A]">
            {formatSessionRange12(clampedStart, clampedEnd)}
          </div>
          <div className="text-xs text-slate-500 font-mono-num">
            {clampedEnd - clampedStart} {clampedEnd - clampedStart === 1 ? 'hour' : 'hours'} ·{' '}
            {formatMMK(currentRow.court.hourly_price * (clampedEnd - clampedStart))} base
          </div>
        </div>
      </div>

      {/* Court, Start Time, End Time controls */}
      <div className="grid sm:grid-cols-4 gap-4 items-end">
        <div className="sm:col-span-2">
          <label htmlFor="custom-court" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
            Court
          </label>
          <select
            id="custom-court"
            value={courtId}
            onChange={(e) => handleCourtChange(Number(e.target.value))}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            {activeRows.map(({ court }) => (
              <option key={court.id} value={court.id}>
                {court.name} ({sportLabel(court.sport_type)} · {formatMMK(court.hourly_price)}/hr)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="custom-start" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
            Start Time
          </label>
          <select
            id="custom-start"
            value={clampedStart}
            onChange={(e) => handleStartChange(Number(e.target.value))}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-num bg-white"
          >
            {CUSTOM_START_HOURS.map((h) => (
              <option key={h} value={h}>
                {formatHour12(h)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="custom-end" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
            End Time
          </label>
          <select
            id="custom-end"
            value={clampedEnd}
            onChange={(e) => handleEndChange(Number(e.target.value))}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-num bg-white"
          >
            {endHourOptions.map((h) => (
              <option key={h} value={h}>
                {formatHour12(h)} ({h - clampedStart}h)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Visual 6:00 AM - 9:00 PM hourly timeline strip */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-600">
          Court Sessions Between 6:00 AM and 9:00 PM (click a session to set start time)
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-5 gap-2">
          {CUSTOM_TIMELINE_HOURS.map((h) => {
            const slot = currentRow.slots.find((s) => s.hour === h);
            const inRange = h >= clampedStart && h < clampedEnd;
            const isFree = slot?.state === 'free';
            const rangeText = formatSessionRange12(h, h + 1);

            if (!slot || !isFree) {
              return (
                <div
                  key={h}
                  className={`px-2.5 py-2 rounded-lg border text-xs font-mono-num flex flex-col items-start justify-center ${
                    inRange
                      ? 'bg-red-50 border-[#EF4444] text-red-800'
                      : 'bg-slate-100 border-slate-200 text-slate-500'
                  }`}
                >
                  <span className="font-semibold">{rangeText}</span>
                  <span className="text-[10px] font-sans uppercase">
                    {slot?.state === 'class'
                      ? 'Class'
                      : slot?.state === 'mine'
                        ? 'My Booking'
                        : slot?.state === 'past'
                          ? 'Past'
                          : 'Booked'}
                  </span>
                </div>
              );
            }

            return (
              <button
                key={h}
                type="button"
                onClick={() => handleStartChange(h)}
                className={`px-2.5 py-2 min-h-[46px] rounded-lg border-2 text-left text-xs font-mono-num transition-all cursor-pointer ${
                  inRange
                    ? 'bg-[#0B1F3A] border-[#0B1F3A] text-[#C6FF00]'
                    : 'bg-[#C6FF00]/15 border-[#94C900] text-[#0B1F3A] hover:bg-[#C6FF00]/35'
                }`}
              >
                <div className="font-semibold">{rangeText}</div>
                <div className="text-[10px] font-sans">
                  {inRange ? 'In Selection' : 'Free'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Availability Status + Apply Action */}
      <div
        className={`rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 border ${
          availability.available
            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : 'bg-red-50 border-red-200 text-red-900'
        }`}
      >
        <div className="text-xs sm:text-sm font-medium">
          {availability.available
            ? `All ${availability.hoursCount} hourly ${
                availability.hoursCount === 1 ? 'session' : 'sessions'
              } in ${formatSessionRange12(clampedStart, clampedEnd)} are free on ${currentRow.court.name}.`
            : availability.conflictReason}
        </div>
        <button
          type="button"
          disabled={!availability.available}
          onClick={() => onApplySession(courtId, clampedStart, clampedEnd)}
          className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0B1F3A] disabled:bg-slate-300 disabled:text-slate-500 text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
        >
          Use This Custom Session
        </button>
      </div>
    </div>
  );
}
