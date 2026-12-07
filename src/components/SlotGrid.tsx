import React from 'react';
import { formatMMK, formatSessionRange12, formatTime24To12 } from '../domain/bookingRules';
import { SportIcon, sportLabel } from './Icons';
import type { CourtAvailabilityRow, SlotCell } from '../types';

interface SlotGridProps {
  grid: CourtAvailabilityRow[];
  selectedCourtId: number | null;
  selectedStartTime: string | null;
  selectedStartHour?: number | null;
  selectedEndHour?: number | null;
  onSelectSlot: (courtId: number, slot: SlotCell) => void;
}

export function SlotGrid({
  grid,
  selectedCourtId,
  selectedStartTime,
  selectedStartHour,
  selectedEndHour,
  onSelectSlot,
}: SlotGridProps) {
  if (grid.length === 0) {
    return (
      <div className="bg-white border border-[#DDE4EE] rounded-lg p-8 text-center text-slate-600">
        No courts match the selected sport filter.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Colour-coded legend */}
      <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-700 bg-white border border-[#DDE4EE] rounded-lg px-4 py-3">
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded border-2 border-[#72A600] bg-[#C6FF00]/20 inline-block" />
          Free Session
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded bg-slate-200 border border-slate-300 inline-block" />
          Booked
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded bg-[#FF6B1A] inline-block" />
          My Booking
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded bg-hatched border border-slate-300 inline-block" />
          Maintenance / Class
        </span>
      </div>

      {/* Court rows */}
      <div className="space-y-3">
        {grid.map(({ court, slots }) => (
          <div
            key={court.id}
            className="bg-white border border-[#DDE4EE] rounded-lg p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#0B1F3A] text-[#C6FF00] flex items-center justify-center shrink-0">
                  <SportIcon sport={court.sport_type} className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-xl font-bold uppercase text-[#0B1F3A] leading-tight">
                    {court.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {sportLabel(court.sport_type)} <span aria-hidden="true">·</span>{' '}
                    {formatTime24To12(court.open_time)} – {formatTime24To12(court.close_time)}{' '}
                    {court.status === 'maintenance'
                      ? `· Under Maintenance${court.updated_by_name ? ` (by ${court.updated_by_name})` : ''}`
                      : court.status === 'closed'
                        ? `· Closed${court.updated_by_name ? ` (by ${court.updated_by_name})` : ''}`
                        : ''}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono-num text-base font-semibold text-[#0B1F3A]">
                  {formatMMK(court.hourly_price)}
                </div>
                <div className="text-xs text-slate-500">per session (1 hr)</div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-2">
              {slots.map((slot) => {
                const sessionRange = formatSessionRange12(slot.hour, slot.hour + 1);
                const isSelected =
                  selectedCourtId === court.id &&
                  (selectedStartTime === slot.startTime ||
                    (selectedStartHour != null &&
                      selectedEndHour != null &&
                      slot.hour >= selectedStartHour &&
                      slot.hour < selectedEndHour));

                if (slot.state === 'free') {
                  return (
                    <button
                      key={slot.hour}
                      type="button"
                      onClick={() => onSelectSlot(court.id, slot)}
                      aria-label={`Book ${court.name} session ${sessionRange}`}
                      className={`min-h-[46px] px-2.5 py-2 rounded-lg text-xs font-mono-num font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0B1F3A] flex flex-col items-center justify-center ${
                        isSelected
                          ? 'bg-[#0B1F3A] text-[#C6FF00] border-2 border-[#0B1F3A] shadow-sm'
                          : 'bg-[#C6FF00]/15 text-[#0B1F3A] border-2 border-[#94C900] hover:bg-[#C6FF00]/40'
                      }`}
                    >
                      <span>{sessionRange}</span>
                      <span className="text-[10px] font-sans font-semibold uppercase tracking-wide opacity-80">
                        {isSelected ? 'Selected' : 'Available'}
                      </span>
                    </button>
                  );
                }

                if (slot.state === 'mine') {
                  return (
                    <div
                      key={slot.hour}
                      title="Your booking"
                      className="min-h-[46px] px-2.5 py-2 rounded-lg bg-[#FF6B1A] text-white text-xs font-mono-num font-semibold flex flex-col items-center justify-center"
                    >
                      <span>{sessionRange}</span>
                      <span className="text-[10px] font-sans font-medium uppercase">My Booking</span>
                    </div>
                  );
                }

                if (slot.state === 'closed') {
                  return (
                    <div
                      key={slot.hour}
                      title="Field Closed"
                      className="min-h-[46px] px-2 py-2 rounded-lg bg-slate-300/80 border border-slate-400 text-slate-700 text-xs font-mono-num flex flex-col items-center justify-center"
                    >
                      <span>{sessionRange}</span>
                      <span className="text-[10px] font-sans font-semibold uppercase">Closed</span>
                    </div>
                  );
                }

                if (slot.state === 'maintenance' || slot.state === 'class') {
                  return (
                    <div
                      key={slot.hour}
                      title={
                        slot.state === 'class'
                          ? `Class: ${slot.classTitle ?? 'Scheduled Class'}`
                          : 'Court Maintenance'
                      }
                      className="min-h-[46px] px-2 py-2 rounded-lg bg-hatched border border-slate-300 text-slate-700 text-xs font-mono-num flex flex-col items-center justify-center"
                    >
                      <span>{sessionRange}</span>
                      <span className="text-[10px] font-sans truncate max-w-full">
                        {slot.state === 'class' ? 'Class' : 'Maintenance'}
                      </span>
                    </div>
                  );
                }

                // booked or past
                return (
                  <div
                    key={slot.hour}
                    title={
                      slot.state === 'past'
                        ? 'Past session'
                        : slot.customerName
                          ? `Booked: ${slot.customerName}`
                          : 'Already booked'
                    }
                    className={`min-h-[46px] px-2.5 py-2 rounded-lg border text-xs font-mono-num flex flex-col items-center justify-center ${
                      slot.state === 'past'
                        ? 'bg-slate-100 border-slate-200 text-slate-400'
                        : 'bg-slate-200 border-slate-300 text-slate-600'
                    }`}
                  >
                    <span>{sessionRange}</span>
                    <span className="text-[10px] font-sans">
                      {slot.state === 'past' ? 'Past' : 'Booked'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
