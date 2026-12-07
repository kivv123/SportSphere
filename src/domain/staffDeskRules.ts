import type { Booking, EquipmentMaintenanceRecord, EquipmentRental } from '../types';

export type StaffCheckInMode = 'bookings' | 'watchlist';

export function getRentalLoanTypeLabel(
  rental: Pick<EquipmentRental, 'booking_id' | 'user_id'>
): 'Booking Loan' | 'Customer Account' | 'Walk-In' {
  if (rental.booking_id) return 'Booking Loan';
  if (rental.user_id) return 'Customer Account';
  return 'Walk-In';
}

export type EquipmentRequestScope = 'pending' | 'today' | 'cancelled' | 'all';

export type WatchlistFilter =
  | 'active'
  | 'Overdue'
  | 'Issued'
  | 'Partially Returned'
  | 'Returned'
  | 'Lost'
  | 'all';

export interface StaffSidebarCounts {
  activeBookings: number;
  bookingGearNotes: number;
  pendingRequests: number;
  todayRequests: number;
  upcomingRequests: number;
  cancelledRequests: number;
  issuedOut: number;
  partiallyReturned: number;
  overdue: number;
  activeWatchlist: number;
  openMaintenance: number;
}

export function getStaffSidebarCounts(
  bookings: Booking[],
  rentals: EquipmentRental[],
  maintenanceQueue: EquipmentMaintenanceRecord[],
  todayStr: string
): StaffSidebarCounts {
  const activeBookings = bookings.filter(
    (b) => b.status === 'confirmed' || b.status === 'pending'
  ).length;

  const bookingGearNotes = filterBookingsWithGearNotes(bookings, '').length;

  const pendingRentals = rentals.filter((r) => r.status === 'Requested');
  const todayRequests = pendingRentals.filter((r) => r.start_time.startsWith(todayStr)).length;
  const upcomingRequests = Math.max(0, pendingRentals.length - todayRequests);
  const cancelledRequests = rentals.filter((r) => r.status === 'Cancelled').length;

  const issuedOut = rentals.filter((r) => r.status === 'Issued').length;
  const partiallyReturned = rentals.filter((r) => r.status === 'Partially Returned').length;
  const overdue = rentals.filter((r) => r.status === 'Overdue').length;
  const activeWatchlist = issuedOut + partiallyReturned + overdue;
  const openMaintenance = maintenanceQueue.filter((m) => m.status !== 'resolved').length;

  return {
    activeBookings,
    bookingGearNotes,
    pendingRequests: pendingRentals.length,
    todayRequests,
    upcomingRequests,
    cancelledRequests,
    issuedOut,
    partiallyReturned,
    overdue,
    activeWatchlist,
    openMaintenance,
  };
}

export function filterBookingsWithGearNotes(bookings: Booking[], query: string): Booking[] {
  const q = query.trim().toLowerCase();
  return bookings
    .filter((b) => {
      if (b.status !== 'confirmed' && b.status !== 'pending') return false;
      if (!String(b.notes ?? '').trim()) return false;
      if (!q) return true;
      const hay = [
        `#b${b.id}`,
        b.customer_name ?? '',
        b.walkin_name ?? '',
        b.customer_phone ?? '',
        b.walkin_phone ?? '',
        b.court_name ?? '',
        b.notes ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function matchesRentalQuery(r: EquipmentRental, query: string): boolean {
  const rq = query.trim().toLowerCase();
  if (!rq) return true;
  const hay = [
    `#r${r.id}`,
    r.booking_id ? `#b${r.booking_id}` : '',
    r.customer_name,
    r.customer_phone,
    r.customer_email ?? '',
    r.booking_court_name ?? '',
    ...r.items.map((it) => it.equipment_name ?? ''),
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(rq);
}

export function filterEquipmentRequests(
  rentals: EquipmentRental[],
  options: {
    scope: EquipmentRequestScope;
    query: string;
    todayStr: string;
  }
): EquipmentRental[] {
  return rentals
    .filter((r) => {
      if (options.scope === 'pending') {
        if (r.status !== 'Requested') return false;
      } else if (options.scope === 'today') {
        if (r.status !== 'Requested' || !r.start_time.startsWith(options.todayStr)) return false;
      } else if (options.scope === 'cancelled') {
        if (r.status !== 'Cancelled') return false;
      } else if (r.status !== 'Requested' && r.status !== 'Cancelled' && !r.booking_id) {
        return false;
      }
      return matchesRentalQuery(r, options.query);
    })
    .sort((a, b) => {
      const aPending = a.status === 'Requested' ? 0 : 1;
      const bPending = b.status === 'Requested' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return a.start_time.localeCompare(b.start_time);
    });
}

export function filterActiveWatchlist(
  rentals: EquipmentRental[],
  options: {
    filter: WatchlistFilter;
    onlyBookingLinked: boolean;
    query: string;
  }
): EquipmentRental[] {
  return rentals
    .filter((r) => {
      if (options.filter === 'active') {
        if (!['Issued', 'Partially Returned', 'Overdue'].includes(r.status)) return false;
      } else if (options.filter === 'all') {
        if (r.status === 'Requested' || r.status === 'Cancelled') return false;
      } else if (r.status !== options.filter) {
        return false;
      }
      if (options.onlyBookingLinked && !r.booking_id) return false;
      return matchesRentalQuery(r, options.query);
    })
    .sort((a, b) => {
      const rank = (status: string) =>
        status === 'Overdue'
          ? 0
          : status === 'Partially Returned'
            ? 1
            : status === 'Issued'
              ? 2
              : 3;
      const diff = rank(a.status) - rank(b.status);
      if (diff !== 0) return diff;
      return a.end_time.localeCompare(b.end_time);
    });
}

export interface CheckInSummaryMetrics {
  arrivingNextHour: number;
  inProgressNow: number;
  unpaidActive: number;
  noShowsToday: number;
  totalToday: number;
}

export type BookingTimelineGroupKey =
  | 'PLAYING NOW'
  | 'NEXT HOUR'
  | 'LATER TODAY'
  | 'EARLIER TODAY'
  | 'UPCOMING'
  | 'PAST HISTORY';

export interface BookingTimelineGroup {
  key: BookingTimelineGroupKey;
  bookings: Booking[];
}

export function getSportAbbrev(sport?: string): string {
  switch ((sport ?? '').toLowerCase()) {
    case 'futsal':
      return 'FS';
    case 'badminton':
      return 'BD';
    case 'basketball':
      return 'BK';
    case 'tennis':
      return 'TN';
    case 'padel':
      return 'PD';
    default:
      return 'SP';
  }
}

export function formatOverdueLag(endTimeSql: string, nowMs: number = Date.now()): string {
  const endMs = Date.parse(endTimeSql.replace(' ', 'T'));
  if (Number.isNaN(endMs) || endMs >= nowMs) return 'Due soon';
  const diffMins = Math.max(1, Math.round((nowMs - endMs) / 60000));
  if (diffMins < 60) return `${diffMins} min late`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} hr late`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d late`;
}

export function getCheckInSummaryMetrics(
  bookings: Booking[],
  todayStr: string,
  nowMs: number = Date.now()
): CheckInSummaryMetrics {
  const nextHourMs = nowMs + 60 * 60 * 1000;
  let arrivingNextHour = 0;
  let inProgressNow = 0;
  let unpaidActive = 0;
  let noShowsToday = 0;
  let totalToday = 0;

  for (const b of bookings) {
    const isToday = b.start_time.startsWith(todayStr);
    if (isToday && b.status !== 'cancelled') {
      totalToday += 1;
    }
    if (isToday && b.status === 'no_show') {
      noShowsToday += 1;
    }
    if (b.status === 'confirmed' || b.status === 'pending') {
      const startMs = Date.parse(b.start_time.replace(' ', 'T'));
      const endMs = Date.parse(b.end_time.replace(' ', 'T'));
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
        if (startMs <= nowMs && endMs > nowMs) {
          inProgressNow += 1;
        } else if (startMs > nowMs && startMs <= nextHourMs) {
          arrivingNextHour += 1;
        }
      }
      if (isToday && b.payment_status === 'unpaid') {
        unpaidActive += 1;
      }
    }
  }

  return {
    arrivingNextHour,
    inProgressNow,
    unpaidActive,
    noShowsToday,
    totalToday,
  };
}

export function groupBookingsTimeline(
  bookings: Booking[],
  options: {
    statusFilter: string;
    dateScope: 'today' | 'upcoming' | 'all';
    query: string;
    todayStr: string;
    nowMs?: number;
  }
): BookingTimelineGroup[] {
  const nowMs = options.nowMs ?? Date.now();
  const nextHourMs = nowMs + 60 * 60 * 1000;
  const q = options.query.trim().toLowerCase();

  const filtered = bookings.filter((b) => {
    if (options.statusFilter !== 'all' && b.status !== options.statusFilter) {
      return false;
    }
    if (q) {
      const hay = [
        `#${b.id}`,
        `#b${b.id}`,
        b.customer_name ?? '',
        b.walkin_name ?? '',
        b.customer_phone ?? '',
        b.court_name ?? '',
        b.sport_type ?? '',
        b.notes ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    }

    const bDate = b.start_time.slice(0, 10);
    if (options.dateScope === 'today') {
      return bDate === options.todayStr;
    }
    if (options.dateScope === 'upcoming') {
      return bDate >= options.todayStr;
    }
    return true;
  });

  const buckets: Record<BookingTimelineGroupKey, Booking[]> = {
    'PLAYING NOW': [],
    'NEXT HOUR': [],
    'LATER TODAY': [],
    'EARLIER TODAY': [],
    UPCOMING: [],
    'PAST HISTORY': [],
  };

  for (const b of filtered) {
    const bDate = b.start_time.slice(0, 10);
    const startMs = Date.parse(b.start_time.replace(' ', 'T'));
    const endMs = Date.parse(b.end_time.replace(' ', 'T'));
    const active = b.status === 'confirmed' || b.status === 'pending';

    if (bDate === options.todayStr) {
      if (active && !Number.isNaN(startMs) && !Number.isNaN(endMs) && startMs <= nowMs && endMs > nowMs) {
        buckets['PLAYING NOW'].push(b);
      } else if (active && !Number.isNaN(startMs) && startMs > nowMs && startMs <= nextHourMs) {
        buckets['NEXT HOUR'].push(b);
      } else if (!Number.isNaN(startMs) && startMs > nowMs) {
        buckets['LATER TODAY'].push(b);
      } else {
        buckets['EARLIER TODAY'].push(b);
      }
    } else if (bDate > options.todayStr) {
      buckets.UPCOMING.push(b);
    } else {
      buckets['PAST HISTORY'].push(b);
    }
  }

  buckets['PLAYING NOW'].sort((a, b) => a.start_time.localeCompare(b.start_time));
  buckets['NEXT HOUR'].sort((a, b) => a.start_time.localeCompare(b.start_time));
  buckets['LATER TODAY'].sort((a, b) => a.start_time.localeCompare(b.start_time));
  buckets['EARLIER TODAY'].sort((a, b) => b.start_time.localeCompare(a.start_time));
  buckets.UPCOMING.sort((a, b) => a.start_time.localeCompare(b.start_time));
  buckets['PAST HISTORY'].sort((a, b) => b.start_time.localeCompare(a.start_time));

  const order: BookingTimelineGroupKey[] = [
    'PLAYING NOW',
    'NEXT HOUR',
    'LATER TODAY',
    'EARLIER TODAY',
    'UPCOMING',
    'PAST HISTORY',
  ];

  return order
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, bookings: buckets[key] }));
}

export interface CalendarDayColumn {
  iso: string;
  weekday: string;
  shortDate: string;
  isToday: boolean;
  isPast: boolean;
  offsetFromToday: number;
}

export function buildFiveDayWindow(
  startOffset: number,
  baseDate: Date = new Date()
): CalendarDayColumn[] {
  const baseMidnight = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate()
  );
  return Array.from({ length: 5 }, (_, idx) => {
    const offsetFromToday = startOffset + idx;
    const d = new Date(baseMidnight);
    d.setDate(d.getDate() + offsetFromToday);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    const weekday = d.toLocaleDateString('en-US', { weekday: 'long' });
    const shortDate = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return {
      iso,
      weekday,
      shortDate,
      isToday: offsetFromToday === 0,
      isPast: offsetFromToday < 0,
      offsetFromToday,
    };
  });
}

export function formatCalendarRangeLabel(days: CalendarDayColumn[]): string {
  if (days.length === 0) return '';
  const first = days[0];
  const last = days[days.length - 1];
  const firstYear = first.iso.slice(0, 4);
  const lastYear = last.iso.slice(0, 4);
  if (firstYear !== lastYear) {
    return `${first.shortDate}, ${firstYear} – ${last.shortDate}, ${lastYear}`;
  }
  return `${first.shortDate} – ${last.shortDate}, ${lastYear}`;
}

