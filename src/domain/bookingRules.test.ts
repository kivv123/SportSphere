import test from 'node:test';
import assert from 'node:assert/strict';
import {
  intervalsOverlap,
  isBookingInPast,
  canCustomerCancelBooking,
  calculateMembershipDiscount,
  hasScheduleClash,
  canEnrolInClass,
  formatMMK,
  computeUtilisationPct,
  generateDailyHours,
  formatHour12,
  formatSessionRange12,
  formatDateTimeRange12,
  isCustomSessionAvailable,
} from './bookingRules';

test('clash detection blocks overlapping intervals on the same court', () => {
  assert.equal(
    intervalsOverlap('2026-11-20 18:00:00', '2026-11-20 19:00:00', '2026-11-20 18:00:00', '2026-11-20 19:00:00'),
    true
  );
  assert.equal(
    intervalsOverlap('2026-11-20 18:00:00', '2026-11-20 20:00:00', '2026-11-20 19:00:00', '2026-11-20 21:00:00'),
    true
  );
  assert.equal(
    intervalsOverlap('2026-11-20 18:30:00', '2026-11-20 19:30:00', '2026-11-20 18:00:00', '2026-11-20 20:00:00'),
    true
  );
});

test('back-to-back bookings (end equals next start) are allowed', () => {
  assert.equal(
    intervalsOverlap('2026-11-20 17:00:00', '2026-11-20 18:00:00', '2026-11-20 18:00:00', '2026-11-20 19:00:00'),
    false
  );
  assert.equal(
    intervalsOverlap('2026-11-20 19:00:00', '2026-11-20 20:00:00', '2026-11-20 18:00:00', '2026-11-20 19:00:00'),
    false
  );
});

test('past booking check blocks timestamps at or before current time', () => {
  const now = new Date('2026-11-20T10:00:00');
  assert.equal(isBookingInPast('2026-11-20 09:00:00', now), true);
  assert.equal(isBookingInPast('2026-11-20 10:00:00', now), true);
  assert.equal(isBookingInPast('2026-11-20 11:00:00', now), false);
});

test('customer cancellation enforces 2-hour cut-off before start', () => {
  const now = new Date('2026-11-20T16:30:00');
  // 1.5 hours away -> blocked
  const tooLate = canCustomerCancelBooking('2026-11-20 18:00:00', now, 2);
  assert.equal(tooLate.allowed, false);
  // Exactly 2 hours away -> allowed
  const exact = canCustomerCancelBooking('2026-11-20 18:30:00', now, 2);
  assert.equal(exact.allowed, true);
  // 4 hours away -> allowed
  const early = canCustomerCancelBooking('2026-11-20 20:30:00', now, 2);
  assert.equal(early.allowed, true);
});

test('membership discount math applies active plan and rejects expired memberships', () => {
  const refDate = new Date('2026-11-20T12:00:00');

  // Active 15% discount on 12,000 MMK * 2 hrs = 24,000 MMK -> 3,600 off -> 20,400 MMK
  const activeRes = calculateMembershipDiscount(
    12000,
    2,
    { status: 'active', expiryDate: '2026-12-10', discountPct: 15 },
    refDate
  );
  assert.equal(activeRes.basePrice, 24000);
  assert.equal(activeRes.discountPct, 15);
  assert.equal(activeRes.discountAmount, 3600);
  assert.equal(activeRes.totalPrice, 20400);

  // Expired membership -> 0% discount
  const expiredRes = calculateMembershipDiscount(
    12000,
    2,
    { status: 'active', expiryDate: '2026-11-19', discountPct: 20 },
    refDate
  );
  assert.equal(expiredRes.discountPct, 0);
  assert.equal(expiredRes.totalPrice, 24000);

  // Non-member -> 0% discount
  const guestRes = calculateMembershipDiscount(45000, 1, null, refDate);
  assert.equal(guestRes.discountPct, 0);
  assert.equal(guestRes.totalPrice, 45000);
});

test('class and booking clash check detects conflict across both bookings and classes', () => {
  const bookings = [{ start: '2026-11-20 18:00:00', end: '2026-11-20 19:00:00' }];
  const classes = [{ start: '2026-11-20 19:00:00', end: '2026-11-20 20:30:00' }];

  // Clashes with class
  assert.equal(hasScheduleClash('2026-11-20 20:00:00', '2026-11-20 21:00:00', bookings, classes), true);
  // Fits cleanly after class
  assert.equal(hasScheduleClash('2026-11-20 20:30:00', '2026-11-20 21:30:00', bookings, classes), false);
});

test('class enrolment blocks when class is full or cancelled', () => {
  assert.equal(canEnrolInClass(11, 12, 'scheduled').allowed, true);
  assert.equal(canEnrolInClass(12, 12, 'scheduled').allowed, false);
  assert.equal(canEnrolInClass(5, 12, 'cancelled').allowed, false);
});

test('MMK formatting and utilisation helpers', () => {
  assert.equal(formatMMK(45000), '45,000 MMK');
  assert.equal(formatMMK(1250000), '1,250,000 MMK');
  assert.equal(computeUtilisationPct(40, 160), 25);
  assert.deepEqual(generateDailyHours('06:00', '10:00'), [6, 7, 8, 9]);
});

test('12-hour session formatting and custom multi-hour session availability checks', () => {
  assert.equal(formatHour12(6), '6:00 AM');
  assert.equal(formatHour12(10), '10:00 AM');
  assert.equal(formatHour12(12), '12:00 PM');
  assert.equal(formatHour12(21), '9:00 PM');
  assert.equal(formatSessionRange12(10, 11), '10:00 AM – 11:00 AM');
  assert.equal(
    formatDateTimeRange12('2026-11-20 10:00:00', '2026-11-20 13:00:00'),
    '2026-11-20 · 10:00 AM – 1:00 PM'
  );

  const slots = [
    { hour: 6, state: 'free' as const },
    { hour: 7, state: 'free' as const },
    { hour: 8, state: 'booked' as const },
    { hour: 9, state: 'free' as const },
    { hour: 10, state: 'free' as const },
    { hour: 11, state: 'free' as const },
    { hour: 12, state: 'class' as const, classTitle: 'Youth Clinic' },
  ];

  // Contiguous free range 6 AM – 8 AM (2 hours) -> allowed
  const ok = isCustomSessionAvailable(slots, 6, 8);
  assert.equal(ok.available, true);
  assert.equal(ok.hoursCount, 2);

  // Crossing booked hour 8 AM in 7 AM – 10 AM -> blocked with clear reason
  const blocked = isCustomSessionAvailable(slots, 7, 10);
  assert.equal(blocked.available, false);
  assert.match(blocked.conflictReason ?? '', /8:00 AM – 9:00 AM/);

  // Outside 6 AM – 9 PM window -> blocked
  const outOfWindow = isCustomSessionAvailable(slots, 9, 22);
  assert.equal(outOfWindow.available, false);

  // Closed court slots -> blocked with clear closed reason
  const closedSlots = [
    { hour: 10, state: 'closed' as const },
    { hour: 11, state: 'closed' as const },
  ];
  const closedRes = isCustomSessionAvailable(closedSlots, 10, 11);
  assert.equal(closedRes.available, false);
  assert.match(closedRes.conflictReason ?? '', /closed/i);
});
