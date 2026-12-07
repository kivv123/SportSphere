import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCombinedBookingCost,
  calculateLoanFee,
  calculateWindowAvailability,
  computeDurationHoursBetween,
  computeStockCountAdjustment,
  computeStockWriteOff,
  computeUsableStock,
  determinePostReturnStatus,
  extractBookingLoanWindow,
  validateLoanAgainstRules,
  validateReturnQuantities,
} from './equipmentRules';

test('overlapping rental period enforces stock limit (5 owned, 3 reserved -> max 2 remaining)', () => {
  const eq = {
    total_qty: 5,
    damaged_qty: 0,
    maintenance_qty: 0,
    missing_qty: 0,
    is_active: 1,
  };
  const existing = [
    {
      status: 'Requested' as const,
      start_time: '2026-11-21 18:00:00',
      end_time: '2026-11-21 20:00:00',
      qty: 3,
      returned_qty: 0,
      damaged_qty: 0,
      missing_qty: 0,
    },
  ];

  // Overlapping window 19:00-21:00 -> only 2 left
  const overlap = calculateWindowAvailability(
    eq,
    existing,
    '2026-11-21 19:00:00',
    '2026-11-21 21:00:00'
  );
  assert.equal(overlap.usableStock, 5);
  assert.equal(overlap.committedQty, 3);
  assert.equal(overlap.availableQty, 2);

  // Back-to-back window 16:00-18:00 -> all 5 free
  const b2b = calculateWindowAvailability(
    eq,
    existing,
    '2026-11-21 16:00:00',
    '2026-11-21 18:00:00'
  );
  assert.equal(b2b.availableQty, 5);
});

test('damaged, maintenance, missing, and inactive equipment are excluded from availability', () => {
  const usable = computeUsableStock({
    total_qty: 10,
    damaged_qty: 2,
    maintenance_qty: 1,
    missing_qty: 1,
    is_active: 1,
  });
  assert.equal(usable, 6);

  const inactiveUsable = computeUsableStock({
    total_qty: 10,
    damaged_qty: 0,
    maintenance_qty: 0,
    missing_qty: 0,
    is_active: 0,
  });
  assert.equal(inactiveUsable, 0);
});

test('overdue and partially returned allocations accurately reduce stock without double-counting', () => {
  // 8 total, 1 damaged permanently -> 7 usable
  const eq = {
    total_qty: 8,
    damaged_qty: 1,
    maintenance_qty: 0,
    missing_qty: 0,
    is_active: 1,
  };
  const existing = [
    // Overdue rental of 3 where 1 was already returned good and 1 was marked damaged -> 1 still outstanding
    {
      status: 'Overdue' as const,
      start_time: '2026-11-19 10:00:00',
      end_time: '2026-11-19 12:00:00',
      qty: 3,
      returned_qty: 1,
      damaged_qty: 1,
      missing_qty: 0,
    },
    // Cancelled rental should be ignored
    {
      status: 'Cancelled' as const,
      start_time: '2026-11-22 10:00:00',
      end_time: '2026-11-22 12:00:00',
      qty: 4,
      returned_qty: 0,
      damaged_qty: 0,
      missing_qty: 0,
    },
    // Lost rental should be ignored in allocations (missing_qty already reduces usable stock)
    {
      status: 'Lost' as const,
      start_time: '2026-11-22 10:00:00',
      end_time: '2026-11-22 12:00:00',
      qty: 2,
      returned_qty: 0,
      damaged_qty: 0,
      missing_qty: 2,
    },
  ];

  const avail = calculateWindowAvailability(
    eq,
    existing,
    '2026-11-22 10:00:00',
    '2026-11-22 12:00:00'
  );
  assert.equal(avail.usableStock, 7);
  assert.equal(avail.committedQty, 1);
  assert.equal(avail.availableQty, 6);
});

test('return validation and status transitions handle partial and full returns', () => {
  const bad = validateReturnQuantities(
    { qty: 3, returned_qty: 1, damaged_qty: 0, missing_qty: 0 },
    { returnQty: 3, damagedQty: 0, missingQty: 0 }
  );
  assert.equal(bad.valid, false);

  const partial = validateReturnQuantities(
    { qty: 3, returned_qty: 0, damaged_qty: 0, missing_qty: 0 },
    { returnQty: 2, damagedQty: 0, missingQty: 0 }
  );
  assert.equal(partial.valid, true);
  assert.equal(partial.remainingAfter, 1);

  assert.equal(
    determinePostReturnStatus([
      { qty: 3, returned_qty: 2, damaged_qty: 0, missing_qty: 0 },
    ]),
    'Partially Returned'
  );
  assert.equal(
    determinePostReturnStatus([
      { qty: 3, returned_qty: 2, damaged_qty: 1, missing_qty: 0 },
    ]),
    'Returned'
  );
  assert.equal(
    determinePostReturnStatus([
      { qty: 2, returned_qty: 0, damaged_qty: 0, missing_qty: 2 },
    ]),
    'Lost'
  );
});

test('combined facility and optional equipment rental pricing supports zero or multiple items', () => {
  const courtOnly = calculateCombinedBookingCost(24000, 2, []);
  assert.equal(courtOnly.facilityTotal, 24000);
  assert.equal(courtOnly.equipmentTotal, 0);
  assert.equal(courtOnly.grandTotal, 24000);

  const withGear = calculateCombinedBookingCost(18000, 2, [
    { hourly_price: 3000, qty: 2 }, // 12,000
    { hourly_price: 4000, qty: 1 }, // 8,000
  ]);
  assert.equal(withGear.facilityTotal, 18000);
  assert.equal(withGear.equipmentTotal, 20000);
  assert.equal(withGear.grandTotal, 38000);
});

test('calculateLoanFee handles free, per_item, and per_hour Admin fee rules', () => {
  assert.deepEqual(
    calculateLoanFee({ fee_mode: 'free', fee_amount: 2000 }, 3000, 2, 3),
    { unitPrice: 0, subtotal: 0 }
  );
  assert.deepEqual(
    calculateLoanFee({ fee_mode: 'per_item', fee_amount: 1500 }, 3000, 2, 3),
    { unitPrice: 1500, subtotal: 3000 }
  );
  assert.deepEqual(
    calculateLoanFee({ fee_mode: 'per_hour', fee_amount: 1500 }, 3000, 2, 3),
    { unitPrice: 3000, subtotal: 18000 }
  );
});

test('validateLoanAgainstRules enforces max loan hours and max items per customer', () => {
  const rules = {
    fee_mode: 'per_item' as const,
    fee_amount: 1000,
    max_loan_hours: 4,
    max_items_per_customer: 5,
  };

  assert.equal(
    validateLoanAgainstRules({
      requestedHours: 5,
      customerActiveUnits: 0,
      requestedQty: 2,
      rules,
    }).valid,
    false
  );

  assert.equal(
    validateLoanAgainstRules({
      requestedHours: 2,
      customerActiveUnits: 4,
      requestedQty: 2,
      rules,
    }).valid,
    false
  );

  assert.equal(
    validateLoanAgainstRules({
      requestedHours: 4,
      customerActiveUnits: 3,
      requestedQty: 2,
      rules,
    }).valid,
    true
  );
});

test('computeStockCountAdjustment and computeStockWriteOff protect locked units and write off lost/broken stock', () => {
  const badCount = computeStockCountAdjustment(
    { total_qty: 10, damaged_qty: 1, maintenance_qty: 1, missing_qty: 1, issued_outstanding_qty: 2 },
    4
  );
  assert.equal(badCount.valid, false);

  const okCount = computeStockCountAdjustment(
    { total_qty: 10, damaged_qty: 1, maintenance_qty: 1, missing_qty: 1, issued_outstanding_qty: 2 },
    12
  );
  assert.equal(okCount.valid, true);
  assert.equal(okCount.nextTotalQty, 12);
  assert.equal(okCount.nextAvailableQty, 7);

  const writeOff = computeStockWriteOff(
    { total_qty: 12, damaged_qty: 2, missing_qty: 1 },
    { damagedWriteOff: 1, missingWriteOff: 1 }
  );
  assert.equal(writeOff.valid, true);
  assert.equal(writeOff.nextTotalQty, 10);
  assert.equal(writeOff.nextDamagedQty, 1);
  assert.equal(writeOff.nextMissingQty, 0);
});

test('extractBookingLoanWindow and computeDurationHoursBetween match exact booking slot (5 PM - 6 PM -> 1h)', () => {
  const win1h = extractBookingLoanWindow('2026-11-25 17:00:00', '2026-11-25 18:00:00');
  assert.deepEqual(win1h, {
    startDate: '2026-11-25',
    startTime: '17:00',
    dueDate: '2026-11-25',
    dueTime: '18:00',
    hours: 1,
  });

  const fee1h = calculateLoanFee({ fee_mode: 'per_hour', fee_amount: 0 }, 3000, 2, win1h.hours);
  assert.equal(fee1h.subtotal, 6000);

  const win2h = extractBookingLoanWindow('2026-11-25 18:00:00', '2026-11-25 20:00:00');
  assert.equal(win2h.hours, 2);
  assert.equal(computeDurationHoursBetween('2026-11-25 18:00:00', '2026-11-25 17:00:00'), 0);
});

