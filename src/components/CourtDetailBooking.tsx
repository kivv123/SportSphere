import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../api/client';
import {
  calculateMembershipDiscount,
  formatHour12,
  formatMMK,
  formatSessionRange12,
  formatTime24To12,
  isCustomSessionAvailable,
  pad2,
} from '../domain/bookingRules';
import { calculateCombinedBookingCost } from '../domain/equipmentRules';
import { PitchMarkings } from './ComplexFloorPlan';
import { SportIcon, sportLabel } from './Icons';
import type { CourtAvailabilityRow, Equipment, Membership, SlotCell } from '../types';

interface CourtDetailBookingProps {
  row: CourtAvailabilityRow;
  searchDate: string;
  minDate: string;
  onChangeDate: (date: string) => void;
  onBackToMap: () => void;
  membership: Membership | null;
  isWalkIn?: boolean;
  onConfirmBooking: (payload: {
    courtId: number;
    startHour: number;
    endHour: number;
    startTime: string;
    endTime: string;
    notes: string;
    walkinName?: string;
    walkinPhone?: string;
    bookingSource?: 'walk_in' | 'phone';
    paymentStatus?: 'paid' | 'unpaid';
    equipmentItems?: Array<{ equipment_id: number; qty: number }>;
    issueEquipmentNow?: boolean;
  }) => Promise<boolean>;
  submittingBooking: boolean;
}

const CUSTOM_START_HOURS = Array.from({ length: 15 }, (_, i) => i + 6); // 6:00 AM - 8:00 PM

function courtSurfaceTheme(sport: string, courtName = ''): {
  outerBg: string;
  innerBg: string;
  lineColor: string;
  zoneLabel: string;
  surfaceLabel: string;
} {
  switch (sport) {
    case 'futsal': {
      const isIndoor = courtName.toLowerCase().includes('indoor');
      return {
        outerBg: 'bg-[#0B3B24]',
        innerBg: 'bg-[#14532D] border-2 border-white/65',
        lineColor: 'text-white opacity-90',
        zoneLabel: isIndoor ? 'Main Indoor Arena Hall' : 'Outdoor Turf Zone',
        surfaceLabel: isIndoor
          ? 'FIFA-Grade Synthetic Turf · Sheltered Indoor Roof'
          : 'FIFA-Grade Synthetic Turf · Outdoor Floodlit',
      };
    }
    case 'padel':
      return {
        outerBg: 'bg-[#1E1B4B]',
        innerBg: 'bg-[#1D4ED8] border-2 border-sky-200/80',
        lineColor: 'text-white opacity-90',
        zoneLabel: 'Panoramic Padel Zone',
        surfaceLabel: 'Tempered Glass Enclosure · Pro Blue Mondo Turf',
      };
    case 'basketball':
      return {
        outerBg: 'bg-[#7C2D12]',
        innerBg: 'bg-[#C26A27] border-2 border-amber-100/80',
        lineColor: 'text-amber-50 opacity-90',
        zoneLabel: 'Indoor / Outdoor Arena',
        surfaceLabel: 'Pro Maple Hardwood / Acrylic Court',
      };
    case 'tennis':
      return {
        outerBg: 'bg-[#14532D]',
        innerBg: 'bg-[#1D4ED8] border-2 border-white/80',
        lineColor: 'text-white opacity-90',
        zoneLabel: 'Outdoor & Turf Zone',
        surfaceLabel: 'Pro Cushion Hardcourt · Floodlit',
      };
    default: // badminton
      return {
        outerBg: 'bg-[#064E3B]',
        innerBg: 'bg-[#047857] border-2 border-white/75',
        lineColor: 'text-white opacity-90',
        zoneLabel: 'Main Indoor Arena Hall',
        surfaceLabel: 'BWF Cushion PVC Mat · Air-Conditioned',
      };
  }
}

export function CourtDetailBooking({
  row,
  searchDate,
  minDate,
  onChangeDate,
  onBackToMap,
  membership,
  isWalkIn = false,
  onConfirmBooking,
  submittingBooking,
}: CourtDetailBookingProps) {
  const { court, slots } = row;
  const theme = courtSurfaceTheme(court.sport_type, court.name);

  const [selectedRange, setSelectedRange] = useState<{
    startHour: number;
    endHour: number;
  } | null>(null);
  const [customStartHour, setCustomStartHour] = useState<number>(10);
  const [customEndHour, setCustomEndHour] = useState<number>(11);
  const [customConflict, setCustomConflict] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [walkinName, setWalkinName] = useState('');
  const [walkinPhone, setWalkinPhone] = useState('');
  const [bookingSource, setBookingSource] = useState<'walk_in' | 'phone'>('walk_in');
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'unpaid'>('paid');
  const [walkinError, setWalkinError] = useState<string | null>(null);

  // Optional Equipment Rental state
  const [catalogEquip, setCatalogEquip] = useState<Equipment[]>([]);
  const [equipLoading, setEquipLoading] = useState(false);
  const [equipQuantities, setEquipQuantities] = useState<Record<number, number>>({});
  const [issueEquipmentNow, setIssueEquipmentNow] = useState(false);

  const freeCount = useMemo(
    () => slots.filter((s) => s.state === 'free').length,
    [slots]
  );

  const applyRangeSelection = (nextStart: number, nextEnd: number) => {
    setCustomStartHour(nextStart);
    setCustomEndHour(nextEnd);
    const check = isCustomSessionAvailable(slots, nextStart, nextEnd, 6, 22);
    if (check.available) {
      setSelectedRange({ startHour: nextStart, endHour: nextEnd });
      setCustomConflict(null);
    } else {
      setSelectedRange(null);
      setCustomConflict(check.conflictReason ?? 'Selected custom time is unavailable.');
    }
  };

  const handleSlotClick = (slot: SlotCell) => {
    if (slot.state !== 'free') return;
    setCustomStartHour(slot.hour);
    setCustomEndHour(Math.min(22, slot.hour + 1));
    setSelectedRange({ startHour: slot.hour, endHour: slot.hour + 1 });
    setCustomConflict(null);
  };

  const activeRange = useMemo(() => {
    if (!selectedRange) return null;
    const check = isCustomSessionAvailable(
      slots,
      selectedRange.startHour,
      selectedRange.endHour,
      6,
      22
    );
    return check.available ? selectedRange : null;
  }, [selectedRange, slots]);

  const durationHours = activeRange
    ? Math.max(1, activeRange.endHour - activeRange.startHour)
    : 1;

  // Fetch live window-aware sport equipment availability only for staff walk-in checkout
  useEffect(() => {
    if (!isWalkIn || !activeRange) {
      setCatalogEquip([]);
      setEquipQuantities({});
      setEquipLoading(false);
      return;
    }
    let active = true;
    const params = new URLSearchParams({
      sport: court.sport_type,
      start_time: `${searchDate} ${pad2(activeRange.startHour)}:00:00`,
      end_time: `${searchDate} ${pad2(activeRange.endHour)}:00:00`,
    });
    setEquipLoading(true);
    apiRequest<{ equipment: Equipment[] }>(`/api/equipment/catalog?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        setCatalogEquip(res.equipment);
        setEquipQuantities((prev) => {
          const next: Record<number, number> = {};
          for (const eq of res.equipment) {
            const maxAvail = eq.window_available_qty ?? eq.available_qty;
            const prevQty = prev[eq.id] ?? 0;
            if (prevQty > 0 && maxAvail > 0) {
              next[eq.id] = Math.min(prevQty, maxAvail);
            }
          }
          return next;
        });
      })
      .catch(() => {
        // Ignore transient fetch issues
      })
      .finally(() => {
        if (active) setEquipLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isWalkIn, court.sport_type, searchDate, activeRange]);

  const selectedEquipmentItems = useMemo(() => {
    return catalogEquip
      .map((eq) => ({
        eq,
        qty: equipQuantities[eq.id] ?? 0,
      }))
      .filter((entry) => entry.qty > 0);
  }, [catalogEquip, equipQuantities]);

  const pricePreview = activeRange
    ? calculateMembershipDiscount(
        court.hourly_price,
        durationHours,
        membership
          ? {
              status: membership.status,
              expiryDate: membership.expiry_date,
              discountPct: membership.discount_pct ?? 0,
            }
          : null,
        new Date()
      )
    : null;

  const combinedCosts = useMemo(() => {
    if (!pricePreview) return null;
    return calculateCombinedBookingCost(
      pricePreview.totalPrice,
      durationHours,
      selectedEquipmentItems.map((item) => ({
        hourly_price: item.eq.hourly_price,
        qty: item.qty,
      }))
    );
  }, [pricePreview, durationHours, selectedEquipmentItems]);

  const toggleEquipChecked = (eq: Equipment, checked: boolean) => {
    const maxAllowed = eq.window_available_qty ?? eq.available_qty;
    setEquipQuantities((prev) => {
      if (!checked || maxAllowed <= 0) {
        const copy = { ...prev };
        delete copy[eq.id];
        return copy;
      }
      return { ...prev, [eq.id]: Math.max(1, prev[eq.id] ?? 1) };
    });
  };

  const adjustEquipQty = (eq: Equipment, delta: number) => {
    const maxAllowed = eq.window_available_qty ?? eq.available_qty;
    setEquipQuantities((prev) => {
      const current = prev[eq.id] ?? 0;
      const next = Math.max(0, Math.min(maxAllowed, current + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[eq.id];
        return copy;
      }
      return { ...prev, [eq.id]: next };
    });
  };

  const customEndOptions = Array.from(
    { length: 21 - Math.min(20, customStartHour) },
    (_, i) => Math.min(20, customStartHour) + 1 + i
  );

  const handleSubmit = async () => {
    if (!activeRange) return;
    if (isWalkIn) {
      const cleanName = walkinName.trim();
      const cleanPhone = walkinPhone.trim();
      if (cleanName.length < 2) {
        setWalkinError('Please enter the walk-in customer name (at least 2 characters).');
        return;
      }
      if (cleanPhone.length < 7) {
        setWalkinError('Please enter a valid phone number (at least 7 digits).');
        return;
      }
      setWalkinError(null);
    }

    const startTime = `${searchDate} ${pad2(activeRange.startHour)}:00:00`;
    const endTime = `${searchDate} ${pad2(activeRange.endHour)}:00:00`;
    const equipmentItemsPayload =
      isWalkIn && selectedEquipmentItems.length > 0
        ? selectedEquipmentItems.map((it) => ({ equipment_id: it.eq.id, qty: it.qty }))
        : undefined;

    const ok = await onConfirmBooking({
      courtId: court.id,
      startHour: activeRange.startHour,
      endHour: activeRange.endHour,
      startTime,
      endTime,
      notes,
      walkinName: isWalkIn ? walkinName.trim() : undefined,
      walkinPhone: isWalkIn ? walkinPhone.trim() : undefined,
      bookingSource: isWalkIn ? bookingSource : undefined,
      paymentStatus: isWalkIn ? paymentStatus : undefined,
      equipmentItems: equipmentItemsPayload,
      issueEquipmentNow: isWalkIn ? issueEquipmentNow : false,
    });
    if (ok) {
      setSelectedRange(null);
      setNotes('');
      setWalkinName('');
      setWalkinPhone('');
      setWalkinError(null);
      setEquipQuantities({});
      setIssueEquipmentNow(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Court Page Header & Back to 2D Complex Map */}
      <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToMap}
            className="min-h-[40px] px-4 rounded-lg border border-[#DDE4EE] hover:border-[#0B1F3A] bg-[#F8FAFC] text-xs font-bold uppercase text-[#0B1F3A] cursor-pointer"
          >
            ← Back to 2D Complex Map
          </button>
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold uppercase text-[#0B1F3A] leading-none">
              {court.name}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {sportLabel(court.sport_type)} · {formatTime24To12(court.open_time)} –{' '}
              {formatTime24To12(court.close_time)} ·{' '}
              <span className="font-mono-num font-semibold text-[#0B1F3A]">
                {formatMMK(court.hourly_price)}/hr
              </span>
            </p>
          </div>
        </div>

        <div className="w-full sm:w-auto">
          <label htmlFor="court-page-date" className="block text-[11px] font-semibold text-[#0B1F3A] mb-1">
            Booking Date
          </label>
          <input
            id="court-page-date"
            type="date"
            min={minDate}
            value={searchDate}
            onChange={(e) => {
              onChangeDate(e.target.value);
              setSelectedRange(null);
              setCustomConflict(null);
            }}
            className="w-full sm:w-48 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
          />
        </div>
      </div>

      {court.status !== 'active' && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
            court.status === 'closed'
              ? 'bg-slate-100 border-slate-400 text-slate-800'
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}
        >
          <div>
            <span className="font-bold uppercase mr-2">
              {court.status === 'closed' ? 'Field Closed' : 'Under Maintenance'}
            </span>
            {court.notes && <span>{court.notes}</span>}
          </div>
          {court.updated_by_name && (
            <span className="font-mono-num text-[11px] font-semibold">
              Managed by {court.updated_by_name}
            </span>
          )}
        </div>
      )}

      {/* 1. Court's Dedicated 2D Design */}
      <section
        data-testid="court-2d-design"
        aria-label="Court 2D Design"
        className="bg-white border border-[#DDE4EE] rounded-2xl p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#0B1F3A] text-[#C6FF00] flex items-center justify-center">
              <SportIcon sport={court.sport_type} className="w-5 h-5" />
            </div>
            <div>
              <div className="font-mono-num text-[11px] font-bold text-[#FF6B1A] uppercase">
                2D Court Floor Design · {theme.zoneLabel}
              </div>
              <div className="text-xs text-slate-600">{theme.surfaceLabel}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-md bg-[#ECFDF5] border border-[#22C55E] text-[#15803D] font-mono-num text-xs font-bold">
              {freeCount} / {slots.length} Hours Free
            </span>
            {activeRange && (
              <span className="px-2.5 py-1 rounded-md bg-[#0B1F3A] text-[#C6FF00] font-mono-num text-xs font-bold">
                Selected: {formatSessionRange12(activeRange.startHour, activeRange.endHour)} ({durationHours}h)
              </span>
            )}
          </div>
        </div>

        {/* Large 2D Architectural Court Surface */}
        <div className={`rounded-xl p-4 sm:p-6 ${theme.outerBg}`}>
          <div
            className={`relative rounded-lg aspect-[9/5] max-w-3xl w-full mx-auto flex items-center justify-center overflow-hidden ${theme.innerBg}`}
          >
            <div className="w-full h-full p-2 sm:p-4">
              <PitchMarkings
                sport={court.sport_type}
                className={`w-full h-full pointer-events-none ${theme.lineColor}`}
              />
            </div>
          </div>

          <div className="max-w-3xl mx-auto mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-white">
            <span className="font-display text-lg font-extrabold uppercase tracking-wide">
              {court.name}
            </span>
            <span className="font-mono-num text-xs text-[#C6FF00] font-semibold">
              {activeRange
                ? `Reserving ${formatSessionRange12(activeRange.startHour, activeRange.endHour)} · ${formatMMK(
                    court.hourly_price * durationHours
                  )}`
                : `${formatMMK(court.hourly_price)} / hour · Pick an hourly session or custom time below`}
            </span>
          </div>
        </div>
      </section>

      {/* 2. Under 2D Design: Available Sessions by Hour + Custom Time */}
      <section
        data-testid="court-sessions-section"
        aria-label="Available Sessions and Custom Time"
        className="bg-white border border-[#DDE4EE] rounded-2xl p-4 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
              Available Sessions by Hour · {searchDate}
            </h3>
            <p className="text-xs text-slate-500">
              Click any green hourly session below, or set a custom multi-hour window from 6:00 AM to 9:00 PM.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded border-2 border-[#72A600] bg-[#C6FF00]/20 inline-block" />
              Free
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-[#0B1F3A] inline-block" />
              Selected
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-[#FF6B1A] inline-block" />
              My Booking
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded bg-slate-200 border border-slate-300 inline-block" />
              Booked / Class
            </span>
          </div>
        </div>

        {/* Custom Time Picker (6 AM - 9 PM) right with the court's hourly sessions */}
        <div className="p-4 rounded-xl bg-[#FFF7ED]/70 border border-[#FF6B1A]/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">
              Custom Time (6:00 AM – 9:00 PM)
            </span>
            <span className="font-mono-num text-xs font-semibold text-[#0B1F3A]">
              Window: {formatSessionRange12(customStartHour, customEndHour)} (
              {Math.max(1, customEndHour - customStartHour)}h)
            </span>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 items-end">
            <div>
              <label htmlFor="court-custom-start" className="block text-[11px] font-semibold text-[#9A3412] mb-1">
                Custom Start (6 AM–8 PM)
              </label>
              <select
                id="court-custom-start"
                value={Math.min(20, customStartHour)}
                onChange={(e) => {
                  const nextStart = Number(e.target.value);
                  const nextEnd =
                    customEndHour <= nextStart ? Math.min(21, nextStart + 1) : Math.min(21, customEndHour);
                  applyRangeSelection(nextStart, nextEnd);
                }}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#FF6B1A]/40 text-xs font-mono-num bg-white"
              >
                {CUSTOM_START_HOURS.map((h) => (
                  <option key={h} value={h}>
                    {formatHour12(h)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="court-custom-end" className="block text-[11px] font-semibold text-[#9A3412] mb-1">
                Custom End (up to 9 PM)
              </label>
              <select
                id="court-custom-end"
                value={Math.min(21, Math.max(customStartHour + 1, customEndHour))}
                onChange={(e) => {
                  const nextEnd = Number(e.target.value);
                  applyRangeSelection(Math.min(20, customStartHour), nextEnd);
                }}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#FF6B1A]/40 text-xs font-mono-num bg-white"
              >
                {customEndOptions.map((h) => (
                  <option key={h} value={h}>
                    {formatHour12(h)} ({h - Math.min(20, customStartHour)}h)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() =>
                applyRangeSelection(
                  Math.min(20, customStartHour),
                  Math.min(21, Math.max(customStartHour + 1, customEndHour))
                )
              }
              className="min-h-[40px] px-4 rounded-lg bg-[#0B1F3A] hover:bg-[#132D52] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
            >
              Apply Custom Time
            </button>
          </div>

          {customConflict && (
            <div
              role="alert"
              className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800"
            >
              {customConflict}
            </div>
          )}
        </div>

        {/* Single-Court Hourly Session Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {slots.map((slot) => {
            const sessionRange = formatSessionRange12(slot.hour, slot.hour + 1);
            const isSelected =
              activeRange != null &&
              slot.hour >= activeRange.startHour &&
              slot.hour < activeRange.endHour;

            if (slot.state === 'free') {
              return (
                <button
                  key={slot.hour}
                  type="button"
                  onClick={() => handleSlotClick(slot)}
                  aria-label={`Select session ${sessionRange}`}
                  className={`min-h-[54px] px-3 py-2 rounded-lg text-xs font-mono-num font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0B1F3A] flex flex-col items-center justify-center transition-colors ${
                    isSelected
                      ? 'bg-[#0B1F3A] text-[#C6FF00] border-2 border-[#0B1F3A] shadow-sm'
                      : 'bg-[#C6FF00]/15 text-[#0B1F3A] border-2 border-[#94C900] hover:bg-[#C6FF00]/40'
                  }`}
                >
                  <span>{sessionRange}</span>
                  <span className="text-[10px] font-sans font-bold uppercase tracking-wide mt-0.5 opacity-85">
                    {isSelected ? 'Selected' : 'Free'}
                  </span>
                </button>
              );
            }

            if (slot.state === 'mine') {
              return (
                <div
                  key={slot.hour}
                  className="min-h-[54px] px-3 py-2 rounded-lg bg-[#FF6B1A] text-white text-xs font-mono-num font-semibold flex flex-col items-center justify-center"
                >
                  <span>{sessionRange}</span>
                  <span className="text-[10px] font-sans font-semibold uppercase mt-0.5">
                    My Booking
                  </span>
                </div>
              );
            }

            if (slot.state === 'closed') {
              return (
                <div
                  key={slot.hour}
                  title="Field Closed"
                  className="min-h-[54px] px-2.5 py-2 rounded-lg bg-slate-300/80 border border-slate-400 text-slate-700 text-xs font-mono-num flex flex-col items-center justify-center text-center"
                >
                  <span>{sessionRange}</span>
                  <span className="text-[10px] font-sans font-semibold uppercase mt-0.5">
                    Closed
                  </span>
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
                  className="min-h-[54px] px-2.5 py-2 rounded-lg bg-hatched border border-slate-300 text-slate-700 text-xs font-mono-num flex flex-col items-center justify-center text-center"
                >
                  <span>{sessionRange}</span>
                  <span className="text-[10px] font-sans truncate max-w-full mt-0.5">
                    {slot.state === 'class' ? slot.classTitle ?? 'Class' : 'Maintenance'}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={slot.hour}
                className={`min-h-[54px] px-3 py-2 rounded-lg border text-xs font-mono-num flex flex-col items-center justify-center ${
                  slot.state === 'past'
                    ? 'bg-slate-100 border-slate-200 text-slate-400'
                    : 'bg-slate-200 border-slate-300 text-slate-600'
                }`}
              >
                <span>{sessionRange}</span>
                <span className="text-[10px] font-sans mt-0.5">
                  {slot.state === 'past' ? 'Past' : 'Booked'}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Walk-In Optional Equipment Desk Issue (Staff Only) */}
      {isWalkIn && (
        <section
          data-testid="optional-equipment-addon"
          aria-label="Optional Equipment Rental Add-On"
          className="bg-white border border-[#DDE4EE] rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
                  Optional {sportLabel(court.sport_type)} Equipment Issue
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-[10px] font-bold uppercase text-slate-600">
                  Desk Issue
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Attach reception gear to this walk-in booking, or skip and issue later from the Equipment Desk.
              </p>
            </div>

            {selectedEquipmentItems.length > 0 && (
              <button
                type="button"
                onClick={() => setEquipQuantities({})}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 hover:border-[#0B1F3A] text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Clear Gear ({selectedEquipmentItems.reduce((s, it) => s + it.qty, 0)})
              </button>
            )}
          </div>

          {!activeRange ? (
            <div className="rounded-xl bg-[#F8FAFC] border border-dashed border-slate-300 px-4 py-5 text-xs text-slate-600">
              Select a date and session slot above to check live shelf stock for{' '}
              <span className="font-semibold text-[#0B1F3A]">{sportLabel(court.sport_type)}</span>.
            </div>
          ) : equipLoading ? (
            <div className="text-xs text-slate-500 py-3">Checking live {sportLabel(court.sport_type).toLowerCase()} equipment stock...</div>
          ) : catalogEquip.length === 0 ? (
            <div className="text-xs text-slate-500 py-3">No active rental equipment listed for {sportLabel(court.sport_type)}.</div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {catalogEquip.map((eq) => {
                const maxAvail = eq.window_available_qty ?? eq.available_qty;
                const chosen = equipQuantities[eq.id] ?? 0;
                const soldOut = maxAvail <= 0;
                return (
                  <div
                    key={eq.id}
                    className={`rounded-xl border p-3 flex items-center gap-3 transition-colors min-w-0 ${
                      chosen > 0
                        ? 'border-[#0B1F3A] bg-[#F8FAFC] ring-1 ring-[#0B1F3A]'
                        : 'border-[#DDE4EE] bg-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={chosen > 0}
                      disabled={soldOut}
                      aria-label={`Request ${eq.name}`}
                      onChange={(e) => toggleEquipChecked(eq, e.target.checked)}
                      className="w-4 h-4 accent-[#0B1F3A] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                    />
                    <img
                      src={eq.image_url}
                      alt={eq.name}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="font-semibold text-xs text-[#0B1F3A] truncate" title={eq.name}>
                        {eq.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-mono-num font-bold text-[#FF6B1A]">
                          {formatMMK(eq.hourly_price)}/hr
                        </span>
                        <span className="text-slate-400">·</span>
                        <span
                          className={`font-mono-num font-semibold ${
                            soldOut ? 'text-[#EF4444]' : 'text-emerald-700'
                          }`}
                        >
                          {soldOut ? '0 free' : `${maxAvail} in stock`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[10px] uppercase font-semibold text-slate-400 truncate">
                          {eq.category}
                        </span>
                        <div className="inline-flex items-center border border-slate-300 rounded-md overflow-hidden bg-white shrink-0">
                          <button
                            type="button"
                            onClick={() => adjustEquipQty(eq, -1)}
                            disabled={chosen <= 0}
                            aria-label={`Decrease ${eq.name} quantity`}
                            className="w-7 h-7 flex items-center justify-center text-xs font-bold text-[#0B1F3A] hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                          >
                            −
                          </button>
                          <span
                            aria-label={`${eq.name} selected quantity`}
                            className="w-7 text-center font-mono-num text-xs font-bold text-[#0B1F3A]"
                          >
                            {chosen}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustEquipQty(eq, 1)}
                            disabled={soldOut || chosen >= maxAvail}
                            aria-label={`Increase ${eq.name} quantity`}
                            className="w-7 h-7 flex items-center justify-center text-xs font-bold text-[#0B1F3A] hover:bg-[#C6FF00] disabled:opacity-35 cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 4. Under Sessions & Equipment: CONFIRM RESERVATION */}
      <section
        data-testid="confirm-reservation-panel"
        aria-label="Confirm Reservation"
        className="bg-[#0B1F3A] text-white rounded-2xl p-6 space-y-4 shadow-sm"
      >
        <div className="font-mono-num text-xs font-bold text-[#C6FF00]">
          CONFIRM RESERVATION
        </div>

        {activeRange && pricePreview && combinedCosts ? (
          <div className="grid md:grid-cols-2 gap-6 items-start">
            <div className="space-y-3 min-w-0">
              <div>
                <h3 className="font-display text-3xl font-bold uppercase text-white">
                  {court.name}
                </h3>
                <p className="font-mono-num text-sm text-slate-200 mt-1">
                  {searchDate} · {formatSessionRange12(activeRange.startHour, activeRange.endHour)} (
                  {durationHours} {durationHours === 1 ? 'hour' : 'hours'})
                </p>
              </div>

              {isWalkIn && (
                <div className="space-y-3 pt-1">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label htmlFor="walkin-customer-name" className="block text-xs text-slate-300 mb-1">
                        Walk-In Customer Name *
                      </label>
                      <input
                        id="walkin-customer-name"
                        type="text"
                        required
                        value={walkinName}
                        onChange={(e) => {
                          setWalkinName(e.target.value);
                          if (walkinError) setWalkinError(null);
                        }}
                        placeholder="e.g. Ko Thiha"
                        className="w-full min-w-0 min-h-[42px] px-3 rounded-lg bg-[#132D52] border border-white/20 text-sm text-white placeholder:text-slate-400"
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="walkin-customer-phone" className="block text-xs text-slate-300 mb-1">
                        Phone Number *
                      </label>
                      <input
                        id="walkin-customer-phone"
                        type="tel"
                        required
                        value={walkinPhone}
                        onChange={(e) => {
                          setWalkinPhone(e.target.value);
                          if (walkinError) setWalkinError(null);
                        }}
                        placeholder="e.g. +95 9 420 1234"
                        className="w-full min-w-0 min-h-[42px] px-3 rounded-lg bg-[#132D52] border border-white/20 text-sm font-mono-num text-white placeholder:text-slate-400"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label htmlFor="walkin-source" className="block text-xs text-slate-300 mb-1">
                        Booking Source
                      </label>
                      <select
                        id="walkin-source"
                        value={bookingSource}
                        onChange={(e) => setBookingSource(e.target.value as 'walk_in' | 'phone')}
                        className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#132D52] border border-white/20 text-xs text-white"
                      >
                        <option value="walk_in">Walk-in Desk</option>
                        <option value="phone">Phone Reservation</option>
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="walkin-payment" className="block text-xs text-slate-300 mb-1">
                        Payment Status
                      </label>
                      <select
                        id="walkin-payment"
                        value={paymentStatus}
                        onChange={(e) => setPaymentStatus(e.target.value as 'paid' | 'unpaid')}
                        className="w-full min-w-0 min-h-[40px] px-3 rounded-lg bg-[#132D52] border border-white/20 text-xs text-white"
                      >
                        <option value="paid">Paid at Reception</option>
                        <option value="unpaid">Unpaid (Pay Later)</option>
                      </select>
                    </div>
                  </div>

                  {selectedEquipmentItems.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-[#C6FF00] cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={issueEquipmentNow}
                        onChange={(e) => setIssueEquipmentNow(e.target.checked)}
                        className="w-4 h-4 accent-[#C6FF00]"
                      />
                      <span>Issue selected equipment immediately at reception desk</span>
                    </label>
                  )}

                  {walkinError && (
                    <div
                      role="alert"
                      className="px-3 py-2 rounded-lg bg-red-950/70 border border-red-400/50 text-xs text-red-200"
                    >
                      {walkinError}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="booking-notes" className="block text-xs text-slate-300 mb-1">
                  Optional Booking Note
                </label>
                <input
                  id="booking-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional court preference or arrival note..."
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#132D52] border border-white/20 text-sm text-white placeholder:text-slate-400"
                />
                {!isWalkIn && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Want to rent rackets, balls, or bibs? Choose your gear at the reception desk when you arrive and staff will link it to your account.
                  </p>
                )}
              </div>
            </div>

            <div className="bg-[#132D52] rounded-xl p-5 space-y-2.5 border border-white/15">
              <div className="flex justify-between text-sm text-slate-300">
                <span>
                  Court Rate ({durationHours}h × {formatMMK(court.hourly_price)})
                </span>
                <span className="font-mono-num">{formatMMK(pricePreview.basePrice)}</span>
              </div>
              <div className="flex justify-between text-sm text-[#C6FF00]">
                <span>
                  {isWalkIn ? 'Walk-In Rate (No Account Discount)' : `Membership Discount (${pricePreview.discountPct}%)`}
                </span>
                <span className="font-mono-num">-{formatMMK(pricePreview.discountAmount)}</span>
              </div>
              <div className="flex justify-between text-sm text-white font-medium">
                <span>Court Subtotal</span>
                <span className="font-mono-num">{formatMMK(combinedCosts.facilityTotal)}</span>
              </div>

              {isWalkIn && selectedEquipmentItems.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase text-[#C6FF00]">
                    Walk-In Equipment Loan ({durationHours}h)
                  </div>
                  {selectedEquipmentItems.map((it) => (
                    <div key={it.eq.id} className="flex justify-between text-xs text-slate-200">
                      <span className="truncate pr-2">
                        {it.qty}× {it.eq.name}
                      </span>
                      <span className="font-mono-num shrink-0">
                        {formatMMK(it.qty * it.eq.hourly_price * durationHours)}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between text-sm text-white font-medium pt-1">
                    <span>Equipment Subtotal</span>
                    <span className="font-mono-num">{formatMMK(combinedCosts.equipmentTotal)}</span>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-white/15 flex justify-between items-baseline">
                <span className="font-semibold text-white">
                  {isWalkIn && paymentStatus === 'paid' ? 'Total Collected' : 'Total Due'}
                </span>
                <span className="font-mono-num text-2xl font-bold text-[#C6FF00]">
                  {formatMMK(combinedCosts.grandTotal)}
                </span>
              </div>
              <button
                type="button"
                disabled={submittingBooking}
                onClick={handleSubmit}
                className="w-full mt-2 min-h-[44px] rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-sm font-bold uppercase cursor-pointer"
              >
                {submittingBooking
                  ? 'Locking Session...'
                  : isWalkIn
                    ? selectedEquipmentItems.length > 0
                      ? 'Create Walk-In Booking + Loan'
                      : 'Create Walk-In Booking'
                    : 'Confirm Court Booking'}
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-[#132D52] rounded-xl p-5 border border-white/10 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="font-display text-xl font-bold uppercase text-white">
                {court.name} · No Session Selected Yet
              </div>
              <p className="text-xs text-slate-300">
                Click any green hourly session above or choose a free Custom Time (6:00 AM – 9:00 PM) to review pricing and confirm your reservation here.
              </p>
            </div>
            <div className="font-mono-num text-xs text-[#C6FF00] font-semibold">
              {formatMMK(court.hourly_price)} / hour
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
