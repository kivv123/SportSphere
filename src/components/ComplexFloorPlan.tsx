import React from 'react';
import { formatMMK, formatTime24To12 } from '../domain/bookingRules';
import type { CourtAvailabilityRow } from '../types';

interface ComplexFloorPlanProps {
  grid: CourtAvailabilityRow[];
  searchDate: string;
  onSelectCourt: (courtId: number) => void;
}

export function PitchMarkings({
  sport,
  className = 'w-full h-full opacity-20 pointer-events-none',
}: {
  sport: string;
  className?: string;
}) {
  if (sport === 'futsal') {
    return (
      <svg viewBox="0 0 180 100" className={className} aria-hidden="true">
        <rect x="6" y="6" width="168" height="88" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <line x1="90" y1="6" x2="90" y2="94" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="90" cy="50" r="16" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="90" cy="50" r="2" fill="currentColor" />
        <rect x="6" y="26" width="22" height="48" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="152" y="26" width="22" height="48" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M28 32 A22 22 0 0 1 28 68" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M152 32 A22 22 0 0 0 152 68" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  if (sport === 'basketball') {
    return (
      <svg viewBox="0 0 180 100" className={className} aria-hidden="true">
        <rect x="6" y="6" width="168" height="88" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <line x1="90" y1="6" x2="90" y2="94" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="90" cy="50" r="14" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <rect x="6" y="34" width="28" height="32" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <rect x="146" y="34" width="28" height="32" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="34" cy="50" r="10" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="146" cy="50" r="10" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M6 16 Q56 50 6 84" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M174 16 Q124 50 174 84" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  if (sport === 'tennis') {
    return (
      <svg viewBox="0 0 180 100" className={className} aria-hidden="true">
        <rect x="8" y="8" width="164" height="84" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <line x1="8" y1="18" x2="172" y2="18" stroke="currentColor" strokeWidth="1.3" />
        <line x1="8" y1="82" x2="172" y2="82" stroke="currentColor" strokeWidth="1.3" />
        <line x1="90" y1="6" x2="90" y2="94" stroke="currentColor" strokeWidth="2.2" strokeDasharray="3 2" />
        <line x1="46" y1="18" x2="46" y2="82" stroke="currentColor" strokeWidth="1.3" />
        <line x1="134" y1="18" x2="134" y2="82" stroke="currentColor" strokeWidth="1.3" />
        <line x1="46" y1="50" x2="134" y2="50" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (sport === 'padel') {
    return (
      <svg viewBox="0 0 180 100" className={className} aria-hidden="true">
        <rect x="10" y="10" width="160" height="80" rx="4" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <line x1="90" y1="10" x2="90" y2="90" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2" />
        <line x1="38" y1="10" x2="38" y2="90" stroke="currentColor" strokeWidth="1.3" />
        <line x1="142" y1="10" x2="142" y2="90" stroke="currentColor" strokeWidth="1.3" />
        <line x1="38" y1="50" x2="142" y2="50" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  // badminton
  return (
    <svg viewBox="0 0 180 100" className={className} aria-hidden="true">
      <rect x="12" y="10" width="156" height="80" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <line x1="12" y1="18" x2="168" y2="18" stroke="currentColor" strokeWidth="1.2" />
      <line x1="12" y1="82" x2="168" y2="82" stroke="currentColor" strokeWidth="1.2" />
      <line x1="90" y1="8" x2="90" y2="92" stroke="currentColor" strokeWidth="2.2" strokeDasharray="3 2" />
      <line x1="66" y1="10" x2="66" y2="90" stroke="currentColor" strokeWidth="1.2" />
      <line x1="114" y1="10" x2="114" y2="90" stroke="currentColor" strokeWidth="1.2" />
      <line x1="12" y1="50" x2="66" y2="50" stroke="currentColor" strokeWidth="1.2" />
      <line x1="114" y1="50" x2="168" y2="50" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function ComplexFloorPlan({
  grid,
  searchDate,
  onSelectCourt,
}: ComplexFloorPlanProps) {
  if (grid.length === 0) {
    return (
      <div className="bg-white border border-[#DDE4EE] rounded-xl p-8 text-center text-sm text-slate-600">
        No courts match the selected sport filter.
      </div>
    );
  }

  const renderCourtNode = (row: CourtAvailabilityRow, spanClass: string) => {
    const { court, slots } = row;
    const isClosed = court.status === 'closed';
    const isMaintenance = court.status === 'maintenance';
    const isBlocked = isClosed || isMaintenance;
    const freeCount = slots.filter((s) => s.state === 'free').length;
    const mineCount = slots.filter((s) => s.state === 'mine').length;
    const isFull = !isBlocked && freeCount === 0;
    const managerTag = court.updated_by_name ? ` · ${court.updated_by_name}` : '';

    const cardVisual = isClosed
      ? {
          box: 'bg-slate-200/90 border-2 border-slate-500 text-slate-700',
          badge: 'bg-slate-800 text-white',
          badgeText: 'Closed',
          footer: `Currently Closed${managerTag}`,
        }
      : isMaintenance
        ? {
            box: 'bg-hatched border-2 border-amber-400 text-slate-700',
            badge: 'bg-[#D94E0F] text-white',
            badgeText: 'Maint.',
            footer: `Under Maintenance${managerTag}`,
          }
        : isFull
          ? {
              box: 'bg-[#EFF6FF] border-2 border-[#3B82F6] text-[#1E3A8A] hover:bg-[#DBEAFE] cursor-pointer',
              badge: 'bg-[#3B82F6] text-white',
              badgeText: 'Full Today',
              footer: 'View timetable / change date →',
            }
          : {
              box: 'bg-[#ECFDF5] border-2 border-[#22C55E] text-[#0B1F3A] hover:bg-[#DCFCE7] hover:border-[#16A34A] hover:shadow-md cursor-pointer',
              badge: 'bg-[#22C55E] text-white',
              badgeText: `${freeCount} Free`,
              footer: 'Click court to view sessions →',
            };

    const content = (
      <div className="relative h-full min-h-[144px] p-3.5 flex flex-col justify-between overflow-hidden">
        <div className="absolute inset-2 flex items-center justify-center">
          <PitchMarkings sport={court.sport_type} />
        </div>

        <div className="relative z-10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${cardVisual.badge}`}>
              {cardVisual.badgeText}
            </span>
            {mineCount > 0 && (
              <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase bg-[#FF6B1A] text-white">
                {mineCount} Mine
              </span>
            )}
          </div>
          <span className="font-mono-num text-[11px] font-semibold bg-white/90 px-2 py-0.5 rounded text-[#0B1F3A] whitespace-nowrap">
            {formatMMK(court.hourly_price)}/hr
          </span>
        </div>

        <div className="relative z-10 text-center my-2">
          <div className="font-display text-lg font-extrabold uppercase leading-tight">
            {court.name}
          </div>
          <div className="font-mono-num text-[11px] opacity-80 mt-0.5">
            {court.sport_type.toUpperCase()} · {formatTime24To12(court.open_time)} –{' '}
            {formatTime24To12(court.close_time)}
          </div>
        </div>

        <div className="relative z-10 text-center text-[11px] font-semibold opacity-85 truncate">
          {cardVisual.footer}
        </div>
      </div>
    );

    if (!isBlocked) {
      return (
        <button
          key={court.id}
          type="button"
          onClick={() => onSelectCourt(court.id)}
          aria-label={`Open ${court.name} court details and sessions`}
          className={`${spanClass} rounded-xl text-left transition-all focus-visible:outline-2 focus-visible:outline-[#0B1F3A] ${cardVisual.box}`}
        >
          {content}
        </button>
      );
    }

    return (
      <div key={court.id} className={`${spanClass} rounded-xl ${cardVisual.box}`}>
        {content}
      </div>
    );
  };

  const isIndoorCourt = (c: CourtAvailabilityRow['court']) =>
    c.sport_type === 'badminton' ||
    c.sport_type === 'basketball' ||
    (c.sport_type === 'futsal' && c.name.toLowerCase().includes('indoor'));

  const indoorRows = grid.filter((g) => isIndoorCourt(g.court));
  const outdoorRows = grid.filter((g) => !isIndoorCourt(g.court));

  return (
    <div className="bg-floor-grid border-2 border-[#CBD5E1] rounded-2xl p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white/85 border border-[#DDE4EE] rounded-xl px-4 py-3">
        <span className="text-xs font-bold uppercase tracking-wide text-[#0B1F3A]">
          Complex 2D Floor Plan · Click Any Court to Open Its Layout &amp; Sessions
        </span>
        <span className="font-mono-num text-xs font-bold text-[#FF6B1A]">
          Showing Availability for {searchDate}
        </span>
      </div>

      {outdoorRows.length > 0 && (
        <div className="relative border-2 border-dashed border-slate-300 rounded-xl p-4 bg-white/40">
          <div className="flex items-center justify-between mb-3">
            <span className="font-display text-sm font-bold uppercase tracking-widest text-slate-500">
              Outdoor Turf, Tennis &amp; Panoramic Padel Zone
            </span>
            <span className="text-[11px] font-medium text-slate-500">Floodlit Pitches, Hardcourts &amp; Glass Padel</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {outdoorRows.map((row) => renderCourtNode(row, 'col-span-1'))}
          </div>
        </div>
      )}

      {indoorRows.length > 0 && (
        <div className="relative border-4 border-slate-600 rounded-xl p-4 bg-white/80">
          <div className="flex items-center justify-between mb-3">
            <span className="font-display text-sm font-bold uppercase tracking-widest text-[#0B1F3A]">
              Main Indoor Arena Hall
            </span>
            <span className="text-[11px] font-medium text-slate-500">Sheltered Indoor Futsal &amp; 5 AC Badminton Courts</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {indoorRows.map((row) => renderCourtNode(row, 'col-span-1'))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-6 pt-1 text-xs font-medium text-slate-700">
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#22C55E]" /> Free Sessions Available
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#3B82F6]" /> Fully Booked Today
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#FF6B1A]" /> Includes Your Booking
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#D94E0F]" /> Under Maintenance
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-slate-700" /> Closed
        </span>
      </div>
    </div>
  );
}
