import React from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addDaysToIsoDate,
  formatPeriodWindowSummary,
  isValidIsoDate,
  shiftReferenceDate,
  type ReportPeriod,
} from '../domain/adminDateRange';

export function ComplexEmeraldBackdrop() {
  return (
    <svg
      viewBox="0 0 800 240"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none select-none"
      aria-hidden="true"
    >
      <circle
        cx="700"
        cy="62"
        r="78"
        fill="none"
        stroke="rgba(255, 255, 255, 0.16)"
        strokeWidth="1.4"
      />
      <path
        d="M -20 220 C 140 120, 320 140, 520 215 L 820 225 L 820 250 L -20 250 Z"
        fill="rgba(74, 222, 128, 0.16)"
      />
      <path
        d="M 280 245 C 460 155, 650 115, 820 75 L 820 250 L 280 250 Z"
        fill="rgba(34, 197, 94, 0.22)"
      />
      <path
        d="M 520 245 C 630 190, 725 145, 825 110 L 825 250 L 520 250 Z"
        fill="rgba(198, 255, 0, 0.11)"
      />
    </svg>
  );
}

interface AdminDateRangeSelectorProps {
  period: ReportPeriod;
  onPeriodChange: (period: ReportPeriod) => void;
  refDate: string;
  onRefDateChange: (date: string) => void;
  todayDate: string;
  theme?: 'dark' | 'light';
}

export function AdminDateRangeSelector({
  period,
  onPeriodChange,
  refDate,
  onRefDateChange,
  todayDate,
  theme = 'dark',
}: AdminDateRangeSelectorProps) {
  const isDark = theme === 'dark';
  const isToday = refDate === todayDate;
  const stepBackDate = shiftReferenceDate(refDate, period, -1);
  const stepForwardDate = shiftReferenceDate(refDate, period, 1);
  const canStepForward = refDate < todayDate;
  const clampedForwardDate = stepForwardDate > todayDate ? todayDate : stepForwardDate;
  const windowSummary = formatPeriodWindowSummary(period, refDate);

  const presets: Array<{ label: string; date: string }> = [
    { label: 'Today', date: todayDate },
    { label: '30d Ago', date: addDaysToIsoDate(todayDate, -30) },
    { label: '90d Ago', date: addDaysToIsoDate(todayDate, -90) },
  ];

  return (
    <div
      data-testid="admin-date-range-selector"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 border ${
        isDark
          ? 'bg-white/10 backdrop-blur-xs border-white/15 text-white'
          : 'bg-white border-[#DDE4EE] text-[#0B1F3A]'
      }`}
    >
      {/* Period Granularity Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Report timeframe granularity"
          className={`inline-flex items-center gap-1 p-1 rounded-lg ${
            isDark ? 'bg-[#06182C]/70 border border-white/10' : 'bg-slate-100'
          }`}
        >
          {(['daily', 'monthly', 'yearly'] as const).map((p) => {
            const active = period === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPeriodChange(p)}
                className={`px-3 py-1.5 min-h-[32px] rounded-md text-xs font-bold capitalize cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#C6FF00] text-[#0B1F3A]'
                    : isDark
                      ? 'text-slate-200 hover:text-white'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>

        {/* Quick Historical Presets */}
        <div className="hidden sm:inline-flex items-center gap-1">
          {presets.map((preset) => {
            const selected = refDate === preset.date;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onRefDateChange(preset.date)}
                className={`px-2.5 py-1.5 min-h-[32px] rounded-md text-[11px] font-semibold cursor-pointer border transition-colors ${
                  selected
                    ? isDark
                      ? 'bg-white text-[#0B1F3A] border-white'
                      : 'bg-[#0B1F3A] text-[#C6FF00] border-[#0B1F3A]'
                    : isDark
                      ? 'border-white/15 text-slate-200 hover:bg-white/15'
                      : 'border-[#DDE4EE] text-slate-600 hover:border-[#0B1F3A]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Reference Date Stepper + Native Date Picker */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="admin-date-window-summary"
          className={`text-[11px] font-mono-num whitespace-nowrap ${
            isDark ? 'text-emerald-100' : 'text-slate-500'
          }`}
        >
          {windowSummary}
        </span>

        <div
          className={`inline-flex items-center gap-1 rounded-lg p-0.5 border ${
            isDark
              ? 'bg-[#06182C]/70 border-white/15'
              : 'bg-[#F8FAFC] border-[#DDE4EE]'
          }`}
        >
          <button
            type="button"
            aria-label="Previous timeframe"
            title="Previous timeframe"
            onClick={() => onRefDateChange(stepBackDate)}
            className={`min-h-[32px] min-w-[32px] px-1.5 rounded flex items-center justify-center cursor-pointer ${
              isDark
                ? 'text-slate-200 hover:bg-white/15 hover:text-white'
                : 'text-[#0B1F3A] hover:bg-white'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <label className="inline-flex items-center gap-1.5 px-1.5">
            <Calendar
              className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#C6FF00]' : 'text-slate-500'}`}
              aria-hidden="true"
            />
            <input
              type="date"
              aria-label="Reference date"
              value={refDate}
              max={todayDate}
              onChange={(e) => {
                const next = e.target.value;
                if (isValidIsoDate(next)) {
                  onRefDateChange(next > todayDate ? todayDate : next);
                }
              }}
              className={`min-h-[30px] text-xs font-mono-num font-semibold bg-transparent focus:outline-none cursor-pointer ${
                isDark ? 'text-white [color-scheme:dark]' : 'text-[#0B1F3A]'
              }`}
            />
          </label>

          <button
            type="button"
            aria-label="Next timeframe"
            title="Next timeframe"
            disabled={!canStepForward}
            onClick={() => onRefDateChange(clampedForwardDate)}
            className={`min-h-[32px] min-w-[32px] px-1.5 rounded flex items-center justify-center ${
              !canStepForward
                ? 'opacity-40 cursor-not-allowed'
                : isDark
                  ? 'text-slate-200 hover:bg-white/15 hover:text-white cursor-pointer'
                  : 'text-[#0B1F3A] hover:bg-white cursor-pointer'
            }`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {!isToday && (
          <button
            type="button"
            onClick={() => onRefDateChange(todayDate)}
            className="sm:hidden px-2.5 py-1.5 min-h-[32px] rounded-md bg-[#C6FF00] text-[#0B1F3A] text-xs font-bold cursor-pointer"
          >
            Today
          </button>
        )}
      </div>
    </div>
  );
}
