import React from 'react';
import { formatMMK } from '../domain/bookingRules';

interface SeriesPoint {
  label: string;
  revenue: number;
  bookings: number;
}

export function RevenueBarChart({
  data,
  emptyText = 'No revenue data recorded in this period.',
}: {
  data: SeriesPoint[];
  emptyText?: string;
}) {
  if (data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500">
        {emptyText}
      </div>
    );
  }

  const maxRevenue = Math.max(...data.map((d) => d.revenue), 1);
  const width = 680;
  const height = 230;
  const padLeft = 12;
  const padRight = 12;
  const padTop = 24;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const step = chartW / data.length;
  const barW = Math.min(34, Math.max(10, step * 0.62));

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full min-w-[460px] h-56"
        role="img"
        aria-label="Revenue trend chart in Myanmar Kyat"
      >
        {/* Subtle horizontal baseline & midlines */}
        {[0, 0.5, 1].map((frac) => {
          const y = padTop + chartH * (1 - frac);
          return (
            <line
              key={frac}
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="#E2E8F0"
              strokeWidth="1"
            />
          );
        })}

        {data.map((pt, idx) => {
          const barH = Math.max(4, (pt.revenue / maxRevenue) * chartH);
          const x = padLeft + idx * step + (step - barW) / 2;
          const y = padTop + chartH - barH;
          const shortLabel = pt.label.length === 10 ? pt.label.slice(5) : pt.label;
          return (
            <g key={pt.label}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx="3"
                fill="#0B1F3A"
              >
                <title>{`${pt.label}: ${formatMMK(pt.revenue)} (${pt.bookings} bookings)`}</title>
              </rect>
              <rect
                x={x}
                y={y}
                width={barW}
                height={Math.min(4, barH)}
                rx="1"
                fill="#C6FF00"
              />
              {(data.length <= 14 || idx % Math.ceil(data.length / 10) === 0) && (
                <text
                  x={x + barW / 2}
                  y={height - 12}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px] font-mono-num"
                >
                  {shortLabel}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function CourtShareBars({
  courts,
}: {
  courts: Array<{ name: string; sport: string; bookings: number; revenue: number; hours: number }>;
}) {
  if (courts.length === 0) {
    return <p className="text-sm text-slate-500 py-6">No court activity recorded in this window.</p>;
  }
  const maxRev = Math.max(...courts.map((c) => c.revenue), 1);

  return (
    <div className="space-y-3">
      {courts.map((c) => {
        const pct = Math.round((c.revenue / maxRev) * 100);
        return (
          <div key={c.name} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0B1F3A]">{c.name}</span>
              <span className="font-mono-num text-slate-600">
                {c.bookings} bookings · {formatMMK(c.revenue)}
              </span>
            </div>
            <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#FF6B1A] rounded-full"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function WeeklyCapsuleChart({ data }: { data: SeriesPoint[] }) {
  // Always display 7 day slots for a clean 7-column capsule rhythm matching the Bento dashboard
  const slice = data.slice(-7);
  const days =
    slice.length >= 7
      ? slice
      : [
          ...Array.from({ length: 7 - slice.length }, () => ({
            label: '—',
            revenue: 0,
            bookings: 0,
          })),
          ...slice,
        ];

  const maxBookings = Math.max(...days.map((d) => d.bookings), 1);
  const peakIdx = days.reduce(
    (best, pt, idx) => (pt.bookings > days[best].bookings ? idx : best),
    0
  );

  const width = 420;
  const height = 196;
  const topPad = 28;
  const botPad = 28;
  const maxBarH = height - topPad - botPad;
  const step = width / 7;
  const barW = 34;

  const formatDayTick = (label: string) => {
    if (label === '—') return '—';
    if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
      const dt = new Date(`${label}T12:00:00`);
      return dt.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 1);
    }
    if (/^\d{4}-\d{2}$/.test(label)) {
      const dt = new Date(`${label}-15T12:00:00`);
      return dt.toLocaleDateString('en-US', { month: 'short' });
    }
    if (/^\d{2}:\d{2}$/.test(label)) {
      return `${label.slice(0, 2)}h`;
    }
    return label.slice(0, 3);
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-48"
      role="img"
      aria-label="Weekly booking volume analytics"
    >
      <defs>
        <pattern
          id="capsuleHatch"
          width="8"
          height="8"
          patternTransform="rotate(40)"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" fill="#F1F5F9" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#94A3B8" strokeWidth="2.5" />
        </pattern>
      </defs>

      {days.map((pt, idx) => {
        const ratio = pt.bookings > 0 ? Math.max(0.32, pt.bookings / maxBookings) : 0.72;
        const barH = Math.round(ratio * maxBarH);
        const x = idx * step + (step - barW) / 2;
        const y = height - botPad - barH;
        const isPeak = idx === peakIdx && pt.bookings > 0;
        const isZero = pt.bookings === 0;
        const fill = isZero
          ? 'url(#capsuleHatch)'
          : isPeak
            ? '#0B1F3A'
            : idx % 2 === 1
              ? '#15803D'
              : '#22C55E';

        return (
          <g key={`${pt.label}-${idx}`}>
            {isPeak && (
              <g>
                <rect
                  x={x - 3}
                  y={Math.max(2, y - 22)}
                  width={barW + 6}
                  height={17}
                  rx="8"
                  fill="#ECFDF5"
                  stroke="#BBF7D0"
                />
                <text
                  x={x + barW / 2}
                  y={Math.max(13, y - 10)}
                  textAnchor="middle"
                  className="fill-[#15803D] text-[10px] font-mono-num font-bold"
                >
                  {pt.bookings} bks
                </text>
              </g>
            )}
            <rect
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={barW / 2}
              fill={fill}
            >
              <title>{`${pt.label}: ${pt.bookings} bookings (${formatMMK(pt.revenue)})`}</title>
            </rect>
            <text
              x={x + barW / 2}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-500 text-[11px] font-semibold"
            >
              {formatDayTick(pt.label)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function UtilisationGauge({
  utilisationPct,
  activeCourts,
  totalCourts,
  periodLabel = 'Monthly Court Load',
}: {
  utilisationPct: number;
  activeCourts: number;
  totalCourts: number;
  periodLabel?: string;
}) {
  const clamped = Math.max(0, Math.min(100, utilisationPct));
  const r = 84;
  const arcLen = Math.PI * r; // ~263.89
  const activeLen = (clamped / 100) * arcLen;
  const peakLen = Math.min(activeLen, activeLen * 0.45);
  const maintCount = Math.max(0, totalCourts - activeCourts);

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 240 138"
        className="w-full max-w-[240px] h-36"
        role="img"
        aria-label={`Court utilisation ${clamped} percent`}
      >
        <defs>
          <pattern
            id="gaugeHatch"
            width="8"
            height="8"
            patternTransform="rotate(42)"
            patternUnits="userSpaceOnUse"
          >
            <rect width="8" height="8" fill="#F1F5F9" />
            <line x1="0" y1="0" x2="0" y2="8" stroke="#CBD5E1" strokeWidth="3" />
          </pattern>
        </defs>

        {/* Remaining capacity hatched arc */}
        <path
          d="M 36 118 A 84 84 0 0 1 204 118"
          fill="none"
          stroke="url(#gaugeHatch)"
          strokeWidth="26"
          strokeLinecap="round"
        />

        {/* Utilised capacity emerald arc */}
        {clamped > 0 && (
          <path
            d="M 36 118 A 84 84 0 0 1 204 118"
            fill="none"
            stroke="#15803D"
            strokeWidth="26"
            strokeLinecap="round"
            strokeDasharray={`${activeLen} 400`}
          />
        )}

        {/* Peak navy accent segment */}
        {peakLen > 4 && (
          <path
            d="M 36 118 A 84 84 0 0 1 204 118"
            fill="none"
            stroke="#0B1F3A"
            strokeWidth="26"
            strokeLinecap="round"
            strokeDasharray={`${peakLen} 400`}
          />
        )}

        <text
          x="120"
          y="98"
          textAnchor="middle"
          className="fill-[#0B1F3A] text-[30px] font-bold font-mono-num"
        >
          {clamped}%
        </text>
        <text
          x="120"
          y="117"
          textAnchor="middle"
          className="fill-slate-500 text-[11px] font-medium"
        >
          {periodLabel}
        </text>
      </svg>

      <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-600 mt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#0B1F3A]" /> Peak
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#15803D]" /> Active ({activeCourts})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-300" /> Maint. ({maintCount})
        </span>
      </div>
    </div>
  );
}

