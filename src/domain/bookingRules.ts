/**
 * Pure domain logic for SportSphere scheduling, pricing, and policy validation.
 * Decoupled from Express and React so all core business rules are unit-tested.
 */

export interface TimeInterval {
  start: string | Date;
  end: string | Date;
}

export interface MembershipEligibility {
  status: 'active' | 'expired' | 'cancelled';
  expiryDate: string;
  discountPct: number;
}

/**
 * Parse a local or ISO datetime string ("YYYY-MM-DD HH:MM:SS" or ISO) into epoch ms.
 */
export function toEpochMs(value: string | Date): number {
  if (value instanceof Date) return value.getTime();
  // Normalize space-separated SQL DATETIME into ISO-like string
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid datetime value: ${value}`);
  }
  return ms;
}

/**
 * Returns true if two half-open intervals [startA, endA) and [startB, endB) overlap.
 * Back-to-back bookings where endA === startB or endB === startA return false (allowed).
 */
export function intervalsOverlap(
  startA: string | Date,
  endA: string | Date,
  startB: string | Date,
  endB: string | Date
): boolean {
  const a0 = toEpochMs(startA);
  const a1 = toEpochMs(endA);
  const b0 = toEpochMs(startB);
  const b1 = toEpochMs(endB);
  if (a1 <= a0 || b1 <= b0) {
    return false;
  }
  return a0 < b1 && a1 > b0;
}

/**
 * Checks whether a requested booking start time is in the past relative to `now`.
 */
export function isBookingInPast(startTime: string | Date, now: Date = new Date()): boolean {
  return toEpochMs(startTime) <= now.getTime();
}

/**
 * Customers can only cancel their own bookings at least `cutoffHours` (default 2) before start.
 */
export function canCustomerCancelBooking(
  startTime: string | Date,
  now: Date = new Date(),
  cutoffHours: number = 2
): { allowed: boolean; reason?: string } {
  const startMs = toEpochMs(startTime);
  const cutoffMs = cutoffHours * 60 * 60 * 1000;
  const diff = startMs - now.getTime();
  if (diff <= 0) {
    return { allowed: false, reason: 'Booking has already started or passed.' };
  }
  if (diff < cutoffMs) {
    return {
      allowed: false,
      reason: `Customers must cancel at least ${cutoffHours} hours before the start time.`,
    };
  }
  return { allowed: true };
}

/**
 * Calculates booking pricing in MMK after verifying membership status and expiry date.
 * Expired or cancelled memberships yield 0% discount.
 */
export function calculateMembershipDiscount(
  hourlyPrice: number,
  durationHours: number,
  membership: MembershipEligibility | null,
  referenceDate: Date = new Date()
): { basePrice: number; discountPct: number; discountAmount: number; totalPrice: number } {
  const basePrice = Math.round(hourlyPrice * durationHours * 100) / 100;
  let discountPct = 0;

  if (membership && membership.status === 'active' && membership.discountPct > 0) {
    // Compare expiry_date end-of-day (YYYY-MM-DD 23:59:59) against referenceDate
    const expiryEndStr = membership.expiryDate.includes('T') || membership.expiryDate.includes(' ')
      ? membership.expiryDate
      : `${membership.expiryDate}T23:59:59`;
    const expiryMs = toEpochMs(expiryEndStr);
    if (expiryMs >= referenceDate.getTime()) {
      discountPct = Math.min(100, Math.max(0, membership.discountPct));
    }
  }

  const discountAmount = Math.round((basePrice * discountPct) / 100);
  const totalPrice = Math.max(0, basePrice - discountAmount);

  return {
    basePrice,
    discountPct,
    discountAmount,
    totalPrice,
  };
}

/**
 * Validates whether a new class or booking can be scheduled on a court without clashing
 * against existing active bookings or scheduled classes.
 */
export function hasScheduleClash(
  requestedStart: string | Date,
  requestedEnd: string | Date,
  existingBookings: TimeInterval[],
  existingClasses: TimeInterval[]
): boolean {
  for (const b of existingBookings) {
    if (intervalsOverlap(requestedStart, requestedEnd, b.start, b.end)) {
      return true;
    }
  }
  for (const c of existingClasses) {
    if (intervalsOverlap(requestedStart, requestedEnd, c.start, c.end)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a customer can enrol in a class based on current enrolment count and max places.
 */
export function canEnrolInClass(
  enrolledCount: number,
  maxPlaces: number,
  classStatus: 'scheduled' | 'cancelled' | 'completed'
): { allowed: boolean; reason?: string } {
  if (classStatus !== 'scheduled') {
    return { allowed: false, reason: 'This class is no longer open for enrolment.' };
  }
  if (enrolledCount >= maxPlaces) {
    return { allowed: false, reason: 'Class is full. Maximum places reached.' };
  }
  return { allowed: true };
}

/**
 * Formats a numeric amount in Myanmar Kyat with thousands separators (e.g. "12,000 MMK").
 */
export function formatMMK(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  return `${rounded.toLocaleString('en-US')} MMK`;
}

/**
 * Computes court utilisation percentage capped at 100%.
 */
export function computeUtilisationPct(bookedHours: number, totalAvailableHours: number): number {
  if (totalAvailableHours <= 0) return 0;
  const pct = (bookedHours / totalAvailableHours) * 100;
  return Math.min(100, Math.round(pct * 10) / 10);
}

/**
 * Generates hourly slot intervals between openTime ("06:00") and closeTime ("22:00") for a YYYY-MM-DD date.
 */
export function generateDailyHours(openTime: string, closeTime: string): number[] {
  const openHour = parseInt(openTime.split(':')[0], 10);
  const closeHour = parseInt(closeTime.split(':')[0], 10);
  if (Number.isNaN(openHour) || Number.isNaN(closeHour) || closeHour <= openHour) {
    return [];
  }
  const hours: number[] = [];
  for (let h = openHour; h < closeHour; h++) {
    hours.push(h);
  }
  return hours;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatHourRange(hour: number): string {
  return `${pad2(hour)}:00–${pad2(hour + 1)}:00`;
}

/**
 * Formats an integer hour (0-23) in 12-hour format, e.g. 6 -> "6:00 AM", 13 -> "1:00 PM".
 */
export function formatHour12(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const suffix = normalized >= 12 ? 'PM' : 'AM';
  const h12 = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${h12}:00 ${suffix}`;
}

/**
 * Formats a session range in 12-hour format, e.g. (10, 11) -> "10:00 AM – 11:00 AM".
 */
export function formatSessionRange12(startHour: number, endHour: number): string {
  return `${formatHour12(startHour)} – ${formatHour12(endHour)}`;
}

/**
 * Converts a "HH:MM" 24-hour clock string to 12-hour format, e.g. "10:00" -> "10:00 AM", "18:30" -> "6:30 PM".
 */
export function formatTime24To12(hhmm: string): string {
  const parts = hhmm.split(':');
  const h = parseInt(parts[0] ?? '0', 10);
  const m = parseInt(parts[1] ?? '0', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad2(m)} ${suffix}`;
}

/**
 * Formats two SQL datetime strings ("YYYY-MM-DD HH:MM:SS") into a readable date + 12h session range.
 */
export function formatDateTimeRange12(startSql: string, endSql: string): string {
  const datePart = startSql.slice(0, 10);
  const startClock = formatTime24To12(startSql.slice(11, 16));
  const endClock = formatTime24To12(endSql.slice(11, 16));
  return `${datePart} · ${startClock} – ${endClock}`;
}

export interface SessionSlotInput {
  hour: number;
  state: 'free' | 'booked' | 'mine' | 'maintenance' | 'closed' | 'class' | 'past';
  classTitle?: string;
}

/**
 * Checks whether a custom multi-hour session [startHour, endHour) is free across every hourly slot
 * between 6:00 AM (6) and 9:00 PM (21).
 */
export function isCustomSessionAvailable(
  slots: SessionSlotInput[],
  startHour: number,
  endHour: number,
  minHour: number = 6,
  maxEndHour: number = 21
): { available: boolean; hoursCount: number; conflictReason?: string } {
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour)) {
    return { available: false, hoursCount: 0, conflictReason: 'Invalid session hours.' };
  }
  if (startHour < minHour || endHour > maxEndHour) {
    return {
      available: false,
      hoursCount: 0,
      conflictReason: `Custom sessions must fall between ${formatHour12(minHour)} and ${formatHour12(maxEndHour)}.`,
    };
  }
  if (endHour <= startHour) {
    return {
      available: false,
      hoursCount: 0,
      conflictReason: 'End time must be at least 1 hour after start time.',
    };
  }

  for (let h = startHour; h < endHour; h++) {
    const slot = slots.find((s) => s.hour === h);
    if (!slot) {
      return {
        available: false,
        hoursCount: 0,
        conflictReason: `Session ${formatSessionRange12(h, h + 1)} is outside court hours.`,
      };
    }
    if (slot.state !== 'free') {
      const reasonWord =
        slot.state === 'class'
          ? `reserved for class${slot.classTitle ? ` (${slot.classTitle})` : ''}`
          : slot.state === 'maintenance'
            ? 'under maintenance'
            : slot.state === 'closed'
              ? 'closed by complex management'
              : slot.state === 'past'
                ? 'already in the past'
                : slot.state === 'mine'
                  ? 'already booked by you'
                  : 'already booked';
      return {
        available: false,
        hoursCount: 0,
        conflictReason: `Session ${formatSessionRange12(h, h + 1)} is ${reasonWord}.`,
      };
    }
  }

  return { available: true, hoursCount: endHour - startHour };
}
