import { intervalsOverlap } from './bookingRules';

export type EquipmentRentalStatus =
  | 'Requested'
  | 'Issued'
  | 'Partially Returned'
  | 'Returned'
  | 'Overdue'
  | 'Lost'
  | 'Cancelled';

export const EQUIPMENT_RENTAL_STATUSES: EquipmentRentalStatus[] = [
  'Requested',
  'Issued',
  'Partially Returned',
  'Returned',
  'Overdue',
  'Lost',
  'Cancelled',
];

export interface EquipmentStockInput {
  total_qty: number;
  damaged_qty: number;
  maintenance_qty: number;
  missing_qty: number;
  is_active: number | boolean;
}

export interface RentalAllocationInput {
  status: EquipmentRentalStatus;
  start_time: string;
  end_time: string;
  qty: number;
  returned_qty: number;
  damaged_qty: number;
  missing_qty: number;
}

/**
 * Computes usable equipment stock after excluding damaged, maintenance, and missing units.
 */
export function computeUsableStock(eq: EquipmentStockInput): number {
  const active = typeof eq.is_active === 'boolean' ? eq.is_active : eq.is_active === 1;
  if (!active) return 0;
  const unusable =
    Math.max(0, Number(eq.damaged_qty) || 0) +
    Math.max(0, Number(eq.maintenance_qty) || 0) +
    Math.max(0, Number(eq.missing_qty) || 0);
  return Math.max(0, Math.max(0, Number(eq.total_qty) || 0) - unusable);
}

/**
 * Remaining unreturned units on a rental item line.
 * Units marked returned, damaged, or missing are no longer counted as unreturned outstanding
 * (damaged and missing are tracked directly on equipment.damaged_qty / equipment.missing_qty).
 */
export function computeOutstandingRentalQty(item: {
  qty: number;
  returned_qty: number;
  damaged_qty: number;
  missing_qty: number;
}): number {
  const settled =
    Math.max(0, Number(item.returned_qty) || 0) +
    Math.max(0, Number(item.damaged_qty) || 0) +
    Math.max(0, Number(item.missing_qty) || 0);
  return Math.max(0, Math.max(0, Number(item.qty) || 0) - settled);
}

/**
 * Calculates how many units of an equipment item are available during [reqStart, reqEnd).
 * - Excludes damaged, missing, and maintenance units via computeUsableStock.
 * - Counts overlapping Reserved rentals by full requested qty.
 * - Counts Overdue rentals by full outstanding unreturned qty regardless of window
 *   (because overdue gear has not been returned to reception).
 * - Counts Issued / Partially Returned rentals if their window overlaps [reqStart, reqEnd)
 *   or if they are already active and unreturned before reqEnd.
 */
export function calculateWindowAvailability(
  equipment: EquipmentStockInput,
  allocations: RentalAllocationInput[],
  reqStart: string,
  reqEnd: string
): {
  usableStock: number;
  committedQty: number;
  availableQty: number;
} {
  const usableStock = computeUsableStock(equipment);
  if (usableStock === 0) {
    return { usableStock: 0, committedQty: 0, availableQty: 0 };
  }

  let committedQty = 0;
  for (const alloc of allocations) {
    if (alloc.status === 'Cancelled' || alloc.status === 'Returned' || alloc.status === 'Lost') {
      continue;
    }

    const outstanding = computeOutstandingRentalQty(alloc);
    if (outstanding <= 0) continue;

    if (alloc.status === 'Overdue') {
      committedQty += outstanding;
      continue;
    }

    if (alloc.status === 'Requested') {
      if (intervalsOverlap(reqStart, reqEnd, alloc.start_time, alloc.end_time)) {
        committedQty += outstanding;
      }
      continue;
    }

    // Issued or Partially Returned: commits overlapping window OR active prior checkout not yet returned
    if (
      intervalsOverlap(reqStart, reqEnd, alloc.start_time, alloc.end_time) ||
      alloc.start_time < reqEnd
    ) {
      committedQty += outstanding;
    }
  }

  return {
    usableStock,
    committedQty,
    availableQty: Math.max(0, usableStock - committedQty),
  };
}

/**
 * Computes combined facility + optional equipment rental pricing summary.
 */
export function calculateCombinedBookingCost(
  facilityTotalPrice: number,
  durationHours: number,
  equipmentLines: Array<{ hourly_price: number; qty: number }>
): {
  facilityTotal: number;
  equipmentTotal: number;
  grandTotal: number;
  lineSubtotals: number[];
} {
  const safeHours = Math.max(1, Number(durationHours) || 1);
  const facilityTotal = Math.max(0, Math.round(Number(facilityTotalPrice) || 0));
  const lineSubtotals = equipmentLines.map((line) =>
    Math.max(0, Math.round((Number(line.hourly_price) || 0) * Math.max(0, Number(line.qty) || 0) * safeHours))
  );
  const equipmentTotal = lineSubtotals.reduce((sum, v) => sum + v, 0);
  return {
    facilityTotal,
    equipmentTotal,
    grandTotal: facilityTotal + equipmentTotal,
    lineSubtotals,
  };
}

/**
 * Determines the next rental status after a return transaction settles quantities across all items.
 */
export function determinePostReturnStatus(
  items: Array<{
    qty: number;
    returned_qty: number;
    damaged_qty: number;
    missing_qty: number;
  }>
): 'Returned' | 'Partially Returned' | 'Lost' {
  const allSettled = items.every((item) => computeOutstandingRentalQty(item) === 0);
  if (!allSettled) return 'Partially Returned';
  const totalReturnedOrDamaged = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.returned_qty) || 0) + Math.max(0, Number(item.damaged_qty) || 0),
    0
  );
  const totalMissing = items.reduce((sum, item) => sum + Math.max(0, Number(item.missing_qty) || 0), 0);
  if (totalReturnedOrDamaged === 0 && totalMissing > 0) {
    return 'Lost';
  }
  return 'Returned';
}

/**
 * Validates whether a proposed return delta fits within the remaining unreturned quantity.
 */
export function validateReturnQuantities(
  current: { qty: number; returned_qty: number; damaged_qty: number; missing_qty: number },
  delta: { returnQty: number; damagedQty: number; missingQty: number }
): { valid: boolean; reason?: string; remainingBefore: number; remainingAfter: number } {
  const r = Math.round(Number(delta.returnQty) || 0);
  const d = Math.round(Number(delta.damagedQty) || 0);
  const m = Math.round(Number(delta.missingQty) || 0);

  if (r < 0 || d < 0 || m < 0) {
    return {
      valid: false,
      reason: 'Return, damaged, and missing quantities cannot be negative.',
      remainingBefore: computeOutstandingRentalQty(current),
      remainingAfter: computeOutstandingRentalQty(current),
    };
  }

  const remainingBefore = computeOutstandingRentalQty(current);
  const deltaTotal = r + d + m;
  if (deltaTotal > remainingBefore) {
    return {
      valid: false,
      reason: `Cannot settle ${deltaTotal} unit(s); only ${remainingBefore} unit(s) remain outstanding.`,
      remainingBefore,
      remainingAfter: remainingBefore,
    };
  }

  return {
    valid: true,
    remainingBefore,
    remainingAfter: remainingBefore - deltaTotal,
  };
}

export type EquipmentFeeMode = 'free' | 'per_item' | 'per_hour';

export interface EquipmentRulesInput {
  fee_mode: EquipmentFeeMode;
  fee_amount: number;
  max_loan_hours: number;
  max_items_per_customer: number;
}

/**
 * Calculates equipment loan fee according to Admin-configured rules:
 * - 'free': always 0 MMK
 * - 'per_item': flat fee per unit (uses fee_amount if > 0, otherwise falls back to item's base price)
 * - 'per_hour': item hourly rate * qty * hours
 */
export function calculateLoanFee(
  rules: Pick<EquipmentRulesInput, 'fee_mode' | 'fee_amount'>,
  itemHourlyPrice: number,
  qty: number,
  hours: number
): { unitPrice: number; subtotal: number } {
  const safeQty = Math.max(0, Math.round(Number(qty) || 0));
  const safeHours = Math.max(1, Math.round(Number(hours) || 1));
  const itemRate = Math.max(0, Number(itemHourlyPrice) || 0);
  const flatRate = Math.max(0, Number(rules.fee_amount) || 0);

  if (rules.fee_mode === 'free') {
    return { unitPrice: 0, subtotal: 0 };
  }
  if (rules.fee_mode === 'per_item') {
    const unitPrice = flatRate > 0 ? flatRate : itemRate;
    return { unitPrice, subtotal: Math.round(unitPrice * safeQty) };
  }
  return { unitPrice: itemRate, subtotal: Math.round(itemRate * safeQty * safeHours) };
}

/**
 * Enforces Admin loan duration and per-customer active item limits before issuing a loan.
 */
export function validateLoanAgainstRules(params: {
  requestedHours: number;
  customerActiveUnits: number;
  requestedQty: number;
  rules: EquipmentRulesInput;
}): { valid: boolean; reason?: string } {
  const reqHours = Math.max(1, Math.round(Number(params.requestedHours) || 1));
  const maxHours = Math.max(1, Math.round(Number(params.rules.max_loan_hours) || 4));
  if (reqHours > maxHours) {
    return {
      valid: false,
      reason: `Loan duration (${reqHours}h) exceeds maximum allowed loan time of ${maxHours} hour(s).`,
    };
  }

  const activeUnits = Math.max(0, Math.round(Number(params.customerActiveUnits) || 0));
  const reqUnits = Math.max(0, Math.round(Number(params.requestedQty) || 0));
  const maxItems = Math.max(1, Math.round(Number(params.rules.max_items_per_customer) || 5));
  if (activeUnits + reqUnits > maxItems) {
    return {
      valid: false,
      reason: `Customer already holds ${activeUnits} active unit(s); issuing ${reqUnits} more exceeds the maximum of ${maxItems} item(s) per customer.`,
    };
  }

  return { valid: true };
}

/**
 * Validates and computes an Admin physical stock count correction.
 * Total stock cannot drop below damaged + maintenance + missing + currently issued units.
 */
export function computeStockCountAdjustment(
  current: {
    total_qty: number;
    damaged_qty: number;
    maintenance_qty: number;
    missing_qty: number;
    issued_outstanding_qty: number;
  },
  newTotalQty: number
): { valid: boolean; reason?: string; nextTotalQty: number; nextAvailableQty: number } {
  const nextTotal = Math.round(Number(newTotalQty));
  if (Number.isNaN(nextTotal) || nextTotal < 0) {
    return {
      valid: false,
      reason: 'Stock count must be 0 or greater.',
      nextTotalQty: current.total_qty,
      nextAvailableQty: 0,
    };
  }
  const locked =
    Math.max(0, Number(current.damaged_qty) || 0) +
    Math.max(0, Number(current.maintenance_qty) || 0) +
    Math.max(0, Number(current.missing_qty) || 0) +
    Math.max(0, Number(current.issued_outstanding_qty) || 0);

  if (nextTotal < locked) {
    return {
      valid: false,
      reason: `Total stock cannot be less than ${locked} (currently issued, damaged, maintenance, or missing units).`,
      nextTotalQty: current.total_qty,
      nextAvailableQty: Math.max(0, current.total_qty - locked),
    };
  }

  return {
    valid: true,
    nextTotalQty: nextTotal,
    nextAvailableQty: Math.max(0, nextTotal - locked),
  };
}

/**
 * Validates and computes writing off damaged and/or missing units permanently from total inventory.
 */
export function computeStockWriteOff(
  current: {
    total_qty: number;
    damaged_qty: number;
    missing_qty: number;
  },
  writeOff: { damagedWriteOff: number; missingWriteOff: number }
): {
  valid: boolean;
  reason?: string;
  nextTotalQty: number;
  nextDamagedQty: number;
  nextMissingQty: number;
  writtenOffTotal: number;
} {
  const dOff = Math.round(Number(writeOff.damagedWriteOff) || 0);
  const mOff = Math.round(Number(writeOff.missingWriteOff) || 0);
  if (dOff < 0 || mOff < 0 || dOff + mOff <= 0) {
    return {
      valid: false,
      reason: 'Specify at least 1 damaged or lost unit to write off.',
      nextTotalQty: current.total_qty,
      nextDamagedQty: current.damaged_qty,
      nextMissingQty: current.missing_qty,
      writtenOffTotal: 0,
    };
  }
  if (dOff > current.damaged_qty) {
    return {
      valid: false,
      reason: `Cannot write off ${dOff} damaged unit(s); only ${current.damaged_qty} damaged unit(s) recorded.`,
      nextTotalQty: current.total_qty,
      nextDamagedQty: current.damaged_qty,
      nextMissingQty: current.missing_qty,
      writtenOffTotal: 0,
    };
  }
  if (mOff > current.missing_qty) {
    return {
      valid: false,
      reason: `Cannot write off ${mOff} lost/missing unit(s); only ${current.missing_qty} missing unit(s) recorded.`,
      nextTotalQty: current.total_qty,
      nextDamagedQty: current.damaged_qty,
      nextMissingQty: current.missing_qty,
      writtenOffTotal: 0,
    };
  }

  const totalOff = dOff + mOff;
  return {
    valid: true,
    nextTotalQty: Math.max(0, current.total_qty - totalOff),
    nextDamagedQty: current.damaged_qty - dOff,
    nextMissingQty: current.missing_qty - mOff,
    writtenOffTotal: totalOff,
  };
}

export function formatLoanRuleSummary(rules: EquipmentRulesInput): string {
  const feeDesc =
    rules.fee_mode === 'free'
      ? 'Free loan'
      : rules.fee_mode === 'per_item'
        ? `${rules.fee_amount > 0 ? `${rules.fee_amount.toLocaleString('en-US')} MMK` : 'Item rate'} per item`
        : 'Hourly item rate';
  return `Policy: ${feeDesc} · Max ${rules.max_loan_hours}h · Max ${rules.max_items_per_customer} items/customer`;
}

/**
 * Computes positive duration hours between two 'YYYY-MM-DD HH:MM(:SS)' timestamps.
 * Returns 0 if either timestamp is invalid or end <= start.
 */
export function computeDurationHoursBetween(startSql: string, endSql: string): number {
  const startMs = Date.parse(String(startSql ?? '').trim().replace(' ', 'T'));
  const endMs = Date.parse(String(endSql ?? '').trim().replace(' ', 'T'));
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return 0;
  }
  return Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60)));
}

/**
 * Extracts exact start/due date & HH:MM strings plus duration hours from a facility booking window.
 */
export function extractBookingLoanWindow(
  bookingStartTime: string,
  bookingEndTime: string
): {
  startDate: string;
  startTime: string;
  dueDate: string;
  dueTime: string;
  hours: number;
} {
  const s = String(bookingStartTime ?? '').trim();
  const e = String(bookingEndTime ?? '').trim();
  return {
    startDate: s.slice(0, 10),
    startTime: s.slice(11, 16),
    dueDate: e.slice(0, 10),
    dueTime: e.slice(11, 16),
    hours: Math.max(1, computeDurationHoursBetween(s, e) || 1),
  };
}


