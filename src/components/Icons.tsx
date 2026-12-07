import React from 'react';
import type { SportType } from '../types';

export function SportSphereLogo({ dark = true }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle
          cx="18"
          cy="18"
          r="15.5"
          fill={dark ? '#0B1F3A' : '#FFFFFF'}
          stroke="#C6FF00"
          strokeWidth="2.5"
        />
        <path
          d="M6 12.5C11.5 16.5 24.5 16.5 30 12.5"
          stroke={dark ? '#FFFFFF' : '#0B1F3A'}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path
          d="M6 23.5C11.5 19.5 24.5 19.5 30 23.5"
          stroke="#FF6B1A"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <line
          x1="18"
          y1="2.5"
          x2="18"
          y2="33.5"
          stroke={dark ? '#FFFFFF' : '#0B1F3A'}
          strokeOpacity="0.45"
          strokeWidth="1.4"
        />
      </svg>
      <span
        className={`font-display text-2xl font-extrabold uppercase tracking-tight ${
          dark ? 'text-white' : 'text-[#0B1F3A]'
        }`}
      >
        Sport<span className={dark ? 'text-[#C6FF00]' : 'text-[#FF6B1A]'}>Sphere</span>
      </span>
    </span>
  );
}

export function SportIcon({
  sport,
  className = 'w-6 h-6',
}: {
  sport: SportType | 'general' | string;
  className?: string;
}) {
  switch (sport) {
    case 'badminton':
      // Shuttlecock SVG
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 19a2.5 2.5 0 0 1-2.5-2.5V15h5v1.5A2.5 2.5 0 0 1 12 19Z"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="M9.5 15L6 4.5l3.5 1.5L12 3l2.5 3L18 4.5 14.5 15"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <line x1="12" y1="3" x2="12" y2="15" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'futsal':
      // Football / Futsal ball SVG
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
          <polygon
            points="12,7.5 15.8,10.3 14.3,14.8 9.7,14.8 8.2,10.3"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <line x1="12" y1="3" x2="12" y2="7.5" stroke="currentColor" strokeWidth="1.4" />
          <line x1="20.5" y1="9" x2="15.8" y2="10.3" stroke="currentColor" strokeWidth="1.4" />
          <line x1="3.5" y1="9" x2="8.2" y2="10.3" stroke="currentColor" strokeWidth="1.4" />
          <line x1="17.5" y1="19" x2="14.3" y2="14.8" stroke="currentColor" strokeWidth="1.4" />
          <line x1="6.5" y1="19" x2="9.7" y2="14.8" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'basketball':
      // Basketball SVG
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
          <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth="1.5" />
          <line x1="12" y1="3" x2="12" y2="21" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 5.8C8.5 8.8 8.5 15.2 5.5 18.2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M18.5 5.8C15.5 8.8 15.5 15.2 18.5 18.2" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'padel':
      // Padel racket & ball SVG
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <ellipse cx="13.5" cy="9.5" rx="5.5" ry="6.5" transform="rotate(35 13.5 9.5)" stroke="currentColor" strokeWidth="1.8" />
          <line x1="9.5" y1="14.5" x2="5" y2="20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12.5" cy="8.5" r="0.8" fill="currentColor" />
          <circle cx="15" cy="8.5" r="0.8" fill="currentColor" />
          <circle cx="13.5" cy="11" r="0.8" fill="currentColor" />
          <circle cx="18" cy="18" r="2.2" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'tennis':
    default:
      // Tennis ball SVG
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
          <path d="M6.2 5.2C9.5 8.2 9.5 15.8 6.2 18.8" stroke="currentColor" strokeWidth="1.6" />
          <path d="M17.8 5.2C14.5 8.2 14.5 15.8 17.8 18.8" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
  }
}

export function sportLabel(sport: string): string {
  switch (sport) {
    case 'badminton':
      return 'Badminton';
    case 'futsal':
      return 'Futsal';
    case 'basketball':
      return 'Basketball';
    case 'tennis':
      return 'Tennis';
    case 'padel':
      return 'Padel';
    default:
      return 'General';
  }
}

export function rentalStatusClass(status: string): string {
  switch (status) {
    case 'Requested':
    case 'Reserved':
      return 'ss-status-chip ss-rental-requested';
    case 'Issued':
      return 'ss-status-chip ss-rental-issued';
    case 'Partially Returned':
      return 'ss-status-chip ss-rental-partial';
    case 'Returned':
      return 'ss-status-chip ss-rental-returned';
    case 'Overdue':
      return 'ss-status-chip ss-rental-overdue';
    case 'Lost':
      return 'ss-status-chip ss-rental-lost';
    case 'Cancelled':
    default:
      return 'ss-status-chip ss-rental-cancelled';
  }
}

