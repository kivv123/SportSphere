import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  buildSearchWithDateParam,
  computeKpiTrend,
  formatPeriodWindowSummary,
  isValidIsoDate,
  readDateQueryParam,
  shiftReferenceDate,
} from './adminDateRange';

test('isValidIsoDate validates calendar dates strictly', () => {
  assert.equal(isValidIsoDate('2026-11-23'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('not-a-date'), false);
});

test('shiftReferenceDate steps by 1 day, 30 days, or 365 days based on period', () => {
  assert.equal(shiftReferenceDate('2026-11-23', 'daily', -1), '2026-11-22');
  assert.equal(shiftReferenceDate('2026-11-23', 'daily', 1), '2026-11-24');
  assert.equal(shiftReferenceDate('2026-11-23', 'monthly', -1), '2026-10-24');
  assert.equal(shiftReferenceDate('2026-11-23', 'yearly', -1), '2025-11-23');
});

test('readDateQueryParam and buildSearchWithDateParam synchronize the date query parameter', () => {
  assert.equal(readDateQueryParam('?date=2026-09-15&tab=equipment', '2026-11-23'), '2026-09-15');
  assert.equal(readDateQueryParam('?date=invalid', '2026-11-23'), '2026-11-23');
  assert.equal(readDateQueryParam('', '2026-11-23'), '2026-11-23');

  assert.equal(
    buildSearchWithDateParam('?foo=1&date=2026-09-01', '2026-10-15'),
    '?foo=1&date=2026-10-15'
  );
  assert.equal(buildSearchWithDateParam('', '2026-10-15'), '?date=2026-10-15');
});

test('formatPeriodWindowSummary matches backend rolling period windows', () => {
  assert.equal(formatPeriodWindowSummary('daily', '2026-11-23'), 'Single day · 2026-11-23');
  assert.equal(
    formatPeriodWindowSummary('monthly', '2026-11-23'),
    '2026-10-25 to 2026-11-23'
  );
  assert.equal(
    formatPeriodWindowSummary('yearly', '2026-11-23'),
    '2025-11-24 to 2026-11-23'
  );
  assert.equal(addDaysToIsoDate('2026-11-01', -1), '2026-10-31');
});

test('computeKpiTrend calculates percentage and point deltas with semantic tone', () => {
  assert.deepEqual(computeKpiTrend(105, 100, 'monthly'), {
    text: '+5% from last month',
    direction: 'up',
    tone: 'positive',
  });
  assert.deepEqual(computeKpiTrend(8, 10, 'daily'), {
    text: '-20% from yesterday',
    direction: 'down',
    tone: 'negative',
  });
  // Lower-is-better metrics (cancellations, overdue) invert semantic tone
  assert.deepEqual(computeKpiTrend(2, 5, 'yearly', { lowerIsBetter: true }), {
    text: '-60% from last year',
    direction: 'down',
    tone: 'positive',
  });
  assert.deepEqual(computeKpiTrend(4, 2, 'monthly', { lowerIsBetter: true }), {
    text: '+100% from last month',
    direction: 'up',
    tone: 'negative',
  });
  // Utilisation percentage-point delta
  assert.deepEqual(computeKpiTrend(4.2, 2.7, 'monthly', { unit: 'pts' }), {
    text: '+1.5 pts from last month',
    direction: 'up',
    tone: 'positive',
  });
  // Zero baseline handling
  assert.deepEqual(computeKpiTrend(0, 0, 'monthly'), {
    text: '0% from last month',
    direction: 'flat',
    tone: 'neutral',
  });
  assert.deepEqual(computeKpiTrend(3, 0, 'monthly'), {
    text: 'New from last month',
    direction: 'up',
    tone: 'positive',
  });
});

