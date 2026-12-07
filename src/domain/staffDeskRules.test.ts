import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFiveDayWindow,
  filterActiveWatchlist,
  filterBookingsWithGearNotes,
  filterEquipmentRequests,
  formatCalendarRangeLabel,
  formatOverdueLag,
  getCheckInSummaryMetrics,
  getRentalLoanTypeLabel,
  getSportAbbrev,
  getStaffSidebarCounts,
  groupBookingsTimeline,
} from './staffDeskRules';
import type { Booking, EquipmentMaintenanceRecord, EquipmentRental } from '../types';

function makeRental(overrides: Partial<EquipmentRental> = {}): EquipmentRental {
  return {
    id: 1,
    booking_id: null,
    user_id: null,
    customer_name: 'Aung Kyaw',
    customer_phone: '+95 9 111',
    issued_by: 2,
    start_time: '2026-11-21 10:00:00',
    end_time: '2026-11-21 12:00:00',
    hours: 2,
    total_price: 5000,
    status: 'Issued',
    payment_status: 'paid',
    issued_at: null,
    returned_at: null,
    notes: '',
    created_at: '2026-11-21 09:50:00',
    items: [
      {
        id: 1,
        rental_id: 1,
        equipment_id: 1,
        equipment_name: 'Yonex Astrox Racket',
        equipment_sport_type: 'badminton',
        qty: 2,
        returned_qty: 0,
        damaged_qty: 0,
        missing_qty: 0,
        unit_price: 2500,
        hours: 2,
        subtotal: 5000,
        return_condition: 'good',
        condition_notes: '',
      },
    ],
    ...overrides,
  };
}

test('getStaffSidebarCounts computes separate prep notes, request, watchlist, overdue, and booking counts', () => {
  const bookings = [
    { id: 1, status: 'confirmed', notes: 'I need 2 rackets', start_time: '2026-11-21 14:00:00', customer_name: 'Min Khant' },
    { id: 2, status: 'pending', notes: '', start_time: '2026-11-21 16:00:00', customer_name: 'Su Myat' },
    { id: 3, status: 'completed', notes: 'Old note', start_time: '2026-11-20 10:00:00', customer_name: 'Old' },
  ] as Booking[];

  const rentals: EquipmentRental[] = [
    makeRental({ id: 1, status: 'Requested', booking_id: 1, start_time: '2026-11-21 14:00:00' }),
    makeRental({ id: 2, status: 'Requested', booking_id: 2, start_time: '2026-11-22 10:00:00' }),
    makeRental({ id: 3, status: 'Issued' }),
    makeRental({ id: 4, status: 'Partially Returned' }),
    makeRental({ id: 5, status: 'Overdue' }),
    makeRental({ id: 6, status: 'Returned' }),
    makeRental({ id: 7, status: 'Cancelled' }),
  ];

  const maint = [
    { id: 1, status: 'open' },
    { id: 2, status: 'resolved' },
  ] as EquipmentMaintenanceRecord[];

  const counts = getStaffSidebarCounts(bookings, rentals, maint, '2026-11-21');
  assert.equal(counts.activeBookings, 2);
  assert.equal(counts.bookingGearNotes, 1);
  assert.equal(counts.pendingRequests, 2);
  assert.equal(counts.todayRequests, 1);
  assert.equal(counts.upcomingRequests, 1);
  assert.equal(counts.cancelledRequests, 1);
  assert.equal(counts.issuedOut, 1);
  assert.equal(counts.partiallyReturned, 1);
  assert.equal(counts.overdue, 1);
  assert.equal(counts.activeWatchlist, 3);
  assert.equal(counts.openMaintenance, 1);

  assert.deepEqual(
    filterBookingsWithGearNotes(bookings, 'racket').map((b) => b.id),
    [1]
  );
});

test('filterEquipmentRequests supports pending, today, cancelled, and search filters', () => {
  const rentals: EquipmentRental[] = [
    makeRental({ id: 10, status: 'Requested', booking_id: 50, customer_name: 'Su Myat', start_time: '2026-11-21 15:00:00' }),
    makeRental({ id: 11, status: 'Requested', booking_id: 51, customer_name: 'Htet Naing', start_time: '2026-11-23 09:00:00' }),
    makeRental({ id: 12, status: 'Cancelled', booking_id: 52, customer_name: 'Kyaw Zin', start_time: '2026-11-21 11:00:00' }),
    makeRental({ id: 13, status: 'Issued', booking_id: null, customer_name: 'Walk In' }),
  ];

  assert.deepEqual(
    filterEquipmentRequests(rentals, { scope: 'pending', query: '', todayStr: '2026-11-21' }).map((r) => r.id),
    [10, 11]
  );
  assert.deepEqual(
    filterEquipmentRequests(rentals, { scope: 'today', query: '', todayStr: '2026-11-21' }).map((r) => r.id),
    [10]
  );
  assert.deepEqual(
    filterEquipmentRequests(rentals, { scope: 'cancelled', query: '', todayStr: '2026-11-21' }).map((r) => r.id),
    [12]
  );
  assert.deepEqual(
    filterEquipmentRequests(rentals, { scope: 'pending', query: '#b51', todayStr: '2026-11-21' }).map((r) => r.id),
    [11]
  );
});

test('filterActiveWatchlist sorts Overdue first and filters booking-linked & returned history', () => {
  const rentals: EquipmentRental[] = [
    makeRental({ id: 20, status: 'Issued', booking_id: null, end_time: '2026-11-21 18:00:00' }),
    makeRental({ id: 21, status: 'Overdue', booking_id: 88, end_time: '2026-11-20 20:00:00' }),
    makeRental({ id: 22, status: 'Partially Returned', booking_id: 89, end_time: '2026-11-21 16:00:00' }),
    makeRental({ id: 23, status: 'Requested', booking_id: 90 }),
    makeRental({ id: 24, status: 'Returned', booking_id: 91 }),
  ];

  assert.deepEqual(
    filterActiveWatchlist(rentals, { filter: 'active', onlyBookingLinked: false, query: '' }).map((r) => r.id),
    [21, 22, 20]
  );
  assert.deepEqual(
    filterActiveWatchlist(rentals, { filter: 'active', onlyBookingLinked: true, query: '' }).map((r) => r.id),
    [21, 22]
  );
  assert.deepEqual(
    filterActiveWatchlist(rentals, { filter: 'Overdue', onlyBookingLinked: false, query: '' }).map((r) => r.id),
    [21]
  );
  assert.deepEqual(
    filterActiveWatchlist(rentals, { filter: 'Returned', onlyBookingLinked: false, query: '' }).map((r) => r.id),
    [24]
  );
});

test('getCheckInSummaryMetrics and groupBookingsTimeline bucket bookings by PLAYING NOW, NEXT HOUR, LATER TODAY, and UPCOMING', () => {
  const nowMs = Date.parse('2026-11-21T18:30:00');
  const bookings = [
    {
      id: 168,
      status: 'confirmed',
      payment_status: 'paid',
      start_time: '2026-11-21 18:00:00',
      end_time: '2026-11-21 19:00:00',
      customer_name: 'Hein Min Latt',
      court_name: 'Futsal Pitch 1 (Indoor)',
    },
    {
      id: 169,
      status: 'pending',
      payment_status: 'unpaid',
      start_time: '2026-11-21 19:00:00',
      end_time: '2026-11-21 20:00:00',
      customer_name: 'Su Su Hlaing',
      court_name: 'Badminton Court 2',
    },
    {
      id: 170,
      status: 'confirmed',
      payment_status: 'unpaid',
      start_time: '2026-11-21 20:00:00',
      end_time: '2026-11-21 21:00:00',
      customer_name: 'Ko Min Thu',
      court_name: 'Tennis Court 1',
    },
    {
      id: 171,
      status: 'no_show',
      payment_status: 'unpaid',
      start_time: '2026-11-21 09:00:00',
      end_time: '2026-11-21 10:00:00',
      customer_name: 'No Show Player',
      court_name: 'Tennis Court 2',
    },
    {
      id: 172,
      status: 'confirmed',
      payment_status: 'paid',
      start_time: '2026-11-22 10:00:00',
      end_time: '2026-11-22 11:00:00',
      customer_name: 'Tomorrow Player',
      court_name: 'Badminton Court A',
    },
  ] as Booking[];

  const metrics = getCheckInSummaryMetrics(bookings, '2026-11-21', nowMs);
  assert.equal(metrics.inProgressNow, 1);
  assert.equal(metrics.arrivingNextHour, 1);
  assert.equal(metrics.unpaidActive, 2);
  assert.equal(metrics.noShowsToday, 1);
  assert.equal(metrics.totalToday, 4);

  const todayGroups = groupBookingsTimeline(bookings, {
    statusFilter: 'all',
    dateScope: 'today',
    query: '',
    todayStr: '2026-11-21',
    nowMs,
  });
  assert.deepEqual(
    todayGroups.map((g) => [g.key, g.bookings.map((b) => b.id)]),
    [
      ['PLAYING NOW', [168]],
      ['NEXT HOUR', [169]],
      ['LATER TODAY', [170]],
      ['EARLIER TODAY', [171]],
    ]
  );

  // Searching finds tomorrow booking even when dateScope is today
  const searchGroups = groupBookingsTimeline(bookings, {
    statusFilter: 'all',
    dateScope: 'today',
    query: 'Tomorrow',
    todayStr: '2026-11-21',
    nowMs,
  });
  assert.deepEqual(
    searchGroups.map((g) => [g.key, g.bookings.map((b) => b.id)]),
    [['UPCOMING', [172]]]
  );

  assert.equal(getSportAbbrev('futsal'), 'FS');
  assert.equal(getSportAbbrev('badminton'), 'BD');
  assert.equal(getSportAbbrev('basketball'), 'BK');
  assert.equal(getSportAbbrev('tennis'), 'TN');
  assert.equal(getSportAbbrev('padel'), 'PD');
  assert.equal(formatOverdueLag('2026-11-21 18:10:00', nowMs), '20 min late');

  assert.equal(
    getRentalLoanTypeLabel({ booking_id: 146, user_id: 4 }),
    'Booking Loan'
  );
  assert.equal(
    getRentalLoanTypeLabel({ booking_id: null, user_id: 4 }),
    'Customer Account'
  );
  assert.equal(
    getRentalLoanTypeLabel({ booking_id: null, user_id: null }),
    'Walk-In'
  );
});

test('buildFiveDayWindow and formatCalendarRangeLabel support past 5 days, today, and future 5 days', () => {
  const base = new Date(2026, 10, 23, 10, 30, 0); // 2026-11-23

  const current = buildFiveDayWindow(0, base);
  assert.deepEqual(
    current.map((d) => d.iso),
    ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']
  );
  assert.equal(current[0].isToday, true);
  assert.equal(current[0].isPast, false);
  assert.equal(formatCalendarRangeLabel(current), 'Nov 23 – Nov 27, 2026');

  const pastFive = buildFiveDayWindow(-5, base);
  assert.deepEqual(
    pastFive.map((d) => d.iso),
    ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']
  );
  assert.equal(pastFive.every((d) => d.isPast && !d.isToday), true);
  assert.equal(formatCalendarRangeLabel(pastFive), 'Nov 18 – Nov 22, 2026');

  const futureFive = buildFiveDayWindow(5, base);
  assert.deepEqual(
    futureFive.map((d) => d.iso),
    ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']
  );
  assert.equal(futureFive.every((d) => !d.isPast && !d.isToday), true);
  assert.equal(formatCalendarRangeLabel(futureFive), 'Nov 28 – Dec 2, 2026');
});

